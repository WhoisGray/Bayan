<div align="center">

<img src="apps/desktop/src-tauri/icons/128x128@2x.png" alt="Bayan icon" width="112">

# Bayan

**Private Persian and English speech-to-text that runs on your own computer.**

Transcribe recordings, fix words by ear, export subtitles and caption live meetings.<br>
Speech recognition is local: your audio stays on your machine.

[![Latest release](https://img.shields.io/github/v/release/WhoisGray/Bayan?label=release)](https://github.com/WhoisGray/Bayan/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/WhoisGray/Bayan/total)](https://github.com/WhoisGray/Bayan/releases)
[![Stars](https://img.shields.io/github/stars/WhoisGray/Bayan?style=flat)](https://github.com/WhoisGray/Bayan/stargazers)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](LICENSE)
![Platforms: macOS, Windows, Linux](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)

[**فارسی**](README.fa.md) · [**Download**](#download) · [How it works](#from-recording-to-subtitles) · [Build from source](#build-from-source) · [Contribute](#contribute)

⭐ If Bayan is useful to you, a star helps other Persian speakers find it.

</div>

<!-- A short screen recording (click a word to hear it, live captions) belongs here: docs/screenshots/demo.gif -->
![English browser preview of the Bayan desktop workspace](docs/screenshots/bayan-en.png)

## Why Bayan

- 🔒 **Local recognition.** Persian and English speech is recognized on your computer with TinyASR. No account and no upload.
- 🎧 **Edit by ear.** Click a word to hear it in context, double-click to correct it. The original words and timings are kept.
- 🎬 **Subtitles and more.** Export SRT or WebVTT, TXT or Markdown, or JSON, CSV and TSV.
- 💬 **Live meeting captions.** A floating window follows speech from your system audio.
- 👥 **Who said what.** Name speakers, merge them, and keep the names in your exports.
- ⌨️ **Dictation in any app.** Press a shortcut and speak into the app you are using.
- ✨ **Summaries and translation with your own AI.** Use Ollama or LM Studio on your computer, or an online provider you choose.
- ↔️ **Made for Persian.** Right-to-left interface, eight Persian fonts, Persian text normalization and a custom dictionary.

## Download

[**Download the latest release**](https://github.com/WhoisGray/Bayan/releases/latest) · [Browse older versions](https://github.com/WhoisGray/Bayan/releases)

| Your computer | Download | How to choose |
| --- | --- | --- |
| Mac with Apple silicon (M1/M2/M3/M4 or newer) | [macOS ARM64 DMG](https://github.com/WhoisGray/Bayan/releases/latest/download/Bayan-macos-arm64.dmg) | Apple menu → **About This Mac** → **Chip** |
| Mac with Intel processor | [macOS Intel DMG](https://github.com/WhoisGray/Bayan/releases/latest/download/Bayan-macos-x64.dmg) | Apple menu → **About This Mac** → **Processor** |
| Windows x64 | [Windows installer](https://github.com/WhoisGray/Bayan/releases/latest/download/Bayan-windows-x64-setup.exe) | 64-bit Intel/AMD PC |
| Debian/Ubuntu x64 | [Linux DEB](https://github.com/WhoisGray/Bayan/releases/latest/download/Bayan-linux-amd64.deb) | 64-bit Intel/AMD PC |

The [release assets](https://github.com/WhoisGray/Bayan/releases/latest) include matching `.sha256` files. After downloading both the installer and its checksum, verify on macOS with `shasum -a 256 ~/Downloads/Bayan-macos-arm64.dmg` (substitute `Bayan-macos-x64.dmg` for an Intel Mac). Compare the output hash to the matching `.sha256` file on the **same release**; if it differs, do not install. Bayan has mostly been tested on Apple silicon Macs; see [project status](#project-status).

<details>
<summary><b>Install on macOS (unsigned app / Gatekeeper warning)</b></summary>

1. Download the DMG for your Mac from the release links above. Verify its checksum if possible. Open the DMG and drag **Bayan** into **Applications**.
2. In Finder, open **Applications → Bayan**. If macOS blocks it because it cannot verify the developer, dismiss the warning.
3. Open **System Settings → Privacy & Security**, scroll to **Security** and click **Open Anyway** for Bayan. Confirm **Open** when prompted. This option may appear only after the first blocked attempt; repeat for a newly downloaded version if necessary.

Bayan is not notarized with an Apple Developer ID. Use this exception only for a release you trust; do not disable Gatekeeper globally. If the **Open Anyway** option is unavailable and you have verified the downloaded file, this Terminal command removes the quarantine attribute **only from Bayan**, not from other apps:

```sh
xattr -dr com.apple.quarantine /Applications/Bayan.app
```

If macOS reports that the app is damaged or the checksum differs, download it again instead of bypassing the warning.

</details>

<details>
<summary><b>Updating Bayan</b></summary>

On macOS and Windows, Bayan checks for updates when it opens. You can also check from **About**. When a new version is available, download it, save any transcript you want to keep, then choose **Install and restart**. On Linux, download and install the new DEB from the releases page.

</details>

## From recording to subtitles

1. Open **File transcription** and choose an audio or video file. Playback becomes available as the file is decoded. For microphone input, open **Live transcription**.
2. In **Transcript editor**, click a word to play the available audio from its estimated start. Double-click to correct it. Bayan keeps the original words and timings so you can compare them with your edits.
3. Choose the original, normalized Persian, or edited text. Export SRT or WebVTT for subtitles, TXT or Markdown for reading, or JSON, CSV, or TSV for further processing.

The interface supports both reading directions and includes eight Persian fonts. For recurring names or terms, add replacements to the custom dictionary. Common formats including WAV, MP3, AAC/M4A and FLAC open directly. Opus may require a separate FFmpeg installation. If a WMA recording fails to open, convert it to WAV.

## Caption a meeting

Open **Live transcription → System audio captions → Open live captions**. Leave the language on original speech for live transcription. Resize the floating window or use **+** and **−** to adjust the text. Closing the window stops capture. Save the session text in the main window before starting the next session.

<details>
<summary><b>System audio setup for macOS, Windows and Linux</b></summary>

| System | System audio input |
| --- | --- |
| macOS 13 or later | Allow Bayan under **Privacy & Security → Screen & System Audio Recording**. |
| Windows | Bayan uses the default WASAPI output device. |
| Linux | Use a PulseAudio or PipeWire-Pulse output monitor with `parec` installed. On Debian and Ubuntu, install `pulseaudio-utils`. |

</details>

## More features

<details>
<summary><b>Summaries and caption translation</b></summary>

Both use an AI model you choose under **Settings → AI connection**: [Ollama](https://ollama.com/) or LM Studio on this computer, OpenRouter, OpenAI, or any other OpenAI-compatible server. Enter an API key if the provider needs one, choose a model and press **Test connection**. Keys are kept in the system password store. Before transcript text goes to an online provider, Bayan names the host and asks once.

To summarize, open the editor, choose a summary type and language, then press **Summarize**. The result can be copied or saved as Markdown. Long transcripts take several requests, which paid providers charge for.

To translate captions, select Persian or English as the caption language. An online provider then receives the caption text continuously while captions run. Bayan displays the original speech while the translation is being generated.

</details>

<details>
<summary><b>Speakers</b></summary>

Bayan can show who said what. Click a speaker's name on a segment to rename them everywhere, give the segment to someone else, or merge two speakers. Every step can be undone, and exports include the names.

- **Stereo files:** choose **Each channel is one speaker** before opening a recording with one person per channel.
- **Meetings:** choose **Live transcription → Record a meeting**. Your microphone becomes "Me" and the computer's sound becomes "Others". Wear headphones, or your microphone picks them up too.
- **Other recordings:** choose **Detect speakers** after transcription. The first time, Bayan asks before it downloads an 8.4 MB model from GitHub. Your audio stays on your computer.

</details>

<details>
<summary><b>History</b></summary>

Turn on **Settings → Save history** to keep finished transcripts with their word times, edits and summaries. It is off by default. Open **History** to search all transcripts, or to open, rename or delete one. Everything stays on your computer, but the saved text is not encrypted and audio is not saved. Turning history off keeps what is already there.

</details>

## Build from source

Install Node.js 22, Rust, and the [Tauri 2 prerequisites for your platform](https://v2.tauri.app/start/prerequisites/). From the repository root, fetch the pinned engine and its models, install dependencies, and start the desktop app.

```sh
git submodule update --init --recursive
git -C vendor/tinyasr apply ../../patches/tinyasr-blank-penalty.patch
npm ci
npm run tauri -- dev
```

Run `npm test` for the frontend suite and `cargo test --locked --manifest-path crates/asr-native/Cargo.toml` for the native worker. On macOS, `npm run tauri -- build --bundles app` creates the app under `apps/desktop/src-tauri/target/release/bundle/macos/`.

## Project status

An Apple Silicon build has been installed locally, and the desktop file workflow has produced a transcript and saved subtitles. Physical microphone capture, Windows and Linux installation, and release-wide network behavior still need verification. Word times are estimates. Review names and the start of each recording, where a Persian speech sample showed recognition errors. See the [known limitations](docs/KNOWN_LIMITATIONS.md), [speech checks](docs/REAL_SPEECH_SMOKE.md), and [development log](PROGRESS.md).

## Contribute

Bayan is a small project and every report helps.

- **Found a problem?** [Open an issue](https://github.com/WhoisGray/Bayan/issues/new) with your system, the Bayan version and what happened.
- **On Windows or Linux?** Those builds need testers most. Install Bayan, try a recording, and tell us what worked and what did not.
- **Have a Persian recording that Bayan gets wrong?** Describe the kind of speech (accent, noise, number of speakers) in an issue. Do not attach private audio.
- **Want to send code?** Read the [architecture notes](docs/ARCHITECTURE.md) and open a pull request. Contributions are accepted under GPL-3.0-or-later.

And if you like where Bayan is going, [give it a star ⭐](https://github.com/WhoisGray/Bayan/stargazers) and share it with someone who works with Persian audio.

## Engine and license

Bayan is maintained by [WhoisGray](https://github.com/WhoisGray). It includes [TinyASR at commit `5144cc9`](https://github.com/dkaraush/tinyasr/tree/5144cc9dc6251fc6f451d59f3431e1664ab07fc3) and checks the bundled Persian–English recognition and voice activity models against their pinned SHA-256 hashes. TinyASR and its models are licensed under GPL-3.0-or-later. See [LICENSE](LICENSE) and the [third-party license review](docs/LICENSE_AUDIT.md).

Speaker detection uses [polyvoice](https://github.com/ekhodzitsky/polyvoice) (MIT) with [pyannote segmentation 3.0](https://huggingface.co/pyannote/segmentation-3.0) (MIT) and a [WeSpeaker](https://github.com/wenet-e2e/wespeaker) voice model trained on [VoxCeleb](https://www.robots.ox.ac.uk/~vgg/data/voxceleb/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), both converted to INT8 by the polyvoice project.
