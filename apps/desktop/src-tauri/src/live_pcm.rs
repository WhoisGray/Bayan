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
