//! Independent subprocess boundary tests. These do not require ffmpeg except where noted.
#![cfg(unix)]

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

static NEXT: AtomicUsize = AtomicUsize::new(0);
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "sttban-boundary-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn program(&self, script: &str) -> PathBuf {
        let path = self.0.join("decoder");
        fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        path
    }
    fn input(&self) -> PathBuf {
        let path = self.0.join("input");
        fs::write(&path, b"local fixture").unwrap();
        path
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn subprocess_pcm_is_little_endian_clamped_and_sanitized() {
    let fixture = Fixture::new();
    // 0.5, 2.0, -2.0, NaN, +infinity; split writes across float boundaries.
    let program = fixture.program("printf '\\000'; sleep 0.02; printf '\\000\\000\\077\\000\\000'; sleep 0.02; printf '\\000\\100\\000\\000\\000\\300\\000\\000\\300\\177\\000\\000\\200\\177'");
    let mut actual = Vec::new();
    let info = sttban_file_audio::ffmpeg::decode(&program, &fixture.input(), |s| {
        actual.extend_from_slice(s);
        Ok(())
    })
    .unwrap();
    assert_eq!(actual, [0.5, 1.0, -1.0, 0.0, 0.0]);
    assert_eq!(info.output_samples, 5);
}

#[test]
fn cancellation_reaps_running_direct_child() {
    let fixture = Fixture::new();
    let pid_file = fixture.0.join("pid");
    let program = fixture.program(&format!(
        "echo $$ > '{}'; printf '\\000\\000\\000\\000'; exec sleep 30",
        pid_file.display()
    ));
    let error = sttban_file_audio::ffmpeg::decode(&program, &fixture.input(), |_| {
        Err("stop requested".into())
    })
    .unwrap_err();
    assert_eq!(error, "stop requested");
    let pid = fs::read_to_string(pid_file).unwrap();
    let status = std::process::Command::new("kill")
        .args(["-0", pid.trim()])
        .status()
        .unwrap();
    assert!(!status.success(), "direct child remains alive");
}

#[test]
fn local_and_renamed_nested_playlists_are_rejected() {
    let Some(program) = sttban_file_audio::ffmpeg::locate() else {
        eprintln!("SKIPPED local playlist: ffmpeg unavailable");
        return;
    };
    let fixture = Fixture::new();
    let audio = fixture.0.join("other.wav");
    let mut wav = Vec::new();
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36_u32 + 32000).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16_u32.to_le_bytes());
    wav.extend_from_slice(&1_u16.to_le_bytes());
    wav.extend_from_slice(&1_u16.to_le_bytes());
    wav.extend_from_slice(&16000_u32.to_le_bytes());
    wav.extend_from_slice(&32000_u32.to_le_bytes());
    wav.extend_from_slice(&2_u16.to_le_bytes());
    wav.extend_from_slice(&16_u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&32000_u32.to_le_bytes());
    wav.resize(44 + 32000, 0);
    fs::write(&audio, wav).unwrap();
    let playlist = fixture.0.join("playlist.ffconcat");
    fs::write(&playlist, "ffconcat version 1.0\nfile other.wav\n").unwrap();
    // Both the actual fallback and decode_auto must reject content despite its name.
    let renamed = fixture.0.join("renamed.opus");
    fs::write(&renamed, "ffconcat version 1.0\nfile other.wav\n").unwrap();
    let nested = fixture.0.join("nested.webm");
    fs::write(&nested, "ffconcat version 1.0\nfile playlist.ffconcat\n").unwrap();
    for input in [&playlist, &renamed, &nested] {
        let mut count = 0;
        let result = sttban_file_audio::ffmpeg::decode(&program, input, |s| {
            count += s.len();
            Ok(())
        });
        assert!(result.is_err(), "playlist accepted: {}", input.display());
        assert_eq!(count, 0);
        let mut auto_count = 0;
        let result = sttban_file_audio::decode_auto(input, |_| (), |s| {
            auto_count += s.len();
            Ok(())
        });
        assert!(result.is_err(), "automatic decoder accepted: {}", input.display());
        assert_eq!(auto_count, 0);
    }
}
