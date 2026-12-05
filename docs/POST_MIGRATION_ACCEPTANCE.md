# Post-migration acceptance

**Acceptance status: not production-ready.** The automated checks below do not establish physical capture, full native window behavior, recognition accuracy, security or performance acceptance. Results are for the current working tree, not a release.

## Environment

2026-12-04, Apple M3 Pro, 18 GiB RAM, macOS 27.2 (26B123), arm64. TinyASR submodule is pinned at `5144cc9dc6251fc6f451d59f3431e1664ab07fc3`. Tests use local fixtures and mocks unless explicitly marked physical.

## Automated acceptance

- **Automated test passed:** ASR crate: 3 passed, 5 ignored in the default run; one additional opt-in pinned-model lifecycle test and one synthetic English speech test passed separately. Audio processing: 2 passed. File audio: 12 passed. Desktop Rust: 6 passed. Desktop `cargo check` passed with an upstream dead-code warning.
- **Automated test passed:** 22 frontend tests and the TypeScript/production build. The tests include mocked playback, serialization, overlapping word boundaries and listener registration; they do not replace native journey checks.
- **Automated test passed:** React store mocked delayed listener cleanup, restart, duplicate start and delivery of partial/commit/status events. This is not a native WebView or OS event test.
- **Automated test passed:** Pinned-model worker lifecycle with English/Persian silence, cancellation and invalid-input recovery, plus synthetic English speech. No microphone was used; see [audio QA](audio-qa.md).
- **Automated test passed:** Nine format fixtures ran without skips; synthetic bilingual export and mocked PCM seek, speed and cancellation passed. See [file/media QA](file-media-qa.md).
- **Automated test passed:** `npm audit` reports zero known vulnerabilities; this is not a comprehensive security audit.
- **Not tested:** physical microphone, permission prompts, device removal, real consecutive recordings, physical system audio and real meetings in the migrated app.
- **Not tested:** real native file picker, migrated window playback and export, caption close/reopen, WebKit refraction, native shutdown and target-platform installation.
- **Not tested:** complete listener behavior under real Tauri windows, React rendering under long sessions, memory leak acceptance, and actual bilingual recognition accuracy. See individual QA reports for narrower fixture results.

## End-to-end checklist

- Live: **Not tested** end to end on a physical microphone; automated event delivery is narrower than capture and recognition.
- File: **Not tested** end to end through the migrated native UI.
- Captions: **Not tested** end to end with physical system output through the migrated native UI.
- Large transcripts: **Not tested** end to end with playback, scrolling, editing and memory inspection in the native UI. Search is not implemented and cannot be benchmarked as a current feature.

## Measurements

**Implemented / measured in Node, not accepted for production performance:** a single post-fix sample rendered 20,000 one-word segments server-side in 552.04 ms and derived one edit in 39.50 ms. The reported Node heap delta after clear and GC was 2.10 MiB; that does not establish absence of leaks. The final build's JavaScript totaled 499,700 bytes raw, 155,564 gzip and 134,550 Brotli. Main plus lazy Home was 476,172 raw / 146,048 gzip / 125,993 Brotli bytes. The previous two chunk sizes do not establish the earlier total or initial payload. Method, all segment sizes and limitations are in [performance QA](performance-qa.md).

**Not tested:** WebKit frame timing, actual React render counts, interactive editing/scroll latency, native process memory, physical playback and search latency.

## Failures and limitations

An initial lifecycle-test run failed because Vite externalized the modules intended for mocking; configuring the test to bundle those imports fixed the test harness, and the focused test subsequently passed. This was a test-harness failure, not evidence of a native runtime failure. No release, tag or push was made. Hardware, UI and performance checks remain separate from test-suite status.

The independent review identified three defects: commands could start before listeners were ready, clearing a session retained cached transcript references, and overlapping words could leave playback highlighting stale. The readiness gate and boundary selector have focused automated coverage; a store test also checks that clearing produces an empty transcript. It does not prove garbage collection. Native timing and memory behavior remain unverified. The window agent's manual procedure is in [window QA](window-qa.md).
