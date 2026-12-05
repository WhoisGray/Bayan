//! Subprocess boundary regressions; the protocol test uses the installed ffmpeg.
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "sttban-ffmpeg-safety-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
#[test]
fn successful_process_with_partial_float_is_rejected() {
    use std::os::unix::fs::PermissionsExt;
    let dir = Fixture::new();
    let input = dir.0.join("input");
    fs::write(&input, b"fixture").unwrap();
    let program = dir.0.join("decoder");
    fs::write(&program, b"#!/bin/sh\nprintf '\\000\\000\\000\\000\\001'\n").unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    let mut samples = 0;
    let result = sttban_file_audio::ffmpeg::decode(&program, &input, |s| {
        samples += s.len();
        Ok(())
    });
    assert_eq!(samples, 1);
    assert!(result.unwrap_err().contains("incomplete"));
}

#[test]
fn ffmpeg_rejects_network_playlist_resource() {
    use std::net::TcpListener;
    let Some(program) = sttban_file_audio::ffmpeg::locate() else {
        eprintln!("SKIPPED network playlist: ffmpeg unavailable");
        return;
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let dir = Fixture::new();
    let input = dir.0.join("playlist.m3u8");
    fs::write(
        &input,
        format!(
            "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://{}/segment.ts\n#EXT-X-ENDLIST\n",
            listener.local_addr().unwrap()
        ),
    )
    .unwrap();
    let result = sttban_file_audio::ffmpeg::decode(&program, &input, |_| Ok(()));
    assert!(result.is_err(), "network playlist should not decode");
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock,
        "ffmpeg attempted a network connection"
    );
}
