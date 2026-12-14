//! Isolated, bounded worker around the upstream TinyASR streaming API.
//!
//! The caller must keep draining responses, and treat a full command queue as
//! backpressure rather than dropping audio. Audio is mono 16 kHz f32 PCM.

use flate2::read::MultiGzDecoder;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{BufRead, BufReader, Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::Instant;
mod denoise;
pub mod parallel;
pub use denoise::Denoiser;

pub use tinyasr::{Event, Models, Word};
use tinyasr::{Files, Options, Session};

// Does not compile until patches/tinyasr-blank-penalty.patch is applied to vendor/tinyasr; see README.md.
const _: f32 = tinyasr::FULL_BLANK_PENALTY;

const MAX_MODEL_BYTES: u64 = 1024 * 1024 * 1024;
const ASR_SHA256: &str = "026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411";
const VAD_SHA256: &str = "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13";
/// Maximum samples per push, just over one minute at 16 kHz.
pub const MAX_AUDIO_SAMPLES: usize = 1024 * 1024;
/// Recordings that can be recognized side by side, such as two channels.
pub const STREAMS: usize = 2;

#[derive(Debug)]
pub enum Command {
    /// Choose the stream, below `STREAMS`, that the next Start, Push and Finish apply to.
    /// Streams share one loaded model and are recognized in turn. Stream 0 is the default.
    Stream(usize),
    /// Begin a fresh stream. Language is `auto`, `en`, or `fa`.
    Start { language: String, beam: usize },
    /// Turn noise reduction on or off for the streams started after this. Answered with `Selected`.
    Denoise(bool),
    /// Samples are in the original stream timeline; partial frames are accepted.
    Push(Vec<f32>),
    /// Flush remaining samples and commit final words before closing the stream.
    Finish,
    /// Discard all active streams, and select stream 0, without generating a transcript.
    Cancel,
    Shutdown,
}

#[derive(Debug)]
pub enum Response {
    Ready { engine_version: u32, languages: Vec<String>, chunk_ms: u32, sample_rate: u32, threads: usize },
    Selected,
    Started,
    Events(Vec<Event>),
    Finished(Vec<Event>),
    Cancelled,
    Error(String),
}

/// Handle for a dedicated inference thread. Responses must be drained regularly.
pub struct Worker {
    pub commands: SyncSender<Command>,
    pub responses: Receiver<Response>,
    pub thread: JoinHandle<()>,
    /// The loaded models, set before Ready, so [`parallel::transcribe`] needs no second copy.
    pub models: Arc<OnceLock<Models>>,
}

impl Worker {
    /// Start loading models on the worker. The first response is Ready or Error.
    pub fn spawn(asr_path: PathBuf, vad_path: PathBuf, threads: usize) -> Self {
        Self::spawn_inner(asr_path, vad_path, threads, false)
    }

    /// Load the pinned upstream gzip artifacts after verifying their SHA-256 digests.
    pub fn spawn_pinned(asr_path: PathBuf, vad_path: PathBuf, threads: usize) -> Self {
        Self::spawn_inner(asr_path, vad_path, threads, true)
    }

    fn spawn_inner(asr_path: PathBuf, vad_path: PathBuf, threads: usize, pinned: bool) -> Self {
        let (commands, command_rx) = mpsc::sync_channel(8);
        let (response_tx, responses) = mpsc::sync_channel(8);
        let models = Arc::new(OnceLock::new());
        let loaded = models.clone();
        let thread = thread::spawn(move || {
            if let Err(e) = run(&asr_path, &vad_path, threads, pinned, &loaded, command_rx, &response_tx) {
                let _ = response_tx.send(Response::Error(e));
            }
        });
        Self { commands, responses, thread, models }
    }

    /// Queue a command without blocking the calling thread.
    pub fn try_send(&self, command: Command) -> Result<(), TrySendError<Command>> {
        self.commands.try_send(command)
    }
}

fn load_file(path: &Path, expected_sha256: Option<&str>) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| format!("cannot open model: {e}"))?;
    let metadata = file.metadata().map_err(|e| format!("cannot inspect model: {e}"))?;
    if !metadata.is_file() || metadata.len() > MAX_MODEL_BYTES {
        return Err("model must be a regular file no larger than 1 GiB".into());
    }
    let mut reader = BufReader::new(file);
    if let Some(expected) = expected_sha256 {
        let mut compressed = Vec::new();
        reader.take(MAX_MODEL_BYTES + 1).read_to_end(&mut compressed).map_err(|e| format!("cannot read model: {e}"))?;
        if compressed.len() as u64 > MAX_MODEL_BYTES { return Err("model exceeds 1 GiB".into()); }
        let actual = Sha256::digest(&compressed).iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        if actual != expected {
            return Err("model SHA-256 does not match pinned metadata".into());
        }
        let mut bytes = Vec::new();
        MultiGzDecoder::new(Cursor::new(compressed)).take(MAX_MODEL_BYTES + 1).read_to_end(&mut bytes)
            .map_err(|e| format!("cannot decompress model: {e}"))?;
        if bytes.len() as u64 > MAX_MODEL_BYTES { return Err("decompressed model exceeds 1 GiB".into()); }
        return Ok(bytes);
    }
    let gzip = reader.fill_buf().map_err(|e| format!("cannot read model: {e}"))?.starts_with(&[0x1f, 0x8b]);
    let input: Box<dyn Read> = if gzip { Box::new(MultiGzDecoder::new(reader)) } else { Box::new(reader) };
    let mut bytes = Vec::new();
    input.take(MAX_MODEL_BYTES + 1).read_to_end(&mut bytes).map_err(|e| format!("cannot read or decompress model: {e}"))?;
    if bytes.len() as u64 > MAX_MODEL_BYTES {
        return Err("decompressed model exceeds 1 GiB".into());
    }
    Ok(bytes)
}

fn valid_audio(samples: &[f32]) -> bool {
    samples.len() <= MAX_AUDIO_SAMPLES && samples.iter().all(|s| s.is_finite() && (-1.0..=1.0).contains(s))
}

fn load_models(asr_path: &Path, vad_path: &Path, pinned: bool) -> Result<Models, String> {
    let asr = load_file(asr_path, pinned.then_some(ASR_SHA256))?;
    let vad = load_file(vad_path, pinned.then_some(VAD_SHA256))?;
    Models::load(Files { asr: &asr, vad: &vad }).map_err(|e| format!("model load failed: {e}"))
}

fn languages(language: &str) -> Result<&'static [&'static str], String> {
    match language {
        "auto" => Ok(&["en", "fa"]),
        "en" => Ok(&["en"]),
        "fa" => Ok(&["fa"]),
        _ => Err("unsupported language".into()),
    }
}

fn run(asr_path: &Path, vad_path: &Path, threads: usize, pinned: bool, loaded: &OnceLock<Models>, commands: Receiver<Command>, responses: &SyncSender<Response>) -> Result<(), String> {
    let mut model = load_models(asr_path, vad_path, pinned)?;
    // Avoid an unbounded thread request from the host; upstream defaults to one.
    let threads = threads.clamp(1, 64);
    model.set_threads(threads);
    let model = loaded.get_or_init(|| model);
    responses.send(Response::Ready {
        engine_version: tinyasr::version(),
        languages: model.langs().iter().map(|s| (*s).to_owned()).collect(),
        chunk_ms: model.chunk_ms(), sample_rate: tinyasr::SAMPLE_RATE, threads,
    }).map_err(|_| "response receiver closed".to_owned())?;
    let mut sessions: [Option<(Session<'_>, Option<Denoiser>)>; STREAMS] = [None, None];
    let mut selected = 0;
    let mut denoise = false;
    while let Ok(command) = commands.recv() {
        let session = &mut sessions[selected];
        let response = match command {
            Command::Stream(stream) if stream < STREAMS => { selected = stream; Response::Selected }
            Command::Stream(_) => Response::Error("unknown stream".into()),
            Command::Denoise(enabled) => { denoise = enabled; Response::Selected }
            Command::Start { language, beam } => {
                let langs = match languages(&language) {
                    Ok(langs) => langs,
                    Err(error) => { responses.send(Response::Error(error)).map_err(|_| "response receiver closed".to_owned())?; continue; }
                };
                if session.is_some() { Response::Error("session already active".into()) }
                else if !(1..=16).contains(&beam) { Response::Error("beam must be between 1 and 16".into()) }
                else if !langs.iter().all(|lang| model.langs().iter().any(|available| available.eq_ignore_ascii_case(lang))) {
                    Response::Error("model does not provide requested languages".into())
                } else {
                    let origin = Instant::now();
                    let options = Options { beam, clock: Some(Box::new(move || origin.elapsed().as_secs_f64())), ..Default::default() };
                    *session = Some((Session::new(model, langs, options), denoise.then(Denoiser::default)));
                    Response::Started
                }
            }
            Command::Push(samples) => match session.as_mut() {
                None => Response::Error("no active session".into()),
                Some(_) if !valid_audio(&samples) => Response::Error("audio must contain at most 1048576 finite samples in [-1, 1]".into()),
                Some((s, None)) => Response::Events(s.push(&samples)),
                Some((s, Some(denoiser))) => Response::Events(s.push(&denoiser.process(&samples))),
            },
            Command::Finish => match session.take() {
                Some((mut s, denoiser)) => {
                    let mut events = denoiser.map(|denoiser| s.push(&denoiser.finish())).unwrap_or_default();
                    events.extend(s.finish());
                    Response::Finished(events)
                }
                None => Response::Error("no active session".into()),
            },
            Command::Cancel => { sessions = [None, None]; selected = 0; Response::Cancelled }
            Command::Shutdown => break,
        };
        responses.send(response).map_err(|_| "response receiver closed".to_owned())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};
    use std::io::Write;
    #[test]
    fn validates_audio_before_inference() {
        assert!(valid_audio(&[-1.0, 0.0, 1.0]));
        assert!(!valid_audio(&[f32::NAN]));
        assert!(!valid_audio(&[f32::INFINITY]));
        assert!(!valid_audio(&[1.01]));
        assert!(!valid_audio(&vec![0.0; MAX_AUDIO_SAMPLES + 1]));
    }
    #[test]
    fn missing_models_report_failure() {
        let worker = Worker::spawn(PathBuf::from("nonexistent.tzf"), PathBuf::from("nonexistent.onnx"), 1);
        assert!(matches!(worker.responses.recv().unwrap(), Response::Error(_)));
        worker.thread.join().unwrap();
    }
    #[test]
    fn accepts_raw_and_gzip_model_bytes_and_rejects_corrupt_gzip() {
        let path = std::env::temp_dir().join(format!("tinyasr-worker-model-{}", std::process::id()));
        let original = b"example model bytes";
        std::fs::write(&path, original).unwrap();
        assert_eq!(load_file(&path, None).unwrap(), original);

        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(original).unwrap();
        let compressed = encoder.finish().unwrap();
        std::fs::write(&path, &compressed).unwrap();
        assert_eq!(load_file(&path, None).unwrap(), original);
        let digest = Sha256::digest(&compressed).iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        assert_eq!(load_file(&path, Some(&digest)).unwrap(), original);
        assert!(load_file(&path, Some(ASR_SHA256)).is_err());
        std::fs::write(&path, &compressed[..compressed.len() - 4]).unwrap();
        assert!(load_file(&path, None).is_err());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    #[ignore = "requires local uncompressed en-fa and Silero models"]
    fn silence_stream_flushes() {
        let asr = PathBuf::from(std::env::var("TINYASR_TEST_ASR").expect("TINYASR_TEST_ASR"));
        let vad = PathBuf::from(std::env::var("TINYASR_TEST_VAD").expect("TINYASR_TEST_VAD"));
        let worker = Worker::spawn(asr, vad, 1);
        assert!(matches!(worker.responses.recv().unwrap(), Response::Ready { .. }));
        worker.commands.send(Command::Start { language: "auto".into(), beam: 1 }).unwrap();
        assert!(matches!(worker.responses.recv().unwrap(), Response::Started));
        worker.commands.send(Command::Push(vec![0.0; 16000])).unwrap();
        assert!(matches!(worker.responses.recv().unwrap(), Response::Events(_)));
        worker.commands.send(Command::Finish).unwrap();
        assert!(matches!(worker.responses.recv().unwrap(), Response::Finished(_)));
        worker.commands.send(Command::Shutdown).unwrap();
        worker.thread.join().unwrap();
    }

    #[test]
    #[ignore = "requires local uncompressed en-fa and Silero models"]
    fn streams_are_independent_and_cancelled_together() {
        let asr = PathBuf::from(std::env::var("TINYASR_TEST_ASR").expect("TINYASR_TEST_ASR"));
        let vad = PathBuf::from(std::env::var("TINYASR_TEST_VAD").expect("TINYASR_TEST_VAD"));
        let worker = Worker::spawn(asr, vad, 1);
        let ask = |command| { worker.commands.send(command).unwrap(); worker.responses.recv().unwrap() };
        assert!(matches!(worker.responses.recv().unwrap(), Response::Ready { .. }));
        let start = || Command::Start { language: "auto".into(), beam: 1 };
        assert!(matches!(ask(start()), Response::Started));
        assert!(matches!(ask(Command::Stream(STREAMS)), Response::Error(_)));
        assert!(matches!(ask(Command::Stream(1)), Response::Selected));
        assert!(matches!(ask(Command::Push(vec![0.; 160])), Response::Error(_)));
        assert!(matches!(ask(start()), Response::Started));
        assert!(matches!(ask(Command::Finish), Response::Finished(_)));
        assert!(matches!(ask(Command::Stream(0)), Response::Selected));
        assert!(matches!(ask(Command::Push(vec![0.; 160])), Response::Events(_)));
        assert!(matches!(ask(Command::Stream(1)), Response::Selected));
        assert!(matches!(ask(Command::Cancel), Response::Cancelled));
        assert!(matches!(ask(Command::Push(vec![0.; 160])), Response::Error(_)));
        assert!(matches!(ask(start()), Response::Started));
        worker.commands.send(Command::Shutdown).unwrap();
        worker.thread.join().unwrap();
    }

    #[test]
    #[ignore = "requires pinned compressed model files"]
    fn pinned_models_load() {
        let asr = PathBuf::from(std::env::var("TINYASR_TEST_ASR").expect("TINYASR_TEST_ASR"));
        let vad = PathBuf::from(std::env::var("TINYASR_TEST_VAD").expect("TINYASR_TEST_VAD"));
        let worker = Worker::spawn_pinned(asr, vad, 1);
        assert!(matches!(worker.responses.recv().unwrap(), Response::Ready { .. }));
        worker.commands.send(Command::Shutdown).unwrap();
        worker.thread.join().unwrap();
    }

}
