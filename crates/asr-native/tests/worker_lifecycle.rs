//! Isolated worker protocol checks; no audio devices or network are used.
use asr_native::{Command, Response, Worker};
use std::{fs, io::Write, path::PathBuf, time::Duration};

#[test]
fn pinned_worker_rejects_synthetic_model_and_exits() {
    let path = std::env::temp_dir().join(format!(
        "asr-native-invalid-model-{}-{:?}",
        std::process::id(), std::thread::current().id()
    ));
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&path).unwrap();
    file.write_all(b"synthetic non-model bytes").unwrap();
    drop(file);
    let worker = Worker::spawn_pinned(path.clone(), PathBuf::from("unused-vad"), 1);
    let response = worker.responses.recv_timeout(Duration::from_secs(10)).unwrap();
    assert!(matches!(response, Response::Error(ref message) if message.contains("SHA-256")), "{response:?}");
    worker.thread.join().unwrap();
    fs::remove_file(path).unwrap();
}

#[test]
#[ignore = "opt-in: requires TINYASR_TEST_ASR and TINYASR_TEST_VAD pinned gzip artifacts"]
fn pinned_worker_validation_cancel_and_restart() {
    let asr = PathBuf::from(std::env::var_os("TINYASR_TEST_ASR").expect("TINYASR_TEST_ASR"));
    let vad = PathBuf::from(std::env::var_os("TINYASR_TEST_VAD").expect("TINYASR_TEST_VAD"));
    let worker = Worker::spawn_pinned(asr, vad, 1);
    let recv = || worker.responses.recv_timeout(Duration::from_secs(120)).expect("worker timed out");
    let send = |command| worker.commands.send(command).unwrap();
    assert!(matches!(recv(), Response::Ready { .. }));
    send(Command::Push(vec![0.0]));
    assert!(matches!(recv(), Response::Error(ref s) if s == "no active session"));
    send(Command::Start { language: "invalid".into(), beam: 1 });
    assert!(matches!(recv(), Response::Error(ref s) if s == "unsupported language"));
    send(Command::Start { language: "en".into(), beam: 0 });
    assert!(matches!(recv(), Response::Error(ref s) if s.contains("beam")));
    send(Command::Start { language: "en".into(), beam: 1 });
    assert!(matches!(recv(), Response::Started));
    send(Command::Start { language: "en".into(), beam: 1 });
    assert!(matches!(recv(), Response::Error(ref s) if s == "session already active"));
    send(Command::Push(vec![f32::NAN]));
    assert!(matches!(recv(), Response::Error(ref s) if s.contains("finite")));
    send(Command::Push(vec![0.0; 127]));
    assert!(matches!(recv(), Response::Events(_)));
    send(Command::Cancel);
    assert!(matches!(recv(), Response::Cancelled));
    send(Command::Finish);
    assert!(matches!(recv(), Response::Error(ref s) if s == "no active session"));
    send(Command::Start { language: "en".into(), beam: 1 });
    assert!(matches!(recv(), Response::Started));
    send(Command::Finish);
    assert!(matches!(recv(), Response::Finished(_)));
    send(Command::Shutdown);
    worker.thread.join().unwrap();
}

#[test]
#[ignore = "opt-in: requires TINYASR_TEST_ASR and TINYASR_TEST_VAD pinned gzip artifacts"]
fn pinned_worker_runs_two_sessions_in_a_row() {
    let asr = PathBuf::from(std::env::var_os("TINYASR_TEST_ASR").expect("TINYASR_TEST_ASR"));
    let vad = PathBuf::from(std::env::var_os("TINYASR_TEST_VAD").expect("TINYASR_TEST_VAD"));
    let worker = Worker::spawn_pinned(asr, vad, 2);
    let recv = || worker.responses.recv_timeout(Duration::from_secs(120)).expect("worker timed out");
    let send = |command| worker.commands.send(command).unwrap();
    assert!(matches!(recv(), Response::Ready { .. }));
    for language in ["en", "fa"] {
        send(Command::Start { language: language.into(), beam: 1 });
        assert!(matches!(recv(), Response::Started));
        send(Command::Push(vec![0.0; 16_000]));
        assert!(matches!(recv(), Response::Events(_)));
        send(Command::Finish);
        assert!(matches!(recv(), Response::Finished(_)));
        // The desktop host resets with Cancel after every session; it must be harmless after Finish.
        send(Command::Cancel);
        assert!(matches!(recv(), Response::Cancelled));
    }
    send(Command::Shutdown);
    worker.thread.join().unwrap();
}
