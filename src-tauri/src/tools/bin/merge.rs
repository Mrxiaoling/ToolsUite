use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;

use crc32fast::Hasher as Crc32Hasher;
use sha2::{Digest, Sha256};

use crate::core::error::{AppError, AppResult};
use crate::tools::bin::ihex::{is_ihex_path, load_ihex_image};
use crate::tools::bin::types::{
    MemoryMapSegment, MemoryMapSegmentKind, MergeConflict, MergeCrcOption, MergeExecuteResult,
    MergeInputItem, MergeMode, MergePlanRequest, MergePreviewResult,
};

const IO_CHUNK_SIZE: usize = 64 * 1024;

#[derive(Debug, Clone)]
struct ResolvedItem<'a> {
    item: &'a MergeInputItem,
    start: u64,
    end: u64,
    size: u64,
}

struct InternalPreview<'a> {
    result: MergePreviewResult,
    placements: Vec<ResolvedItem<'a>>,
    target_pad_bytes: u64,
}

struct HashingWriter<W: Write> {
    inner: W,
    crc: Crc32Hasher,
    sha256: Sha256,
    bytes_written: u64,
}

impl<W: Write> HashingWriter<W> {
    fn new(inner: W) -> Self {
        Self {
            inner,
            crc: Crc32Hasher::new(),
            sha256: Sha256::new(),
            bytes_written: 0,
        }
    }

    fn current_crc32(&self) -> u32 {
        self.crc.clone().finalize()
    }

    fn finish(mut self) -> AppResult<(u64, u32, String)> {
        self.inner.flush()?;
        let crc32 = self.crc.finalize();
        let digest = self.sha256.finalize();
        Ok((self.bytes_written, crc32, to_lower_hex(&digest)))
    }
}

impl<W: Write> Write for HashingWriter<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let written = self.inner.write(buf)?;
        let slice = &buf[..written];
        self.crc.update(slice);
        self.sha256.update(slice);
        self.bytes_written = self.bytes_written.saturating_add(written as u64);
        Ok(written)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

fn to_lower_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0F) as usize] as char);
    }
    out
}

fn load_item_size(path: &str, fill_byte: u8) -> AppResult<u64> {
    if path.trim().is_empty() {
        return Err(AppError::InvalidConfig(
            "merge input file path must not be empty".to_string(),
        ));
    }
    if is_ihex_path(path) {
        let img = load_ihex_image(path, fill_byte)?;
        return Ok(img.bytes.len() as u64);
    }
    let meta = fs::metadata(path).map_err(|e| {
        AppError::Io(format!("failed to read metadata for '{path}': {e}"))
    })?;
    if !meta.is_file() {
        return Err(AppError::InvalidConfig(format!(
            "merge input path is not a file: '{path}'"
        )));
    }
    Ok(meta.len())
}

fn item_display_label(item: &MergeInputItem) -> String {
    if !item.label.trim().is_empty() {
        item.label.trim().to_string()
    } else {
        Path::new(&item.path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&item.path)
            .to_string()
    }
}

fn build_internal_preview(req: &MergePlanRequest) -> AppResult<InternalPreview<'_>> {
    let enabled: Vec<&MergeInputItem> = req.items.iter().filter(|it| it.enabled).collect();
    let mut segments = Vec::new();
    let mut conflicts = Vec::new();
    let mut warnings = Vec::new();
    let mut placements = Vec::new();

    if enabled.is_empty() {
        warnings.push("No enabled input files.".to_string());
    }

    let mut raw_payload_end = req.base_address;

    match req.mode {
        MergeMode::Offset => {
            let mut valid_items: Vec<(usize, ResolvedItem<'_>)> = Vec::new();
            for (idx, item) in enabled.iter().enumerate() {
                let size = load_item_size(&item.path, req.fill_byte)?;
                let label = item_display_label(item);
                if item.offset < req.base_address {
                    let msg = format!(
                        "Item '{}' offset (0x{:08X}) is below base address (0x{:08X})",
                        label, item.offset, req.base_address
                    );
                    conflicts.push(MergeConflict {
                        message: msg.clone(),
                        start: item.offset,
                        end: item.offset.saturating_add(size),
                        source_ids: vec![item.id.clone()],
                    });
                    warnings.push(msg);
                    continue;
                }
                if size == 0 {
                    warnings.push(format!("Item '{}' is empty (0 bytes).", label));
                }
                let end = item.offset.checked_add(size).ok_or_else(|| {
                    AppError::BinFormat(format!(
                        "Item '{}' offset + size overflows u64",
                        label
                    ))
                })?;
                if end > raw_payload_end {
                    raw_payload_end = end;
                }
                valid_items.push((
                    idx,
                    ResolvedItem {
                        item,
                        start: item.offset,
                        end,
                        size,
                    },
                ));
            }

            valid_items.sort_by_key(|(idx, r)| (r.start, *idx));

            let mut points = BTreeSet::new();
            points.insert(req.base_address);
            for (_, r) in &valid_items {
                if r.size > 0 {
                    points.insert(r.start);
                    points.insert(r.end);
                }
            }

            let pts: Vec<u64> = points.into_iter().collect();
            for win in pts.windows(2) {
                let s = win[0];
                let e = win[1];
                if e <= s {
                    continue;
                }
                let seg_size = e - s;
                let covering: Vec<&ResolvedItem<'_>> = valid_items
                    .iter()
                    .map(|(_, r)| r)
                    .filter(|r| r.size > 0 && r.start <= s && r.end >= e)
                    .collect();

                match covering.len() {
                    0 => {
                        segments.push(MemoryMapSegment {
                            kind: MemoryMapSegmentKind::Gap,
                            label: format!("Gap (0x{:02X})", req.fill_byte),
                            start: s,
                            end: e,
                            size: seg_size,
                            source_ids: Vec::new(),
                        });
                    }
                    1 => {
                        let r = covering[0];
                        segments.push(MemoryMapSegment {
                            kind: MemoryMapSegmentKind::Data,
                            label: item_display_label(r.item),
                            start: s,
                            end: e,
                            size: seg_size,
                            source_ids: vec![r.item.id.clone()],
                        });
                    }
                    _ => {
                        let source_ids: Vec<String> =
                            covering.iter().map(|r| r.item.id.clone()).collect();
                        let names: Vec<String> =
                            covering.iter().map(|r| item_display_label(r.item)).collect();
                        let label = format!("Overlap: {}", names.join(" & "));

                        // Coalesce adjacent overlap segments sharing the same source_ids.
                        let merged = if let Some(last) = segments.last_mut() {
                            if last.kind == MemoryMapSegmentKind::Overlap
                                && last.end == s
                                && last.source_ids == source_ids
                            {
                                last.end = e;
                                last.size = last.size.saturating_add(seg_size);
                                true
                            } else {
                                false
                            }
                        } else {
                            false
                        };

                        if merged {
                            if let Some(last_conflict) = conflicts.last_mut() {
                                if last_conflict.end == s
                                    && last_conflict.source_ids == source_ids
                                {
                                    last_conflict.end = e;
                                    last_conflict.message = format!(
                                        "Overlap between {} at 0x{:08X}..0x{:08X} ({} bytes)",
                                        names.join(" & "),
                                        last_conflict.start,
                                        e,
                                        e - last_conflict.start
                                    );
                                }
                            }
                        } else {
                            segments.push(MemoryMapSegment {
                                kind: MemoryMapSegmentKind::Overlap,
                                label,
                                start: s,
                                end: e,
                                size: seg_size,
                                source_ids: source_ids.clone(),
                            });
                            conflicts.push(MergeConflict {
                                message: format!(
                                    "Overlap between {} at 0x{:08X}..0x{:08X} ({} bytes)",
                                    names.join(" & "),
                                    s,
                                    e,
                                    seg_size
                                ),
                                start: s,
                                end: e,
                                source_ids,
                            });
                        }
                    }
                }
            }

            placements = valid_items.into_iter().map(|(_, r)| r).collect();
        }
        MergeMode::Sequential => {
            let align = req.alignment.max(1);
            let mut cursor = req.base_address;

            for item in enabled {
                let size = load_item_size(&item.path, req.fill_byte)?;
                let label = item_display_label(item);
                let rel = cursor - req.base_address;
                let rem = rel % align;
                let aligned_rel = if rem == 0 {
                    rel
                } else {
                    rel.checked_add(align - rem).ok_or_else(|| {
                        AppError::BinFormat(format!(
                            "Alignment overflow while placing '{}'",
                            label
                        ))
                    })?
                };
                let aligned_start = req.base_address.checked_add(aligned_rel).ok_or_else(|| {
                    AppError::BinFormat(format!(
                        "Address overflow while placing '{}'",
                        label
                    ))
                })?;

                if aligned_start > cursor {
                    segments.push(MemoryMapSegment {
                        kind: MemoryMapSegmentKind::Gap,
                        label: format!("Align gap (0x{:02X})", req.fill_byte),
                        start: cursor,
                        end: aligned_start,
                        size: aligned_start - cursor,
                        source_ids: Vec::new(),
                    });
                }

                let end = aligned_start.checked_add(size).ok_or_else(|| {
                    AppError::BinFormat(format!(
                        "Item '{}' size overflows u64",
                        label
                    ))
                })?;
                if size == 0 {
                    warnings.push(format!("Item '{}' is empty (0 bytes).", label));
                } else {
                    segments.push(MemoryMapSegment {
                        kind: MemoryMapSegmentKind::Data,
                        label,
                        start: aligned_start,
                        end,
                        size,
                        source_ids: vec![item.id.clone()],
                    });
                }
                placements.push(ResolvedItem {
                    item,
                    start: aligned_start,
                    end,
                    size,
                });
                cursor = end;
            }
            raw_payload_end = cursor;
        }
    }

    let payload_size = raw_payload_end.saturating_sub(req.base_address);
    let mut current_size = payload_size;
    let mut target_pad_bytes = 0u64;

    if let Some(target) = req.target_total_size {
        if current_size < target {
            let pad = target - current_size;
            let pad_start = req.base_address.saturating_add(current_size);
            let pad_end = pad_start.saturating_add(pad);
            segments.push(MemoryMapSegment {
                kind: MemoryMapSegmentKind::Gap,
                label: format!("Target padding (0x{:02X})", req.fill_byte),
                start: pad_start,
                end: pad_end,
                size: pad,
                source_ids: Vec::new(),
            });
            target_pad_bytes = pad;
            current_size = target;
        } else if current_size > target {
            warnings.push(format!(
                "Payload size ({current_size} bytes) exceeds target total size ({target} bytes)."
            ));
        }
    }

    let crc_len = match req.append_crc {
        MergeCrcOption::None => 0u64,
        MergeCrcOption::Crc32Le | MergeCrcOption::Crc32Be => 4u64,
    };

    if crc_len > 0 {
        let crc_start = req.base_address.saturating_add(current_size);
        let crc_end = crc_start.saturating_add(crc_len);
        let label = match req.append_crc {
            MergeCrcOption::Crc32Le => "CRC32 (LE)",
            MergeCrcOption::Crc32Be => "CRC32 (BE)",
            MergeCrcOption::None => unreachable!(),
        };
        segments.push(MemoryMapSegment {
            kind: MemoryMapSegmentKind::Data,
            label: label.to_string(),
            start: crc_start,
            end: crc_end,
            size: crc_len,
            source_ids: Vec::new(),
        });
        current_size = current_size.saturating_add(crc_len);
    }

    Ok(InternalPreview {
        result: MergePreviewResult {
            total_size: current_size,
            payload_size,
            base_address: req.base_address,
            segments,
            conflicts,
            warnings,
        },
        placements,
        target_pad_bytes,
    })
}

pub fn preview_merge(req: &MergePlanRequest) -> AppResult<MergePreviewResult> {
    Ok(build_internal_preview(req)?.result)
}

fn write_fill_bytes<W: Write>(writer: &mut W, count: u64, fill_byte: u8) -> AppResult<()> {
    if count == 0 {
        return Ok(());
    }
    let buf = [fill_byte; IO_CHUNK_SIZE];
    let mut remaining = count;
    while remaining > 0 {
        let chunk = (remaining as usize).min(IO_CHUNK_SIZE);
        writer.write_all(&buf[..chunk])?;
        remaining -= chunk as u64;
    }
    Ok(())
}

fn copy_source_item<W: Write>(writer: &mut W, path: &str, fill_byte: u8) -> AppResult<u64> {
    if is_ihex_path(path) {
        let img = load_ihex_image(path, fill_byte)?;
        for chunk in img.bytes.chunks(IO_CHUNK_SIZE) {
            writer.write_all(chunk)?;
        }
        return Ok(img.bytes.len() as u64);
    }
    let file = File::open(path).map_err(|e| {
        AppError::Io(format!("failed to open merge input '{path}': {e}"))
    })?;
    let mut reader = BufReader::new(file);
    let mut buf = [0u8; IO_CHUNK_SIZE];
    let mut written = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        writer.write_all(&buf[..n])?;
        written = written.saturating_add(n as u64);
    }
    Ok(written)
}

pub fn execute_merge(req: &MergePlanRequest, output_path: &str) -> AppResult<MergeExecuteResult> {
    if output_path.trim().is_empty() {
        return Err(AppError::InvalidConfig(
            "output path must not be empty".to_string(),
        ));
    }

    let internal = build_internal_preview(req)?;
    if !internal.result.conflicts.is_empty() {
        let first = &internal.result.conflicts[0].message;
        return Err(AppError::BinFormat(format!(
            "cannot execute merge with {} conflict(s): {first}",
            internal.result.conflicts.len()
        )));
    }

    let out_path = Path::new(output_path);
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let file = File::create(out_path)?;
    let write_res: AppResult<(u64, u32, String)> = (|| {
        let mut writer = HashingWriter::new(BufWriter::new(file));
        let mut cursor = req.base_address;

        for placement in &internal.placements {
            if placement.start > cursor {
                write_fill_bytes(&mut writer, placement.start - cursor, req.fill_byte)?;
                cursor = placement.start;
            }
            let copied = copy_source_item(&mut writer, &placement.item.path, req.fill_byte)?;
            cursor = cursor.saturating_add(copied);
        }

        if internal.target_pad_bytes > 0 {
            write_fill_bytes(&mut writer, internal.target_pad_bytes, req.fill_byte)?;
        }

        match req.append_crc {
            MergeCrcOption::None => {}
            MergeCrcOption::Crc32Le => {
                let crc = writer.current_crc32();
                writer.write_all(&crc.to_le_bytes())?;
            }
            MergeCrcOption::Crc32Be => {
                let crc = writer.current_crc32();
                writer.write_all(&crc.to_be_bytes())?;
            }
        }

        writer.finish()
    })();

    let (total_size, crc32, sha256) = match write_res {
        Ok(res) => res,
        Err(err) => {
            let _ = fs::remove_file(out_path);
            return Err(err);
        }
    };

    Ok(MergeExecuteResult {
        output_path: output_path.to_string(),
        total_size,
        crc32,
        sha256,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::bin::checksum::compute_crc32_bytes;

    fn write_temp_bin(dir: &Path, name: &str, data: &[u8]) -> String {
        let p = dir.join(name);
        fs::write(&p, data).unwrap();
        p.to_string_lossy().into_owned()
    }

    fn make_ihex_record(addr: u16, rec_type: u8, data: &[u8]) -> String {
        let mut bytes = Vec::with_capacity(4 + data.len());
        bytes.push(data.len() as u8);
        bytes.push((addr >> 8) as u8);
        bytes.push((addr & 0xFF) as u8);
        bytes.push(rec_type);
        bytes.extend_from_slice(data);
        let sum: u8 = bytes.iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
        let cksum = (!sum).wrapping_add(1);
        let mut s = String::from(":");
        for b in bytes {
            s.push_str(&format!("{b:02X}"));
        }
        s.push_str(&format!("{cksum:02X}\n"));
        s
    }

    #[test]
    fn offset_mode_with_gap_target_pad_and_crc32() {
        let dir = tempfile::tempdir().unwrap();
        let boot = write_temp_bin(dir.path(), "boot.bin", &[0x11, 0x22, 0x33, 0x44]);
        let app = write_temp_bin(dir.path(), "app.bin", &[0xAA, 0xBB, 0xCC]);
        let out = dir.path().join("merged.bin");

        let req = MergePlanRequest {
            mode: MergeMode::Offset,
            base_address: 0x0800_0000,
            fill_byte: 0xFF,
            alignment: 1,
            target_total_size: Some(20),
            append_crc: MergeCrcOption::Crc32Le,
            items: vec![
                MergeInputItem {
                    id: "app".to_string(),
                    path: app,
                    label: "App".to_string(),
                    offset: 0x0800_0008,
                    enabled: true,
                },
                MergeInputItem {
                    id: "boot".to_string(),
                    path: boot,
                    label: "Boot".to_string(),
                    offset: 0x0800_0000,
                    enabled: true,
                },
            ],
        };

        let preview = preview_merge(&req).unwrap();
        assert!(preview.conflicts.is_empty());
        assert_eq!(preview.payload_size, 11);
        assert_eq!(preview.total_size, 24);
        assert_eq!(preview.segments[0].kind, MemoryMapSegmentKind::Data);
        assert_eq!(preview.segments[0].label, "Boot");
        assert_eq!(preview.segments[1].kind, MemoryMapSegmentKind::Gap);
        assert_eq!(preview.segments[1].size, 4);
        assert_eq!(preview.segments[2].kind, MemoryMapSegmentKind::Data);
        assert_eq!(preview.segments[2].label, "App");

        let res = execute_merge(&req, out.to_str().unwrap()).unwrap();
        assert_eq!(res.total_size, 24);
        let written = fs::read(&out).unwrap();
        assert_eq!(written.len(), 24);
        assert_eq!(&written[0..4], &[0x11, 0x22, 0x33, 0x44]);
        assert_eq!(&written[4..8], &[0xFF, 0xFF, 0xFF, 0xFF]);
        assert_eq!(&written[8..11], &[0xAA, 0xBB, 0xCC]);
        assert_eq!(&written[11..20], &[0xFF; 9]);
        let expected_payload_crc = compute_crc32_bytes(&written[0..20]);
        assert_eq!(
            u32::from_le_bytes(written[20..24].try_into().unwrap()),
            expected_payload_crc
        );
        assert_eq!(res.crc32, compute_crc32_bytes(&written));
    }

    #[test]
    fn offset_mode_rejects_overlap_and_below_base() {
        let dir = tempfile::tempdir().unwrap();
        let a = write_temp_bin(dir.path(), "a.bin", &[1, 2, 3, 4, 5, 6]);
        let b = write_temp_bin(dir.path(), "b.bin", &[7, 8, 9, 10]);
        let out = dir.path().join("bad.bin");

        let req = MergePlanRequest {
            mode: MergeMode::Offset,
            base_address: 0x0800_0000,
            fill_byte: 0xFF,
            alignment: 1,
            target_total_size: None,
            append_crc: MergeCrcOption::None,
            items: vec![
                MergeInputItem {
                    id: "a".to_string(),
                    path: a.clone(),
                    label: "A".to_string(),
                    offset: 0x0800_0000,
                    enabled: true,
                },
                MergeInputItem {
                    id: "b".to_string(),
                    path: b,
                    label: "B".to_string(),
                    offset: 0x0800_0004,
                    enabled: true,
                },
            ],
        };

        let preview = preview_merge(&req).unwrap();
        assert_eq!(preview.conflicts.len(), 1);
        assert_eq!(preview.conflicts[0].start, 0x0800_0004);
        assert_eq!(preview.conflicts[0].end, 0x0800_0006);
        assert!(execute_merge(&req, out.to_str().unwrap()).is_err());
        assert!(!out.exists());

        let below_req = MergePlanRequest {
            mode: MergeMode::Offset,
            base_address: 0x0800_1000,
            fill_byte: 0xFF,
            alignment: 1,
            target_total_size: None,
            append_crc: MergeCrcOption::None,
            items: vec![MergeInputItem {
                id: "low".to_string(),
                path: a,
                label: "Low".to_string(),
                offset: 0x0800_0000,
                enabled: true,
            }],
        };
        let low_preview = preview_merge(&below_req).unwrap();
        assert_eq!(low_preview.conflicts.len(), 1);
        assert!(execute_merge(&below_req, out.to_str().unwrap()).is_err());
    }

    #[test]
    fn sequential_mode_aligns_and_appends_crc32_be() {
        let dir = tempfile::tempdir().unwrap();
        let a = write_temp_bin(dir.path(), "a.bin", &[0x01, 0x02, 0x03]);
        let b = write_temp_bin(dir.path(), "b.bin", &[0xDE, 0xAD]);
        let out = dir.path().join("seq.bin");

        let req = MergePlanRequest {
            mode: MergeMode::Sequential,
            base_address: 0,
            fill_byte: 0x00,
            alignment: 8,
            target_total_size: None,
            append_crc: MergeCrcOption::Crc32Be,
            items: vec![
                MergeInputItem {
                    id: "a".to_string(),
                    path: a,
                    label: "A".to_string(),
                    offset: 0,
                    enabled: true,
                },
                MergeInputItem {
                    id: "b".to_string(),
                    path: b,
                    label: "B".to_string(),
                    offset: 0,
                    enabled: true,
                },
            ],
        };

        let preview = preview_merge(&req).unwrap();
        assert!(preview.conflicts.is_empty());
        assert_eq!(preview.payload_size, 10);
        assert_eq!(preview.total_size, 14);

        execute_merge(&req, out.to_str().unwrap()).unwrap();
        let data = fs::read(&out).unwrap();
        assert_eq!(&data[0..10], &[0x01, 0x02, 0x03, 0, 0, 0, 0, 0, 0xDE, 0xAD]);
        assert_eq!(
            u32::from_be_bytes(data[10..14].try_into().unwrap()),
            compute_crc32_bytes(&data[0..10])
        );
    }

    #[test]
    fn mixes_hex_and_bin_inputs() {
        let dir = tempfile::tempdir().unwrap();
        let bin_path = write_temp_bin(dir.path(), "boot.bin", &[0xCA, 0xFE]);
        let hex_path = dir.path().join("app.hex");
        let mut hex = String::new();
        hex.push_str(&make_ihex_record(0x0000, 0x04, &[0x08, 0x00]));
        hex.push_str(&make_ihex_record(0x1000, 0x00, &[0xBE, 0xEF]));
        hex.push_str(&make_ihex_record(0x0000, 0x01, &[]));
        fs::write(&hex_path, hex).unwrap();

        let out = dir.path().join("mixed.bin");
        let req = MergePlanRequest {
            mode: MergeMode::Offset,
            base_address: 0x0800_0000,
            fill_byte: 0xFF,
            alignment: 1,
            target_total_size: None,
            append_crc: MergeCrcOption::None,
            items: vec![
                MergeInputItem {
                    id: "boot".to_string(),
                    path: bin_path,
                    label: "Boot".to_string(),
                    offset: 0x0800_0000,
                    enabled: true,
                },
                MergeInputItem {
                    id: "app".to_string(),
                    path: hex_path.to_string_lossy().into_owned(),
                    label: "AppHex".to_string(),
                    offset: 0x0800_0004,
                    enabled: true,
                },
            ],
        };

        let res = execute_merge(&req, out.to_str().unwrap()).unwrap();
        assert_eq!(res.total_size, 6);
        let data = fs::read(&out).unwrap();
        assert_eq!(data, vec![0xCA, 0xFE, 0xFF, 0xFF, 0xBE, 0xEF]);
    }
}
