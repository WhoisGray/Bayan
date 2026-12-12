//! Speech benchmark for the pinned worker.
//!
//! Usage: TINYASR_TEST_ASR=... TINYASR_TEST_VAD=... cargo run --release --example bench -- <audio.wav> [language]
//! Prints model load time, audio seconds, wall seconds and real-time factor for 1, 2, 4 and 8 threads.
//! Audio is pushed in 100 ms blocks as the live path does, without real-time pacing.
use asr_native::{Command, Response, Worker};
use std::{path::PathBuf, time::{Duration, Instant}};

fn main() {
    let mut args = std::env::args().skip(1);
    let wav = PathBuf::from(args.next().expect("usage: bench <audio.wav> [auto|en|fa]"));
    let language = args.next().unwrap_or_else(|| "auto".into());
    let asr = PathBuf::from(std::env::var_os("TINYASR_TEST_ASR").expect("TINYASR_TEST_ASR"));
    let vad = PathBuf::from(std::env::var_os("TINYASR_TEST_VAD").expect("TINYASR_TEST_VAD"));
    let mut samples = Vec::new();
    sttban_file_audio::decode_auto(&wav, |_| {}, |block| { samples.extend_from_slice(block); Ok(()) }).expect("decode audio");
    let audio_s = samples.len() as f64 / 16_000.0;
    println!("threads,load_s,audio_s,wall_s,rtf,words");
    for threads in [1, 2, 4, 8] {
        let started = Instant::now();
        let worker = Worker::spawn_pinned(asr.clone(), vad.clone(), threads);
        let recv = || match worker.responses.recv_timeout(Duration::from_secs(600)).expect("worker timed out") {
            Response::Error(e) => panic!("worker error: {e}"),
            r => r,
        };
        assert!(matches!(recv(), Response::Ready { .. }));
        let load_s = started.elapsed().as_secs_f64();
        let started = Instant::now();
        worker.commands.send(Command::Start { language: language.clone(), beam: 1 }).unwrap();
        assert!(matches!(recv(), Response::Started));
        let mut words = 0;
        for block in samples.chunks(1_600) {
            worker.commands.send(Command::Push(block.to_vec())).unwrap();
            if let Response::Events(events) = recv() { words += count_words(&events); }
        }
        worker.commands.send(Command::Finish).unwrap();
        if let Response::Finished(events) = recv() { words += count_words(&events); }
        let wall_s = started.elapsed().as_secs_f64();
        println!("{threads},{load_s:.3},{audio_s:.3},{wall_s:.3},{:.4},{words}", wall_s / audio_s);
        worker.commands.send(Command::Shutdown).unwrap();
        worker.thread.join().unwrap();
    }
}

fn count_words(events: &[asr_native::Event]) -> usize {
    events.iter().map(|event| match event {
        asr_native::Event::Commit(words) => words.len(),
        _ => 0,
    }).sum()
}
