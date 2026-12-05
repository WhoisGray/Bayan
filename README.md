# Bayan

[راهنمای فارسی](README.fa.md) · [Download desktop packages](https://github.com/WhoisGray/sttban/releases/latest)

Bayan is a desktop speech-to-text application in development for Persian and English. It uses the [TinyASR](https://github.com/dkaraush/tinyasr) Zipformer engine directly from Rust, with a Tauri 2 desktop shell and a React interface. The goal is local transcription without an account or cloud service.

**Development status:** this is not yet a verified release. Microphone capture and file transcription are connected to the native worker, and the macOS bundle configuration includes the Persian-English and VAD models. An English speech fixture passed through the native worker. On the development Mac, the installed app opened and a file selected in its interface produced a transcript. Physical microphone capture has not been tested. See [PROGRESS.md](PROGRESS.md), [TASKS.md](TASKS.md), and [known limitations](docs/KNOWN_LIMITATIONS.md) for the latest verified state.

Choose **Frosted** or **Clear** under **Settings → Home glass**.

![Bayan running on macOS](docs/screenshots/sttban-macos.png)

## Playback and meeting captions

Choose a recording in **File transcription**. Play, pause or seek anywhere in the decoded portion while the waveform and transcript grow. Selecting a timed word plays from that point.

In **Live transcription**, choose a caption language under **System audio captions** and select **Open live captions**. Drag the title bar to move the window above your meeting, drag its edges to resize, or use the plus and minus buttons to change the text size. Closing the window stops capture. The default shows the original Persian or English speech. After capture ends, select **Save session text (TXT)** in the main window to keep the transcript before starting another session.

For translated captions, run [Ollama](https://ollama.com/) on this computer, install its model once with `ollama pull gemma3:4b`, and select Persian or English. Start the Ollama app or run `ollama serve` if the local service is stopped. Bayan sends caption text to the local service using `curl` and keeps showing the original while the translation is generated. Translation speed depends on the device.

System audio uses ScreenCaptureKit on macOS 13 or later (allow Bayan under **Privacy & Security → Screen & System Audio Recording**), the default WASAPI output on Windows, and the default PulseAudio/PipeWire-Pulse monitor on Linux (`parec`, provided by `pulseaudio-utils` on Debian/Ubuntu). On Linux, the compositor controls whether a window can stay above other apps. These changes are in the source tree after v0.1.1.

## Development

Build prerequisites are Node.js, Rust, and the [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/). On macOS these include Xcode or the Xcode command-line tools. The Node and Rust toolchains are needed to build from source, not to use a packaged application.

The TinyASR source must be available in `vendor/tinyasr` at commit `5144cc9dc6251fc6f451d59f3431e1664ab07fc3`. Its `models/en-fa.tzf.gz` and `models/silero_vad.onnx.gz` files are configured as bundled recognition and voice-activity models. The application checks each compressed file against its pinned SHA-256 before loading it. The model files and source carry upstream license obligations; do not substitute an unverified download.

From the repository root:

```sh
npm ci
npm test
npm run build
cargo test --manifest-path crates/asr-native/Cargo.toml
cargo test --manifest-path crates/audio-processing/Cargo.toml
cargo test --manifest-path crates/file-audio/Cargo.toml
npm run tauri -- dev
```

The frontend, native worker, microphone processing, and file decoding tests exercise different components. A successful build or test run alone does not establish speech accuracy or a working packaged application.

To build a macOS app bundle on a compatible macOS host:

```sh
npm run tauri -- build --bundles app
```

The bundle is written beneath `apps/desktop/src-tauri/target/release/bundle/macos/`. An Apple Silicon build measured 44.51 MiB, was locally ad-hoc signed, and was installed as `/Applications/SttBan.app` on the development Mac. These are observations from one build, not guarantees for other machines. Developer ID signing and Apple notarization have not been performed.

## Languages, fonts and audio formats

The interface is available in Persian and English; the switch is in Settings and also changes the reading direction. Eight Persian fonts (Vazirmatn, Estedad, Sahel, Shabnam, Samim, Parastoo, Gandom and Noto Naskh Arabic) are bundled and work offline. Each transcript segment is checked on its own: Arabic-script text is shown right to left in the chosen Persian font, and other text left to right in Inter.

WAV, MP3, AAC/M4A, FLAC, Ogg Vorbis, CAF and AIFF (and MP4/MOV/MKV/WebM containers holding them) are decoded in the application. Opus and other formats are converted by [ffmpeg](https://ffmpeg.org) when it is installed (for example `brew install ffmpeg`); conversion streams into recognition, so there is no temporary file and no waiting for the whole file. The application does not bundle ffmpeg yet.

## Privacy and scope

Bayan is intended to run recognition locally after the required models are available. Network access is needed for development dependencies and fetching source; the complete application network behavior still needs release verification. Current upstream word times are estimates derived from recognition and VAD, not forced-alignment ground truth. A Persian test clip omitted its beginning and contained a spelling error; those errors also occurred with the upstream decoder. Persian-English word-level code-switching has not been established by the current tests.

The standalone WASM web build, complete upstream feature parity, long-file behavior, accuracy benchmarks, and other platform packages remain work in progress. See [feature parity](docs/FEATURE_PARITY.md) and [architecture](docs/ARCHITECTURE.md).

## CI and artifacts

The v0.1.1 release workflow packaged only macOS. The updated workflow builds macOS ZIPs for Apple Silicon and Intel, a Windows x64 NSIS installer, and an amd64 Debian package. Pushes to `main` and manual runs upload artifacts to Actions. Pushing a `v*` tag publishes all four packages and their SHA-256 checksums together after all package jobs succeed. The Windows and Linux installers still need a hosted build and installation test.


## Attribution and license

Bayan is maintained by [whoisgray](https://github.com/whoisgray). It incorporates [TinyASR](https://github.com/dkaraush/tinyasr) at commit `5144cc9dc6251fc6f451d59f3431e1664ab07fc3`. TinyASR and its models are GPL-3.0-or-later; see [LICENSE](LICENSE) and the preliminary [license audit](docs/LICENSE_AUDIT.md) for the upstream and third-party notices. The dependency and distribution audit is not complete.
