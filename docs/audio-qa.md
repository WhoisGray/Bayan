# Live audio QA — 2026-12-04

Status: automated test passed for the limited cases below; physical capture and recognition acceptance are not tested.

- `cargo test --manifest-path crates/audio-processing/Cargo.toml`: 2 passed. Synthetic sine streams at 16, 44.1 and 48 kHz yield 16,000 finite samples for one second; a bounded channel test exercises a slow consumer.
- `TINYASR_TEST_ASR=.../vendor/tinyasr/models/en-fa.tzf.gz TINYASR_TEST_VAD=.../vendor/tinyasr/models/silero_vad.onnx.gz cargo test --manifest-path crates/asr-native/Cargo.toml --test live_qa -- --ignored --nocapture`: 1 passed. The pinned-hash worker loaded, reported 16 kHz and en/fa support, rejected invalid and duplicate-session commands, recovered, handled sequential English and Persian **silence** sessions with cancel and finish, and shut down. This does not test Persian speech recognition.
- Generated `/tmp/sttban-qa-english.aiff` with macOS `say -v Samantha` using “Hello world, this is a test of speech recognition.” Ran the existing ignored `recognizes_speech_through_streaming_worker` test with that file, `TINYASR_TEST_LANGUAGE=en` and `TINYASR_TEST_CONTAINS=hello`: 1 passed; returned the full sentence and valid timestamp bounds. This is synthetic English speech, not a microphone, human-voice accuracy, or long-session test.

No Persian synthetic voice was listed by the installed `say -v '?'` command. No physical microphone was accessed. Microphone permission, device selection/disconnection, real Persian and English live speech, long capture, actual hardware callback behavior and UI responsiveness remain not tested. The independent worker test does not verify Tauri capture or session ownership.
