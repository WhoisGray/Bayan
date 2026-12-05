//! Microphone capture and streaming conversion to 16 kHz mono PCM.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use rubato::{
    Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction,
};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, Receiver, SyncSender, TryRecvError, TrySendError},
    Arc,
};
use std::thread::{self, JoinHandle};
use std::time::Duration;

const RATE: usize = 16_000;
const BLOCK: usize = 1024;

#[derive(Debug)]
pub enum CaptureEvent {
    Samples(Vec<f32>),
    Error(String),
}

pub struct Capture {
    pub events: Receiver<CaptureEvent>,
    stop: mpsc::Sender<()>,
    thread: Option<JoinHandle<Result<(), String>>>,
}

/// The OS input device is opened only when this function is called.
impl Capture {
    pub fn start(device_name: Option<&str>) -> Result<Self, String> {
        Self::open(device_name.map(str::to_owned), false)
    }

    #[cfg(target_os = "windows")]
    pub fn system_output() -> Result<Self, String> {
        Self::open(None, true)
    }

    fn open(name: Option<String>, loopback: bool) -> Result<Self, String> {
        let (output, events) = mpsc::sync_channel(128);
        let (stop, stopped) = mpsc::channel();
        let (ready, started) = mpsc::sync_channel(1);
        let thread = thread::spawn(move || capture_thread(name, loopback, output, stopped, ready));
        match started.recv() {
            Ok(Ok(())) => Ok(Self {
                events,
                stop,
                thread: Some(thread),
            }),
            Ok(Err(error)) => {
                let _ = thread.join();
                Err(error)
            }
            Err(_) => {
                let _ = thread.join();
                Err("microphone capture thread stopped unexpectedly".into())
            }
        }
    }

    /// Signal capture to stop. Continue receiving until the events channel closes.
    pub fn request_stop(&self) {
        let _ = self.stop.send(());
    }

    /// Join after the events receiver has been drained to disconnection.
    pub fn join(mut self) -> Result<(), String> {
        self.thread
            .take()
            .unwrap()
            .join()
            .map_err(|_| "microphone capture thread panicked".to_owned())?
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.stop.send(());
    }
}

pub fn input_devices() -> Result<Vec<String>, String> {
    let devices = cpal::default_host()
        .input_devices()
        .map_err(|e| e.to_string())?;
    Ok(devices.filter_map(|device| device.name().ok()).collect())
}

fn capture_thread(
    name: Option<String>,
    loopback: bool,
    output: SyncSender<CaptureEvent>,
    stopped: Receiver<()>,
    ready: SyncSender<Result<(), String>>,
) -> Result<(), String> {
    let result = setup(name, loopback);
    let (stream, raw, failed, rate) = match result {
        Ok(value) => value,
        Err(error) => {
            let _ = ready.send(Err(error.clone()));
            return Err(error);
        }
    };
    let mut converter = match Converter::new(rate) {
        Ok(value) => value,
        Err(error) => {
            let _ = ready.send(Err(error.clone()));
            return Err(error);
        }
    };
    if let Err(error) = stream.play() {
        let error = format!("could not start microphone: {error}");
        let _ = ready.send(Err(error.clone()));
        return Err(error);
    }
    let _ = ready.send(Ok(()));
    let result = loop {
        if failed.load(Ordering::Relaxed) {
            break Err("microphone input failed or audio queue overflowed".into());
        }
        match stopped.try_recv() {
            Ok(()) | Err(TryRecvError::Disconnected) => break Ok(()),
            Err(TryRecvError::Empty) => {}
        }
        match raw.recv_timeout(Duration::from_millis(20)) {
            Ok(samples) => {
                if let Err(error) = converter.push(&samples, &output) {
                    break Err(error);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                break Err("microphone disconnected".into())
            }
        }
    };
    drop(stream);
    let drained = (|| {
        while let Ok(samples) = raw.try_recv() {
            converter.push(&samples, &output)?;
        }
        converter.finish(&output)
    })();
    let result = result.and(drained);
    if let Err(ref error) = result {
        let _ = output.try_send(CaptureEvent::Error(error.clone()));
    }
    result
}

type Setup = (cpal::Stream, Receiver<Vec<f32>>, Arc<AtomicBool>, usize);
fn setup(name: Option<String>, loopback: bool) -> Result<Setup, String> {
    let host = cpal::default_host();
    let device = match name {
        Some(name) => host
            .input_devices()
            .map_err(|e| e.to_string())?
            .find(|d| d.name().ok().as_deref() == Some(name.as_str()))
            .ok_or_else(|| "microphone not found".to_owned())?,
        None if loopback => host.default_output_device().ok_or("No system output device is available")?,
        None => host
            .default_input_device()
            .ok_or_else(|| "no default microphone is available".to_owned())?,
    };
    let config = if loopback { device.default_output_config() } else { device.default_input_config() }
        .map_err(|e| format!("microphone configuration failed: {e}"))?;
    let rate = config.sample_rate().0 as usize;
    let channels = config.channels() as usize;
    if channels == 0 || rate == 0 {
        return Err("invalid microphone format".into());
    }
    let (tx, rx) = mpsc::sync_channel(128);
    let failed = Arc::new(AtomicBool::new(false));
    let config_data = config.config();
    let errflag = failed.clone();
    let on_error = move |_error| {
        errflag.store(true, Ordering::Relaxed);
    };
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => device.build_input_stream(
            &config_data,
            callback::<f32>(tx, failed.clone(), channels),
            on_error,
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            &config_data,
            callback::<i16>(tx, failed.clone(), channels),
            on_error,
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            &config_data,
            callback::<u16>(tx, failed.clone(), channels),
            on_error,
            None,
        ),
        other => return Err(format!("unsupported microphone sample format: {other:?}")),
    }
    .map_err(|e| format!("cannot open microphone: {e}"))?;
    Ok((stream, rx, failed, rate))
}

fn callback<T>(
    tx: SyncSender<Vec<f32>>,
    failed: Arc<AtomicBool>,
    channels: usize,
) -> impl FnMut(&[T], &cpal::InputCallbackInfo) + Send + 'static
where
    T: cpal::Sample + cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    move |input, _| {
        if failed.load(Ordering::Relaxed) { return; }
        let mono: Vec<f32> = input
            .chunks_exact(channels)
            .map(|frame| {
                let value = frame
                    .iter()
                    .map(|&s| <f32 as cpal::Sample>::from_sample(s))
                    .sum::<f32>()
                    / channels as f32;
                if value.is_finite() {
                    value.clamp(-1.0, 1.0)
                } else {
                    0.0
                }
            })
            .collect();
        if matches!(tx.try_send(mono), Err(TrySendError::Full(_))) {
            failed.store(true, Ordering::Relaxed);
        }
    }
}

struct Converter {
    resampler: Option<SincFixedIn<f32>>,
    pending: Vec<f32>,
    total_input: usize,
    emitted: usize,
    remaining_delay: usize,
    input_rate: usize,
}
impl Converter {
    fn new(input_rate: usize) -> Result<Self, String> {
        if input_rate == RATE {
            return Ok(Self {
                resampler: None,
                pending: Vec::new(),
                total_input: 0,
                emitted: 0,
                remaining_delay: 0,
                input_rate,
            });
        }
        let parameters = SincInterpolationParameters {
            sinc_len: 256,
            f_cutoff: 0.95,
            interpolation: SincInterpolationType::Linear,
            oversampling_factor: 128,
            window: WindowFunction::BlackmanHarris2,
        };
        let resampler =
            SincFixedIn::new(RATE as f64 / input_rate as f64, 1.0, parameters, BLOCK, 1)
                .map_err(|e| e.to_string())?;
        let remaining_delay = resampler.output_delay();
        Ok(Self {
            resampler: Some(resampler),
            pending: Vec::new(),
            total_input: 0,
            emitted: 0,
            remaining_delay,
            input_rate,
        })
    }
    fn push(&mut self, input: &[f32], output: &SyncSender<CaptureEvent>) -> Result<(), String> {
        self.total_input += input.len();
        if self.resampler.is_none() {
            self.emitted += input.len();
            return send(output, input.to_vec());
        }
        self.pending.extend_from_slice(input);
        while self.pending.len() >= BLOCK {
            let block: Vec<_> = self.pending.drain(..BLOCK).collect();
            self.process(block, output, None)?;
        }
        Ok(())
    }
    fn process(
        &mut self,
        block: Vec<f32>,
        output: &SyncSender<CaptureEvent>,
        limit: Option<usize>,
    ) -> Result<(), String> {
        let out = self
            .resampler
            .as_mut()
            .unwrap()
            .process(&[block], None)
            .map_err(|e| e.to_string())?;
        let data = &out[0];
        let skip = self.remaining_delay.min(data.len());
        self.remaining_delay -= skip;
        let data = &data[skip..];
        let len = limit.map_or(data.len(), |remaining| data.len().min(remaining));
        if len > 0 {
            let bounded = data[..len]
                .iter()
                .map(|&sample| {
                    if sample.is_finite() {
                        sample.clamp(-1.0, 1.0)
                    } else {
                        0.0
                    }
                })
                .collect();
            send(output, bounded)?;
            self.emitted += len;
        }
        Ok(())
    }
    fn finish(&mut self, output: &SyncSender<CaptureEvent>) -> Result<(), String> {
        if self.resampler.is_none() {
            return Ok(());
        }
        let expected = self.total_input.saturating_mul(RATE) / self.input_rate;
        while self.emitted < expected {
            let mut block = std::mem::take(&mut self.pending);
            block.resize(BLOCK, 0.0);
            self.process(block, output, Some(expected - self.emitted))?;
        }
        Ok(())
    }
}
fn send(output: &SyncSender<CaptureEvent>, data: Vec<f32>) -> Result<(), String> {
    if data.is_empty() {
        return Ok(());
    }
    // This is the conversion thread. Only the device callback must never block.
    output.send(CaptureEvent::Samples(data)).map_err(|_| "audio receiver closed".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn streaming_resampling_preserves_duration_and_finite_samples() {
        for rate in [16_000, 44_100, 48_000] {
            let (tx, rx) = mpsc::sync_channel(100);
            let mut converter = Converter::new(rate).unwrap();
            let source: Vec<f32> = (0..rate)
                .map(|i| (i as f32 * std::f32::consts::TAU * 440.0 / rate as f32).sin() * 0.5)
                .collect();
            for block in source.chunks(733) {
                converter.push(block, &tx).unwrap();
            }
            converter.finish(&tx).unwrap();
            drop(tx);
            let samples: Vec<f32> = rx
                .into_iter()
                .flat_map(|e| match e {
                    CaptureEvent::Samples(s) => s,
                    CaptureEvent::Error(e) => panic!("{e}"),
                })
                .collect();
            assert_eq!(samples.len(), 16_000);
            assert!(samples.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
        }
    }
    #[test]
    fn stop_drains_bounded_output_before_join() {
        let (output, events) = mpsc::sync_channel(1);
        let (stop, stopped) = mpsc::channel();
        let thread = thread::spawn(move || {
            let mut converter = Converter::new(RATE)?;
            converter.push(&[0.25], &output)?;
            stopped.recv().map_err(|e| e.to_string())?;
            converter.push(&[0.5], &output)?;
            converter.finish(&output)
        });
        let capture = Capture { events, stop, thread: Some(thread) };
        capture.request_stop();
        capture.request_stop();
        let samples: Vec<_> = capture.events.iter().flat_map(|event| match event {
            CaptureEvent::Samples(samples) => samples,
            CaptureEvent::Error(error) => panic!("{error}"),
        }).collect();
        assert_eq!(samples, [0.25, 0.5]);
        capture.join().unwrap();
    }

    #[test]
    fn dropping_capture_releases_a_blocked_output_sender() {
        let (output, events) = mpsc::sync_channel(1);
        let (stop, _stopped) = mpsc::channel();
        let (done, result) = mpsc::channel();
        let (ready, started) = mpsc::channel();
        let thread = thread::spawn(move || {
            send(&output, vec![0.25]).unwrap();
            ready.send(()).unwrap();
            let outcome = send(&output, vec![0.5]);
            done.send(outcome.clone()).unwrap();
            outcome
        });
        let capture = Capture { events, stop, thread: Some(thread) };
        started.recv_timeout(Duration::from_secs(2)).unwrap();
        drop(capture);
        assert_eq!(result.recv_timeout(Duration::from_secs(2)).unwrap(), Err("audio receiver closed".into()));
    }

    #[test]
    fn resampler_finish_drains_partial_input_once_and_receiver_failure_propagates() {
        let (tx, rx) = mpsc::sync_channel(10);
        let mut converter = Converter::new(48_000).unwrap();
        converter.push(&vec![0.25; 1000], &tx).unwrap();
        converter.finish(&tx).unwrap();
        converter.finish(&tx).unwrap();
        drop(tx);
        let samples: Vec<_> = rx.into_iter().flat_map(|event| match event {
            CaptureEvent::Samples(samples) => samples,
            CaptureEvent::Error(error) => panic!("{error}"),
        }).collect();
        assert_eq!(samples.len(), 1000 * RATE / 48_000);
        let (tx, rx) = mpsc::sync_channel(1);
        drop(rx);
        let mut converter = Converter::new(RATE).unwrap();
        assert_eq!(converter.push(&[0.5], &tx), Err("audio receiver closed".into()));
    }

    #[test]
    fn converter_waits_for_a_slow_consumer() {
        let (tx, rx) = mpsc::sync_channel(1);
        send(&tx, vec![0.0]).unwrap();
        let sender = thread::spawn(move || send(&tx, vec![1.0]));
        for expected in [0.0, 1.0] {
            assert!(matches!(rx.recv_timeout(Duration::from_secs(2)), Ok(CaptureEvent::Samples(s)) if s == [expected]));
        }
        sender.join().unwrap().unwrap();
    }
}
