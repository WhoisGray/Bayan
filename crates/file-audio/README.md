# Native file audio

`decode_file` reads an audio track through Symphonia in packets, downmixes to mono and streams 16 kHz f32 blocks through a callback. Rubato performs band-limited sample rate conversion when necessary. Returning an error from the callback aborts decoding. `AudioInfo.output_samples` reports the number of samples delivered, so callers can compute decoded duration at 16 kHz. No FFmpeg executable is required.

Tests cover generated stereo PCM WAV, resampling with an impulse at 44.1 and 48 kHz, exact output duration, and callback cancellation. Symphonia's enabled codecs are not a guarantee that every container/codec combination is supported; Opus is not decoded by this version. Container timeline edits, discontinuities and exact audio-video sync require further verification. Decode failures are returned instead of silently skipping damaged packets.
