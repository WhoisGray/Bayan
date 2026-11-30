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
}

impl SessionAudio {
    pub fn clear(&mut self) {
        self.samples = Vec::new();
        self.truncated = false;
    }

    pub fn push(&mut self, samples: &[f32]) {
        let room = MAX_SAMPLES.saturating_sub(self.samples.len());
        if samples.len() > room {
            self.truncated = true;
        }
        self.samples.extend(samples[..samples.len().min(room)].iter().map(|s| {
            let s = if s.is_finite() { s.clamp(-1.0, 1.0) } else { 0.0 };
            (s * i16::MAX as f32).round() as i16
        }));
    }

    pub fn seconds(&self) -> f64 {
        self.samples.len() as f64 / SAMPLE_RATE as f64
    }

    pub fn truncated(&self) -> bool {
        self.truncated
    }

    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    /// A complete 16-bit PCM WAV file.
    pub fn wav(&self) -> Vec<u8> {
        let data_len = (self.samples.len() * 2) as u32;
        let mut out = Vec::with_capacity(44 + data_len as usize);
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + data_len).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16_u32.to_le_bytes());
        out.extend_from_slice(&1_u16.to_le_bytes());
        out.extend_from_slice(&1_u16.to_le_bytes());
        out.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
        out.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes());
        out.extend_from_slice(&2_u16.to_le_bytes());
        out.extend_from_slice(&16_u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&data_len.to_le_bytes());
        for sample in &self.samples {
            out.extend_from_slice(&sample.to_le_bytes());
        }
        out
    }

    /// Peak absolute level (0..1) of `count` equal slices of the recording.
    pub fn peaks(&self, count: usize) -> Vec<f32> {
        let count = count.clamp(1, MAX_PEAKS);
        if self.samples.is_empty() {
            return Vec::new();
        }
        let len = self.samples.len();
        (0..count)
            .map(|i| {
                let start = i * len / count;
                let end = ((i + 1) * len / count).max(start + 1).min(len);
                let peak = self.samples[start..end].iter().map(|s| s.unsigned_abs()).max().unwrap_or(0);
                peak as f32 / i16::MAX as f32
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_and_length_match_samples() {
        let mut audio = SessionAudio::default();
        audio.push(&[0.0, 0.5, -1.0, 2.0, f32::NAN]);
        let wav = audio.wav();
        assert_eq!(&wav[..4], b"RIFF");
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 16_000);
        assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), 10);
        let samples: Vec<i16> = wav[44..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
        assert_eq!(samples, vec![0, 16_384, -32_767, 32_767, 0]);
    }

    #[test]
    fn peaks_follow_the_timeline() {
        let mut audio = SessionAudio::default();
        let mut input = vec![0.0; 16_000];
        input[12_000] = 0.8;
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
        assert!(audio.is_empty() && !audio.truncated());
    }
}
