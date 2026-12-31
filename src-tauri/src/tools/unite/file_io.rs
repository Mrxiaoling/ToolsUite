use encoding_rs::GBK;
use std::fs;
use std::path::Path;

/// Default maximum readable text file size: 64 MiB (supports large firmware `.map` files).
pub const DEFAULT_MAX_TEXT_FILE_BYTES: usize = 64 * 1024 * 1024;

fn read_text_file_sync(path: &str, max_bytes: Option<usize>) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path cannot be empty".to_string());
    }

    let limit = max_bytes.unwrap_or(DEFAULT_MAX_TEXT_FILE_BYTES);
    if limit == 0 {
        return Err("max_bytes must be greater than 0".to_string());
    }

    let file_path = Path::new(trimmed);
    let metadata =
        fs::metadata(file_path).map_err(|e| format!("Failed to read file metadata: {}", e))?;
    if !metadata.is_file() {
        return Err("Path is not a regular file".to_string());
    }
    if metadata.len() > limit as u64 {
        return Err(format!(
            "File size ({} bytes) exceeds limit ({} bytes)",
            metadata.len(),
            limit
        ));
    }

    let bytes = fs::read(file_path).map_err(|e| format!("Failed to read file: {}", e))?;
    if bytes.len() > limit {
        return Err(format!(
            "File size ({} bytes) exceeds limit ({} bytes)",
            bytes.len(),
            limit
        ));
    }

    match String::from_utf8(bytes) {
        Ok(text) => Ok(text),
        Err(utf8_err) => {
            let raw = utf8_err.into_bytes();
            let (decoded, _, had_errors) = GBK.decode(&raw);
            if !had_errors {
                Ok(decoded.into_owned())
            } else {
                Ok(String::from_utf8_lossy(&raw).into_owned())
            }
        }
    }
}

fn write_text_file_sync(path: &str, content: &str) -> Result<usize, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path cannot be empty".to_string());
    }

    let file_path = Path::new(trimmed);
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create parent directory: {}", e))?;
        }
    }

    let bytes = content.as_bytes();
    fs::write(file_path, bytes).map_err(|e| format!("Failed to write file: {}", e))?;
    Ok(bytes.len())
}

#[tauri::command]
pub async fn tu_read_text_file(path: String, max_bytes: Option<usize>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_text_file_sync(&path, max_bytes))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn tu_write_text_file(path: String, content: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || write_text_file_sync(&path, &content))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn reads_and_writes_text_files_and_creates_parents() {
        let dir = tempdir().unwrap();
        let nested = dir.path().join("exports").join("report.svg");
        let path_str = nested.to_string_lossy().to_string();

        let payload = "<svg>EmbeddedUtils 测试</svg>";
        let written = write_text_file_sync(&path_str, payload).unwrap();
        assert_eq!(written, payload.len());

        let loaded = read_text_file_sync(&path_str, None).unwrap();
        assert_eq!(loaded, payload);
    }

    #[test]
    fn enforces_max_bytes_limit_and_validates_paths() {
        let dir = tempdir().unwrap();
        let file = dir.path().join("large.map");
        let path_str = file.to_string_lossy().to_string();

        write_text_file_sync(&path_str, "0123456789abcdef").unwrap();
        assert!(read_text_file_sync(&path_str, Some(8)).is_err());
        assert_eq!(
            read_text_file_sync(&path_str, Some(16)).unwrap(),
            "0123456789abcdef"
        );
        assert!(read_text_file_sync("", None).is_err());
        assert!(write_text_file_sync("   ", "abc").is_err());
    }

    #[test]
    fn falls_back_to_gbk_for_non_utf8_map_files() {
        let dir = tempdir().unwrap();
        let file = dir.path().join("keil.map");
        let (encoded, _, _) = GBK.encode("内存映射文件");
        fs::write(&file, encoded.as_ref()).unwrap();

        let text = read_text_file_sync(&file.to_string_lossy(), None).unwrap();
        assert_eq!(text, "内存映射文件");
    }
}
