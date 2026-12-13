//! Optional ffmpeg fallback for formats the native decoder cannot read (for example Opus).
//! ffmpeg decodes, downmixes and resamples to 16 kHz mono f32 PCM on a pipe, so conversion
//! and recognition run concurrently with bounded memory and no temporary file.
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;

use crate::{AudioInfo, Backend, SAMPLE_RATE};

const READ_BYTES: usize = 16 * 1024;
const STDERR_LIMIT: usize = 4 * 1024;

#[derive(Clone, Debug)]
pub struct Info {
    pub path: PathBuf,
    pub version: String,
}

fn executable_names() -> &'static [&'static str] {
    if cfg!(windows) {
        &["ffmpeg.exe"]
    } else {
        &["ffmpeg"]
    }
}

fn is_runnable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn candidates() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    // An explicit override, then a copy shipped with the application.
    if let Some(explicit) = std::env::var_os("STTBAN_FFMPEG") {
        return vec![PathBuf::from(explicit)];
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            dirs.push(dir.to_path_buf());
            dirs.push(dir.join("../Resources/binaries"));
            dirs.push(dir.join("binaries"));
        }
    }
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    // A packaged macOS application is not started with the shell's PATH.
    for fixed in [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/opt/local/bin",
        "/usr/bin",
    ] {
        dirs.push(PathBuf::from(fixed));
    }
    let mut out = Vec::new();
    for dir in dirs {
        for name in executable_names() {
            out.push(dir.join(name));
        }
    }
    out
}

/// Finds a runnable ffmpeg executable, or `None`.
pub fn locate() -> Option<PathBuf> {
    candidates().into_iter().find(|path| is_runnable(path))
}

/// Locates ffmpeg and reads its version banner.
pub fn probe() -> Option<Info> {
    let path = locate()?;
    let output = Command::new(&path)
        .args(["-hide_banner", "-version"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let version = text.lines().next().unwrap_or("ffmpeg").trim().to_string();
    Some(Info { path, version })
}

struct Reaper(Option<Child>);
impl Drop for Reaper {
    fn drop(&mut self) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Converts `input` with the given ffmpeg executable, streaming 16 kHz mono f32 PCM.
/// Returning an error from `on_samples` stops ffmpeg and propagates that error.
pub fn decode(
    program: &Path,
    input: &Path,
    mut on_samples: impl FnMut(&[f32]) -> Result<(), String>,
) -> Result<AudioInfo, String> {
    decode_channels::<1>(program, input, |[samples]| on_samples(samples))
}

/// Like `decode`, with one block for each of the `N` channels ffmpeg is asked for.
pub(crate) fn decode_channels<const N: usize>(
    program: &Path,
    input: &Path,
    mut on_samples: impl FnMut([&[f32]; N]) -> Result<(), String>,
) -> Result<AudioInfo, String> {
    let input = std::fs::canonicalize(input).map_err(|e| format!("Unable to open audio: {e}"))?;
    if !input.is_file() {
        return Err("Audio input must be a regular file".into());
    }
    let mut location = std::ffi::OsString::from("file:");
    location.push(input.as_os_str());

    let mut child = Command::new(program)
        .args(["-nostdin", "-hide_banner", "-loglevel", "error"])
        // Limit demuxers as well as protocols: file alone still allows local playlists.
        // This reduces reference-format exposure; it is not a filesystem sandbox.
        .args(["-format_whitelist", "ogg,matroska,ac3"])
        .args(["-protocol_whitelist", "file,pipe"])
        .arg("-i")
        .arg(location)
        .args(["-vn", "-sn", "-dn", "-map", "0:a:0", "-ac"])
        .arg(N.to_string())
        .arg("-ar")
        .arg(SAMPLE_RATE.to_string())
        .args(["-f", "f32le", "-acodec", "pcm_f32le", "pipe:1"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Unable to start ffmpeg: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("ffmpeg output unavailable")?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or("ffmpeg diagnostics unavailable")?;
    let mut reaper = Reaper(Some(child));

    let diagnostics = thread::spawn(move || {
        let mut kept = Vec::new();
        let mut buffer = [0_u8; 1024];
        while let Ok(n) = stderr.read(&mut buffer) {
            if n == 0 {
                break;
            }
            let room = STDERR_LIMIT.saturating_sub(kept.len());
            kept.extend_from_slice(&buffer[..n.min(room)]);
        }
        String::from_utf8_lossy(&kept).trim().to_string()
    });

    let mut bytes = vec![0_u8; READ_BYTES];
    let mut carry = 0_usize;
    let mut blocks: [Vec<f32>; N] = std::array::from_fn(|_| Vec::with_capacity(READ_BYTES / 4 / N));
    let mut emitted = 0_u64;
    loop {
        let n = match stdout.read(&mut bytes[carry..]) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(format!("ffmpeg read failed: {e}")),
        };
        let filled = carry + n;
        let whole = filled / (4 * N) * (4 * N);
        for (i, block) in blocks.iter_mut().enumerate() {
            block.clear();
            block.extend(bytes[..whole].chunks_exact(4).skip(i).step_by(N).map(|b| {
                let value = f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
                if value.is_finite() {
                    value.clamp(-1.0, 1.0)
                } else {
                    0.0
                }
            }));
        }
        bytes.copy_within(whole..filled, 0);
        carry = filled - whole;
        if whole != 0 {
            // On error the Reaper drop stops ffmpeg.
            on_samples(std::array::from_fn(|i| blocks[i].as_slice()))?;
            emitted += blocks[0].len() as u64;
        }
    }

    let status = reaper
        .0
        .take()
        .ok_or("ffmpeg process missing")?
        .wait()
        .map_err(|e| format!("ffmpeg wait failed: {e}"))?;
    let message = diagnostics.join().unwrap_or_default();
    if !status.success() {
        let detail = message.lines().last().unwrap_or("unknown error");
        if message.contains("matches no streams") {
            return Err("No audio track found in this file".into());
        }
        return Err(format!("ffmpeg could not convert this file (fallback permits only Ogg, Matroska/WebM and raw AC-3 demuxers; other formats may be unsupported): {detail}"));
    }
    if carry != 0 {
        return Err("ffmpeg returned an incomplete PCM sample".into());
    }
    if emitted == 0 {
        return Err("Audio file contains no decodable samples".into());
    }
    Ok(AudioInfo {
        source_rate: 0,
        source_channels: 0,
        output_samples: emitted,
        backend: Backend::Ffmpeg,
    })
}
