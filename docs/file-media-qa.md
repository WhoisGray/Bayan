# File and media QA

2026-12-04, macOS development host. These checks do not establish post-migration end-to-end behavior in the Tauri window.

## Automated test passed

- `cargo test --manifest-path crates/file-audio/Cargo.toml`: 12 passed. An additional `cargo test --manifest-path crates/file-audio/Cargo.toml --test formats -- --nocapture` ran all nine format tests with no skips. FFmpeg was at `/opt/homebrew/bin/ffmpeg`. Two-second generated sine fixtures exercised native MP3, AAC/M4A, Vorbis and FLAC decoding, FFmpeg fallback for Opus/Ogg, Opus/WebM and AC3, cancellation of FFmpeg decoding, and corrupt input. The suite checks output sample count within 1,600 of 32,000 samples and backend transitions.
- `node --test tests/transcript-utils/bilingual-export-qa.test.mjs tests/transcript-utils/pcm-playback.test.mjs`: 2 passed. The export test covers all seven formats with synthetic Persian/English words, edited and original versions, join flags and subtitle times. The mocked Web Audio test checks 2.5-second seek mapping to sample 40,000, 1.5× rate, PCM conversion, stop/disconnect, and cancellation of an outstanding read.

## Not tested

- Native file picker, file-progress UI, actual file transcription after the React migration, and audio/video playback in the macOS WebView.
- Persian and English real-speech file recognition, exact timestamp alignment, physical audio output, pause/resume and waveform interaction, large files and memory consumption. The sine inputs above are format fixtures, not speech or transcription-quality tests.
- Export through the native save dialog and file contents on disk. The automated export test exercises transcript serialization, not Tauri IPC or the dialog.

Older speech observations are in `REAL_SPEECH_SMOKE.md`; they predate this React acceptance run and do not prove the current UI journey.
