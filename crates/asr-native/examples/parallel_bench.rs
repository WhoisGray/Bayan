//! Compares the sequential file path (one live session) with `parallel::transcribe`.
//!
//! Usage: TINYASR_TEST_ASR=... TINYASR_TEST_VAD=... cargo run --release --example parallel_bench -- <audio> <auto|en|fa> [reference.txt] [workers...]
//! Prints wall time, words, word edits against the sequential text (and the reference, if given) and differences in
//! word start times. For peak memory, run it under `/usr/bin/time -l` with one worker count; `0` runs only the
//! sequential path.
use asr_native::{parallel::{self, Splitter}, Command, Event, Response, Word, Worker};
use std::{path::PathBuf, sync::{atomic::AtomicBool, mpsc}, time::Instant};

/// Letters and digits only; the half-space joins, so Persian words are not split by it.
fn plain(text: &str) -> Vec<String> {
    text.split_whitespace().map(|w| w.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase()).filter(|w| !w.is_empty()).collect()
}
fn flat(words: &[Word]) -> (Vec<String>, Vec<f32>) {
    words.iter().flat_map(|w| plain(&w.text).into_iter().map(|t| (t, w.start))).unzip()
}
/// Word edit distance and the pairs of equal words.
fn align(a: &[String], b: &[String]) -> (usize, Vec<(usize, usize)>) {
    let mut d = vec![vec![0_u32; b.len() + 1]; a.len() + 1];
    for (i, row) in d.iter_mut().enumerate() { row[0] = i as u32; }
    for j in 0..=b.len() { d[0][j] = j as u32; }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            d[i][j] = (d[i - 1][j - 1] + u32::from(a[i - 1] != b[j - 1])).min(d[i - 1][j] + 1).min(d[i][j - 1] + 1);
        }
    }
    let (mut i, mut j, mut same) = (a.len(), b.len(), Vec::new());
    while i > 0 && j > 0 {
        if d[i][j] == d[i - 1][j - 1] + u32::from(a[i - 1] != b[j - 1]) {
            if a[i - 1] == b[j - 1] { same.push((i - 1, j - 1)); }
            i -= 1;
            j -= 1;
        } else if d[i][j] == d[i - 1][j] + 1 { i -= 1 } else { j -= 1 }
    }
    (d[a.len()][b.len()] as usize, same)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let env = |key| PathBuf::from(std::env::var_os(key).expect(key));
    let mut samples = Vec::new();
    sttban_file_audio::decode_auto(&PathBuf::from(&args[0]), |_| {}, |block| { samples.extend_from_slice(block); Ok(()) }).expect("decode audio");
    let mut counts: Vec<usize> = args[2..].iter().filter_map(|arg| arg.parse().ok()).collect();
    if counts.is_empty() { counts = vec![1, 2, 4]; }
    let reference = args.get(2).filter(|arg| arg.parse::<usize>().is_err()).map(|path| plain(&std::fs::read_to_string(path).expect("reference")));
    let errors = |words: &[String]| reference.as_ref().map_or(String::new(), |r| format!(" reference_edits={}/{}", align(r, words).0, r.len()));
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get().min(4));
    let worker = Worker::spawn_pinned(env("TINYASR_TEST_ASR"), env("TINYASR_TEST_VAD"), threads);
    assert!(matches!(worker.responses.recv().unwrap(), Response::Ready { .. }));
    println!("audio={:.1}s threads={threads}", samples.len() as f64 / 16_000.0);

    let mut words = Vec::new();
    let mut ask = |command| {
        worker.commands.send(command).unwrap();
        match worker.responses.recv().unwrap() {
            Response::Events(events) | Response::Finished(events) => for event in events { if let Event::Commit(w) = event { words.extend(w); } },
            Response::Error(e) => panic!("{e}"),
            _ => {}
        }
    };
    let started = Instant::now();
    ask(Command::Start { language: args[1].clone(), beam: 1 });
    for block in samples.chunks(1_600) { ask(Command::Push(block.to_vec())); }
    ask(Command::Finish);
    let sequential = started.elapsed().as_secs_f64();
    let (base, base_times) = flat(&words);
    println!("sequential wall={sequential:.2}s words={}{}", base.len(), errors(&base));

    for workers in counts.into_iter().filter(|n| *n > 0) {
        let mut words = Vec::new();
        let mut language = String::new();
        let started = Instant::now();
        std::thread::scope(|scope| {
            let (sender, pieces) = mpsc::sync_channel(workers);
            let samples = &samples;
            scope.spawn(move || {
                let mut splitter = Splitter::default();
                for block in samples.chunks(1_024) { for piece in splitter.push(block) { sender.send(piece).unwrap(); } }
                for piece in splitter.finish() { sender.send(piece).unwrap(); }
            });
            parallel::transcribe(worker.models.get().unwrap(), &args[1], workers, pieces, &AtomicBool::new(false), |event| match event {
                Event::Commit(w) => words.extend(w),
                Event::Language(l) => language = l,
                _ => {}
            }).unwrap();
        });
        let wall = started.elapsed().as_secs_f64();
        let (text, times) = flat(&words);
        let (edits, same) = align(&base, &text);
        let mut moved: Vec<f32> = same.iter().map(|&(i, j)| (base_times[i] - times[j]).abs()).collect();
        moved.sort_by(f32::total_cmp);
        let at = |q: f64| moved.get((moved.len().saturating_sub(1) as f64 * q) as usize).copied().unwrap_or_default();
        println!("workers={workers} language={language} wall={wall:.2}s speedup={:.2} words={} edits={edits}/{}{} start_diff median={:.3}s p95={:.3}s max={:.3}s",
            sequential / wall, text.len(), base.len(), errors(&text), at(0.5), at(0.95), at(1.0));
    }
    worker.commands.send(Command::Shutdown).unwrap();
    worker.thread.join().unwrap();
}
