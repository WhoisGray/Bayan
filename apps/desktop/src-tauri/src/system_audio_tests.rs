//! Standalone macOS fixture: rustc --edition=2021 --test system_audio_tests.rs -o /tmp/system-audio-tests
//! Exercises the Rust lifecycle against fake native symbols, not ScreenCaptureKit.
#![cfg(target_os = "macos")]

#[path = "system_audio.rs"]
mod system_audio;

use std::{
    ffi::{c_char, c_void},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

#[derive(Default)]
struct Fixture {
    reads: Vec<Result<Vec<f32>, &'static str>>,
    ended: usize,
    closed: usize,
}
static FIXTURE: Mutex<Fixture> = Mutex::new(Fixture {
    reads: Vec::new(),
    ended: 0,
    closed: 0,
});

#[no_mangle]
extern "C" fn sttban_capture_open() -> *mut c_void {
    1usize as *mut c_void
}
#[no_mangle]
extern "C" fn sttban_capture_end_input(_: *mut c_void) {
    FIXTURE.lock().unwrap().ended += 1;
}
#[no_mangle]
extern "C" fn sttban_capture_close(_: *mut c_void) {
    FIXTURE.lock().unwrap().closed += 1;
}
#[no_mangle]
unsafe extern "C" fn sttban_capture_read(
    _: *mut c_void,
    out: *mut f32,
    len: usize,
    error: *mut c_char,
    size: usize,
) -> isize {
    let mut fixture = FIXTURE.lock().unwrap();
    match fixture.reads.remove(0) {
        Ok(samples) => {
            assert!(samples.len() <= len);
            std::ptr::copy_nonoverlapping(samples.as_ptr(), out, samples.len());
            samples.len() as isize
        }
        Err(message) => {
            assert!(message.len() < size);
            std::ptr::copy_nonoverlapping(message.as_ptr(), error.cast(), message.len());
            *error.add(message.len()) = 0;
            -1
        }
    }
}

#[test]
fn cancellation_drains_and_failures_close_the_session() {
    let stop = AtomicBool::new(true);
    *FIXTURE.lock().unwrap() = Fixture {
        reads: vec![Ok(vec![0.25, -0.5]), Ok(vec![0.75]), Ok(vec![])],
        ..Fixture::default()
    };
    let mut received = Vec::new();
    assert_eq!(
        system_audio::capture(&stop, |samples| {
            received.extend(samples);
            Ok(())
        }),
        Ok(())
    );
    assert_eq!(received, [0.25, -0.5, 0.75]);
    {
        let f = FIXTURE.lock().unwrap();
        assert_eq!((f.ended, f.closed), (1, 1));
    }

    stop.store(false, Ordering::Relaxed);
    *FIXTURE.lock().unwrap() = Fixture {
        reads: vec![Ok(vec![0.5]), Err("capture failed")],
        ..Fixture::default()
    };
    let mut received = Vec::new();
    assert_eq!(
        system_audio::capture(&stop, |samples| {
            received.extend(samples);
            Ok(())
        }),
        Err("capture failed".into())
    );
    assert_eq!(received, [0.5]);
    {
        let f = FIXTURE.lock().unwrap();
        assert_eq!((f.ended, f.closed), (0, 1));
    }

    *FIXTURE.lock().unwrap() = Fixture {
        reads: vec![Ok(vec![1.0])],
        ..Fixture::default()
    };
    assert_eq!(
        system_audio::capture(&stop, |_| Err("consumer failed".into())),
        Err("consumer failed".into())
    );
    let f = FIXTURE.lock().unwrap();
    assert_eq!((f.ended, f.closed), (0, 1));
}
