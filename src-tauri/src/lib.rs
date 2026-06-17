// lyrics-pop - Tauri backend
use once_cell::sync::Lazy;
use std::sync::Mutex;
use serde::Serialize;

use lindera_tokenizer::tokenizer::{Tokenizer, TokenizerConfig};
use lindera_dictionary::{DictionaryConfig, DictionaryKind};
use lindera_core::mode::Mode;

#[derive(Serialize)]
pub struct TokenMapping {
    pub original: String,
    pub kana: String,
    pub is_japanese: bool,
}

// Global tokenizer initialized lazily
static TOKENIZER: Lazy<Mutex<Tokenizer>> = Lazy::new(|| {
    let dictionary = DictionaryConfig {
        kind: Some(DictionaryKind::IPADIC),
        path: None,
    };
    let config = TokenizerConfig {
        dictionary,
        user_dictionary: None,
        mode: Mode::Normal,
    };
    Mutex::new(Tokenizer::from_config(config).unwrap())
});

#[tauri::command]
fn analyze_text(text: String) -> Result<Vec<TokenMapping>, String> {
    let tokenizer = TOKENIZER.lock().unwrap();
    let mut tokens = tokenizer.tokenize(&text).map_err(|e| e.to_string())?;
    
    let mut result = Vec::new();
    for token in tokens.iter_mut() {
        let details = token.get_details();
        
        let kana = if let Some(d) = details {
            if d.len() > 7 {
                d[7].to_string()
            } else {
                token.text.to_string()
            }
        } else {
            token.text.to_string()
        };
        
        let is_japanese = !token.text.chars().all(|c| c.is_ascii());
        
        result.push(TokenMapping {
            original: token.text.to_string(),
            kana,
            is_japanese,
        });
    }
    
    Ok(result)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![analyze_text])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

