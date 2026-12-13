//! Opt-in: needs macOS voices and the model files.
//! DIARIZATION_TEST_MODELS=/folder cargo test --release -- --ignored --nocapture
#![cfg(target_os = "macos")]
use diarization::{Diarizer, Polyvoice, SAMPLE_RATE};
use std::{path::PathBuf, process::Command, time::Instant};

const LINES: [(usize, &str); 6] = [
    (0, "Good morning. Thank you for joining the call today. Shall we begin with the budget?"),
    (1, "Yes, please. I have read the report and I have three questions about the numbers."),
    (0, "Go ahead. I will write them down and answer as many as I can right now."),
    (1, "First of all, why did the cost of the new office grow so much since last spring?"),
    (0, "The rent went up, and we also had to replace the whole heating system in March."),
    (1, "I see. That explains it. Then let us move on to the hiring plan for next year."),
];

/// One voice reading one line, as mono 16 kHz samples.
fn say(voice: &str, text: &str) -> Vec<f32> {
    let path = std::env::temp_dir().join(format!("bayan-say-{}.wav", std::process::id()));
    assert!(Command::new("say").args(["-v", voice, "--data-format=LEI16@16000", "-o"]).arg(&path).arg(text).status().unwrap().success());
    let bytes = std::fs::read(&path).unwrap();
    std::fs::remove_file(&path).unwrap();
    let data = bytes.windows(4).position(|window| window == b"data").unwrap() + 8;
    bytes[data..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.).collect()
}

#[test]
#[ignore = "requires the pinned model files"]
fn separates_two_voices() {
    let folder = PathBuf::from(std::env::var("DIARIZATION_TEST_MODELS").expect("DIARIZATION_TEST_MODELS"));
    let diarizer = Polyvoice::load(&folder).unwrap();
    for voices in [["Samantha", "Daniel"], ["Daniel", "Samantha"]] {
        let (mut samples, mut truth) = (Vec::new(), Vec::new());
        for (speaker, text) in LINES {
            samples.extend(vec![0.; SAMPLE_RATE as usize * 4 / 10]);
            let start = samples.len();
            samples.extend(say(voices[speaker], text));
            truth.push((start, samples.len(), speaker));
        }
        let began = Instant::now();
        let turns = diarizer.diarize(&samples).unwrap();
        println!("{:.1} s of audio in {:?}: {turns:.2?}", samples.len() as f64 / SAMPLE_RATE as f64, began.elapsed());
        assert_eq!(turns.iter().map(|turn| turn.speaker).max(), Some(1));
        // The middle of every line belongs to the person who reads it.
        for (start, end, speaker) in truth {
            let middle = (start + end) as f64 / 2. / SAMPLE_RATE as f64;
            let heard: Vec<_> = turns.iter().filter(|turn| turn.start <= middle && middle < turn.end).map(|turn| turn.speaker).collect();
            assert_eq!(heard, [speaker], "at {middle:.2} s");
        }
    }
    if let Ok(minutes) = std::env::var("DIARIZATION_TEST_MINUTES") {
        let line: Vec<f32> = (0..2).flat_map(|i| say(["Samantha", "Daniel"][i], LINES[i].1)).collect();
        let long: Vec<f32> = line.iter().copied().cycle().take(minutes.parse::<usize>().unwrap() * 60 * SAMPLE_RATE as usize).collect();
        let began = Instant::now();
        let turns = diarizer.diarize(&long).unwrap();
        println!("{minutes} minutes in {:?}: {} turns, {:?} speakers", began.elapsed(), turns.len(), turns.iter().map(|turn| turn.speaker + 1).max());
    }
    assert!(diarizer.diarize(&vec![0.; SAMPLE_RATE as usize * 5]).unwrap().is_empty());
    assert!(diarizer.diarize(&[]).unwrap().is_empty());
    assert!(diarizer.diarize(&[f32::NAN]).is_err());
}
