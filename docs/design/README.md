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

## Desktop studio in v0.2.0

The current workspace uses a petrol canvas, sea-glass waveform artwork and a matching launcher icon. The waveform identifies the two audio entry points. The capture and transcript screens use solid reading surfaces. The action bar samples the local backdrop and refracts it along an 11 px bevel, following the marked-backdrop approach demonstrated in [Glisse](https://glisse.kelvinzhang.com/). Its Vue implementation redraws on image load, resize and reading-direction changes. Pointer highlights and the 220 ms navigation entrance respect reduced motion. The sidebar mirrors in Persian and retains accessible button names in its compact icon layout.

ImageGen produced the two original raster assets. The studio brief was a row of upright sea-glass fins forming a sound wave on a dark petrol tabletop, leaving room for text. The icon brief was five polished aqua waveform bars on a dark rounded tile with transparent corners. The local WebP and native icon renditions ship in the application.
