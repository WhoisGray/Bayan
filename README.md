# Bayan

[فارسی](README.fa.md) · [Desktop releases](https://github.com/WhoisGray/Bayan/releases)

Bayan turns Persian and English speech into text on your computer. Open a recording, click a word to hear it in context, and export the corrected transcript as subtitles. For meetings, a floating caption window follows speech from your system audio. Speech recognition runs locally with TinyASR.

![English browser preview of the Bayan desktop workspace](docs/screenshots/bayan-en.png)

## From recording to subtitles

1. Open **File transcription** and choose an audio or video file. Playback becomes available as the file is decoded. For microphone input, open **Live transcription**.
2. In **Transcript editor**, click a word to play the available audio from its estimated start. Double-click to correct it. Bayan keeps the original words and timings so you can compare them with your edits.
3. Choose the original, normalized Persian, or edited text. Export SRT or WebVTT for subtitles, TXT or Markdown for reading, or JSON, CSV, or TSV for further processing.

The interface supports both reading directions and includes eight Persian fonts. For recurring names or terms, add replacements to the custom dictionary. Common formats including WAV, MP3, AAC/M4A and FLAC open directly. Opus may require a separate FFmpeg installation. If a WMA recording fails to open, convert it to WAV.

## Caption a meeting

Open **Live transcription → System audio captions → Open live captions**. Leave the language on original speech for live transcription. Resize the floating window or use **+** and **−** to adjust the text. Closing the window stops capture. Save the session text in the main window before starting the next session.

| System | System audio input |
| --- | --- |
| macOS 13 or later | Allow Bayan under **Privacy & Security → Screen & System Audio Recording**. |
| Windows | Bayan uses the default WASAPI output device. |
| Linux | Use a PulseAudio or PipeWire-Pulse output monitor with `parec` installed. On Debian and Ubuntu, install `pulseaudio-utils`. |

For optional caption translation, run [Ollama](https://ollama.com/) locally, download the model once with `ollama pull gemma3:4b`, then select Persian or English as the caption language. Bayan displays the original speech while the translation is being generated.

## Update Bayan

On macOS and Windows, Bayan checks for updates when it opens. You can also check from **About**. When a new version is available, download it, save any transcript you want to keep, then choose **Install and restart**. On Linux, download and install the new DEB from the releases page.

## Build from source

Install Node.js 22, Rust, and the [Tauri 2 prerequisites for your platform](https://v2.tauri.app/start/prerequisites/). From the repository root, fetch the pinned engine and its models, install dependencies, and start the desktop app.

```sh
git submodule update --init --recursive
npm ci
npm run tauri -- dev
```

Run `npm test` for the frontend suite and `cargo test --locked --manifest-path crates/asr-native/Cargo.toml` for the native worker. On macOS, `npm run tauri -- build --bundles app` creates the app under `apps/desktop/src-tauri/target/release/bundle/macos/`.

## Project status

An Apple Silicon build has been installed locally, and the desktop file workflow has produced a transcript and saved subtitles. Physical microphone capture, Windows and Linux installation, and release-wide network behavior still need verification. Word times are estimates. Review names and the start of each recording, where a Persian speech sample showed recognition errors. See the [known limitations](docs/KNOWN_LIMITATIONS.md), [speech checks](docs/REAL_SPEECH_SMOKE.md), and [development log](PROGRESS.md).

## Engine and license

Bayan is maintained by [WhoisGray](https://github.com/WhoisGray). It includes [TinyASR at commit `5144cc9`](https://github.com/dkaraush/tinyasr/tree/5144cc9dc6251fc6f451d59f3431e1664ab07fc3) and checks the bundled Persian–English recognition and voice activity models against their pinned SHA-256 hashes. TinyASR and its models are licensed under GPL-3.0-or-later. See [LICENSE](LICENSE) and the [third-party license review](docs/LICENSE_AUDIT.md).
