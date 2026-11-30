# Native microphone capture

This crate opens a CPAL input stream only when `Capture::start` is called. A dedicated capture thread downmixes input and uses a Rubato band-limited resampler to produce mono 16 kHz Float32 samples for TinyASR. Device input and output queues are bounded; overflow terminates capture and reports an error instead of silently losing samples.

Consume `CaptureEvent::Samples` and `CaptureEvent::Error` from `events` on a background coordinator. To stop, call `request_stop()`, continue consuming events until the channel disconnects (this includes the resampler tail), then call `join()` and inspect its result. Do not send `Finish` to TinyASR before the channel is drained. Dropping the handle requests stop but does not wait for it. Use `input_devices()` to list device names, or pass `None` for the system default.

The macOS unit tests cover conversion length for 16 kHz, 44.1 kHz and 48 kHz inputs and explicit bounded queue overflow. Physical microphone capture, permission prompts, all supported sample formats, hot-unplug, and timing against annotated recordings require further verification. Resampling delay is removed from the output stream, but timestamp accuracy remains dependent on the OS audio device and TinyASR's estimated word alignment.
