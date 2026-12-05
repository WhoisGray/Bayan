// At 16 kHz this batches 100 ms of capture, independently of the device callback size.
const BLOCK: usize = 1600;

#[derive(Default)]
pub struct LivePcm {
    pending: Vec<f32>,
}

impl LivePcm {
    pub fn feed(
        &mut self,
        mut input: &[f32],
        mut send: impl FnMut(Vec<f32>) -> Result<(), String>,
    ) -> Result<(), String> {
        while !input.is_empty() {
            let (part, rest) = input.split_at(input.len().min(BLOCK - self.pending.len()));
            self.pending.extend(part.iter().map(|&sample| {
                if sample.is_finite() { sample.clamp(-1.0, 1.0) } else { 0.0 }
            }));
            input = rest;
            if self.pending.len() == BLOCK {
                self.flush(&mut send)?;
            }
        }
        Ok(())
    }

    pub fn flush(&mut self, send: impl FnOnce(Vec<f32>) -> Result<(), String>) -> Result<(), String> {
        if self.pending.is_empty() { return Ok(()); }
        send(std::mem::take(&mut self.pending))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn callback_boundaries_emit_only_complete_blocks_then_tail() {
        let mut pcm = LivePcm::default();
        let mut blocks = Vec::new();
        for chunk in [&[0.1; 1599][..], &[][..], &[0.2, 0.3][..]] {
            pcm.feed(chunk, |block| { blocks.push(block); Ok(()) }).unwrap();
        }
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0].len(), BLOCK);
        assert!(blocks[0][..1599].iter().all(|&x| x == 0.1));
        assert_eq!(blocks[0][1599], 0.2);
        pcm.flush(|block| { blocks.push(block); Ok(()) }).unwrap();
        pcm.flush(|_| panic!("empty flush called consumer")).unwrap();
        assert_eq!(blocks[1], vec![0.3]);
    }

    #[test]
    fn consumer_error_stops_feed_and_failed_block_is_not_retried() {
        let mut pcm = LivePcm::default();
        let mut calls = 0;
        let error = pcm.feed(&vec![0.5; BLOCK * 2 + 1], |block| {
            calls += 1;
            assert_eq!(block.len(), BLOCK);
            Err("consumer failed".into())
        }).unwrap_err();
        assert_eq!(error, "consumer failed");
        assert_eq!(calls, 1);
        pcm.flush(|_| panic!("failed block must not be retried")).unwrap();
        pcm.feed(&[0.25], |_| panic!("short block emitted early")).unwrap();
        assert_eq!(pcm.flush(|block| { assert_eq!(block, vec![0.25]); Err("flush failed".into()) }).unwrap_err(), "flush failed");
        pcm.flush(|_| panic!("failed tail must not be retried")).unwrap();
    }

    #[test]
    fn bounded_consumer_applies_backpressure_without_losing_order() {
        use std::sync::mpsc::{sync_channel, TryRecvError};
        use std::thread;

        let (tx, rx) = sync_channel(1);
        let (entered_tx, entered_rx) = sync_channel(0);
        let (done_tx, done_rx) = sync_channel(1);
        let worker = thread::spawn(move || {
            let mut pcm = LivePcm::default();
            let input: Vec<_> = (0..BLOCK * 3 + 1).map(|i| (i / BLOCK) as f32 / 4.0).collect();
            let mut sends = 0;
            let mut send = |block| {
                sends += 1;
                if sends == 2 { entered_tx.send(()).unwrap(); }
                tx.send(block).map_err(|e| e.to_string())
            };
            pcm.feed(&input, &mut send).unwrap();
            pcm.flush(&mut send).unwrap();
            done_tx.send(()).unwrap();
        });
        // The first block fills the queue; the rendezvous proves the second send
        // is about to start before we check that the producer cannot finish.
        entered_rx.recv().unwrap();
        assert!(matches!(done_rx.try_recv(), Err(TryRecvError::Empty)));
        for (value, len) in [(0.0, BLOCK), (0.25, BLOCK), (0.5, BLOCK), (0.75, 1)] {
            let block = rx.recv().unwrap();
            assert_eq!(block.len(), len);
            assert!(block.iter().all(|&sample| sample == value));
        }
        done_rx.recv().unwrap();
        worker.join().unwrap();
    }

    #[test]
    fn preserves_sample_positions_across_callbacks_and_flushes_the_tail_once() {
        let pattern = [0.25, 1.3, -1.1, f32::NAN, f32::INFINITY, f32::NEG_INFINITY];
        let input: Vec<_> = pattern.into_iter().cycle().take(1_048_579).collect();
        let expected = [0.25, 1.0, -1.0, 0.0, 0.0, 0.0];
        let mut count = 0;
        let mut check = |samples: Vec<f32>| {
            assert!(!samples.is_empty() && samples.len() <= BLOCK);
            for sample in samples {
                assert_eq!(sample, expected[count % expected.len()]);
                count += 1;
            }
            Ok(())
        };
        let mut pcm = LivePcm::default();
        pcm.feed(&input[..2], &mut check).unwrap();
        pcm.feed(&input[2..], &mut check).unwrap();
        pcm.flush(&mut check).unwrap();
        pcm.flush(&mut check).unwrap();
        assert_eq!(count, input.len());
    }
}
