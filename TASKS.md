# Tasks

Status values: TODO, IN_PROGRESS, BLOCKED, REVIEW, DONE. All unlisted release requirements remain TODO; this is an initial breakdown, not a release checklist.

| ID | Description | Priority | Owner | Dependencies | Acceptance criteria | Status | Files | Tests | Blockers / next action |
|---|---|---|---|---|---|---|---|---|---|
| T01 | Audit pinned upstream source and licenses | P0 | 01 | checkout | Inspect source, web features, models and licensing; document evidence | IN_PROGRESS | docs/ | None | Full audit pending |
| T02 | Native TinyASR worker | P0 | 02 | T01, Rust | Bounded worker preserves stream events and word timing; native tests pass | IN_PROGRESS | crates/asr-native/ | Unit tests and real speech tests | Broader accuracy and streaming boundary evaluation pending |
| T03 | Native audio capture and decoding | P0 | 04 | Rust, T02 | CPAL, Symphonia, Rubato; bounded streaming and timing tests | IN_PROGRESS | crates/audio-processing/ | Capture and decoding unit tests passed | Physical microphone and media coverage pending |
| T04 | Tauri application | P0 | 05, 06 | T02, T03 | Secure Tauri commands, model and audio connection, live and file transcription | IN_PROGRESS | apps/desktop/ | Frontend build, macOS bundle and file workflow exercised | Live microphone and full parity pending |
| T05 | Transcript utilities | P0 | 07, 08 | upstream timestamp semantics | Preserve raw words and timing, export formats, real fixture tests | REVIEW | packages/transcript-utils/, tests/ | Node unit tests | Verify spacing and actual upstream timing |
| T06 | Native ARM64 performance | P2 | 03 | working engine and fixtures | Record reproducible measured CPU and memory results | BLOCKED | docs/ | None | Working native integration and models required |
| T07 | Security and privacy | P1 | 09 | integrated app | Audit capabilities, commands, data and dependencies | TODO | docs/ | None | Integration needed |
| T08 | Packaging and CI | P0 | 10 | Rust, native integration | macOS ARM64 package smoke-tested; other platforms build | IN_PROGRESS | .github/, apps/desktop/src-tauri/ | Local Apple Silicon .app built, signed ad hoc and installed | Hosted workflows, notarization and other platforms pending |
| T09 | Standalone web and upstream parity | P0 | 01, 06 | T01 | Match documented upstream behavior and test WASM | TODO | docs/FEATURE_PARITY.md | None | Complete audit and integrate |
| T10 | SQLite, history, settings, dictionary, exports, localization and desktop features | P1 | 04–10 | T02–T04 | Requirements in original brief tested | TODO | None | None | Working transcription |
| T11 | Accuracy and benchmark reports | P1 | 03, 08 | models, licensed fixtures, hardware | Raw/normalized accuracy and measured performance; no invented results | BLOCKED | None | None | Models and test datasets needed |
| T12 | Bilingual interface, Persian fonts, per-segment RTL/LTR | P0 | 05, 06 | T04 | Persian/English UI switch; Persian font chosen automatically for Arabic-script text; direction per segment | REVIEW | apps/desktop/src/, packages/transcript-utils/ | Node tests for detection; headless Chrome with mocked backend | Check inside the real Tauri window and on Windows/Linux webviews |
| T13 | Wider audio format coverage with ffmpeg fallback | P0 | 04 | T03 | Opus and other formats open; conversion overlaps recognition; clear error without ffmpeg | REVIEW | crates/file-audio/, apps/desktop/src-tauri/ | 9 format tests, real speech WAV vs Opus | Bundle ffmpeg with the app (license review), test the picker and pipeline in the app window |
| T14 | Stitch design implementation | P1 | 05 | T04, T12 | Screens from the Stitch project reproduced where backed by real features | IN_PROGRESS | apps/desktop/src/, docs/design/ | Visual check in headless Chrome | Playback, waveform and word seek built (headless check only); menu-bar companion, diarization, batch queue, history and dictionary screens not built |
