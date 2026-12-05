//! Opt-in lifecycle check against the pinned local models; no capture device is used.
use asr_native::{Command, Response, Worker};
use std::{path::PathBuf, time::Duration};

#[test]
#[ignore = "requires pinned local model files via TINYASR_TEST_ASR and TINYASR_TEST_VAD"]
fn pinned_worker_recovers_and_accepts_sequential_language_sessions() {
    let asr = PathBuf::from(std::env::var("TINYASR_TEST_ASR").unwrap());
    let vad = PathBuf::from(std::env::var("TINYASR_TEST_VAD").unwrap());
    let worker = Worker::spawn_pinned(asr, vad, 2);
    let recv = || worker.responses.recv_timeout(Duration::from_secs(120)).expect("worker response timed out");
    match recv() {
        Response::Ready { sample_rate, languages, .. } => {
            assert_eq!(sample_rate, 16_000);
            assert!(languages.iter().any(|x| x.eq_ignore_ascii_case("en")));
            assert!(languages.iter().any(|x| x.eq_ignore_ascii_case("fa")));
        }
        response => panic!("expected ready, got {response:?}"),
    }
    worker.commands.send(Command::Push(vec![0.0])).unwrap();
    assert!(matches!(recv(), Response::Error(_)));
    for language in ["en", "fa"] {
        worker.commands.send(Command::Start { language: language.into(), beam: 1 }).unwrap();
        assert!(matches!(recv(), Response::Started));
        worker.commands.send(Command::Start { language: language.into(), beam: 1 }).unwrap();
        assert!(matches!(recv(), Response::Error(_)));
        worker.commands.send(Command::Push(vec![f32::NAN])).unwrap();
        assert!(matches!(recv(), Response::Error(_)));
        worker.commands.send(Command::Push(vec![0.0; 16000])).unwrap();
        assert!(matches!(recv(), Response::Events(_)));
        if language == "en" {
            worker.commands.send(Command::Cancel).unwrap();
            assert!(matches!(recv(), Response::Cancelled));
        } else {
            worker.commands.send(Command::Finish).unwrap();
            assert!(matches!(recv(), Response::Finished(_)));
        }
    }
    worker.commands.send(Command::Finish).unwrap();
    assert!(matches!(recv(), Response::Error(_)));
    worker.commands.send(Command::Shutdown).unwrap();
    worker.thread.join().unwrap();
}
