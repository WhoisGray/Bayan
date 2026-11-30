//! Format coverage. Files are generated with ffmpeg, so these tests are skipped
//! (and say so) on machines without it.
use std::path::{Path, PathBuf};
use std::process::Command;

use sttban_file_audio::{decode_auto, ffmpeg, Backend};

fn make(name: &str, codec_args: &[&str]) -> Option<PathBuf> {
    let program = ffmpeg::locate()?;
    let path = std::env::temp_dir().join(format!("sttban-{}-{name}", std::process::id()));
    let status = Command::new(program)
        .args(["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=48000"])
        .args(codec_args)
        .arg(&path)
        .status()
        .ok()?;
    status.success().then_some(path)
}

fn run(path: &Path) -> (Backend, usize, Vec<Backend>) {
    let mut count = 0;
    let mut seen = Vec::new();
    let info = decode_auto(path, |b| seen.push(b), |s| {
        count += s.len();
        Ok(())
    })
    .unwrap();
    (info.backend, count, seen)
}

fn check(name: &str, args: &[&str], expected: Backend) {
    let Some(path) = make(name, args) else {
        eprintln!("SKIPPED {name}: ffmpeg is not available");
        return;
    };
    let (backend, count, seen) = run(&path);
    std::fs::remove_file(&path).unwrap();
    assert_eq!(backend, expected, "{name}");
    assert!((count as i64 - 32_000).abs() < 1_600, "{name}: {count} samples");
    if expected == Backend::Ffmpeg {
        assert_eq!(seen, vec![Backend::Native, Backend::Ffmpeg], "{name}");
    } else {
        assert_eq!(seen, vec![Backend::Native], "{name}");
    }
}

#[test]
fn opus_in_ogg_uses_ffmpeg() {
    check("a.opus", &["-c:a", "libopus"], Backend::Ffmpeg);
}
#[test]
fn opus_in_webm_uses_ffmpeg() {
    check("a.webm", &["-c:a", "libopus"], Backend::Ffmpeg);
}
#[test]
fn ac3_uses_ffmpeg() {
    check("a.ac3", &["-c:a", "ac3"], Backend::Ffmpeg);
}
#[test]
fn mp3_is_native() {
    check("a.mp3", &["-c:a", "libmp3lame"], Backend::Native);
}
#[test]
fn aac_in_m4a_is_native() {
    check("a.m4a", &["-c:a", "aac"], Backend::Native);
}
#[test]
fn vorbis_in_ogg_is_native() {
    check("a.ogg", &["-ac", "2", "-c:a", "vorbis", "-strict", "-2"], Backend::Native);
}
#[test]
fn flac_is_native() {
    check("a.flac", &["-c:a", "flac"], Backend::Native);
}

#[test]
fn cancellation_stops_ffmpeg_without_fallback_loop() {
    let Some(path) = make("cancel.opus", &["-c:a", "libopus"]) else {
        eprintln!("SKIPPED cancel: ffmpeg is not available");
        return;
    };
    let err = decode_auto(&path, |_| (), |_| Err("Transcription cancelled".into())).unwrap_err();
    std::fs::remove_file(&path).unwrap();
    assert!(err.contains("Transcription cancelled"), "{err}");
}

#[test]
fn not_audio_reports_an_error() {
    let path = std::env::temp_dir().join(format!("sttban-{}-bad.opus", std::process::id()));
    std::fs::write(&path, b"this is not audio").unwrap();
    let err = decode_auto(&path, |_| (), |_| Ok(())).unwrap_err();
    std::fs::remove_file(&path).unwrap();
    assert!(!err.is_empty());
}
