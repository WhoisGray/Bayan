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

/// Without patches/tinyasr-blank-penalty.patch the final pass commits only "Yes, please." for some of these.
#[cfg(target_os = "macos")]
#[test]
#[ignore = "requires local models and the macOS voice Daniel"]
fn keeps_the_sentence_after_a_short_opener() {
    let path = std::env::temp_dir().join(format!("bayan-opener-{}.wav", std::process::id()));
    let said = std::process::Command::new("say")
        .args(["-v", "Daniel", "--data-format=LEI16@16000", "-o"])
        .arg(&path)
        .arg("Yes, please. I have read the report and I have three questions about the numbers.")
        .status().unwrap();
    assert!(said.success());
    let mut speech = Vec::new();
    sttban_file_audio::decode_auto(&path, |_| (), |chunk| { speech.extend_from_slice(chunk); Ok(()) }).unwrap();
    fs::remove_file(&path).unwrap();

    let worker = Worker::spawn(std::env::var("TINYASR_TEST_ASR").unwrap().into(), std::env::var("TINYASR_TEST_VAD").unwrap().into(), 2);
    let recv = || worker.responses.recv_timeout(Duration::from_secs(120)).expect("worker timed out");
    assert!(matches!(recv(), Response::Ready { .. }));
    for lead in [4800, 8000, 11680, 17600] {
        worker.commands.send(Command::Start { language: "en".into(), beam: 1 }).unwrap();
        assert!(matches!(recv(), Response::Started));
        let samples = [vec![0.0; lead], speech.clone(), vec![0.0; 40000]].concat();
        let mut words = Vec::new();
        for chunk in samples.chunks(1600) {
            worker.commands.send(Command::Push(chunk.to_vec())).unwrap();
            let Response::Events(events) = recv() else { panic!("expected events") };
            collect_commits(events, &mut words);
        }
        worker.commands.send(Command::Finish).unwrap();
        let Response::Finished(events) = recv() else { panic!("expected the end") };
        collect_commits(events, &mut words);
        let text: Vec<_> = words.iter().map(|word| word.text.to_lowercase()).collect();
        eprintln!("{lead}: {}", text.join(" "));
        assert!(text.len() >= 14 && text.last().unwrap().contains("numbers"), "lead {lead}: {text:?}");
    }
    worker.commands.send(Command::Shutdown).unwrap();
    worker.thread.join().unwrap();
}

/// Prints the text with and without noise reduction at three noise levels; it is a measurement,
/// so it only asserts what must always hold: clean speech survives and the word times do not move.
#[test]
#[ignore = "requires local models and the macOS voice Daniel"]
fn noise_reduction_keeps_clean_speech_and_word_times() {
    const SAID: &str = "The meeting starts at nine tomorrow morning. Please bring the printed report and the budget numbers for the second quarter.";
    let path = std::env::temp_dir().join(format!("bayan-noise-{}.wav", std::process::id()));
    let said = std::process::Command::new("say").args(["-v", "Daniel", "--data-format=LEI16@16000", "-o"]).arg(&path).arg(SAID).status().unwrap();
    assert!(said.success());
    let mut speech = vec![0.0; 8000];
    sttban_file_audio::decode_auto(&path, |_| (), |chunk| { speech.extend_from_slice(chunk); Ok(()) }).unwrap();
    fs::remove_file(&path).unwrap();
    speech.extend(vec![0.0; 40000]);
    let expected: Vec<String> = SAID.split_whitespace().map(|word| word.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()).collect();

    let worker = Worker::spawn(std::env::var("TINYASR_TEST_ASR").unwrap().into(), std::env::var("TINYASR_TEST_VAD").unwrap().into(), 2);
    let recv = || worker.responses.recv_timeout(Duration::from_secs(120)).expect("worker timed out");
    assert!(matches!(recv(), Response::Ready { .. }));
    let transcribe = |samples: &[f32], denoise: bool| {
        worker.commands.send(Command::Denoise(denoise)).unwrap();
        assert!(matches!(recv(), Response::Selected));
        worker.commands.send(Command::Start { language: "en".into(), beam: 1 }).unwrap();
        assert!(matches!(recv(), Response::Started));
        let mut words = Vec::new();
        for chunk in samples.chunks(1600) {
            worker.commands.send(Command::Push(chunk.to_vec())).unwrap();
            let Response::Events(events) = recv() else { panic!("expected events") };
            collect_commits(events, &mut words);
        }
        worker.commands.send(Command::Finish).unwrap();
        let Response::Finished(events) = recv() else { panic!("expected the end") };
        collect_commits(events, &mut words);
        words
    };
    let right = |words: &[Word]| {
        let heard: Vec<String> = words.iter().map(|word| word.text.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()).collect();
        expected.iter().filter(|word| heard.contains(word)).count()
    };
    let mut seed = 0x2545_f491_u32;
    let mut noise = || { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; seed as f32 / u32::MAX as f32 * 2.0 - 1.0 };
    for level in [0.0, 0.02, 0.06, 0.15] {
        let noisy: Vec<f32> = speech.iter().map(|s| (s + noise() * level).clamp(-1.0, 1.0)).collect();
        let (plain, cleaned) = (transcribe(&noisy, false), transcribe(&noisy, true));
        let text = |words: &[Word]| words.iter().map(|word| word.text.as_str()).collect::<Vec<_>>().join(" ");
        eprintln!("noise {level}: off {}/{} | on {}/{}\n  off: {}\n  on:  {}", right(&plain), expected.len(), right(&cleaned), expected.len(), text(&plain), text(&cleaned));
        if level == 0.0 {
            assert!(right(&cleaned) + 2 >= right(&plain), "clean speech got worse");
            let (first, last) = (plain.first().unwrap(), plain.last().unwrap());
            assert!((cleaned.first().unwrap().start - first.start).abs() < 0.2 && (cleaned.last().unwrap().end - last.end).abs() < 0.2, "word times moved");
        }
    }
    worker.commands.send(Command::Shutdown).unwrap();
    worker.thread.join().unwrap();
}
