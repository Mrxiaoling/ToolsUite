use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

use crc32fast::Hasher as Crc32Hasher;

use crate::core::error::{AppError, AppResult};
use crate::tools::bin::ihex::{is_ihex_path, load_ihex_image};
use crate::tools::bin::types::{
    ExtractRangeResult, SplitExecuteResult, SplitMode, SplitOutputFile, SplitPlanRequest,
    SplitPreviewItem, SplitPreviewResult,
};

const IO_CHUNK_SIZE: usize = 64 * 1024;

enum SourceReader {
    Bin { file: BufReader<File>, size: u64 },
    Ihex { bytes: Vec<u8> },
}

impl SourceReader {
    fn open(path: &str, fill_byte: Option<u8>) -> AppResult<Self> {
        if path.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "source file path must not be empty".to_string(),
            ));
        }
        if is_ihex_path(path) {
            let img = load_ihex_image(path, fill_byte.unwrap_or(0xFF))?;
            Ok(Self::Ihex { bytes: img.bytes })
        } else {
            let file = File::open(path).map_err(|e| {
                AppError::Io(format!("failed to open source file '{path}': {e}"))
            })?;
            let meta = file.metadata()?;
            if !meta.is_file() {
                return Err(AppError::InvalidConfig(format!(
                    "source path is not a file: '{path}'"
                )));
            }
            Ok(Self::Bin {
                file: BufReader::new(file),
                size: meta.len(),
            })
        }
    }

    fn size(&self) -> u64 {
        match self {
            Self::Bin { size, .. } => *size,
            Self::Ihex { bytes } => bytes.len() as u64,
        }
    }

    fn copy_range_to<W: Write>(
        &mut self,
        offset: u64,
        length: u64,
        writer: &mut W,
        crc: &mut Crc32Hasher,
    ) -> AppResult<()> {
        if length == 0 {
            return Ok(());
        }
        match self {
            Self::Ihex { bytes } => {
                let start = usize::try_from(offset)
                    .map_err(|_| AppError::BinFormat("offset overflows usize".to_string()))?;
                let end = start
                    .checked_add(
                        usize::try_from(length)
                            .map_err(|_| AppError::BinFormat("length overflows usize".to_string()))?,
                    )
                    .ok_or_else(|| AppError::BinFormat("range overflows usize".to_string()))?;
                if end > bytes.len() {
                    return Err(AppError::BinFormat(format!(
                        "range 0x{offset:X}..0x{:X} exceeds source size ({} bytes)",
                        offset.saturating_add(length),
                        bytes.len()
                    )));
                }
                for chunk in bytes[start..end].chunks(IO_CHUNK_SIZE) {
                    writer.write_all(chunk)?;
                    crc.update(chunk);
                }
            }
            Self::Bin { file, size } => {
                if offset.saturating_add(length) > *size {
                    return Err(AppError::BinFormat(format!(
                        "range 0x{offset:X}..0x{:X} exceeds source size ({size} bytes)",
                        offset.saturating_add(length)
                    )));
                }
                file.seek(SeekFrom::Start(offset))?;
                let mut buf = [0u8; IO_CHUNK_SIZE];
                let mut remaining = length;
                while remaining > 0 {
                    let want = (remaining as usize).min(IO_CHUNK_SIZE);
                    let n = file.read(&mut buf[..want])?;
                    if n == 0 {
                        return Err(AppError::Io("unexpected EOF while reading slice".to_string()));
                    }
                    writer.write_all(&buf[..n])?;
                    crc.update(&buf[..n]);
                    remaining -= n as u64;
                }
            }
        }
        Ok(())
    }

    fn find_trim_bounds(&mut self, trim_leading: bool, trim_trailing: bool, trim_byte: u8) -> AppResult<(u64, u64)> {
        let total = self.size();
        if total == 0 {
            return Ok((0, 0));
        }

        let mut start = 0u64;
        if trim_leading {
            match self {
                Self::Ihex { bytes } => {
                    start = bytes
                        .iter()
                        .position(|&b| b != trim_byte)
                        .map(|i| i as u64)
                        .unwrap_or(total);
                }
                Self::Bin { file, .. } => {
                    file.seek(SeekFrom::Start(0))?;
                    let mut buf = [0u8; IO_CHUNK_SIZE];
                    let mut pos = 0u64;
                    let mut found = None;
                    loop {
                        let n = file.read(&mut buf)?;
                        if n == 0 {
                            break;
                        }
                        if let Some(rel) = buf[..n].iter().position(|&b| b != trim_byte) {
                            found = Some(pos + rel as u64);
                            break;
                        }
                        pos += n as u64;
                    }
                    start = found.unwrap_or(total);
                }
            }
        }

        if start >= total {
            return Ok((0, 0));
        }

        let mut end = total;
        if trim_trailing {
            match self {
                Self::Ihex { bytes } => {
                    let s = start as usize;
                    end = bytes[s..]
                        .iter()
                        .rposition(|&b| b != trim_byte)
                        .map(|rel| start + rel as u64 + 1)
                        .unwrap_or(start);
                }
                Self::Bin { file, .. } => {
                    let mut buf = [0u8; IO_CHUNK_SIZE];
                    let mut cursor = total;
                    let mut found = None;
                    while cursor > start {
                        let chunk = (cursor - start).min(IO_CHUNK_SIZE as u64) as usize;
                        let read_start = cursor - chunk as u64;
                        file.seek(SeekFrom::Start(read_start))?;
                        file.read_exact(&mut buf[..chunk])?;
                        if let Some(rel) = buf[..chunk].iter().rposition(|&b| b != trim_byte) {
                            found = Some(read_start + rel as u64 + 1);
                            break;
                        }
                        cursor = read_start;
                    }
                    end = found.unwrap_or(start);
                }
            }
        }

        Ok((start, end.saturating_sub(start)))
    }
}

fn sanitize_name(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        let forbidden = matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            || ch.is_control();
        if forbidden {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim().trim_matches('.');
    if trimmed.is_empty() {
        "part".to_string()
    } else {
        trimmed.to_string()
    }
}

fn sanitize_bin_filename(name: &str, used: &mut HashSet<String>) -> String {
    let cleaned = sanitize_name(name);
    let base = if cleaned.len() >= 4 && cleaned[cleaned.len() - 4..].eq_ignore_ascii_case(".bin") {
        cleaned[..cleaned.len() - 4].to_string()
    } else {
        cleaned
    };
    let base = if base.trim().is_empty() {
        "part".to_string()
    } else {
        base
    };
    let mut candidate = format!("{base}.bin");
    let mut idx = 2u32;
    while !used.insert(candidate.to_ascii_lowercase()) {
        candidate = format!("{base}_{idx}.bin");
        idx += 1;
    }
    candidate
}

fn resolve_prefix(req: &SplitPlanRequest) -> String {
    if let Some(prefix) = &req.output_prefix {
        if !prefix.trim().is_empty() {
            return sanitize_name(prefix);
        }
    }
    let stem = Path::new(&req.source_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("firmware");
    sanitize_name(stem)
}

struct PlannedSplit {
    preview: SplitPreviewResult,
    rel_offsets: Vec<u64>,
    has_blocking_error: Option<String>,
}

fn build_split_plan(req: &SplitPlanRequest, source: &mut SourceReader) -> AppResult<PlannedSplit> {
    let source_size = source.size();
    let mut items = Vec::new();
    let mut rel_offsets = Vec::new();
    let mut warnings = Vec::new();
    let mut has_blocking_error = None;
    let prefix = resolve_prefix(req);

    match req.mode {
        SplitMode::Partitions => {
            if req.partitions.is_empty() {
                warnings.push("No partitions defined.".to_string());
            }
            let mut used_names = HashSet::new();
            for p in &req.partitions {
                let disp_name = if p.name.trim().is_empty() {
                    "part".to_string()
                } else {
                    p.name.trim().to_string()
                };
                let file_name = sanitize_bin_filename(&disp_name, &mut used_names);
                if p.offset < req.base_address {
                    let msg = format!(
                        "Partition '{disp_name}' offset (0x{:08X}) is below base address (0x{:08X})",
                        p.offset, req.base_address
                    );
                    warnings.push(msg.clone());
                    if has_blocking_error.is_none() {
                        has_blocking_error = Some(msg);
                    }
                    continue;
                }
                let rel = p.offset - req.base_address;
                if rel.saturating_add(p.length) > source_size {
                    let msg = format!(
                        "Partition '{disp_name}' (0x{:08X}, {} bytes) exceeds source size ({} bytes)",
                        p.offset, p.length, source_size
                    );
                    warnings.push(msg.clone());
                    if has_blocking_error.is_none() {
                        has_blocking_error = Some(msg);
                    }
                }
                if p.length == 0 {
                    warnings.push(format!("Partition '{disp_name}' has length 0."));
                }
                items.push(SplitPreviewItem {
                    name: disp_name,
                    file_name,
                    offset: p.offset,
                    length: p.length,
                    padded_length: p.length,
                });
                rel_offsets.push(rel);
            }
        }
        SplitMode::FixedSize => {
            let chunk_size = req.chunk_size.unwrap_or(0);
            if chunk_size == 0 {
                return Err(AppError::InvalidConfig(
                    "chunk_size must be greater than 0".to_string(),
                ));
            }
            if source_size == 0 {
                warnings.push("Source file is empty.".to_string());
            } else {
                let mut offset = 0u64;
                let mut part = 1u32;
                while offset < source_size {
                    let len = (source_size - offset).min(chunk_size);
                    let padded_length = if req.pad_last_chunk && len < chunk_size {
                        chunk_size
                    } else {
                        len
                    };
                    let name = format!("part{part:03}");
                    let file_name = format!("{prefix}_part{part:03}.bin");
                    items.push(SplitPreviewItem {
                        name,
                        file_name,
                        offset: req.base_address.saturating_add(offset),
                        length: len,
                        padded_length,
                    });
                    rel_offsets.push(offset);
                    offset = offset.saturating_add(len);
                    part += 1;
                }
            }
        }
        SplitMode::EqualParts => {
            let part_count = req.part_count.unwrap_or(0);
            if part_count == 0 {
                return Err(AppError::InvalidConfig(
                    "part_count must be at least 1".to_string(),
                ));
            }
            if source_size == 0 {
                warnings.push("Source file is empty.".to_string());
            } else {
                if u64::from(part_count) > source_size {
                    warnings.push(format!(
                        "part_count ({part_count}) exceeds source size ({source_size} bytes); extra empty parts omitted."
                    ));
                }
                let chunk_size = source_size.div_ceil(u64::from(part_count));
                let mut offset = 0u64;
                let mut part = 1u32;
                while offset < source_size && part <= part_count {
                    let len = (source_size - offset).min(chunk_size);
                    let padded_length = if req.pad_last_chunk && len < chunk_size {
                        chunk_size
                    } else {
                        len
                    };
                    let name = format!("part{part:03}");
                    let file_name = format!("{prefix}_part{part:03}.bin");
                    items.push(SplitPreviewItem {
                        name,
                        file_name,
                        offset: req.base_address.saturating_add(offset),
                        length: len,
                        padded_length,
                    });
                    rel_offsets.push(offset);
                    offset = offset.saturating_add(len);
                    part += 1;
                }
            }
        }
        SplitMode::TrimPadding => {
            let (rel_start, trimmed_len) =
                source.find_trim_bounds(req.trim_leading, req.trim_trailing, req.trim_byte)?;
            if trimmed_len == 0 {
                warnings.push(format!(
                    "Entire source consists of padding byte 0x{:02X} (or file is empty).",
                    req.trim_byte
                ));
            }
            items.push(SplitPreviewItem {
                name: "trimmed".to_string(),
                file_name: format!("{prefix}_trimmed.bin"),
                offset: req.base_address.saturating_add(rel_start),
                length: trimmed_len,
                padded_length: trimmed_len,
            });
            rel_offsets.push(rel_start);
        }
    }

    Ok(PlannedSplit {
        preview: SplitPreviewResult {
            source_size,
            items,
            warnings,
        },
        rel_offsets,
        has_blocking_error,
    })
}

pub fn preview_split(req: &SplitPlanRequest) -> AppResult<SplitPreviewResult> {
    let mut source = SourceReader::open(&req.source_path, req.source_fill_byte)?;
    Ok(build_split_plan(req, &mut source)?.preview)
}

fn write_padding<W: Write>(
    writer: &mut W,
    count: u64,
    fill_byte: u8,
    crc: &mut Crc32Hasher,
) -> AppResult<()> {
    if count == 0 {
        return Ok(());
    }
    let buf = [fill_byte; IO_CHUNK_SIZE];
    let mut remaining = count;
    while remaining > 0 {
        let chunk = (remaining as usize).min(IO_CHUNK_SIZE);
        writer.write_all(&buf[..chunk])?;
        crc.update(&buf[..chunk]);
        remaining -= chunk as u64;
    }
    Ok(())
}

pub fn execute_split(req: &SplitPlanRequest, output_dir: &str) -> AppResult<SplitExecuteResult> {
    if output_dir.trim().is_empty() {
        return Err(AppError::InvalidConfig(
            "output directory must not be empty".to_string(),
        ));
    }

    let mut source = SourceReader::open(&req.source_path, req.source_fill_byte)?;
    let plan = build_split_plan(req, &mut source)?;
    if let Some(err_msg) = plan.has_blocking_error {
        return Err(AppError::BinFormat(err_msg));
    }

    let out_dir = Path::new(output_dir);
    fs::create_dir_all(out_dir)?;

    let mut files = Vec::with_capacity(plan.preview.items.len());
    for (item, &rel_offset) in plan.preview.items.iter().zip(plan.rel_offsets.iter()) {
        let out_path = out_dir.join(&item.file_name);
        let file = File::create(&out_path)?;
        let res: AppResult<u32> = (|| {
            let mut writer = BufWriter::new(file);
            let mut crc = Crc32Hasher::new();
            source.copy_range_to(rel_offset, item.length, &mut writer, &mut crc)?;
            if item.padded_length > item.length {
                write_padding(
                    &mut writer,
                    item.padded_length - item.length,
                    req.fill_byte,
                    &mut crc,
                )?;
            }
            writer.flush()?;
            Ok(crc.finalize())
        })();

        let crc32 = match res {
            Ok(c) => c,
            Err(err) => {
                let _ = fs::remove_file(&out_path);
                return Err(err);
            }
        };

        files.push(SplitOutputFile {
            name: item.name.clone(),
            path: out_path.to_string_lossy().into_owned(),
            size: item.padded_length,
            crc32,
        });
    }

    Ok(SplitExecuteResult {
        output_dir: output_dir.to_string(),
        files,
    })
}

pub fn extract_range(
    path: &str,
    offset: u64,
    length: u64,
    output_path: &str,
    fill_byte: Option<u8>,
) -> AppResult<ExtractRangeResult> {
    if output_path.trim().is_empty() {
        return Err(AppError::InvalidConfig(
            "output path must not be empty".to_string(),
        ));
    }

    let mut source = SourceReader::open(path, fill_byte)?;
    if offset.saturating_add(length) > source.size() {
        return Err(AppError::BinFormat(format!(
            "extract range 0x{offset:X}..0x{:X} exceeds source size ({} bytes)",
            offset.saturating_add(length),
            source.size()
        )));
    }

    let out_path = Path::new(output_path);
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let file = File::create(out_path)?;
    let res: AppResult<u32> = (|| {
        let mut writer = BufWriter::new(file);
        let mut crc = Crc32Hasher::new();
        source.copy_range_to(offset, length, &mut writer, &mut crc)?;
        writer.flush()?;
        Ok(crc.finalize())
    })();

    let crc32 = match res {
        Ok(c) => c,
        Err(err) => {
            let _ = fs::remove_file(out_path);
            return Err(err);
        }
    };

    Ok(ExtractRangeResult {
        output_path: output_path.to_string(),
        offset,
        length,
        crc32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::bin::checksum::compute_crc32_bytes;
    use crate::tools::bin::types::SplitPartitionDef;

    fn base_req(source_path: String, mode: SplitMode) -> SplitPlanRequest {
        SplitPlanRequest {
            source_path,
            base_address: 0,
            mode,
            partitions: Vec::new(),
            chunk_size: None,
            part_count: None,
            pad_last_chunk: false,
            fill_byte: 0xFF,
            trim_leading: true,
            trim_trailing: true,
            trim_byte: 0xFF,
            output_prefix: Some("fw".to_string()),
            source_fill_byte: Some(0xFF),
        }
    }

    #[test]
    fn partitions_mode_sanitizes_and_checks_bounds() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("full.bin");
        fs::write(&src, (0u8..32).collect::<Vec<_>>()).unwrap();
        let out_dir = dir.path().join("out_parts");

        let mut req = base_req(src.to_string_lossy().into_owned(), SplitMode::Partitions);
        req.base_address = 0x0800_0000;
        req.partitions = vec![
            SplitPartitionDef {
                id: "1".to_string(),
                name: "boot/loader:v1".to_string(),
                offset: 0x0800_0000,
                length: 16,
            },
            SplitPartitionDef {
                id: "2".to_string(),
                name: "app.bin".to_string(),
                offset: 0x0800_0010,
                length: 16,
            },
        ];

        let res = execute_split(&req, out_dir.to_str().unwrap()).unwrap();
        assert_eq!(res.files.len(), 2);
        assert!(res.files[0].path.ends_with("boot_loader_v1.bin"));
        assert!(res.files[1].path.ends_with("app.bin"));
        assert_eq!(fs::read(&res.files[0].path).unwrap(), (0u8..16).collect::<Vec<_>>());
        assert_eq!(fs::read(&res.files[1].path).unwrap(), (16u8..32).collect::<Vec<_>>());

        req.partitions[0].offset = 0x0700_0000;
        assert!(execute_split(&req, out_dir.to_str().unwrap()).is_err());
    }

    #[test]
    fn fixed_size_mode_with_padding() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("full.bin");
        fs::write(&src, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).unwrap();
        let out_dir = dir.path().join("out_fixed");

        let mut req = base_req(src.to_string_lossy().into_owned(), SplitMode::FixedSize);
        req.chunk_size = Some(4);
        req.pad_last_chunk = true;
        req.fill_byte = 0xEE;

        let preview = preview_split(&req).unwrap();
        assert_eq!(preview.items.len(), 3);
        assert_eq!(preview.items[2].length, 2);
        assert_eq!(preview.items[2].padded_length, 4);

        let res = execute_split(&req, out_dir.to_str().unwrap()).unwrap();
        assert_eq!(res.files.len(), 3);
        assert!(res.files[0].path.ends_with("fw_part001.bin"));
        assert_eq!(fs::read(&res.files[2].path).unwrap(), vec![9, 10, 0xEE, 0xEE]);
    }

    #[test]
    fn equal_parts_mode() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("full.bin");
        fs::write(&src, (0u8..10).collect::<Vec<_>>()).unwrap();
        let out_dir = dir.path().join("out_eq");

        let mut req = base_req(src.to_string_lossy().into_owned(), SplitMode::EqualParts);
        req.part_count = Some(3);
        req.pad_last_chunk = false;

        let res = execute_split(&req, out_dir.to_str().unwrap()).unwrap();
        assert_eq!(res.files.len(), 3);
        assert_eq!(res.files[0].size, 4);
        assert_eq!(res.files[1].size, 4);
        assert_eq!(res.files[2].size, 2);
    }

    #[test]
    fn trim_padding_mode() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("padded.bin");
        fs::write(&src, [0xFF, 0xFF, 0x10, 0x20, 0xFF, 0x30, 0xFF, 0xFF, 0xFF]).unwrap();
        let out_dir = dir.path().join("out_trim");

        let req = base_req(src.to_string_lossy().into_owned(), SplitMode::TrimPadding);
        let preview = preview_split(&req).unwrap();
        assert_eq!(preview.items.len(), 1);
        assert_eq!(preview.items[0].offset, 2);
        assert_eq!(preview.items[0].length, 4);

        let res = execute_split(&req, out_dir.to_str().unwrap()).unwrap();
        assert!(res.files[0].path.ends_with("fw_trimmed.bin"));
        assert_eq!(fs::read(&res.files[0].path).unwrap(), vec![0x10, 0x20, 0xFF, 0x30]);
    }

    #[test]
    fn extract_range_works_and_checks_bounds() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("data.bin");
        let payload = vec![10, 20, 30, 40, 50, 60];
        fs::write(&src, &payload).unwrap();
        let out = dir.path().join("slice.bin");

        let res = extract_range(src.to_str().unwrap(), 2, 3, out.to_str().unwrap(), None).unwrap();
        assert_eq!(res.length, 3);
        assert_eq!(res.crc32, compute_crc32_bytes(&payload[2..5]));
        assert_eq!(fs::read(&out).unwrap(), vec![30, 40, 50]);

        assert!(extract_range(src.to_str().unwrap(), 4, 5, out.to_str().unwrap(), None).is_err());
    }
}
