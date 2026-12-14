# Preliminary license audit

## Limited current-pin check (2026-12-04)

The local submodule is pinned at `5144cc9dc6251fc6f451d59f3431e1664ab07fc3`, not the historical revision linked below. At this revision, the [upstream README](../vendor/tinyasr/README.md#L54-L58) declares GPL-3.0-or-later for TinyASR including `models/`, identifies Silero VAD as MIT, and describes YODAS v3 as CC BY 3.0 with per-source attribution in the dataset card. The [Cargo manifest](../vendor/tinyasr/Cargo.toml#L1-L5) declares `GPL-3.0-or-later`; the checkout's [LICENSE](../vendor/tinyasr/LICENSE#L1-L4) contains GPL version 3 text. These are upstream declarations, not an independent verification of each model's provenance or third-party rights. The changed VAD artifact hash and current pin are documented in [upstream analysis](UPSTREAM_ANALYSIS.md).

This check did not inventory transitive dependencies, fonts, codecs, model training sources or a particular distributable. Confirm applicable notices, corresponding source and attribution for the actual artifacts and obtain appropriate legal review before distribution. It is not a comprehensive audit or permission to release.

Local modification (2026-12-14): Bayan builds the engine with `patches/tinyasr-blank-penalty.patch`, a change to its GPL-3.0-or-later source that is itself GPL-3.0-or-later. Corresponding source for a release must include the patch, which is in this repository. No dependency or model was added.

## Historical note: `e034289132667fa8e87dd8d474a4dc59d447b2dc` (2026-11-30)

The following records the earlier revision; its links are historical, not the current pin.

Upstream's README states that TinyASR, including model files under `models/`, is licensed under GNU GPL version 3 or later. It identifies Silero VAD as MIT licensed and YODAS v3 as CC BY 3.0, with per-source attribution referenced by its dataset card. Consult the exact upstream license files and model provenance before distribution. The application and distribution must comply with applicable GPL obligations, including source availability and notices; do not relicense upstream code.

The pinned checkout contains `LICENSE`, a GPL-3.0 license text, and its Cargo manifest declares GPL-3.0-or-later. Its README extends that declaration to the model files, including the bundled `en-fa.tzf.gz`, `silero_vad.onnx.gz` and `tinylid.bin.gz`. Silero is separately identified upstream as MIT; preserve its notices and establish the model provenance and attribution requirements before distribution. Tauri, frontend packages, fonts, audio codecs, build tools, bundled model artifacts and their transitive dependencies require a complete license inventory. No installer is approved for distribution on the basis of this preliminary note. FFmpeg codec and distribution choices, if adopted, require separate review.

Sources: [TinyASR README](https://github.com/dkaraush/tinyasr/blob/e034289132667fa8e87dd8d474a4dc59d447b2dc/README.md), [upstream license](https://github.com/dkaraush/tinyasr/blob/e034289132667fa8e87dd8d474a4dc59d447b2dc/LICENSE), [Silero VAD](https://github.com/snakers4/silero-vad), [YODAS v3](https://huggingface.co/datasets/espnet/yodas3).

Fonts (added 2026-11-30): the interface bundles Vazirmatn, Estedad, Noto Naskh Arabic, Inter and JetBrains Mono (via @fontsource packages) and Sahel, Shabnam, Samim, Parastoo and Gandom (from their npm packages, copied to `apps/desktop/src/assets/fonts`). All are published under the SIL Open Font License 1.1; the license texts shipped with each package are kept in `apps/desktop/src/assets/fonts/licenses`. The fonts are not renamed or sold separately. This is a package-metadata and license-file check, not a legal review. ffmpeg, used only as an optional external converter and not distributed with the application, is LGPL/GPL depending on its build; bundling it would need a separate review of the chosen build and codecs.

## AI provider layer dependencies (2026-12-12)

From crate metadata, not a legal review. All are compatible with GPL-3.0-or-later.

- Direct: `keyring` 4.2.0 (MIT OR Apache-2.0), `reqwest` 0.13.5 (MIT OR Apache-2.0), `rustls` 0.23.48 (Apache-2.0 OR ISC OR MIT), `tokio` 1.54.1 (MIT). The last three were already locked through the updater and Tauri.
- New in the lockfile, all MIT OR Apache-2.0 unless noted: `aes`, `apple-native-keyring-store`, `block-padding`, `cbc`, `cipher`, `cmov`, `cpubits`, `ctutils`, `hkdf`, `hmac`, `inout`, `keyring-core`, `num`, `num-bigint`, `num-iter`, `num-rational`, `secret-service`, `tokio-macros` (MIT), `windows-native-keyring-store`, `zbus-secret-service-keyring-store`.
- TLS uses `ring` (Apache-2.0 AND ISC), already present. `aws-lc-rs`, the rustls default, is deliberately not enabled because it bundles OpenSSL-licensed code.
- No model is bundled or downloaded. The user's chosen provider and model have their own terms.

## History library dependencies (2026-12-13)

From crate metadata, not a legal review. All are compatible with GPL-3.0-or-later.

- Direct: `rusqlite` 0.32.1 (MIT) and `libc` 0.2 (MIT OR Apache-2.0, already locked).
- New in the desktop lockfile: `libsqlite3-sys` 0.30.1 (MIT), `ahash`, `fallible-iterator`, `fallible-streaming-iterator`, `hashbrown` 0.14, `hashlink` and `vcpkg` (all MIT OR Apache-2.0).
- `libsqlite3-sys` compiles the bundled SQLite 3.46.0, which is in the public domain.

## Dictation dependencies (2026-12-13)

From crate metadata, not a legal review. All are compatible with GPL-3.0-or-later. No model was added.

- Direct: `tauri-plugin-global-shortcut` 2.4.1 (Apache-2.0 OR MIT). On Windows and Linux only: `arboard` 3.7.0 (MIT OR Apache-2.0) and `enigo` 0.6.1 (MIT). The `tray-icon` feature of Tauri is now enabled.
- New in the lockfile, all MIT OR Apache-2.0 unless noted: `byteorder-lite` (Unlicense OR MIT), `clipboard-win` and `error-code` (BSL-1.0), `crunchy`, `fax`, `nom`, `os_pipe`, `tiff`, `tree_magic_mini`, `wayland-protocols-wlr` and `xkbcommon` (MIT), `fixedbitset`, `foldhash` (Zlib), `gethostname` (Apache-2.0), `global-hotkey`, `half`, `hashbrown` 0.15, `image`, `keyboard-types`, `memmap2`, `moxcms` and `pxfm` (BSD-3-Clause OR Apache-2.0), `petgraph`, `quick-error`, `weezl`, `windows` 0.61 and its `windows-*` crates, `wl-clipboard-rs`, `x11rb`, `x11rb-protocol`, `xkeysym`, `zune-core` and `zune-jpeg` (the last three also Zlib).
- On Linux the tray icon loads the system's AppIndicator library (LGPL) at run time. `xkbcommon` links the system's libxkbcommon (MIT), which GTK already needs.

## Speaker detection (2026-12-13)

From crate metadata and the publishers' statements, not a legal review. All are compatible with GPL-3.0-or-later.

- Direct: `polyvoice` 1.0.0 (MIT), pinned exactly, without its `download`, ONNX Runtime and VBx features. `sha2` 0.10 (MIT OR Apache-2.0) was already locked.
- New crates in the desktop lockfile: `polyvoice-kernels`, `realfft` and `winnow` 0.7 (MIT), and `matrixmultiply`, `ndarray`, `num-complex`, `primal-check`, `rawpointer`, `rten-base`, `rten-gemm`, `rten-parallel`, `rten-simd`, `rten-tensor`, `rustfft`, `ryf`, `strength_reduce`, `transpose`, `toml` 0.8 and its helper crates (MIT OR Apache-2.0).
- Models, downloaded by the user from polyvoice's GitHub release `models-int8-v2` and not distributed with Bayan:
  - `powerset_int8.onnx`, pyannote segmentation 3.0 converted to INT8, MIT, SHA-256 `175896d26f639933cd86906d2dd3e6796eddb23c1f719925a3949052da76183b`.
  - `resnet34_int8.onnx`, WeSpeaker ResNet34 converted to INT8, SHA-256 `24b58559fefb2af624a5d371c43ebae891a9a8ca363b2f9e7c31fd8e440a36b3`. The release manifest says Apache-2.0, while WeSpeaker says its VoxCeleb models follow that dataset's CC BY 4.0. Bayan treats it as CC BY 4.0 and credits WeSpeaker and VoxCeleb in the READMEs. Bundling it would need this settled first.
- sherpa-onnx (Apache-2.0) was considered and not used, because it adds the native ONNX Runtime library to every package.

2026-12-13 (Fast mode for files): no dependency or model was added.

2026-12-14 (noise reduction before recognition): `nnnoiseless` 0.5.2 (BSD-3-Clause) was added to `crates/asr-native`, with its default features off so that only the library is built. It is a Rust port of RNNoise and carries the RNNoise network weights in its source, under the same BSD-3-Clause licence (Xiph.Org, Mozilla, Jean-Marc Valin and the port's authors; see its `COPYING` and `AUTHORS`). BSD-3-Clause is compatible with GPL-3.0-or-later; the copyright notice and licence text must go with binary packages, so the crate's `COPYING` and `AUTHORS` are shipped as `apps/desktop/public/licenses/nnnoiseless-BSD-3-Clause.txt`, next to the Glisse notice. `rubato` 0.16.2 (MIT), already used for capture, is now also a direct dependency of `asr-native`. New packages this brings in: `easyfft`, `generic_singleton`, `anymap3`, `array-init`, `once_cell`, `parking_lot`, `parking_lot_core`, `lock_api`, `scopeguard`, `smallvec` (all MIT OR Apache-2.0; `anymap3` also offers BlueOak-1.0.0). The licences were read from the crates' own metadata, not from a legal review. No model file is downloaded or bundled for this feature.

2026-12-14 (faster checks): the `Checks` workflow uses the `Swatinem/rust-cache@v2` GitHub Action (LGPL-3.0, taken from memory of its repository and not checked here). It runs only on the CI runner and is not part of any package. It is referenced by tag, not pinned to a commit.
