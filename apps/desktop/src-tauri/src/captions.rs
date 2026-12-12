use crate::ai::{self, AiError};

fn translation_prompt(text: &str, target: &str) -> Result<String, AiError> {
    let language = match target {
        "fa" => "Persian",
        "en" => "English",
        _ => return Err(AiError::InvalidInput),
    };
    if text.trim().is_empty() || text.len() > 8192 {
        return Err(AiError::InvalidInput);
    }
    Ok(format!("Translate the user's speech into {language}. Output only the translated caption. If already in {language}, repeat it verbatim."))
}

/// Translates with the provider and model chosen in the main window's settings.
#[tauri::command]
pub async fn translate_caption(window: tauri::WebviewWindow, app: tauri::AppHandle, text: String, target: String) -> Result<String, AiError> {
    crate::authorize_command(window.label(), crate::CommandWindow::Captions)
        .map_err(|_| AiError::Unauthorized)?;
    let system = translation_prompt(&text, &target)?;
    ai::translate(&app, &system, &text).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_request_languages_and_utf8_byte_limit() {
        assert!(translation_prompt("hello", "fa").unwrap().contains("into Persian"));
        assert!(translation_prompt("سلام", "en").unwrap().contains("into English"));
        for (text, target) in [("", "fa"), (" \n\t", "en"), ("hello", "FA"), ("hello", "")] {
            assert_eq!(translation_prompt(text, target), Err(AiError::InvalidInput));
        }
        assert!(translation_prompt(&"a".repeat(8192), "fa").is_ok());
        assert!(translation_prompt(&"ا".repeat(4096), "fa").is_ok());
        assert_eq!(translation_prompt(&"ا".repeat(4097), "fa"), Err(AiError::InvalidInput));
    }
}
