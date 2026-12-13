//! Transcribes a finished recording with one or more workers. The audio is cut at silences into
//! pieces, every piece is recognized on its own over the shared read-only model, and words are
//! handed back in timeline order.
//!
//! The pieces use TinyASR's offline [`Transcription`]: a single full-context pass per sentence.
//! The live [`Session`] instead re-decodes the open sentence every 0.32 s of audio, which is
//! mostly repeated work on a file. With both languages allowed, the offline pass at the pinned
//! commit chooses the language by the mean token log-probability, which favours a language that
//! writes few words, so `auto` first detects one language with a live session and then keeps it.

use crate::{languages, valid_audio, Event, Models, Word};
use std::collections::{BTreeMap, VecDeque};
use std::ops::Range;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::Mutex;
use std::thread;
use std::time::Instant;
use tinyasr::{Options, Session, Transcription};

const RATE: usize = 16_000;
const MIN_PIECE: usize = 10 * RATE;
const TARGET_PIECE: usize = 30 * RATE;
const MAX_PIECE: usize = 60 * RATE;
/// Shortest silence that counts as a place to cut.
const MIN_SILENCE: usize = RATE * 3 / 10;
/// Extra audio given to a piece on each side. The offline pass often drops the first or last
/// words of its input (no context to finish a sentence); with this margin those words fall
/// outside the piece's own range and the neighbour, which sees them in the middle, keeps them.
/// It also protects a word when there was no silence to cut in.
const OVERLAP: usize = 2 * RATE;
/// Resolution of the energy measurement.
const FRAME: usize = RATE / 50;
/// Samples per push; also how often language detection checks for cancellation.
const PUSH: usize = RATE / 10;
/// Words that decide the language of the whole recording, and the most pieces held to find them.
const DETECT_WORDS: usize = 12;
const DETECT_PIECES: usize = 3;
/// Upper limit for `workers`, whatever the caller asks for.
const MAX_WORKERS: usize = 64;

#[derive(Debug)]
pub struct Piece {
    /// Position of the first sample in the whole recording.
    pub start: usize,
    pub samples: Vec<f32>,
    /// The part of the recording this piece answers for; the rest of `samples` is context.
    /// Neighbouring pieces' ranges meet without gaps.
    pub own: Range<usize>,
}

/// Cuts a stream of samples into pieces without holding the whole recording: in the silence of
/// at least 300 ms nearest to 30 s, or at the quietest moment if a minute has no such silence.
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
            let cut = silence(&self.pending[..MAX_PIECE]).unwrap_or_else(|| quietest(&self.pending[..MAX_PIECE]));
            pieces.push(self.cut(cut));
        }
        pieces
    }

    pub fn finish(mut self) -> Vec<Piece> {
        let mut pieces = Vec::new();
        while self.pending.len() > TARGET_PIECE + MIN_PIECE {
            // The rest keeps at least `MIN_PIECE`, so the last piece has some context of its own.
            let end = (self.pending.len() - MIN_PIECE).min(MAX_PIECE);
            let cut = match silence(&self.pending[..end]) {
                Some(cut) => cut,
                None if self.pending.len() <= MAX_PIECE => break,
                None => quietest(&self.pending[..end]),
            };
            pieces.push(self.cut(cut));
        }
        if !self.pending.is_empty() { pieces.push(self.cut(self.pending.len())); }
        pieces
    }

    /// Takes the first `cut` pending samples as a piece of their own.
    fn cut(&mut self, cut: usize) -> Piece {
        let mut samples = std::mem::take(&mut self.context);
        let start = self.start - samples.len();
        samples.extend_from_slice(&self.pending[..(cut + OVERLAP).min(self.pending.len())]);
        self.context = self.pending[cut.saturating_sub(OVERLAP)..cut].to_vec();
        self.pending.drain(..cut);
        let own = self.start..self.start + cut;
        self.start = own.end;
        Piece { start, samples, own }
    }
}

fn energies(samples: &[f32]) -> Vec<f32> {
    samples.chunks_exact(FRAME).map(|frame| frame.iter().map(|s| s * s).sum()).collect()
}

/// Middle of the silence nearest to `TARGET_PIECE`, not before `MIN_PIECE`. Silence is near the
/// background noise of this stretch and at least 10 dB below its loud parts.
fn silence(samples: &[f32]) -> Option<usize> {
    let energy = energies(samples);
    let mut sorted = energy.clone();
    sorted.sort_by(f32::total_cmp);
    let floor = *sorted.get(sorted.len() / 10)?;
    let loud = sorted[sorted.len() * 19 / 20];
    let limit = (floor * 3.0).min(loud * 0.1).max(loud * 0.001);
    let mut best: Option<usize> = None;
    let mut from = None;
    for at in 0..=energy.len() {
        if energy.get(at).is_some_and(|e| *e <= limit) {
            from.get_or_insert(at);
        } else if let Some(from) = from.take() {
            let middle = (from + at) * FRAME / 2;
            if (at - from) * FRAME >= MIN_SILENCE && middle >= MIN_PIECE
                && best.is_none_or(|best| middle.abs_diff(TARGET_PIECE) < best.abs_diff(TARGET_PIECE)) {
                best = Some(middle);
            }
        }
    }
    best
}

/// Middle of the lowest-energy 200 ms, not before `MIN_PIECE`.
fn quietest(samples: &[f32]) -> usize {
    const WINDOW: usize = RATE / 5 / FRAME;
    let first = MIN_PIECE / FRAME;
    energies(samples)[first..].windows(WINDOW).map(|window| window.iter().sum::<f32>()).enumerate()
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map_or(samples.len(), |(at, _)| (first + at + WINDOW / 2) * FRAME)
}

/// What a worker reports about one piece.
enum Output {
    Words(Vec<Word>),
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

/// Runs `workers` threads over `pieces` until the sender is dropped. Emits one `Language` event
/// and then `Commit` events: provisional words from pieces that run at once would interleave.
/// With `auto`, the first words decide the language of the whole recording.
pub fn transcribe(
    models: &Models,
    language: &str,
    workers: usize,
    pieces: Receiver<Piece>,
    cancelled: &AtomicBool,
    mut emit: impl FnMut(Event),
) -> Result<(), String> {
    let mut held = VecDeque::new();
    let locked: &'static str = match languages(language)? {
        [language] => language,
        both => detect(models, both, &pieces, &mut held, cancelled)?,
    };
    emit(Event::Language(locked.into()));
    run(workers, held, pieces, cancelled, emit, |piece, report| {
        for words in Transcription::new(models, &piece.samples, &[locked], 1) {
            if cancelled.load(Ordering::Relaxed) { return; }
            report(words);
        }
    })
}

/// Chooses one language from the first words a live session hears. Pieces that were used are put
/// in `held`; pieces without words are dropped, so a long silent opening is not kept in memory.
fn detect(models: &Models, both: &[&'static str], pieces: &Receiver<Piece>, held: &mut VecDeque<Piece>, cancelled: &AtomicBool) -> Result<&'static str, String> {
    let mut committed = (0, 0);
    let mut heard = committed;
    while heard.0 + heard.1 < DETECT_WORDS && held.len() < DETECT_PIECES {
        let Ok(piece) = pieces.recv() else { break };
        if !valid_audio(&piece.samples) { return Err("invalid audio samples".into()); }
        let before = committed;
        // Provisional words count too, so the costly live session need not reach a sentence end.
        let mut count = |events: Vec<Event>| {
            for event in events {
                match event {
                    Event::Commit(words) => { committed = add(committed, &words); heard = committed; }
                    Event::Partial { open, tail } => heard = add(add(committed, &open), &tail),
                    _ => {}
                }
            }
            heard.0 + heard.1 >= DETECT_WORDS
        };
        let origin = Instant::now();
        let options = Options { beam: 1, clock: Some(Box::new(move || origin.elapsed().as_secs_f64())), ..Default::default() };
        let mut session = Session::new(models, both, options);
        let mut enough = false;
        for block in piece.samples.chunks(PUSH) {
            if cancelled.load(Ordering::Relaxed) { return Err("Transcription cancelled".into()); }
            enough = count(session.push(block));
            if enough { break; }
        }
        if !enough { count(session.finish()); }
        if heard != before { held.push_back(piece); }
    }
    Ok(if heard.0 > heard.1 { "fa" } else { "en" })
}

/// Adds the Persian and other words to the counts.
fn add(counts: (usize, usize), words: &[Word]) -> (usize, usize) {
    words.iter().fold(counts, |(persian, other), word| match is_persian(&word.text) {
        Some(true) => (persian + 1, other),
        Some(false) => (persian, other + 1),
        None => (persian, other),
    })
}

/// None for text without letters, such as a number.
fn is_persian(text: &str) -> Option<bool> {
    text.chars().find(|c| c.is_alphabetic()).map(|c| matches!(c, '\u{600}'..='\u{6ff}' | '\u{fb50}'..='\u{feff}'))
}

/// The pool: `recognize` reports the words of one piece, in the piece's own timeline.
fn run(
    workers: usize,
    held: VecDeque<Piece>,
    pieces: Receiver<Piece>,
    cancelled: &AtomicBool,
    mut emit: impl FnMut(Event),
    recognize: impl Fn(&Piece, &mut dyn FnMut(Vec<Word>)) + Sync,
) -> Result<(), String> {
    let queue = Mutex::new((0_usize, held, pieces));
    let invalid = AtomicBool::new(false);
    let stopped = || cancelled.load(Ordering::Relaxed) || invalid.load(Ordering::Relaxed);
    let (sender, results) = mpsc::channel();
    thread::scope(|scope| {
        for _ in 0..workers.clamp(1, MAX_WORKERS) {
            let (queue, invalid, stopped, recognize, sender) = (&queue, &invalid, &stopped, &recognize, sender.clone());
            scope.spawn(move || loop {
                let (index, piece) = {
                    let Ok(mut queue) = queue.lock() else { return };
                    if stopped() { return; }
                    let Some(piece) = queue.1.pop_front().or_else(|| queue.2.recv().ok()) else { return };
                    let index = queue.0;
                    queue.0 += 1;
                    (index, piece)
                };
                if !valid_audio(&piece.samples) { invalid.store(true, Ordering::Relaxed); return; }
                let seconds = |samples: usize| (samples as f64 / RATE as f64) as f32;
                let own = seconds(piece.own.start)..seconds(piece.own.end);
                recognize(&piece, &mut |words| {
                    // Words that start in the margins belong to the neighbours.
                    let words: Vec<Word> = shift(words, seconds(piece.start)).into_iter().filter(|w| own.contains(&w.start)).collect();
                    if !words.is_empty() { let _ = sender.send((index, Output::Words(words))); }
                });
                let _ = sender.send((index, Output::Done));
            });
        }
        drop(sender);
        let mut order = Reorder::default();
        for (index, output) in results {
            if !stopped() { order.accept(index, output, &mut emit); }
        }
    });
    if cancelled.load(Ordering::Relaxed) { return Err("Transcription cancelled".into()); }
    if invalid.load(Ordering::Relaxed) { return Err("invalid audio samples".into()); }
    Ok(())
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
    use std::sync::atomic::AtomicUsize;
    use std::time::Duration;

    /// Speech-like level with digital or noisy pauses.
    fn recording(seconds: usize, pauses: &[Range<usize>], noise: f32) -> Vec<f32> {
        (0..seconds * RATE).map(|i| {
            let level = if pauses.iter().any(|p| p.contains(&i)) { noise } else { 0.5 };
            // The level moves, as speech does, so it is not mistaken for a steady background.
            let swing = 0.4 + 0.6 * ((i / FRAME) as f32 * 0.9).sin().abs();
            if i % 2 == 0 { level * swing } else { -level * swing }
        }).collect()
    }
    fn split(input: &[f32]) -> Vec<Piece> {
        let mut splitter = Splitter::default();
        let mut pieces: Vec<Piece> = input.chunks(1024).flat_map(|block| splitter.push(block)).collect();
        pieces.extend(splitter.finish());
        // Own ranges tile the recording; each piece carries up to OVERLAP of context per side.
        let mut position = 0;
        for piece in &pieces {
            assert_eq!(piece.own.start, position);
            assert!(piece.own.len() <= MAX_PIECE);
            assert_eq!(piece.start, piece.own.start.saturating_sub(OVERLAP));
            assert_eq!(piece.samples[..], input[piece.start..(piece.own.end + OVERLAP).min(input.len())]);
            position = piece.own.end;
        }
        assert_eq!(position, input.len());
        pieces
    }
    fn word(text: &str, start: f32) -> Word {
        Word { text: text.into(), start, end: start + 0.5, join: false }
    }

    #[test]
    fn short_audio_stays_one_piece() {
        assert_eq!(split(&recording(40, &[20 * RATE..21 * RATE], 0.0)).len(), 1);
        assert!(split(&[]).is_empty());
    }

    #[test]
    fn cuts_in_the_silence_nearest_to_the_target() {
        for noise in [0.0, 0.02] {
            // A 200 ms gap right at the target is too short; the one at 35 s is closer than 14 s.
            let pauses = [14 * RATE..15 * RATE, 30 * RATE..30 * RATE + RATE / 5, 35 * RATE..35 * RATE + RATE * 2 / 5, 55 * RATE..56 * RATE];
            let pieces = split(&recording(100, &pauses, noise));
            let cut = pieces[0].own.end;
            assert!(pauses[2].contains(&(cut - RATE / 10)) && pauses[2].contains(&(cut + RATE / 10)), "cut at {cut}");
        }
    }

    #[test]
    fn speech_without_a_silence_is_cut_within_a_minute_at_its_quietest() {
        let gap = 41 * RATE..41 * RATE + RATE / 5;
        let pieces = split(&recording(150, std::slice::from_ref(&gap), 0.1));
        assert!(gap.contains(&pieces[0].own.end), "cut at {}", pieces[0].own.end);
        assert!(pieces.len() >= 3);
    }

    #[test]
    fn later_pieces_wait_for_earlier_ones() {
        let word = |text: &str| Output::Words(vec![word(text, 0.0)]);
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

    fn piece(index: usize) -> Piece {
        let own = index * 10 * RATE..(index + 1) * 10 * RATE;
        Piece { start: own.start, samples: vec![0.0; 10], own }
    }

    #[test]
    fn pool_orders_pieces_moves_times_and_drops_margin_words() {
        let (sender, pieces) = mpsc::sync_channel(8);
        for index in 1..8 { sender.send(piece(index)).unwrap(); }
        drop(sender);
        let mut seen = Vec::new();
        run(4, VecDeque::from([piece(0)]), pieces, &AtomicBool::new(false), |event| {
            if let Event::Commit(words) = event { seen.extend(words.into_iter().map(|w| (w.text, w.start))); }
        }, |piece, report| {
            let index = piece.start / (10 * RATE);
            // Earlier pieces take longer.
            thread::sleep(Duration::from_millis(5 * (8 - index as u64)));
            report(vec![word(&index.to_string(), 1.0), word("neighbour", 10.0)]);
        }).unwrap();
        assert_eq!(seen, (0..8).map(|i| (i.to_string(), i as f32 * 10.0 + 1.0)).collect::<Vec<_>>());
    }

    #[test]
    fn cancelling_stops_every_worker_and_releases_the_sender() {
        let (sender, pieces) = mpsc::sync_channel(2);
        let (cancelled, begun) = (AtomicBool::new(false), AtomicUsize::new(0));
        thread::scope(|scope| {
            // An endless file: ends only when the pool drops the receiver.
            let feeder = scope.spawn(move || (0..).find(|&index| sender.send(piece(index)).is_err()));
            let mut after_cancel = 0;
            let result = run(4, VecDeque::new(), pieces, &cancelled, |_| after_cancel += 1, |_, report| {
                if begun.fetch_add(1, Ordering::Relaxed) == 3 { cancelled.store(true, Ordering::Relaxed); }
                while !cancelled.load(Ordering::Relaxed) { thread::yield_now(); }
                report(vec![word("late", 1.0)]);
            });
            assert_eq!(result.unwrap_err(), "Transcription cancelled");
            assert_eq!(after_cancel, 0);
            assert_eq!(begun.load(Ordering::Relaxed), 4);
            assert!(feeder.join().unwrap().is_some());
        });
    }

    #[test]
    fn invalid_samples_are_an_error() {
        let (sender, pieces) = mpsc::sync_channel(1);
        sender.send(Piece { start: 0, samples: vec![f32::NAN], own: 0..1 }).unwrap();
        drop(sender);
        let result = run(2, VecDeque::new(), pieces, &AtomicBool::new(false), |_| {}, |_, _| panic!("must not be recognized"));
        assert_eq!(result.unwrap_err(), "invalid audio samples");
    }

    #[test]
    fn detects_the_script_of_a_word() {
        assert_eq!((is_persian("«سلام"), is_persian("Hello"), is_persian("12")), (Some(true), Some(false), None));
    }
}
