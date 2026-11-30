//! Streaming file decoder. Output samples are mono, 16 kHz f32 PCM.
use std::fs::File;
use std::io::ErrorKind;
use std::path::Path;

pub mod ffmpeg;

use rubato::{
    Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction,
};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as AudioError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

pub const SAMPLE_RATE: u32 = 16_000;
const BLOCK: usize = 1024;

/// Which decoder produced the samples.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Backend {
    /// In-process Symphonia decoding and Rubato resampling.
    Native,
    /// An external ffmpeg process converting to 16 kHz mono PCM on a pipe.
    Ffmpeg,
}

#[derive(Clone, Debug)]
pub struct AudioInfo {
    /// Zero when the decoder did not report it (the ffmpeg path converts internally).
    pub source_rate: u32,
    /// Zero when the decoder did not report it (the ffmpeg path converts internally).
    pub source_channels: usize,
    pub output_samples: u64,
    pub backend: Backend,
}

/// Decodes with the native decoder and, when the format is not supported natively,
/// falls back to ffmpeg if it is installed. Conversion and recognition overlap because
/// samples are streamed to `on_samples` as they are produced; nothing is written to disk.
///
/// The fallback happens only when the native path failed before producing any sample
/// and the failure did not come from `on_samples` (for example, cancellation).
/// `on_backend` is called with `Native` first and with `Ffmpeg` if the fallback starts.
pub fn decode_auto(
    path: &Path,
    mut on_backend: impl FnMut(Backend),
    mut on_samples: impl FnMut(&[f32]) -> Result<(), String>,
) -> Result<AudioInfo, String> {
    let mut emitted = false;
    let mut callback_failed = false;
    on_backend(Backend::Native);
    let native = decode_file(path, |samples| {
        emitted = true;
        on_samples(samples).map_err(|e| {
            callback_failed = true;
            e
        })
    });
    let error = match native {
        Ok(info) => return Ok(info),
        Err(e) if emitted || callback_failed => return Err(e),
        Err(e) => e,
    };
    match ffmpeg::locate() {
        Some(program) => {
            on_backend(Backend::Ffmpeg);
            ffmpeg::decode(&program, path, on_samples)
                .map_err(|e| format!("{e} (native decoder: {error})"))
        }
        None => Err(format!(
            "{error}. This format may be opened if ffmpeg is installed."
        )),
    }
}

/// Decodes incrementally; returning an error from `on_samples` stops processing.
/// Decoded stream timing is relative to its first audible sample. Container timeline
/// edits and some codec priming metadata are not fully handled by all demuxers.
pub fn decode_file(
    path: &Path,
    mut on_samples: impl FnMut(&[f32]) -> Result<(), String>,
) -> Result<AudioInfo, String> {
    let file = File::open(path).map_err(|e| format!("Unable to open audio: {e}"))?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Audio input must be a regular file".into());
    }
    let stream = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|x| x.to_str()) {
        hint.with_extension(ext);
    }
    let format_opts = FormatOptions {
        enable_gapless: true,
        ..Default::default()
    };
    let probed = symphonia::default::get_probe()
        .format(&hint, stream, &format_opts, &MetadataOptions::default())
        .map_err(|e| format!("Unsupported audio container: {e}"))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        // Some containers (AAC in MP4, for example) report the sample rate and channel
        // layout only after the first packet is decoded, so require a codec, not a layout.
        .find(|track| track.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or("No supported audio track")?;
    let id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("Unsupported audio codec: {e}"))?;
    let mut converter: Option<Converter> = None;
    let mut channels = 0;
    let mut rate = 0;
    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(AudioError::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(format!("Audio read failed: {e}")),
        };
        if packet.track_id() != id {
            continue;
        }
        let audio = match decoder.decode(&packet) {
            Ok(audio) => audio,
            // A corrupt packet is skipped, as Symphonia recommends; the stream continues.
            Err(AudioError::DecodeError(_)) => continue,
            Err(e) => return Err(format!("Audio decode failed: {e}")),
        };
        let spec = *audio.spec();
        if audio.capacity() > 1_000_000 {
            return Err("Decoded audio packet is too large".into());
        }
        let current_channels = spec.channels.count();
        if current_channels == 0
            || current_channels > 32
            || spec.rate < 8_000
            || spec.rate > 192_000
        {
            return Err("Unsupported channel count or sample rate".into());
        }
        if converter.is_none() {
            channels = current_channels;
            rate = spec.rate;
            converter = Some(Converter::new(rate)?);
        } else if rate != spec.rate || channels != current_channels {
            return Err("Audio format changes within the file are not supported".into());
        }
        let mut samples = SampleBuffer::<f32>::new(audio.capacity() as u64, spec);
        samples.copy_interleaved_ref(audio);
        let mut mono = Vec::with_capacity(samples.samples().len() / channels);
        for frame in samples.samples().chunks_exact(channels) {
            let sum = frame
                .iter()
                .map(|s| if s.is_finite() { *s } else { 0.0 })
                .sum::<f32>();
            mono.push((sum / channels as f32).clamp(-1.0, 1.0));
        }
        converter.as_mut().unwrap().push(&mono, &mut on_samples)?;
    }
    let mut converter = converter.ok_or("Audio file contains no decodable samples")?;
    converter.finish(&mut on_samples)?;
    Ok(AudioInfo {
        source_rate: rate,
        source_channels: channels,
        output_samples: converter.emitted,
        backend: Backend::Native,
    })
}

struct Converter {
    input_rate: u32,
    resampler: Option<SincFixedIn<f32>>,
    pending: Vec<f32>,
    delay: usize,
    input_samples: u64,
    emitted: u64,
}
impl Converter {
    fn new(input_rate: u32) -> Result<Self, String> {
        let resampler = if input_rate == SAMPLE_RATE {
            None
        } else {
            let params = SincInterpolationParameters {
                sinc_len: 128,
                f_cutoff: 0.95,
                interpolation: SincInterpolationType::Cubic,
                oversampling_factor: 256,
                window: WindowFunction::Blackman2,
            };
            Some(
                SincFixedIn::<f32>::new(
                    SAMPLE_RATE as f64 / input_rate as f64,
                    1.0,
                    params,
                    BLOCK,
                    1,
                )
                .map_err(|e| format!("Resampler setup failed: {e}"))?,
            )
        };
        let delay = 0;
        Ok(Self {
            input_rate,
            resampler,
            pending: Vec::with_capacity(BLOCK * 2),
            delay,
            input_samples: 0,
            emitted: 0,
        })
    }
    fn push(
        &mut self,
        samples: &[f32],
        sink: &mut impl FnMut(&[f32]) -> Result<(), String>,
    ) -> Result<(), String> {
        self.input_samples += samples.len() as u64;
        if self.resampler.is_none() {
            for chunk in samples.chunks(BLOCK) {
                sink(chunk)?;
                self.emitted += chunk.len() as u64;
            }
            return Ok(());
        }
        self.pending.extend_from_slice(samples);
        while self.pending.len() >= BLOCK {
            let output = self
                .resampler
                .as_mut()
                .unwrap()
                .process(&[&self.pending[..BLOCK]], None)
                .map_err(|e| format!("Resampling failed: {e}"))?;
            self.pending.drain(..BLOCK);
            self.emit(&output[0], u64::MAX, sink)?;
        }
        Ok(())
    }
    fn emit(
        &mut self,
        samples: &[f32],
        limit: u64,
        sink: &mut impl FnMut(&[f32]) -> Result<(), String>,
    ) -> Result<(), String> {
        let skip = self.delay.min(samples.len());
        self.delay -= skip;
        let count = (samples.len() - skip).min(limit.saturating_sub(self.emitted) as usize);
        if count != 0 {
            let clean: Vec<f32> = samples[skip..skip + count]
                .iter()
                .map(|s| {
                    if s.is_finite() {
                        s.clamp(-1.0, 1.0)
                    } else {
                        0.0
                    }
                })
                .collect();
            sink(&clean)?;
            self.emitted += count as u64;
        }
        Ok(())
    }
    fn finish(
        &mut self,
        sink: &mut impl FnMut(&[f32]) -> Result<(), String>,
    ) -> Result<(), String> {
        if self.resampler.is_none() {
            return Ok(());
        }
        let expected = self.input_samples * SAMPLE_RATE as u64 / self.input_rate as u64;
        let pending = std::mem::take(&mut self.pending);
        if !pending.is_empty() {
            let out = self
                .resampler
                .as_mut()
                .unwrap()
                .process_partial(Some(&[&pending]), None)
                .map_err(|e| format!("Resampler flush failed: {e}"))?;
            self.emit(&out[0], expected, sink)?;
        }
        while self.emitted < expected {
            let out = self
                .resampler
                .as_mut()
                .unwrap()
                .process_partial::<&[f32]>(None, None)
                .map_err(|e| format!("Resampler flush failed: {e}"))?;
            if out[0].is_empty() {
                return Err("Resampler did not flush remaining samples".into());
            }
            self.emit(&out[0], expected, sink)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resampling_flushes_exact_length_and_preserves_position() {
        for rate in [44_100, 48_000] {
            let mut input = vec![0.; rate as usize];
            input[(rate / 2) as usize] = 0.8;
            let mut converter = Converter::new(rate).unwrap();
            let mut output = Vec::new();
            for chunk in input.chunks(317) {
                converter
                    .push(chunk, &mut |s| {
                        output.extend_from_slice(s);
                        Ok(())
                    })
                    .unwrap();
            }
            converter
                .finish(&mut |s| {
                    output.extend_from_slice(s);
                    Ok(())
                })
                .unwrap();
            assert_eq!(output.len(), 16_000);
            let peak = output
                .iter()
                .enumerate()
                .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
                .unwrap()
                .0;
            assert!((peak as isize - 8_000).abs() < 3, "rate={rate} peak={peak}");
        }
    }
    #[test]
    fn decodes_stereo_wav_to_mono_16khz() {
        use std::io::Write;
        let path = std::env::temp_dir().join(format!("sttban-audio-{}.wav", std::process::id()));
        let samples = 44_100_u32;
        let mut file = File::create(&path).unwrap();
        file.write_all(b"RIFF").unwrap();
        file.write_all(&(36 + samples * 4).to_le_bytes()).unwrap();
        file.write_all(b"WAVEfmt ").unwrap();
        file.write_all(&16_u32.to_le_bytes()).unwrap();
        file.write_all(&1_u16.to_le_bytes()).unwrap();
        file.write_all(&2_u16.to_le_bytes()).unwrap();
        file.write_all(&44_100_u32.to_le_bytes()).unwrap();
        file.write_all(&(44_100_u32 * 4).to_le_bytes()).unwrap();
        file.write_all(&4_u16.to_le_bytes()).unwrap();
        file.write_all(&16_u16.to_le_bytes()).unwrap();
        file.write_all(b"data").unwrap();
        file.write_all(&(samples * 4).to_le_bytes()).unwrap();
        for i in 0..samples {
            let v: i16 = if i == samples / 2 { 20_000 } else { 0 };
            file.write_all(&v.to_le_bytes()).unwrap();
            file.write_all(&v.to_le_bytes()).unwrap();
        }
        drop(file);
        let mut pcm = Vec::new();
        let info = decode_file(&path, |block| {
            pcm.extend_from_slice(block);
            Ok(())
        })
        .unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(
            (info.source_rate, info.source_channels, info.output_samples),
            (44_100, 2, 16_000)
        );
        assert_eq!(pcm.len(), 16_000);
        let peak = pcm
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
            .unwrap()
            .0;
        assert!((peak as isize - 8_000).abs() < 3);
    }
    #[test]
    fn cancellation_propagates() {
        let mut converter = Converter::new(16_000).unwrap();
        assert_eq!(
            converter
                .push(&[0.0; 64], &mut |_| Err("cancelled".into()))
                .unwrap_err(),
            "cancelled"
        );
    }
}
