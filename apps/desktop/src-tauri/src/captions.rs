use serde::Serialize;
use serde_json::{json, Value};
use std::{
    io::{ErrorKind, Write},
    process::{Command, Stdio},
};

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TranslationError {
    ServiceOffline,
    ModelMissing,
    TimedOut,
    ClientMissing,
    RequestFailed,
}

fn translation_response(code: Option<i32>, output: &[u8]) -> Result<String, TranslationError> {
    use TranslationError::*;
    match code {
        Some(0) => (),
        Some(7) => return Err(ServiceOffline),
        Some(28) => return Err(TimedOut),
        _ => return Err(RequestFailed),
    }
    let (body, status) = std::str::from_utf8(output)
        .ok()
        .and_then(|s| s.rsplit_once('\n'))
        .ok_or(RequestFailed)?;
    let reply: Value = serde_json::from_str(body).map_err(|_| RequestFailed)?;
    if status == "404"
        && reply["error"]
            .as_str()
            .is_some_and(|e| e.contains("model") && e.contains("not found"))
    {
        return Err(ModelMissing);
    }
    if status != "200" {
        return Err(RequestFailed);
    }
    reply["message"]["content"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or(RequestFailed)
}

#[tauri::command]
pub async fn translate_caption(text: String, target: String) -> Result<String, TranslationError> {
    use TranslationError::*;
    let language = match target.as_str() {
        "fa" => "Persian",
        "en" => "English",
        _ => return Err(RequestFailed),
    };
    if text.trim().is_empty() || text.len() > 8192 {
        return Err(RequestFailed);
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
            "--max-time", "60", "--max-filesize", "1048576", "--write-out", "\n%{http_code}",
            "-H", "Content-Type: application/json", "--data-binary", "@-", "http://127.0.0.1:11434/api/chat"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()
            .map_err(|e| if e.kind() == ErrorKind::NotFound { ClientMissing } else { RequestFailed })?;
        let write = child.stdin.take().unwrap().write_all(body.to_string().as_bytes());
        let response = child.wait_with_output().map_err(|_| RequestFailed)?;
        let translation = translation_response(response.status.code(), &response.stdout)?;
        write.map_err(|_| RequestFailed)?;
        Ok(translation)
    }).await.map_err(|_| RequestFailed)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identifies_actionable_failures() {
        assert_eq!(
            translation_response(Some(7), b""),
            Err(TranslationError::ServiceOffline)
        );
        assert_eq!(
            translation_response(Some(28), b""),
            Err(TranslationError::TimedOut)
        );
        assert_eq!(
            translation_response(Some(0), b"{\"error\":\"model 'gemma3:4b' not found\"}\n404"),
            Err(TranslationError::ModelMissing)
        );
        assert_eq!(
            translation_response(Some(0), b"{\"error\":\"out of memory\"}\n500"),
            Err(TranslationError::RequestFailed)
        );
        assert_eq!(
            translation_response(Some(0), b"invalid\n200"),
            Err(TranslationError::RequestFailed)
        );
        assert_eq!(
            translation_response(Some(0), b"{\"message\":{\"content\":\" Hello \"}}\n200"),
            Ok("Hello".into())
        );
    }
}
