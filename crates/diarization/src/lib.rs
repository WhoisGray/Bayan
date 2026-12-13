//! Finds who speaks when in mono 16 kHz audio. Runs on this device; never uses the network.
use polyvoice::{
    clusterer::AhcClusterer,
    embedder::ResNet34Native,
    pipeline_v2::{Pipeline, PipelineConfig},
    segmentation::PowersetNative,
    types::{Profile, SampleRate},
};
use sha2::{Digest, Sha256};
use std::{fs::File, io::Read, path::Path};

pub const SAMPLE_RATE: u32 = 16_000;
/// Two hours, the same limit as the audio the application keeps for playback.
pub const MAX_SAMPLES: usize = SAMPLE_RATE as usize * 60 * 60 * 2;
const MAX_SPEAKERS: usize = 20;
/// Cosine similarity above which two pieces of speech count as the same person (polyvoice's default).
const SAME_SPEAKER: f32 = 0.45;

/// Speech of one person, in seconds. Speakers are numbered from 0 in order of appearance.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Turn {
    pub start: f64,
    pub end: f64,
    pub speaker: usize,
}

pub trait Diarizer {
    fn diarize(&self, samples: &[f32]) -> Result<Vec<Turn>, String>;
}

/// A model file that is downloaded only after the user agrees.
pub struct Model {
    pub name: &'static str,
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

/// Finds speech and speaker changes (pyannote segmentation 3.0), then compares voices (WeSpeaker ResNet34).
pub const MODELS: [Model; 2] = [
    Model {
        name: "powerset_int8.onnx",
        url: "https://github.com/ekhodzitsky/polyvoice/releases/download/models-int8-v2/powerset_int8.onnx",
        size: 1_649_256,
        sha256: "175896d26f639933cd86906d2dd3e6796eddb23c1f719925a3949052da76183b",
    },
    Model {
        name: "resnet34_int8.onnx",
        url: "https://github.com/ekhodzitsky/polyvoice/releases/download/models-int8-v2/resnet34_int8.onnx",
        size: 6_765_058,
        sha256: "24b58559fefb2af624a5d371c43ebae891a9a8ca363b2f9e7c31fd8e440a36b3",
    },
];

impl Model {
    pub fn matches(&self, bytes: &[u8]) -> bool {
        let digest: String = Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect();
        bytes.len() as u64 == self.size && digest == self.sha256
    }
    /// Whether the folder holds exactly the pinned file.
    pub fn present(&self, folder: &Path) -> bool {
        let mut bytes = Vec::new();
        File::open(folder.join(self.name)).and_then(|file| file.take(self.size + 1).read_to_end(&mut bytes)).is_ok() && self.matches(&bytes)
    }
}

pub struct Polyvoice(Pipeline);

impl Polyvoice {
    /// Loads both models from `folder`, refusing files that differ from the pinned ones.
    pub fn load(folder: &Path) -> Result<Self, String> {
        if let Some(model) = MODELS.iter().find(|model| !model.present(folder)) {
            return Err(format!("{} is missing or does not match its pinned SHA-256", model.name));
        }
        let mut config = PipelineConfig::default();
        config.profile = Profile::Custom;
        config.max_audio_samples = MAX_SAMPLES;
        let pipeline = Pipeline::builder()
            .config(config)
            .with_segmenter(Box::new(PowersetNative::from_onnx_path(folder.join(MODELS[0].name)).map_err(|e| e.to_string())?))
            .with_embedder(Box::new(ResNet34Native::from_onnx_path(folder.join(MODELS[1].name)).map_err(|e| e.to_string())?))
            .with_clusterer(Box::new(AhcClusterer::with_threshold(MAX_SPEAKERS, SAME_SPEAKER)))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self(pipeline))
    }
}

impl Diarizer for Polyvoice {
    fn diarize(&self, samples: &[f32]) -> Result<Vec<Turn>, String> {
        if samples.len() > MAX_SAMPLES || !samples.iter().all(|sample| sample.is_finite()) {
            return Err("audio must be at most two hours of finite samples".into());
        }
        // Too short to hold a word, and rejected by the model.
        if samples.len() < SAMPLE_RATE as usize / 4 {
            return Ok(Vec::new());
        }
        let rate = SampleRate::new(SAMPLE_RATE).ok_or("unsupported sample rate")?;
        let result = self.0.run(samples, rate).map_err(|e| e.to_string())?;
        let mut order = Vec::new();
        Ok(result.turns.iter().map(|turn| {
            let speaker = order.iter().position(|id| *id == turn.speaker).unwrap_or_else(|| { order.push(turn.speaker); order.len() - 1 });
            Turn { start: turn.time.start, end: turn.time.end, speaker }
        }).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn models_are_accepted_only_when_every_byte_matches() {
        let model = Model { name: "m", url: "", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" };
        assert!(model.matches(b"abc"));
        for bytes in [&b"abd"[..], b"ab", b"abcd", b""] { assert!(!model.matches(bytes)); }
        assert!(MODELS.iter().all(|model| model.url.starts_with("https://") && model.sha256.len() == 64));
    }

    #[test]
    fn missing_models_are_reported() {
        assert!(Polyvoice::load(Path::new("nonexistent")).err().unwrap().contains("powerset_int8.onnx"));
    }
}
