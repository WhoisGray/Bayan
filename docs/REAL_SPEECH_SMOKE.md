# Real-speech smoke tests

Tested on 2026-11-30 on the local Apple Silicon development machine with the pinned TinyASR `en-fa` and Silero models. These are individual examples, not an accuracy or performance benchmark. The test harness is `crates/asr-native/tests/speech.rs`; its speech tests are ignored unless explicitly invoked with local fixture and model paths. Input audio is processed locally.

## English

LibriSpeech `1272-128104-0000`, from the `hf-internal-testing/librispeech_asr_dummy` clean validation split. [Dataset source](https://huggingface.co/datasets/hf-internal-testing/librispeech_asr_dummy). Reference: “MISTER QUILTER IS THE APOSTLE OF THE MIDDLE CLASSES AND WE ARE GLAD TO WELCOME HIS GOSPEL”. Native Symphonia/Rubato file decoding followed by the worker produced “Mr. Quilter is the apostle of the middle classes and we are glad to welcome his gospel.” The test checked the presence of “apostle” and that word times were finite, ordered within each word, and bounded by audio duration. This does not verify alignment accuracy.

## Persian

[ManaTTS](https://github.com/MahtaFetrat/ManaTTS-Persian-Speech-Dataset), sample `106-10.wav`; its dataset README states CC0 1.0. Its metadata reference is «تهران بوده‌اند. زهرا علی‌اکبری، زاده شهر کازرون (یک هزار و سیصد و پنجاه و چهار)» and rates alignment quality `MIDDLE`. Native decoding followed by the worker produced «زهرا علی اکبری زاده شهر کاذرون ۱۳۵۴». An assertion requiring «تهران» failed: the output omitted the beginning and misspelled کازرون. An independently FFmpeg-resampled PCM version yielded the same worker output; direct upstream `Session` with that same PCM also yielded the same output. This is reproducible with the upstream streaming configuration and is not evidence that the new decoder caused it. The audio opening has not been independently verified by a listener, so the reference and its MIDDLE rating should not be treated as ground truth. The source metadata's separate ASR hypothesis begins «هران بودند», which supports, but does not verify, the supplied reference.

Neither sample covers live microphone capture, mixed-language switching, long files, Persian word timing accuracy, noise, or general recognition accuracy. The English WAV SHA-256 is `799f78ed4beb4de7ceae3a809262d4ce242394342ccd1d58cef7d49dbc2def46`; the Persian WAV SHA-256 is `751d64339ac5e62ae5128bde5a2eed0725896dd789848718e6a8615917692cde`. The test fixtures remain in temporary local storage and are not bundled or redistributed.
