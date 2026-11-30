use serde_json::{json, Value};
use std::{
    io::Write,
    process::{Command, Stdio},
};

/// Only finalized or partial caption text crosses the loopback connection to Ollama.
#[tauri::command]
pub async fn translate_caption(text: String, target: String) -> Result<String, String> {
    let language = match target.as_str() {
        "fa" => "Persian",
        "en" => "English",
        _ => return Err("Unsupported caption language".into()),
    };
    if text.trim().is_empty() || text.len() > 8192 {
        return Err("Invalid caption length".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let body = json!({
            "model": "gemma3:4b", "stream": false,
            "messages": [
                {"role": "system", "content": format!("Translate the user's speech into {language}. Output only the translated caption. If already in {language}, repeat it verbatim.")},
                {"role": "user", "content": text}
            ], "options": {"temperature": 0, "num_predict": 256}
        });
        let mut command = Command::new(if cfg!(windows) { "curl.exe" } else { "curl" });
        #[cfg(windows)] {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command.args(["--disable", "--silent", "--noproxy", "*", "--connect-timeout", "2",
            "--max-time", "60", "--max-filesize", "1048576", "-H", "Content-Type: application/json",
            "--data-binary", "@-", "http://127.0.0.1:11434/api/chat"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        let write = child.stdin.take().unwrap().write_all(body.to_string().as_bytes());
        let response = child.wait_with_output().map_err(|e| e.to_string())?;
        write.map_err(|e| e.to_string())?;
        if !response.status.success() { return Err("Ollama unavailable".into()); }
        let reply: Value = serde_json::from_slice(&response.stdout).map_err(|e| e.to_string())?;
        reply["message"]["content"].as_str().map(str::trim).filter(|s| !s.is_empty())
            .map(str::to_owned).ok_or_else(|| "Translation model unavailable".into())
    }).await.map_err(|e| e.to_string())?
}
