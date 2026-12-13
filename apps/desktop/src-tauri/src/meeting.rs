//! Records the microphone and the system audio side by side, as two streams on one timeline.
use crate::live_pcm::LivePcm;
use std::{sync::{atomic::{AtomicBool, Ordering}, mpsc::{sync_channel, SyncSender}}, thread, time::{Duration, Instant}};

const RATE: usize = crate::session_audio::SAMPLE_RATE as usize;
/// About two minutes of both sources in blocks of 100 ms, for a device that falls behind for a while.
const QUEUE: usize = 2400;
/// Late arrival below this is normal delivery; above it, the source sent nothing meanwhile.
/// Windows, for example, delivers no system audio while nothing plays.
const GAP: usize = RATE * 3 / 10;

/// Sound of one source, with its first sample's position on the shared timeline.
struct Block { source: usize, start: usize, samples: Vec<f32> }

/// Places the sound of one source on the shared timeline, by the time it arrives.
#[derive(Default)]
struct Timeline { pcm: LivePcm, sent: usize, end: usize }

impl Timeline {
    fn feed(&mut self, samples: &[f32], elapsed: Duration, send: &mut impl FnMut(usize, Vec<f32>) -> Result<(), String>) -> Result<(), String> {
        let now = (elapsed.as_secs_f64() * RATE as f64) as usize;
        if now > self.end + samples.len() + GAP {
            self.flush(send)?;
            self.end = now - samples.len();
            self.sent = self.end;
        }
        self.end += samples.len();
        let sent = &mut self.sent;
        self.pcm.feed(samples, |block| { let start = *sent; *sent += block.len(); send(start, block) })
    }
    fn flush(&mut self, send: &mut impl FnMut(usize, Vec<f32>) -> Result<(), String>) -> Result<(), String> {
        let sent = &mut self.sent;
        self.pcm.flush(|block| { let start = *sent; *sent += block.len(); send(start, block) })
    }
}

/// Runs both captures until `stop` is set or one of them ends, and passes their sound to
/// `consume(source, start, samples)` without gaps in each source. `capture(source, sink)` blocks.
pub fn record(
    stop: &AtomicBool,
    capture: impl Fn(usize, &mut dyn FnMut(Vec<f32>) -> Result<(), String>) -> Result<(), String> + Sync,
    mut consume: impl FnMut(usize, usize, Vec<f32>) -> Result<(), String>,
) -> Result<(), String> {
    let (sender, receiver) = sync_channel::<Block>(QUEUE);
    let (began, capture) = (Instant::now(), &capture);
    thread::scope(|scope| {
        let captures = [0, 1].map(|source| {
            let sender: SyncSender<Block> = sender.clone();
            scope.spawn(move || {
                // Never waits: a blocked capture would lose sound without a trace.
                let mut send = |start, samples| sender.try_send(Block { source, start, samples })
                    .map_err(|_| "This device is too slow to transcribe both sides of the meeting".to_string());
                let mut timeline = Timeline::default();
                let captured = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| capture(source, &mut |samples| timeline.feed(&samples, began.elapsed(), &mut send))));
                // Without one side the meeting is incomplete, so the other side ends too.
                stop.store(true, Ordering::Relaxed);
                let tail = timeline.flush(&mut send);
                captured.unwrap_or_else(|_| Err("Audio capture stopped unexpectedly".into())).and(tail)
            })
        });
        drop(sender);
        let mut ends = [0; 2];
        let mut consumed = Ok(());
        for Block { source, start, samples } in &receiver {
            if consumed.is_err() { continue; }
            consumed = (|| {
                while ends[source] < start {
                    let silence = (start - ends[source]).min(RATE);
                    consume(source, ends[source], vec![0.; silence])?;
                    ends[source] += silence;
                }
                let len = samples.len();
                consume(source, start, samples)?;
                ends[source] += len;
                Ok(())
            })();
            if consumed.is_err() { stop.store(true, Ordering::Relaxed); }
        }
        captures.into_iter().fold(consumed, |result, capture| {
            let captured = capture.join().unwrap_or_else(|_| Err("Audio capture stopped unexpectedly".into()));
            result.and(captured)
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_silent_source_stays_on_the_shared_timeline() {
        let mut timeline = Timeline::default();
        let mut blocks = Vec::new();
        let mut send = |start, samples: Vec<f32>| { blocks.push((start, samples.len())); Ok(()) };
        let at = |samples: usize| Duration::from_secs_f64(samples as f64 / RATE as f64);
        timeline.feed(&[0.1; 1000], at(1200), &mut send).unwrap();
        timeline.feed(&[0.1; 1000], at(2000 + GAP), &mut send).unwrap();
        // Nothing for ten seconds, then sound that arrives on time.
        timeline.feed(&[0.1; 1600], at(160_000), &mut send).unwrap();
        timeline.feed(&[0.1; 100], at(160_100), &mut send).unwrap();
        timeline.flush(&mut send).unwrap();
        assert_eq!(blocks, [(0, 1600), (1600, 400), (158_400, 1600), (160_000, 100)]);
    }

    fn run(capture: impl Fn(usize, &mut dyn FnMut(Vec<f32>) -> Result<(), String>) -> Result<(), String> + Sync, limit: usize) -> (Result<(), String>, [Vec<f32>; 2], bool) {
        let stop = AtomicBool::new(false);
        let mut heard = [Vec::new(), Vec::new()];
        let result = record(&stop, capture, |source, start, samples| {
            assert_eq!(heard[source].len(), start);
            heard[source].extend(samples);
            if heard[source].len() > limit { Err("recognizer failed".into()) } else { Ok(()) }
        });
        (result, heard, stop.load(Ordering::Relaxed))
    }

    #[test]
    fn both_sources_arrive_whole_and_one_failure_ends_the_meeting() {
        let (result, heard, _) = run(|source, sink| { for _ in 0..5 { sink(vec![0.1 + source as f32 / 10.; 1000])?; } Ok(()) }, usize::MAX);
        assert_eq!(result, Ok(()));
        for (source, level) in [(0, 0.1), (1, 0.2)] { assert_eq!(heard[source].iter().filter(|s| (**s - level).abs() < 1e-6).count(), 5000); }

        let (result, heard, stopped) = run(|source, sink| if source == 0 { sink(vec![0.1; 1000]) } else { Err("permission denied".into()) }, usize::MAX);
        assert_eq!((result, heard[0].len(), stopped), (Err("permission denied".into()), 1000, true));

        let (result, _, stopped) = run(|_, sink| sink(vec![0.1; 1600 * 4]), 1600);
        assert_eq!((result, stopped), (Err("recognizer failed".into()), true));

        let (result, _, _) = run(|source, _| if source == 1 { panic!("test") } else { Ok(()) }, usize::MAX);
        assert_eq!(result, Err("Audio capture stopped unexpectedly".into()));
    }
}
