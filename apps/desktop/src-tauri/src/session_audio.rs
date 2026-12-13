//! Keeps the exact 16 kHz mono audio that was sent to the recognizer, so playback and
//! the waveform share the timeline of the engine's word times.

pub const SAMPLE_RATE: u32 = 16_000;
/// Two hours of 16-bit audio (about 230 MB). Later audio is still transcribed but not kept.
const MAX_SAMPLES: usize = SAMPLE_RATE as usize * 60 * 60 * 2;
const MAX_PEAKS: usize = 4096;

#[derive(Default)]
pub struct SessionAudio {
    samples: Vec<i16>,
    truncated: bool,
    peak_bins: Vec<u16>,
}

impl SessionAudio {
    pub fn clear(&mut self) {
        *self = Self::default();
    }

    pub fn push(&mut self, samples: &[f32]) {
        self.mix(self.samples.len(), samples);
    }

    /// Adds sound at a position on the timeline. Two sources that run side by side overlap there.
    pub fn mix(&mut self, start: usize, samples: &[f32]) {
        let room = MAX_SAMPLES.saturating_sub(start);
        if samples.len() > room {
            self.truncated = true;
        }
        let samples = &samples[..samples.len().min(room)];
        let end = start + samples.len();
        if !samples.is_empty() && end > self.samples.len() {
            self.samples.resize(end, 0);
            self.peak_bins.resize(end.div_ceil(256), 0);
        }
        for (i, &sample) in samples.iter().enumerate() {
            let value = if sample.is_finite() {
                sample.clamp(-1.0, 1.0)
            } else {
                0.0
            };
            let pcm = (value * i16::MAX as f32).round() as i16;
            let mixed = &mut self.samples[start + i];
            *mixed = mixed.saturating_add(pcm);
            let peak = &mut self.peak_bins[(start + i) / 256];
            *peak = (*peak).max(mixed.unsigned_abs());
        }
    }

    pub fn seconds(&self) -> f64 {
        self.samples.len() as f64 / SAMPLE_RATE as f64
    }

    pub fn truncated(&self) -> bool {
        self.truncated
    }

    /// All samples, unless nothing was recorded or the end was not kept.
    pub fn whole(&self) -> Option<Vec<f32>> {
        (!self.samples.is_empty() && !self.truncated)
            .then(|| self.samples.iter().map(|s| *s as f32 / 32_768.).collect())
    }

    /// Four seconds at most per IPC read, including while decoding.
    pub fn pcm(&self, start: usize) -> Vec<u8> {
        let start = start.min(self.samples.len());
        let end = (start + 4 * SAMPLE_RATE as usize).min(self.samples.len());
        self.samples[start..end]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect()
    }

    /// Peak absolute level (0..1) of `count` equal slices of the recording.
    pub fn peaks(&self, count: usize) -> Vec<f32> {
        let count = count.clamp(1, MAX_PEAKS);
        if self.samples.is_empty() {
            return Vec::new();
        }
        let len = self.peak_bins.len();
        let count = count.min(len);
        (0..count)
            .map(|i| {
                let start = i * len / count;
                let end = ((i + 1) * len / count).max(start + 1).min(len);
                let peak = self.peak_bins[start..end]
                    .iter()
                    .copied()
                    .max()
                    .unwrap_or(0);
                peak as f32 / i16::MAX as f32
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pcm_range_matches_samples() {
        let mut audio = SessionAudio::default();
        audio.push(&[0.0, 0.5, -1.0, 2.0, f32::NAN]);
        let samples: Vec<i16> = audio
            .pcm(1)
            .chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]))
            .collect();
        assert!(audio.pcm(usize::MAX).is_empty());
        assert_eq!(samples, vec![16_384, -32_767, 32_767, 0]);
    }

    #[test]
    fn playback_can_continue_across_decoder_appends() {
        let mut audio = SessionAudio::default();
        audio.push(&vec![0.25; 48_000]);
        let first = audio.pcm(0);
        audio.push(&vec![0.5; 80_000]);
        assert_eq!(first.len(), 48_000 * 2);
        let next = audio.pcm(first.len() / 2);
        assert_eq!(next.len(), 64_000 * 2);
        assert_eq!(i16::from_le_bytes([next[0], next[1]]), 16_384);
        assert_eq!(audio.pcm(112_000).len(), 16_000 * 2);
    }

    #[test]
    fn sources_side_by_side_are_mixed_on_one_timeline() {
        let mut audio = SessionAudio::default();
        audio.mix(0, &[0.5; 400]);
        audio.mix(300, &[0.75; 300]);
        audio.mix(700, &[0.25; 100]);
        let level = |i: usize| i16::from_le_bytes(audio.pcm(i)[..2].try_into().unwrap());
        assert_eq!([0, 299, 300, 399, 400, 599, 600, 699, 700].map(level), [16_384, 16_384, 32_767, 32_767, 24_575, 24_575, 0, 0, 8_192]);
        assert_eq!((audio.samples.len(), audio.peak_bins.len(), audio.truncated()), (800, 4, false));
        assert_eq!(audio.whole().unwrap()[0], 0.5);
        audio.mix(MAX_SAMPLES, &[0.5]);
        assert!(audio.whole().is_none() && SessionAudio::default().whole().is_none());
        assert_eq!((audio.samples.len(), audio.truncated()), (800, true));
    }

    #[test]
    fn peaks_follow_the_timeline() {
        let mut audio = SessionAudio::default();
        let mut input = vec![0.0; 16_000];
        input[13_000] = 0.8;
        audio.push(&input);
        let peaks = audio.peaks(4);
        assert_eq!(peaks.len(), 4);
        assert!(peaks[..3].iter().all(|p| *p == 0.0));
        assert!((peaks[3] - 0.8).abs() < 0.001);
        assert_eq!(audio.seconds(), 1.0);
        assert!(SessionAudio::default().peaks(10).is_empty());
    }

    #[test]
    fn clear_resets_state() {
        let mut audio = SessionAudio::default();
        audio.push(&[0.1; 10]);
        audio.clear();
        assert!(audio.seconds() == 0.0 && !audio.truncated());
    }
}
