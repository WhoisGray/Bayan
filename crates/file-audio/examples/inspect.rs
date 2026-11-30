use std::path::Path;

fn main() -> Result<(), String> {
    let path = std::env::args().nth(1).ok_or("provide an audio path")?;
    let mut peak = 0.0_f32;
    let mut backends = Vec::new();
    let info = sttban_file_audio::decode_auto(
        Path::new(&path),
        |backend| backends.push(backend),
        |samples| {
            for sample in samples {
                peak = peak.max(sample.abs());
            }
            Ok(())
        },
    )?;
    println!(
        "backend={:?} (tried {backends:?}), source={} Hz, {} channel(s), output={} samples at 16000 Hz, peak={peak:.4}",
        info.backend, info.source_rate, info.source_channels, info.output_samples
    );
    Ok(())
}
