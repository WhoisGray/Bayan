//! Transcribes a finished recording with one or more workers. The audio is cut at pauses into
//! pieces, every piece is recognized on its own over the shared read-only model, and words are
//! handed back in timeline order.
//!
//! With one language the pieces use TinyASR's offline [`Transcription`]: a single full-context
//! pass per sentence. The live [`Session`] instead re-decodes the open sentence every 0.32 s of
//! audio, which is about 25 times more work on a file. With both languages the pieces still use
//! the live session: at the pinned upstream commit, the offline pass chooses the language by the
//! mean token log-probability, which favours a language that writes few words, and it dropped
//! 2 to 6% of the words of an English test recording.

use crate::{languages, Event, Models, Word};
use std::collections::BTreeMap;
use std::ops::Range;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::Mutex;
use std::thread;
use std::time::Instant;
use tinyasr::{Options, Session, Transcription};

const RATE: usize = 16_000;
/// A piece is cut between 8 and 20 seconds. Short pieces give several workers something to do
/// even for a recording under a minute, and keep the end of a long recording from waiting on one
/// slow core. 20 s is also the longest stretch the engine decodes in one pass, so a piece is
/// never cut again inside the engine.
const MIN_PIECE: usize = 8 * RATE;
const MAX_PIECE: usize = 20 * RATE;
/// Extra audio given to a piece on each side. The offline pass often drops the first or last
/// words of its input (no context to finish a sentence); with this margin those words fall
/// outside the piece's own range and the neighbour, which sees them in the middle, keeps them.
const OVERLAP: usize = 2 * RATE;
const QUIET_WINDOW: usize = RATE / 5;
const QUIET_HOP: usize = RATE / 20;
/// Samples per push; also how often a worker checks for cancellation.
const PUSH: usize = RATE / 10;

#[derive(Debug)]
pub struct Piece {
    /// Position of the first sample in the whole recording.
    pub start: usize,
    pub samples: Vec<f32>,
    /// The part of the recording this piece answers for; the rest of `samples` is context.
    /// Neighbouring pieces' ranges meet without gaps.
    pub own: Range<usize>,
}

/// Cuts a stream of samples into pieces without holding the whole recording. The cut goes at the
/// quietest moment between 8 and 20 s. Cutting at the engine's own VAD silences instead was
/// tried on a 44-minute Persian interview: it changed nothing measurable and cost 3.5 s of CPU.
#[derive(Default)]
pub struct Splitter {
    /// Samples from `start` on, not yet given to a piece as its own.
    pending: Vec<f32>,
    start: usize,
    /// The last `OVERLAP` samples before `start`.
    context: Vec<f32>,
}

impl Splitter {
    pub fn push(&mut self, samples: &[f32]) -> Vec<Piece> {
        self.pending.extend_from_slice(samples);
        let mut pieces = Vec::new();
        while self.pending.len() >= MAX_PIECE + OVERLAP {
            let cut = MIN_PIECE + quietest(&self.pending[MIN_PIECE..MAX_PIECE]);
            let mut samples = std::mem::take(&mut self.context);
            samples.extend_from_slice(&self.pending[..cut + OVERLAP]);
            self.context = self.pending[cut - OVERLAP..cut].to_vec();
            self.pending.drain(..cut);
            let start = self.start - (samples.len() - cut - OVERLAP);
            pieces.push(Piece { start, samples, own: self.start..self.start + cut });
            self.start += cut;
        }
        pieces
    }

    pub fn finish(self) -> Option<Piece> {
        if self.pending.is_empty() { return None; }
        let own = self.start..self.start + self.pending.len();
        let mut samples = self.context;
        samples.extend_from_slice(&self.pending);
        Some(Piece { start: own.start - (samples.len() - own.len()), samples, own })
    }
}

/// Middle of the lowest-energy window.
fn quietest(samples: &[f32]) -> usize {
    let mut best = (f32::INFINITY, samples.len() / 2);
    let mut from = 0;
    while from + QUIET_WINDOW <= samples.len() {
        let energy: f32 = samples[from..from + QUIET_WINDOW].iter().map(|s| s * s).sum();
        if energy < best.0 {
            best = (energy, from + QUIET_WINDOW / 2);
        }
        from += QUIET_HOP;
    }
    best.1
}

/// What a worker reports about one piece.
enum Output {
    Words(Vec<Word>),
    Language(String),
    Done,
}

/// Releases results in piece order: the earliest unfinished piece streams through, later
/// ones wait for it.
#[derive(Default)]
struct Reorder {
    next: usize,
    waiting: BTreeMap<usize, Vec<Output>>,
}

impl Reorder {
    fn accept(&mut self, index: usize, output: Output, emit: &mut impl FnMut(Event)) {
        self.waiting.entry(index).or_default().push(output);
        while let Some(outputs) = self.waiting.remove(&self.next) {
            let mut done = false;
            for output in outputs {
                match output {
                    Output::Words(words) => emit(Event::Commit(words)),
                    Output::Language(language) => emit(Event::Language(language)),
                    Output::Done => done = true,
                }
            }
            if !done {
                break;
            }
            self.next += 1;
        }
    }
}

/// Runs `workers` threads over `pieces` until the sender is dropped. Emits only `Commit` and
/// `Language` events: provisional words from pieces that run at once would interleave.
pub fn transcribe(
    models: &Models,
    language: &str,
    workers: usize,
    pieces: Receiver<Piece>,
    cancelled: &AtomicBool,
    mut emit: impl FnMut(Event),
) -> Result<(), String> {
    let languages = languages(language)?;
    let queue = Mutex::new((0_usize, pieces));
    let (sender, results) = mpsc::channel();
    thread::scope(|scope| {
        for _ in 0..workers.max(1) {
            let (queue, sender) = (&queue, sender.clone());
            scope.spawn(move || loop {
                let (index, piece) = {
                    let Ok(mut queue) = queue.lock() else { return };
                    let Ok(piece) = queue.1.recv() else { return };
                    let index = queue.0;
                    queue.0 += 1;
                    (index, piece)
                };
                let offset = piece.start as f32 / RATE as f32;
                let own = piece.own.start as f32 / RATE as f32..piece.own.end as f32 / RATE as f32;
                let report = |events: Vec<Event>| {
                    for event in events {
                        let output = match event {
                            Event::Commit(words) => {
                                // Words that start in the margins belong to the neighbours.
                                let words: Vec<Word> = shift(words, offset).into_iter().filter(|w| own.contains(&w.start)).collect();
                                if words.is_empty() { continue; }
                                Output::Words(words)
                            }
                            Event::Language(language) => Output::Language(language),
                            _ => continue,
                        };
                        let _ = sender.send((index, output));
                    }
                };
                if let [language] = languages {
                    if index == 0 { report(vec![Event::Language((*language).into())]); }
                    for words in Transcription::new(models, &piece.samples, languages, 1) {
                        if cancelled.load(Ordering::Relaxed) { return; }
                        report(vec![Event::Commit(words)]);
                    }
                } else {
                    let origin = Instant::now();
                    let options = Options { beam: 1, clock: Some(Box::new(move || origin.elapsed().as_secs_f64())), ..Default::default() };
                    let mut session = Session::new(models, languages, options);
                    for block in piece.samples.chunks(PUSH) {
                        if cancelled.load(Ordering::Relaxed) { return; }
                        report(session.push(block));
                    }
                    report(session.finish());
                }
                let _ = sender.send((index, Output::Done));
            });
        }
        drop(sender);
        let mut order = Reorder::default();
        for (index, output) in results {
            order.accept(index, output, &mut emit);
        }
    });
    if cancelled.load(Ordering::Relaxed) { Err("Transcription cancelled".into()) } else { Ok(()) }
}

/// Moves word times from the piece's timeline to the recording's.
fn shift(mut words: Vec<Word>, offset: f32) -> Vec<Word> {
    for word in &mut words {
        word.start += offset;
        word.end += offset;
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_audio_stays_one_piece() {
        let mut splitter = Splitter::default();
        assert!(splitter.push(&vec![0.5; MAX_PIECE - 1]).is_empty());
        let piece = splitter.finish().unwrap();
        assert_eq!((piece.start, piece.samples.len(), piece.own), (0, MAX_PIECE - 1, 0..MAX_PIECE - 1));
        assert!(Splitter::default().finish().is_none());
    }

    #[test]
    fn cuts_inside_the_pause_and_keeps_every_sample() {
        let pause = 13 * RATE..14 * RATE;
        let input: Vec<f32> = (0..70 * RATE).map(|i| if pause.contains(&i) { 0.0 } else { 0.5 }).collect();
        let mut splitter = Splitter::default();
        let mut pieces = Vec::new();
        for block in input.chunks(1024) {
            pieces.extend(splitter.push(block));
        }
        pieces.extend(splitter.finish());
        assert!(pause.contains(&pieces[1].own.start), "cut at {}", pieces[1].own.start);
        let mut position = 0;
        for (i, piece) in pieces.iter().enumerate() {
            // Own ranges tile the recording; each piece carries up to OVERLAP of context per side.
            assert_eq!(piece.own.start, position);
            assert!(piece.own.len() <= MAX_PIECE);
            let context_before = if i == 0 { 0 } else { OVERLAP };
            let context_after = if i + 1 == pieces.len() { 0 } else { OVERLAP };
            assert_eq!(piece.start, piece.own.start - context_before);
            assert_eq!(piece.samples.len(), context_before + piece.own.len() + context_after);
            assert_eq!(piece.samples[..], input[piece.start..piece.start + piece.samples.len()]);
            position = piece.own.end;
        }
        assert_eq!(position, input.len());
    }

    #[test]
    fn later_pieces_wait_for_earlier_ones() {
        let word = |text: &str| Output::Words(vec![Word { text: text.into(), start: 0.0, end: 1.0, join: false }]);
        let mut order = Reorder::default();
        let mut seen = Vec::new();
        let mut emit = |event: Event| {
            if let Event::Commit(words) = event {
                seen.extend(words.into_iter().map(|w| w.text));
            }
        };
        order.accept(1, word("c"), &mut emit);
        order.accept(1, Output::Done, &mut emit);
        order.accept(0, word("a"), &mut emit);
        order.accept(0, word("b"), &mut emit);
        order.accept(2, word("d"), &mut emit);
        order.accept(0, Output::Done, &mut emit);
        assert_eq!(seen, ["a", "b", "c", "d"]);
    }
}
