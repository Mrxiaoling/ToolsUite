use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::core::error::{AppError, AppResult};
use crate::tools::bin::types::{BinMergePreset, BinSplitPreset, StructTemplate};
use crate::tools::rtt::types::{AppSettings, RttPreset};

const PRESETS_FILE: &str = "presets.json";
const SETTINGS_FILE: &str = "settings.json";
const BIN_MERGE_PRESETS_FILE: &str = "bin_merge_presets.json";
const BIN_SPLIT_PRESETS_FILE: &str = "bin_split_presets.json";
const BIN_STRUCT_TEMPLATES_FILE: &str = "bin_struct_templates.json";

/// Returns the default log output directory: `<home>/EmbeddedUtils/logs`,
/// falling back to the current directory or temp directory if no home dir is set.
pub fn default_log_dir() -> PathBuf {
    let base = resolve_home_dir()
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(std::env::temp_dir);
    base.join("EmbeddedUtils").join("logs")
}

fn resolve_home_dir() -> Option<PathBuf> {
    if let Some(home) = std::env::var_os("HOME") {
        if !home.is_empty() {
            return Some(PathBuf::from(home));
        }
    }
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        if !profile.is_empty() {
            return Some(PathBuf::from(profile));
        }
    }
    let drive = std::env::var_os("HOMEDRIVE")?;
    let path = std::env::var_os("HOMEPATH")?;
    if !drive.is_empty() && !path.is_empty() {
        let mut combined = drive;
        combined.push(path);
        return Some(PathBuf::from(combined));
    }
    None
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            default_log_dir: default_log_dir().to_string_lossy().into_owned(),
            theme: "dark".to_string(),
            locale: "zh-CN".to_string(),
        }
    }
}

pub struct StorageService {
    config_dir: PathBuf,
    lock: Mutex<()>,
}

impl StorageService {
    pub fn new(config_dir: PathBuf) -> AppResult<Self> {
        fs::create_dir_all(&config_dir)?;
        Ok(Self {
            config_dir,
            lock: Mutex::new(()),
        })
    }

    pub fn config_dir(&self) -> &Path {
        &self.config_dir
    }

    pub fn presets_path(&self) -> PathBuf {
        self.config_dir.join(PRESETS_FILE)
    }

    pub fn settings_path(&self) -> PathBuf {
        self.config_dir.join(SETTINGS_FILE)
    }

    pub fn load_presets(&self) -> AppResult<Vec<RttPreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        self.read_json_or_default(&self.presets_path())
    }

    pub fn save_preset(&self, mut preset: RttPreset) -> AppResult<Vec<RttPreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        if preset.id.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "preset id must not be empty".to_string(),
            ));
        }
        if preset.updated_at.trim().is_empty() {
            preset.updated_at = Utc::now().to_rfc3339();
        }
        let path = self.presets_path();
        let mut presets: Vec<RttPreset> = self.read_json_or_default(&path)?;
        if let Some(existing) = presets.iter_mut().find(|item| item.id == preset.id) {
            *existing = preset;
        } else {
            presets.push(preset);
        }
        self.write_json_atomic(&path, &presets)?;
        Ok(presets)
    }

    pub fn delete_preset(&self, id: &str) -> AppResult<Vec<RttPreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        let path = self.presets_path();
        let mut presets: Vec<RttPreset> = self.read_json_or_default(&path)?;
        presets.retain(|item| item.id != id);
        self.write_json_atomic(&path, &presets)?;
        Ok(presets)
    }

    pub fn load_settings(&self) -> AppResult<AppSettings> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        self.read_json_or_default(&self.settings_path())
    }

    pub fn save_settings(&self, settings: AppSettings) -> AppResult<AppSettings> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        self.write_json_atomic(&self.settings_path(), &settings)?;
        Ok(settings)
    }

    pub fn load_bin_merge_presets(&self) -> AppResult<Vec<BinMergePreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        self.read_json_or_default(&self.config_dir.join(BIN_MERGE_PRESETS_FILE))
    }

    pub fn save_bin_merge_preset(&self, mut preset: BinMergePreset) -> AppResult<Vec<BinMergePreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        if preset.id.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "bin merge preset id must not be empty".to_string(),
            ));
        }
        if preset.updated_at.trim().is_empty() {
            preset.updated_at = Utc::now().to_rfc3339();
        }
        let path = self.config_dir.join(BIN_MERGE_PRESETS_FILE);
        let mut list: Vec<BinMergePreset> = self.read_json_or_default(&path)?;
        if let Some(existing) = list.iter_mut().find(|item| item.id == preset.id) {
            *existing = preset;
        } else {
            list.push(preset);
        }
        self.write_json_atomic(&path, &list)?;
        Ok(list)
    }

    pub fn delete_bin_merge_preset(&self, id: &str) -> AppResult<Vec<BinMergePreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        let path = self.config_dir.join(BIN_MERGE_PRESETS_FILE);
        let mut list: Vec<BinMergePreset> = self.read_json_or_default(&path)?;
        list.retain(|item| item.id != id);
        self.write_json_atomic(&path, &list)?;
        Ok(list)
    }

    pub fn load_bin_split_presets(&self) -> AppResult<Vec<BinSplitPreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        self.read_json_or_default(&self.config_dir.join(BIN_SPLIT_PRESETS_FILE))
    }

    pub fn save_bin_split_preset(&self, mut preset: BinSplitPreset) -> AppResult<Vec<BinSplitPreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        if preset.id.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "bin split preset id must not be empty".to_string(),
            ));
        }
        if preset.updated_at.trim().is_empty() {
            preset.updated_at = Utc::now().to_rfc3339();
        }
        let path = self.config_dir.join(BIN_SPLIT_PRESETS_FILE);
        let mut list: Vec<BinSplitPreset> = self.read_json_or_default(&path)?;
        if let Some(existing) = list.iter_mut().find(|item| item.id == preset.id) {
            *existing = preset;
        } else {
            list.push(preset);
        }
        self.write_json_atomic(&path, &list)?;
        Ok(list)
    }

    pub fn delete_bin_split_preset(&self, id: &str) -> AppResult<Vec<BinSplitPreset>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        let path = self.config_dir.join(BIN_SPLIT_PRESETS_FILE);
        let mut list: Vec<BinSplitPreset> = self.read_json_or_default(&path)?;
        list.retain(|item| item.id != id);
        self.write_json_atomic(&path, &list)?;
        Ok(list)
    }

    pub fn load_bin_struct_templates(&self) -> AppResult<Vec<StructTemplate>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        self.read_json_or_default(&self.config_dir.join(BIN_STRUCT_TEMPLATES_FILE))
    }

    pub fn save_bin_struct_template(&self, mut template: StructTemplate) -> AppResult<Vec<StructTemplate>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        if template.id.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "struct template id must not be empty".to_string(),
            ));
        }
        if template.updated_at.trim().is_empty() {
            template.updated_at = Utc::now().to_rfc3339();
        }
        let path = self.config_dir.join(BIN_STRUCT_TEMPLATES_FILE);
        let mut list: Vec<StructTemplate> = self.read_json_or_default(&path)?;
        if let Some(existing) = list.iter_mut().find(|item| item.id == template.id) {
            *existing = template;
        } else {
            list.push(template);
        }
        self.write_json_atomic(&path, &list)?;
        Ok(list)
    }

    pub fn delete_bin_struct_template(&self, id: &str) -> AppResult<Vec<StructTemplate>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Io("storage lock poisoned".to_string()))?;
        let path = self.config_dir.join(BIN_STRUCT_TEMPLATES_FILE);
        let mut list: Vec<StructTemplate> = self.read_json_or_default(&path)?;
        list.retain(|item| item.id != id);
        self.write_json_atomic(&path, &list)?;
        Ok(list)
    }

    fn read_json_or_default<T>(&self, path: &Path) -> AppResult<T>
    where
        T: DeserializeOwned + Default,
    {
        if !path.exists() {
            return Ok(T::default());
        }
        let content = fs::read_to_string(path)?;
        if content.trim().is_empty() {
            return Ok(T::default());
        }
        let value = serde_json::from_str(&content)?;
        Ok(value)
    }

    fn write_json_atomic<T: Serialize>(&self, path: &Path, value: &T) -> AppResult<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let data = serde_json::to_vec_pretty(value)?;
        let tmp_name = format!(
            "{}.tmp",
            path.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("data.json")
        );
        let tmp_path = path.with_file_name(tmp_name);

        let write_result = (|| -> std::io::Result<()> {
            let mut file = File::create(&tmp_path)?;
            file.write_all(&data)?;
            file.flush()?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp_path, path)?;
            Ok(())
        })();

        if let Err(err) = write_result {
            let _ = fs::remove_file(&tmp_path);
            return Err(AppError::from(err));
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::rtt::types::RttTransportConfig;

    #[test]
    fn default_log_dir_ends_with_embedded_utils_logs() {
        let dir = default_log_dir();
        assert!(dir.ends_with(Path::new("EmbeddedUtils").join("logs")));
    }

    #[test]
    fn presets_crud_and_atomic_write() {
        let dir = tempfile::tempdir().unwrap();
        let storage = StorageService::new(dir.path().to_path_buf()).unwrap();

        assert!(storage.load_presets().unwrap().is_empty());

        let preset = RttPreset {
            id: "mock-1".to_string(),
            name: "Mock Demo".to_string(),
            config: RttTransportConfig::Mock {
                interval_ms: 200,
                burst_lines: 1,
                with_ansi: true,
            },
            default_recording: None,
            updated_at: String::new(),
        };

        let list = storage.save_preset(preset.clone()).unwrap();
        assert_eq!(list.len(), 1);
        assert!(!list[0].updated_at.is_empty());
        assert!(!dir.path().join("presets.json.tmp").exists());

        let mut updated = preset;
        updated.name = "Mock Demo Updated".to_string();
        let list = storage.save_preset(updated).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Mock Demo Updated");

        let loaded = storage.load_presets().unwrap();
        assert_eq!(loaded, list);

        let after_delete = storage.delete_preset("mock-1").unwrap();
        assert!(after_delete.is_empty());
    }

    #[test]
    fn settings_defaults_and_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let storage = StorageService::new(dir.path().to_path_buf()).unwrap();

        let defaults = storage.load_settings().unwrap();
        assert_eq!(defaults.theme, "dark");
        assert_eq!(defaults.locale, "zh-CN");

        let custom = AppSettings {
            default_log_dir: dir.path().join("custom").to_string_lossy().into_owned(),
            theme: "light".to_string(),
            locale: "en-US".to_string(),
        };
        storage.save_settings(custom.clone()).unwrap();
        assert_eq!(storage.load_settings().unwrap(), custom);
        assert!(!dir.path().join("settings.json.tmp").exists());
    }

    #[test]
    fn bin_presets_and_templates_crud() {
        use crate::tools::bin::types::{
            MergeCrcOption, MergeMode, MergePlanRequest, SplitPartitionDef, StructEndian,
            StructFieldDef, StructFieldType,
        };

        let dir = tempfile::tempdir().unwrap();
        let storage = StorageService::new(dir.path().to_path_buf()).unwrap();

        let merge_preset = BinMergePreset {
            id: "merge-1".to_string(),
            name: "Boot + App".to_string(),
            plan: MergePlanRequest {
                mode: MergeMode::Offset,
                base_address: 0x0800_0000,
                fill_byte: 0xFF,
                alignment: 4,
                target_total_size: None,
                append_crc: MergeCrcOption::None,
                items: vec![],
            },
            updated_at: String::new(),
        };
        let list = storage.save_bin_merge_preset(merge_preset).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(storage.load_bin_merge_presets().unwrap().len(), 1);
        assert!(storage.delete_bin_merge_preset("merge-1").unwrap().is_empty());

        let split_preset = BinSplitPreset {
            id: "split-1".to_string(),
            name: "OTA Layout".to_string(),
            base_address: 0x0800_0000,
            partitions: vec![SplitPartitionDef {
                id: "p1".to_string(),
                name: "boot".to_string(),
                offset: 0,
                length: 0x8000,
            }],
            updated_at: String::new(),
        };
        let list = storage.save_bin_split_preset(split_preset).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(storage.load_bin_split_presets().unwrap().len(), 1);
        assert!(storage.delete_bin_split_preset("split-1").unwrap().is_empty());

        let tpl = StructTemplate {
            id: "tpl-1".to_string(),
            name: "Custom Header".to_string(),
            description: Some("demo".to_string()),
            default_endian: StructEndian::Little,
            base_offset: 0,
            fields: vec![StructFieldDef {
                name: "magic".to_string(),
                field_type: StructFieldType::U32,
                offset: Some(0),
                length: None,
                length_ref: None,
                endian: None,
                expected_magic: Some("12345678".to_string()),
                description: None,
                bit_labels: None,
            }],
            builtin: false,
            updated_at: String::new(),
        };
        let list = storage.save_bin_struct_template(tpl).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(storage.load_bin_struct_templates().unwrap().len(), 1);
        assert!(storage.delete_bin_struct_template("tpl-1").unwrap().is_empty());
    }
}
