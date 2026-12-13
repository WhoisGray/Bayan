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
    on_backend: impl FnMut(Backend),
    mut on_samples: impl FnMut(&[f32]) -> Result<(), String>,
) -> Result<AudioInfo, String> {
    decode_with_fallback::<1>(path, on_backend, |[samples]| on_samples(samples))
}

/// Like `decode_auto`, but keeps the two channels of a stereo file apart. Both blocks passed
/// to `on_samples` cover the same time. Files with another number of channels are refused,
/// except that ffmpeg, which is used only for formats not read natively, converts them.
pub fn decode_split(
    path: &Path,
    on_backend: impl FnMut(Backend),
    mut on_samples: impl FnMut(&[f32], &[f32]) -> Result<(), String>,
) -> Result<AudioInfo, String> {
    decode_with_fallback::<2>(path, on_backend, |[left, right]| on_samples(left, right))
}

const WINDOW: usize = SAMPLE_RATE as usize / 2;
/// One minute of sound is enough to tell whether the channels differ.
const COMPARED_WINDOWS: usize = 120;

/// Whether a file has two channels that carry different sound, so that each can be one person.
/// False for mono files and for stereo files whose channels are copies at any volume.
pub fn separate_channels(path: &Path, keep_going: impl Fn() -> bool) -> Result<bool, String> {
    let (mut heard, mut different, mut count) = (0, 0, 0);
    let (mut left_energy, mut right_energy, mut product) = (0_f64, 0_f64, 0_f64);
    let mut enough = false;
    let result = decode_split(
        path,
        |_| {},
        |left, right| {
            if !keep_going() {
                return Err("Transcription cancelled".into());
            }
            for (&l, &r) in left.iter().zip(right) {
                let (l, r) = (l as f64, r as f64);
                left_energy += l * l;
                right_energy += r * r;
                product += l * r;
                count += 1;
                if count == WINDOW {
                    // Quieter than about -46 dB in both channels is silence.
                    if left_energy.max(right_energy) > WINDOW as f64 * 0.005 * 0.005 {
                        heard += 1;
                        // Squared correlation: 1 for copies, near 0 for different voices or one silent side.
                        if product * product <= 0.5 * left_energy * right_energy {
                            different += 1;
                        }
                    }
                    (left_energy, right_energy, product, count) = (0., 0., 0., 0);
                }
            }
            enough = heard >= COMPARED_WINDOWS;
            if enough { Err("compared".into()) } else { Ok(()) }
        },
    );
    match result {
        Err(error) if !enough && error != NOT_STEREO => Err(error),
        Err(error) if error == NOT_STEREO => Ok(false),
        _ => Ok(different * 5 > heard),
    }
}

const NOT_STEREO: &str = "The file does not have two channels";

fn decode_with_fallback<const N: usize>(
    path: &Path,
    mut on_backend: impl FnMut(Backend),
    mut on_samples: impl FnMut([&[f32]; N]) -> Result<(), String>,
) -> Result<AudioInfo, String> {
    let mut emitted = false;
    let mut callback_failed = false;
    on_backend(Backend::Native);
    let native = decode_native(path, |samples| {
        emitted = true;
        on_samples(samples).map_err(|e| {
            callback_failed = true;
            e
        })
    });
    let error = match native {
        Ok(info) => return Ok(info),
        Err(e) if emitted || callback_failed || e == NOT_STEREO => return Err(e),
        Err(e) => e,
    };
    match ffmpeg::locate() {
        Some(program) => {
            on_backend(Backend::Ffmpeg);
            ffmpeg::decode_channels(&program, path, on_samples)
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
    decode_native::<1>(path, |[samples]| on_samples(samples))
}

/// `N` is 1 for a mono mix or 2 for separate stereo channels.
fn decode_native<const N: usize>(
    path: &Path,
    mut on_samples: impl FnMut([&[f32]; N]) -> Result<(), String>,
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
    let mut converters: Option<[Converter; N]> = None;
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
        if converters.is_none() {
            channels = current_channels;
            rate = spec.rate;
            if N > 1 && channels != N {
                return Err(NOT_STEREO.into());
            }
            let mut made = Vec::with_capacity(N);
            for _ in 0..N {
                made.push(Converter::new(rate)?);
            }
            converters = made.try_into().ok();
        } else if rate != spec.rate || channels != current_channels {
            return Err("Audio format changes within the file are not supported".into());
        }
        let mut samples = SampleBuffer::<f32>::new(audio.capacity() as u64, spec);
        samples.copy_interleaved_ref(audio);
        let converters = converters.as_mut().ok_or("Resampler setup failed")?;
        let mut blocks: [Vec<f32>; N] = std::array::from_fn(|_| Vec::new());
        // Mixes all channels when N is 1; otherwise each output takes one channel.
        let width = channels / N;
        for (i, (converter, block)) in converters.iter_mut().zip(&mut blocks).enumerate() {
            let input: Vec<f32> = samples
                .samples()
                .chunks_exact(channels)
                .map(|frame| {
                    let sum = frame[i * width..(i + 1) * width]
                        .iter()
                        .map(|s| if s.is_finite() { *s } else { 0.0 })
                        .sum::<f32>();
                    (sum / width as f32).clamp(-1.0, 1.0)
                })
                .collect();
            converter.push(&input, &mut collect(block))?;
        }
        send(&blocks, &mut on_samples)?;
    }
    let mut converters = converters.ok_or("Audio file contains no decodable samples")?;
    let mut blocks: [Vec<f32>; N] = std::array::from_fn(|_| Vec::new());
    for (converter, block) in converters.iter_mut().zip(&mut blocks) {
        converter.finish(&mut collect(block))?;
    }
    send(&blocks, &mut on_samples)?;
    Ok(AudioInfo {
        source_rate: rate,
        source_channels: channels,
        output_samples: converters[0].emitted,
        backend: Backend::Native,
    })
}

fn collect(block: &mut Vec<f32>) -> impl FnMut(&[f32]) -> Result<(), String> + '_ {
    |samples| {
        block.extend_from_slice(samples);
        Ok(())
    }
}
/// Passes on converted samples in small blocks. All channels have the same length.
fn send<const N: usize>(
    blocks: &[Vec<f32>; N],
    on_samples: &mut impl FnMut([&[f32]; N]) -> Result<(), String>,
) -> Result<(), String> {
    let len = blocks[0].len();
    for start in (0..len).step_by(BLOCK) {
        let end = (start + BLOCK).min(len);
        on_samples(std::array::from_fn(|i| &blocks[i][start..end]))?;
    }
    Ok(())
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
    /// A 16-bit stereo WAV from one function per channel of time in seconds.
    fn stereo(name: &str, rate: u32, seconds: u32, channels: &[&dyn Fn(f64) -> f64]) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("sttban-{name}-{}.wav", std::process::id()));
        let count = channels.len() as u32;
        let size = rate * seconds * count * 2;
        let mut bytes = Vec::new();
        bytes.extend(b"RIFF");
        bytes.extend((36 + size).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16_u32.to_le_bytes());
        bytes.extend(1_u16.to_le_bytes());
        bytes.extend((count as u16).to_le_bytes());
        bytes.extend(rate.to_le_bytes());
        bytes.extend((rate * count * 2).to_le_bytes());
        bytes.extend((count as u16 * 2).to_le_bytes());
        bytes.extend(16_u16.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend(size.to_le_bytes());
        for i in 0..rate * seconds {
            for channel in channels {
                bytes.extend(((channel(i as f64 / rate as f64) * 32_767.) as i16).to_le_bytes());
            }
        }
        std::fs::write(&path, bytes).unwrap();
        path
    }
    fn tone(hertz: f64, level: f64) -> impl Fn(f64) -> f64 {
        move |t| (t * hertz * std::f64::consts::TAU).sin() * level
    }
    #[test]
    fn split_keeps_each_channel_apart_and_aligned() {
        for rate in [16_000, 44_100] {
            let pulse = |at: f64| move |t: f64| if (t - at).abs() < 0.5 / rate as f64 { 0.8 } else { 0. };
            let path = stereo(&format!("split-{rate}"), rate, 1, &[&pulse(0.25), &pulse(0.75)]);
            let mut channels = [Vec::new(), Vec::new()];
            let info = decode_split(&path, |_| {}, |left, right| {
                assert_eq!(left.len(), right.len());
                channels[0].extend_from_slice(left);
                channels[1].extend_from_slice(right);
                Ok(())
            })
            .unwrap();
            std::fs::remove_file(path).unwrap();
            assert_eq!((info.source_channels, info.output_samples), (2, 16_000));
            for (channel, expected) in channels.iter().zip([4_000_isize, 12_000]) {
                let peak = (0..channel.len()).max_by(|a, b| channel[*a].abs().total_cmp(&channel[*b].abs())).unwrap();
                assert!((peak as isize - expected).abs() < 3, "rate={rate} peak={peak}");
                assert_eq!(channel.len(), 16_000);
            }
        }
    }
    #[test]
    fn recognizes_files_with_a_person_on_each_channel() {
        let turns = |first: bool| move |t: f64| if ((t as u32 / 2) % 2 == 0) == first { tone(220., 0.3)(t) } else { 0. };
        let check = |name: &str, channels: &[&dyn Fn(f64) -> f64]| {
            let path = stereo(name, 16_000, 8, channels);
            let result = separate_channels(&path, || true);
            assert!(separate_channels(&path, || false).is_err() || channels.len() == 1);
            std::fs::remove_file(path).unwrap();
            result.unwrap()
        };
        assert!(check("turns", &[&turns(true), &turns(false)]));
        assert!(check("one-sided", &[&tone(220., 0.3), &|_| 0.]));
        assert!(check("at-once", &[&tone(220., 0.3), &tone(330., 0.3)]));
        assert!(!check("copies", &[&tone(220., 0.3), &tone(220., 0.3)]));
        assert!(!check("quieter-copy", &[&tone(220., 0.4), &tone(220., 0.1)]));
        assert!(!check("silence", &[&|_| 0., &|_| 0.]));
        assert!(!check("mono", &[&tone(220., 0.3)]));
        assert!(separate_channels(Path::new("nonexistent.wav"), || true).is_err());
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
