use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedFilePayload {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub bytes: Vec<u8>,
}

const MAX_READ_BYTES: u64 = 256 * 1024 * 1024;

#[tauri::command]
pub fn read_local_file_bytes(path: String) -> Result<DroppedFilePayload, String> {
    let p = Path::new(&path);
    let meta = fs::metadata(p).map_err(|e| format!("无法读取文件信息: {e}"))?;
    if !meta.is_file() {
        return Err("目标不是有效文件".to_string());
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(format!("文件过大（>{} MB），请使用专门的大型导入入口", MAX_READ_BYTES / (1024 * 1024)));
    }
    let bytes = fs::read(p).map_err(|e| format!("读取文件失败: {e}"))?;
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "unknown".to_string());
    Ok(DroppedFilePayload {
        name,
        path,
        size: meta.len(),
        bytes,
    })
}

#[tauri::command]
pub fn write_local_file_text(path: String, content: String) -> Result<(), String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    fs::write(p, content.as_bytes()).map_err(|e| format!("写入文件失败: {e}"))
}

#[tauri::command]
pub fn write_local_file_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    fs::write(p, &bytes).map_err(|e| format!("写入二进制文件失败: {e}"))
}
