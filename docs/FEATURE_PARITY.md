# Feature parity

The source inspected is `vendor/tinyasr/web/index.html` at pinned revision `e034289132667fa8e87dd8d474a4dc59d447b2dc`. The table covers the observed relevant frontend behavior, not just README claims. Status is intentionally conservative: no desktop feature is counted complete without a corresponding passing test.

| Observed upstream web behavior | Desktop status | Required verification |
| --- | --- | --- |
| Start/stop microphone and display listening state | Not verified | Microphone lifecycle and permission test |
| Raw microphone capture fallback when silent, warning naming input | Not verified | Silent input and fallback test |
| Model and recognition language selectors; remembered variants | Not verified | Selection and restart tests |
| Auto language detection through separate tinylid WASM model, speech-only windows and confidence display | Not verified | LID fixture and fallback tests; distinct from TinyASR multi-language selection |
| Download model on first use, progress, gzip decompression, reuse loaded models | Not verified | Integrity, download error, offline and reuse tests |
| Partial open/tail display; append final commits; reset on LID replay; language status | Not verified | Streaming event sequence and replay tests |
| Full-context recognition for imported audio/video; file progress and RTF | Not verified | File fixture, accurate duration and progress tests |
| Browser file picker and drag-and-drop (first file) | Not verified | Import tests |
| Browser decode/downmix/resample to 16 kHz; supports browser codecs | Not verified | Format and resampling tests |
| Clear transcript, including during recording | Not verified | Clear-in-flight test |
| Multiple recording paragraphs, each associated with its own audio | Not verified | Multi-session playback test |
| Save last recording as 16 kHz PCM WAV | Not verified | WAV round-trip test |
| Audio/video player, click word to seek/play, playback highlight | Not verified | Timestamp synchronization test |
| Transcript scroll follows output until user scrolls away; automatic RTL per paragraph | Not verified | Scroll, Persian and mixed-direction tests |
| WASM worker, SIMD/relaxed-SIMD selection, multithreaded helper workers with single-thread fallback | Not verified | Backend parity and feature detection tests |
| Error/status messages and model/language identification display | Not verified | Worker and model failure tests |

The page explicitly configures beam width 1 for its full-context passes; the engine default is 4. It buffers complete imported files and recording chunks in memory. Upstream EOU events are emitted but this frontend does not display them. The requested desktop feature set is broader than this observed web UI; missing desktop items are tracked separately in TASKS.md.
