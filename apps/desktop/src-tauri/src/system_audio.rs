//! Read the default output monitor. No microphone fallback.
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub fn capture(
    stop: &std::sync::atomic::AtomicBool,
    mut on_samples: impl FnMut(Vec<f32>) -> Result<(), String>,
) -> Result<(), String> {
    use std::{
        io::Read,
        process::{Command, Stdio},
        sync::{atomic::Ordering, mpsc},
        thread,
        time::Duration,
    };
    #[cfg(target_os = "linux")]
    let mut command = {
        let mut command = Command::new("parec");
        command.args([
            "--device=@DEFAULT_MONITOR@",
            "--format=float32le",
            "--channels=1",
            "--rate=16000",
            "--raw",
        ]);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new(std::env::current_exe().map_err(|e| e.to_string())?);
        command.arg("--capture-system-audio");
        command
    };
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start system audio capture: {e}"))?;
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let errors = thread::spawn(move || {
        let mut detail = Vec::new();
        let mut buffer = [0; 1024];
        while let Ok(n) = stderr.read(&mut buffer) {
            if n == 0 {
                break;
            }
            detail.extend_from_slice(&buffer[..n.min(4096 - detail.len())]);
        }
        String::from_utf8_lossy(&detail).trim().to_owned()
    });
    let (tx, rx) = mpsc::sync_channel(16);
    let reader = thread::spawn(move || {
        let mut bytes = [0; 4096];
        while stdout.read_exact(&mut bytes).is_ok() {
            let samples = bytes
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
                .collect();
            if tx.send(samples).is_err() {
                break;
            }
        }
    });
    let result = loop {
        if stop.load(Ordering::Relaxed) {
            break Ok(());
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(samples) => {
                if let Err(e) = on_samples(samples) {
                    break Err(e);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => (),
            Err(_) => break Err("System audio capture ended".to_owned()),
        }
    };
    drop(rx);
    let _ = child.kill();
    let _ = child.wait();
    let _ = reader.join();
    let detail = errors.join().unwrap_or_default();
    result.map_err(|e| {
        if detail.is_empty() {
            e
        } else {
            format!("{e}: {detail}")
        }
    })
}
