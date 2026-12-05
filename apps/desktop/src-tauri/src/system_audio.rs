//! Read the default output monitor. No microphone fallback.
#[cfg(target_os = "linux")]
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
        let mut carry = 0;
        while let Ok(n) = stdout.read(&mut bytes[carry..]) {
            if n == 0 {
                break;
            }
            let end = carry + n;
            if end < 4 {
                carry = end;
                continue;
            }
            let samples = bytes[..end]
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
                .collect();
            carry = end % 4;
            bytes.copy_within(end - carry..end, 0);
            if tx.send(samples).is_err() {
                break;
            }
        }
    });
    let mut stopping = false;
    let result = loop {
        if !stopping && stop.load(Ordering::Relaxed) {
            stopping = true;
            let _ = child.kill();
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(samples) => {
                if let Err(e) = on_samples(samples) {
                    break Err(e);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => (),
            Err(_) if stopping => break Ok(()),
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

#[cfg(target_os = "macos")]
pub fn capture(
    stop: &std::sync::atomic::AtomicBool,
    mut on_samples: impl FnMut(Vec<f32>) -> Result<(), String>,
) -> Result<(), String> {
    use std::{
        ffi::{c_char, c_void, CStr},
        ptr::NonNull,
        sync::atomic::Ordering,
    };

    extern "C" {
        fn sttban_capture_open() -> *mut c_void;
        fn sttban_capture_end_input(capture: *mut c_void);
        fn sttban_capture_read(
            capture: *mut c_void,
            samples: *mut f32,
            len: usize,
            error: *mut c_char,
            error_size: usize,
        ) -> isize;
        fn sttban_capture_close(capture: *mut c_void);
    }
    struct Session(NonNull<c_void>);
    impl Drop for Session {
        fn drop(&mut self) {
            // Balance the retained Objective-C session, including on receiver failures.
            unsafe { sttban_capture_close(self.0.as_ptr()) }
        }
    }

    let session = Session(
        NonNull::new(unsafe { sttban_capture_open() })
            .ok_or("System audio captions require macOS 13 or later")?,
    );
    let mut samples = [0.0; 1024];
    let mut error = [0; 1024];
    let mut draining = false;
    loop {
        if !draining && stop.load(Ordering::Relaxed) {
            unsafe { sttban_capture_end_input(session.0.as_ptr()) };
            draining = true;
        }
        let count = unsafe {
            sttban_capture_read(
                session.0.as_ptr(),
                samples.as_mut_ptr(),
                samples.len(),
                error.as_mut_ptr(),
                error.len(),
            )
        };
        if count < 0 {
            return Err(unsafe { CStr::from_ptr(error.as_ptr()) }
                .to_string_lossy()
                .into_owned());
        }
        if count > 0 {
            on_samples(samples[..count as usize].to_vec())?;
        } else if draining {
            return Ok(());
        }
    }
}
