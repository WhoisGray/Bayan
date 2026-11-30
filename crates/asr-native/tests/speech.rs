//! Opt-in real-speech worker check. Audio is 16 kHz mono little-endian f32 PCM.
use asr_native::{Command, Event, Response, Word, Worker};
use std::{fs, path::PathBuf, time::Duration};

fn collect_commits(events: Vec<Event>, words: &mut Vec<Word>) {
    for event in events {
        if let Event::Commit(commit) = event {
            words.extend(commit);
        }
    }
}

#[test]
#[ignore = "requires local models and 16 kHz mono f32le speech fixture"]
fn recognizes_speech_through_streaming_worker() {
    let asr = PathBuf::from(std::env::var("TINYASR_TEST_ASR").expect("TINYASR_TEST_ASR"));
    let vad = PathBuf::from(std::env::var("TINYASR_TEST_VAD").expect("TINYASR_TEST_VAD"));
    let samples: Vec<f32> = if let Ok(path) = std::env::var("TINYASR_TEST_AUDIO") {
        let mut samples = Vec::new();
        sttban_file_audio::decode_auto(std::path::Path::new(&path), |_| (), |chunk| {
            samples.extend_from_slice(chunk);
            Ok(())
        }).expect("decode audio fixture");
        samples
    } else {
        let pcm = fs::read(std::env::var("TINYASR_TEST_PCM").expect("TINYASR_TEST_AUDIO or TINYASR_TEST_PCM")).unwrap();
        assert_eq!(pcm.len() % 4, 0);
        pcm.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect()
    };
    let language = std::env::var("TINYASR_TEST_LANGUAGE").unwrap_or_else(|_| "en".into());
    let worker = Worker::spawn(asr, vad, 2);
    let recv = || worker.responses.recv_timeout(Duration::from_secs(120)).expect("worker timed out");
    assert!(matches!(recv(), Response::Ready { .. }));
    worker.commands.send(Command::Start { language, beam: 1 }).unwrap();
    assert!(matches!(recv(), Response::Started));
    let mut words = Vec::new();
    for chunk in samples.chunks(8000) {
        worker.commands.send(Command::Push(chunk.to_vec())).unwrap();
        match recv() {
            Response::Events(events) => collect_commits(events, &mut words),
            other => panic!("unexpected response: {other:?}"),
        }
    }
    worker.commands.send(Command::Finish).unwrap();
    match recv() {
        Response::Finished(events) => collect_commits(events, &mut words),
        other => panic!("unexpected response: {other:?}"),
    }
    assert!(!words.is_empty(), "no final words recognized");
    let duration = samples.len() as f32 / 16000.0;
    for word in &words {
        assert!(word.start.is_finite() && word.end.is_finite());
        assert!(word.start >= 0.0 && word.start <= word.end && word.end <= duration + 0.1,
                "invalid timestamp for {word:?}, audio duration {duration}");
    }
    let transcript = words.iter().fold(String::new(), |mut s, word| {
        if !s.is_empty() && !word.join { s.push(' '); }
        s.push_str(&word.text);
        s
    });
    eprintln!("recognized: {transcript}");
    if let Ok(expected) = std::env::var("TINYASR_TEST_CONTAINS") {
        assert!(transcript.to_lowercase().contains(&expected.to_lowercase()),
                "expected {expected:?} in recognized transcript");
    }
    worker.commands.send(Command::Shutdown).unwrap();
    worker.thread.join().unwrap();
}

#[test]
#[ignore = "requires local models and 16 kHz mono f32le speech fixture"]
fn direct_upstream_speech_reference() {
    let asr = fs::read(std::env::var("TINYASR_TEST_ASR").unwrap()).unwrap();
    let vad = fs::read(std::env::var("TINYASR_TEST_VAD").unwrap()).unwrap();
    let pcm = fs::read(std::env::var("TINYASR_TEST_PCM").unwrap()).unwrap();
    assert_eq!(pcm.len() % 4, 0);
    let samples: Vec<f32> = pcm.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
    let mut model = tinyasr::Models::load(tinyasr::Files { asr: &asr, vad: &vad }).unwrap();
    model.set_threads(2);
    let lang = std::env::var("TINYASR_TEST_LANGUAGE").unwrap_or_else(|_| "fa".into());
    let mut session = tinyasr::Session::new(&model, &[&lang], tinyasr::Options { beam: 1, ..Default::default() });
    let mut words = Vec::new();
    for chunk in samples.chunks(8000) { collect_commits(session.push(chunk), &mut words); }
    collect_commits(session.finish(), &mut words);
    let transcript = words.iter().fold(String::new(), |mut s, word| {
        if !s.is_empty() && !word.join { s.push(' '); }
        s.push_str(&word.text);
        s
    });
    eprintln!("upstream recognized: {transcript}");
    assert!(!words.is_empty());
}
