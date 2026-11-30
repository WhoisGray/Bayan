# Stitch design reference

Source: Stitch project "STTBan Offline Speech-to-Text" (ID 10342501091587049837), fetched 2026-11-30 through the Stitch MCP endpoint. Each screen has a `.png` screenshot and the generated `.html`. The generated pages use Tailwind from a CDN, Google-hosted fonts and invented figures (RTF, accuracy, power draw, a "Whisper Large-v3" engine, AES-256 history); those are reference only and are deliberately not reproduced.

Taken from the design: the dark surface palette, indigo primary and mint success colors, Inter and JetBrains Mono, compact 4-8 px radii, right-hand navigation for Persian, card-per-segment transcripts with timestamps, the format chips and the dashed drop area.

| Screen | File | In the application |
|---|---|---|
| صفحه اصلی | home | Implemented with real data only (engine, privacy, processor, ffmpeg, quick actions, last transcript). No history list, performance charts or dictation widget. |
| تبدیل زنده گفتار | live | Implemented: language, start/stop, status, segment cards with times, copy and export. No level meter, spectrum, WPM or latency stats, because the backend does not report them. |
| تبدیل فایل و پردازش دسته‌ای | files | Single-file flow with format chips and the ffmpeg note. No batch queue, ZIP export, drag-and-drop or per-file progress. |
| ویرایشگر صوت و متن | editor | Word-level correction (original text and timing kept), text version choice and export. No audio playback, waveform, speaker labels or custom dictionary. |
| منوبار و دسترسی سریع مک | menubar | Not implemented. |
