//! Noise reduction before recognition. RNNoise only works at 48 kHz, so the 16 kHz audio is
//! raised, cleaned and lowered again. The output has the timing and length of the input.
use nnnoiseless::DenoiseState;
use rubato::{FftFixedIn, Resampler};

/// 30 ms at 16 kHz, which is three RNNoise frames at 48 kHz.
const BLOCK: usize = 480;
/// RNNoise works on 16-bit sample values.
const SCALE: f32 = 32768.0;

pub struct Denoiser {
    up: FftFixedIn<f32>,
    down: FftFixedIn<f32>,
    state: Box<DenoiseState<'static>>,
    /// Input that does not fill a block yet.
    pending: Vec<f32>,
    /// Leading output that is only the delay of the filters.
    skip: usize,
    /// Samples taken in and not yet given back.
    owed: usize,
}

impl Default for Denoiser {
    fn default() -> Self {
        // The rates and sizes are constants, so construction cannot fail.
        let up = FftFixedIn::new(16_000, 48_000, BLOCK, 1, 1).expect("fixed resampler");
        let down = FftFixedIn::new(48_000, 16_000, BLOCK * 3, 1, 1).expect("fixed resampler");
        let skip = up.output_delay() / 3 + down.output_delay() + RNNOISE_DELAY;
        Self { up, down, state: DenoiseState::new(), pending: Vec::new(), skip, owed: 0 }
    }
}

/// Delay of RNNoise itself in 16 kHz samples, measured by the alignment test below.
const RNNOISE_DELAY: usize = 160;

impl Denoiser {
    /// Returns the cleaned samples that are ready; the rest follow in later calls or `finish`.
    pub fn process(&mut self, samples: &[f32]) -> Vec<f32> {
        self.owed += samples.len();
        self.pending.extend_from_slice(samples);
        let whole = self.pending.len() / BLOCK * BLOCK;
        let mut output = Vec::with_capacity(whole);
        for start in (0..whole).step_by(BLOCK) {
            let raised = self.up.process(&[&self.pending[start..start + BLOCK]], None).expect("fixed block");
            let mut cleaned = vec![0.0; BLOCK * 3];
            for (clean, noisy) in cleaned.chunks_mut(DenoiseState::FRAME_SIZE).zip(raised[0].chunks(DenoiseState::FRAME_SIZE)) {
                let noisy: Vec<f32> = noisy.iter().map(|s| s * SCALE).collect();
                self.state.process_frame(clean, &noisy);
            }
            let lowered = self.down.process(&[cleaned], None).expect("fixed block");
            // The recognizer rejects samples outside [-1, 1], and filters can overshoot.
            output.extend(lowered[0].iter().map(|s| (s / SCALE).clamp(-1.0, 1.0)));
        }
        self.pending.drain(..whole);
        let skipped = self.skip.min(output.len());
        output.drain(..skipped);
        self.skip -= skipped;
        self.owed -= output.len();
        output
    }

    /// The samples still held back by the delay and by an unfilled block.
    pub fn finish(mut self) -> Vec<f32> {
        let owed = self.owed;
        let mut output = Vec::with_capacity(owed);
        // Silence pushes the remaining sound through the filters.
        while output.len() < owed { output.extend(self.process(&[0.0; BLOCK])); }
        output.truncate(owed);
        output
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A deterministic stand-in for random noise.
    fn noise(length: usize, level: f32) -> Vec<f32> {
        let mut seed = 0x2545_f491_u32;
        (0..length).map(|_| { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; (seed as f32 / u32::MAX as f32 * 2.0 - 1.0) * level }).collect()
    }
    /// A vowel-like sound: harmonics of a 140 Hz pitch that start and stop in bursts.
    fn voice(length: usize) -> Vec<f32> {
        (0..length).map(|i| {
            let t = i as f32 / 16_000.0;
            let on = if (t * 2.0) as usize % 2 == 0 { 1.0 } else { 0.0 };
            on * (1..=20).map(|h| (std::f32::consts::TAU * 140.0 * h as f32 * t).sin() / h as f32).sum::<f32>() * 0.15
        }).collect()
    }
    fn run(samples: &[f32], chunk: usize) -> Vec<f32> {
        let mut denoiser = Denoiser::default();
        let mut output: Vec<f32> = samples.chunks(chunk).flat_map(|chunk| denoiser.process(chunk)).collect();
        output.extend(denoiser.finish());
        output
    }
    fn power(samples: &[f32]) -> f32 { samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32 }

    #[test]
    fn keeps_the_length_for_any_chunking() {
        let input = noise(16_000 + 77, 0.1);
        let whole = run(&input, input.len());
        for chunk in [1, 160, 479, 480, 1000] {
            let output = run(&input, chunk);
            assert_eq!(output.len(), input.len(), "chunk {chunk}");
            assert!(output.iter().all(|s| s.is_finite() && (-1.0..=1.0).contains(s)));
            assert_eq!(output, whole, "chunk {chunk} gives the same sound");
        }
        assert!(run(&[], 1).is_empty());
        assert_eq!(run(&[0.5; 10], 3).len(), 10);
    }

    #[test]
    fn silence_stays_silent_and_loud_input_stays_in_range() {
        assert!(run(&vec![0.0; 8000], 512).iter().all(|s| s.abs() < 1e-4));
        assert!(run(&noise(8000, 1.0), 512).iter().all(|s| (-1.0..=1.0).contains(s)));
    }

    #[test]
    fn reduces_steady_noise() {
        let input = noise(16_000 * 4, 0.05);
        let output = run(&input, 1024);
        // The first second is left out: RNNoise needs it to learn the noise.
        let (before, after) = (power(&input[16_000..]), power(&output[16_000..]));
        assert!(after < before / 5.0, "noise power went from {before} to {after}");
    }

    #[test]
    fn keeps_the_timing_of_the_sound() {
        let input = voice(16_000 * 3);
        let output = run(&input, 1024);
        let score = |lag: isize| (4000..40_000_isize).map(|i| input[i as usize] * output[(i + lag) as usize]).sum::<f32>();
        let best = (-800..=800_isize).max_by(|a, b| score(*a).total_cmp(&score(*b))).unwrap();
        assert!(best.abs() <= 8, "output is {best} samples late");
        assert!(power(&output) > power(&input) / 10.0, "the voice is kept");
    }
}
