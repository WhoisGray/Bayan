//! Opt-in: a phone-call recording with one macOS voice per channel, made while the test runs.
//! TINYASR_TEST_ASR and TINYASR_TEST_VAD name the models, as in speech.rs.
#![cfg(target_os = "macos")]
use asr_native::{Command, Event, Response, Worker};
use std::{path::PathBuf, process, time::Instant};

const RATE: usize = 16_000;
/// Channel, start in seconds and text. The second and third lines are spoken at the same time.
const LINES: [(usize, f64, &str); 4] = [
    (0, 0.5, "Good morning, shall we begin with the budget?"),
    (1, 4.5, "Yes, I have three questions about the report."),
    (0, 5.5, "Please go ahead with the first question."),
    (1, 10.0, "Why did the rent of the new office go up?"),
];

fn say(voice: &str, text: &str) -> Vec<i16> {
    let path = std::env::temp_dir().join(format!("bayan-call-{}.wav", process::id()));
    assert!(process::Command::new("say").args(["-v", voice, "--data-format=LEI16@16000", "-o"]).arg(&path).arg(text).status().unwrap().success());
    let bytes = std::fs::read(&path).unwrap();
    std::fs::remove_file(&path).unwrap();
    let data = bytes.windows(4).position(|window| window == b"data").unwrap() + 8;
    bytes[data..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect()
}

fn recording() -> PathBuf {
    let mut frames = vec![[0_i16; 2]; RATE * 15];
    for (channel, start, text) in LINES {
        for (i, sample) in say(["Samantha", "Daniel"][channel], text).into_iter().enumerate() {
            frames[(start * RATE as f64) as usize + i][channel] = sample;
        }
    }
    let size = (frames.len() * 4) as u32;
    let mut bytes = b"RIFF".to_vec();
    bytes.extend((36 + size).to_le_bytes());
    bytes.extend(b"WAVEfmt \x10\0\0\0\x01\0\x02\0");
    bytes.extend((RATE as u32).to_le_bytes());
    bytes.extend((RATE as u32 * 4).to_le_bytes());
    bytes.extend(b"\x04\0\x10\0data");
    bytes.extend(size.to_le_bytes());
    bytes.extend(frames.iter().flatten().flat_map(|sample| sample.to_le_bytes()));
    let path = std::env::temp_dir().join(format!("bayan-call-stereo-{}.wav", process::id()));
    std::fs::write(&path, bytes).unwrap();
    path
}

#[test]
#[ignore = "requires local models"]
fn each_channel_of_a_call_is_recognized_as_one_person() {
    let model = |name| PathBuf::from(std::env::var(name).expect(name));
    let path = recording();
    assert!(sttban_file_audio::separate_channels(&path, || true).unwrap());
    let worker = Worker::spawn(model("TINYASR_TEST_ASR"), model("TINYASR_TEST_VAD"), 4);
    let ask = |command| {
        worker.commands.send(command).unwrap();
        match worker.responses.recv().unwrap() { Response::Error(e) => panic!("{e}"), response => response }
    };
    assert!(matches!(worker.responses.recv().unwrap(), Response::Ready { .. }));
    for stream in [0, 1] {
        ask(Command::Stream(stream));
        ask(Command::Start { language: "en".into(), beam: 1 });
    }
    let mut heard = [Vec::new(), Vec::new()];
    let mut keep = |stream: usize, events: Vec<Event>| for event in events {
        if let Event::Commit(words) = event { heard[stream].extend(words); }
    };
    let began = Instant::now();
    sttban_file_audio::decode_split(&path, |_| {}, |left, right| {
        for (stream, samples) in [left, right].into_iter().enumerate() {
            ask(Command::Stream(stream));
            if let Response::Events(events) = ask(Command::Push(samples.to_vec())) { keep(stream, events); }
        }
        Ok(())
    }).unwrap();
    for stream in [0, 1] {
        ask(Command::Stream(stream));
        if let Response::Finished(events) = ask(Command::Finish) { keep(stream, events); }
    }
    std::fs::remove_file(path).unwrap();
    println!("15 s of two channels in {:?}", began.elapsed());
    let text = |stream: usize| heard[stream].iter().map(|word| word.text.to_lowercase()).collect::<Vec<_>>().join(" ");
    println!("left: {}\nright: {}", text(0), text(1));
    for (stream, own, other) in [(0, ["budget", "first"], ["report", "office"]), (1, ["report", "office"], ["budget", "first"])] {
        for word in own { assert!(text(stream).contains(word), "{word} in {stream}"); }
        for word in other { assert!(!text(stream).contains(word), "{word} in {stream}"); }
    }
    // Words keep their place on the common timeline.
    for (stream, word, start) in [(0, "budget", 0.5), (1, "report", 4.5), (0, "first", 5.5), (1, "office", 10.)] {
        let word = heard[stream].iter().find(|w| w.text.to_lowercase().contains(word)).unwrap();
        assert!(word.start > start && word.start < start + 4.5, "{word:?}");
    }
}
