//! Experimental FFmpeg allowlist only; production continues to exclude ASF.
use std::{
    fs,
    net::TcpListener,
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicUsize, Ordering},
};
static NEXT: AtomicUsize = AtomicUsize::new(0);
struct Temp(std::path::PathBuf);
impl Temp {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!(
            "sttban-asf-review-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn run(program: &Path, input: &Path, candidate: bool) -> std::process::Output {
    let mut c = Command::new(program);
    c.args(["-nostdin", "-v", "error"]);
    if candidate {
        c.args([
            "-format_whitelist",
            "ogg,matroska,ac3,asf",
            "-protocol_whitelist",
            "file,pipe",
        ]);
    }
    c.arg("-i")
        .arg(format!("file:{}", input.canonicalize().unwrap().display()))
        .args([
            "-vn",
            "-sn",
            "-dn",
            "-map",
            "0:a:0",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "f32le",
            "-acodec",
            "pcm_f32le",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .output()
        .unwrap()
}
#[test]
fn candidate_asf_and_reference_inputs() {
    let Some(ffmpeg) = sttban_file_audio::ffmpeg::locate() else {
        eprintln!("SKIPPED: ffmpeg unavailable");
        return;
    };
    let t = Temp::new();
    let wma = t.0.join("tone.wma");
    let status = Command::new(&ffmpeg)
        .args([
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1:sample_rate=48000",
            "-c:a",
            "wmav2",
        ])
        .arg(&wma)
        .status()
        .unwrap();
    assert!(status.success(), "WMAv2 fixture generation failed");
    let ok = run(&ffmpeg, &wma, true);
    assert!(
        ok.status.success(),
        "candidate WMA: {}",
        String::from_utf8_lossy(&ok.stderr)
    );
    assert!(
        ok.stdout.len() > 50_000,
        "candidate produced too little PCM"
    );
    let concat = t.0.join("referenced.ffconcat");
    fs::write(&concat, "ffconcat version 1.0\nfile tone.wma\n").unwrap();
    let positive = run(&ffmpeg, &concat, false);
    assert!(
        positive.status.success() && positive.stdout.len() > 50_000,
        "unrestricted concat positive control failed: {}",
        String::from_utf8_lossy(&positive.stderr)
    );
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let url = format!("http://{}/audio.wma", listener.local_addr().unwrap());
    for (name, contents) in [
        (
            "local.ffconcat",
            "ffconcat version 1.0\nfile tone.wma\n".to_owned(),
        ),
        (
            "local.wma",
            "ffconcat version 1.0\nfile tone.wma\n".to_owned(),
        ),
        (
            "nested.wma",
            "ffconcat version 1.0\nfile referenced.ffconcat\n".to_owned(),
        ),
        (
            "local.asx",
            "<ASX version=\"3.0\"><Entry><Ref href=\"tone.wma\"/></Entry></ASX>".to_owned(),
        ),
        (
            "remote.wma",
            format!("<ASX version=\"3.0\"><Entry><Ref href=\"{url}\"/></Entry></ASX>"),
        ),
        (
            "remote.ffconcat",
            format!("ffconcat version 1.0\nfile '{url}'\n"),
        ),
    ] {
        let path = t.0.join(name);
        fs::write(&path, contents).unwrap();
        let out = run(&ffmpeg, &path, true);
        assert!(
            !out.status.success() && out.stdout.is_empty(),
            "candidate accepted {name}"
        );
    }
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock,
        "connection attempted"
    );
}
