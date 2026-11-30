# SttBan

SttBan is a desktop speech-to-text application in development for Persian and English. It uses the [TinyASR](https://github.com/dkaraush/tinyasr) Zipformer engine directly from Rust, with a Tauri 2 desktop shell and a Vue interface. The goal is local transcription without an account or cloud service.

**Development status:** this is not yet a verified release. Microphone capture and file transcription are connected to the native worker, and the macOS bundle configuration includes the Persian-English and VAD models. An English speech fixture passed through the native worker. On the development Mac, the installed app opened and a file selected in its interface produced a transcript. Physical microphone capture has not been tested. See [PROGRESS.md](PROGRESS.md), [TASKS.md](TASKS.md), and [known limitations](docs/KNOWN_LIMITATIONS.md) for the latest verified state.

## Development

Build prerequisites are Node.js, Rust, and the [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/). On macOS these include Xcode or the Xcode command-line tools. The Node and Rust toolchains are needed to build from source, not to use a packaged application.

The TinyASR source must be available in `vendor/tinyasr` at commit `e034289132667fa8e87dd8d474a4dc59d447b2dc`. Its `models/en-fa.tzf.gz` and `models/silero_vad.onnx.gz` files are configured as bundled recognition and voice-activity models. The application checks each compressed file against its pinned SHA-256 before loading it. The model files and source carry upstream license obligations; do not substitute an unverified download.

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

SttBan is intended to run recognition locally after the required models are available. Network access is needed for development dependencies and fetching source; the complete application network behavior still needs release verification. Current upstream word times are estimates derived from recognition and VAD, not forced-alignment ground truth. A Persian test clip omitted its beginning and contained a spelling error; those errors also occurred with the upstream decoder. Persian-English word-level code-switching has not been established by the current tests.

The standalone WASM web build, complete upstream feature parity, long-file behavior, accuracy benchmarks, and other platform packages remain work in progress. See [feature parity](docs/FEATURE_PARITY.md) and [architecture](docs/ARCHITECTURE.md).

## CI and artifacts

GitHub Actions checks the frontend and Rust components on every push. Pushing a tag named `v*` also builds unsigned macOS app zips (Apple Silicon and Intel) and attaches them to a GitHub Release. Those builds are not Developer ID signed or notarized, and a hosted run of this release workflow has not been verified yet. A successful CI build is not a substitute for a microphone, speech accuracy, or installer smoke test on the target device.

## Attribution and license

SttBan is maintained by [whoisgray](https://github.com/whoisgray). It incorporates [TinyASR](https://github.com/dkaraush/tinyasr) at commit `e034289132667fa8e87dd8d474a4dc59d447b2dc`. TinyASR and its models are GPL-3.0-or-later; see [LICENSE](LICENSE) and the preliminary [license audit](docs/LICENSE_AUDIT.md) for the upstream and third-party notices. The dependency and distribution audit is not complete.
