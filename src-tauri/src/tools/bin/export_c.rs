use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

use crc32fast::Hasher as Crc32Hasher;

use crate::core::error::{AppError, AppResult};
use crate::tools::bin::ihex::{is_ihex_path, load_ihex_image};
use crate::tools::bin::types::{ExportCArrayRequest, ExportCArrayResult};

const IO_CHUNK_SIZE: usize = 64 * 1024;
const PREVIEW_MAX_CHARS: usize = 4096;

const C_KEYWORDS: &[&str] = &[
    "auto", "break", "case", "char", "const", "continue", "default", "do", "double", "else",
    "enum", "extern", "float", "for", "goto", "if", "inline", "int", "long", "register",
    "restrict", "return", "short", "signed", "sizeof", "static", "struct", "switch", "typedef",
    "union", "unsigned", "void", "volatile", "while",
];

pub fn sanitize_c_identifier(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() {
        return "firmware_data".to_string();
    }
    if out.as_bytes()[0].is_ascii_digit() {
        out.insert(0, '_');
    }
    if C_KEYWORDS.contains(&out.as_str()) {
        out.push_str("_data");
    }
    out
}

struct PreviewSink<W: Write> {
    file: Option<W>,
    preview: String,
    total_chars: usize,
    truncated: bool,
}

impl<W: Write> PreviewSink<W> {
    fn new(file: Option<W>) -> Self {
        Self {
            file,
            preview: String::with_capacity(PREVIEW_MAX_CHARS.min(1024)),
            total_chars: 0,
            truncated: false,
        }
    }

    fn push_str(&mut self, s: &str) -> AppResult<()> {
        if let Some(f) = &mut self.file {
            f.write_all(s.as_bytes())?;
        }
        let char_count = s.chars().count();
        self.total_chars = self.total_chars.saturating_add(char_count);
        if !self.truncated {
            let current_len = self.preview.chars().count();
            if current_len + char_count <= PREVIEW_MAX_CHARS {
                self.preview.push_str(s);
            } else {
                let remain = PREVIEW_MAX_CHARS.saturating_sub(current_len);
                for ch in s.chars().take(remain) {
                    self.preview.push(ch);
                }
                self.truncated = true;
            }
        }
        Ok(())
    }

    fn finish(mut self) -> AppResult<String> {
        if let Some(mut f) = self.file {
            f.flush()?;
        }
        if self.truncated {
            self.preview.push_str(&format!(
                "\n/* ... preview truncated (total {} chars) ... */\n",
                self.total_chars
            ));
        }
        Ok(self.preview)
    }
}

enum ExportSource {
    Bin { file: BufReader<File>, size: u64 },
    Ihex { bytes: Vec<u8> },
}

impl ExportSource {
    fn open(path: &str, fill_byte: Option<u8>) -> AppResult<Self> {
        if path.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "input file path must not be empty".to_string(),
            ));
        }
        if is_ihex_path(path) {
            let img = load_ihex_image(path, fill_byte.unwrap_or(0xFF))?;
            Ok(Self::Ihex { bytes: img.bytes })
        } else {
            let file = File::open(path).map_err(|e| {
                AppError::Io(format!("failed to open input file '{path}': {e}"))
            })?;
            let meta = file.metadata()?;
            if !meta.is_file() {
                return Err(AppError::InvalidConfig(format!(
                    "input path is not a file: '{path}'"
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

    fn for_each_chunk<F>(&mut self, offset: u64, length: u64, mut f: F) -> AppResult<()>
    where
        F: FnMut(&[u8]) -> AppResult<()>,
    {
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
                for chunk in bytes[start..end].chunks(IO_CHUNK_SIZE) {
                    f(chunk)?;
                }
            }
            Self::Bin { file, .. } => {
                file.seek(SeekFrom::Start(offset))?;
                let mut buf = [0u8; IO_CHUNK_SIZE];
                let mut remaining = length;
                while remaining > 0 {
                    let want = (remaining as usize).min(IO_CHUNK_SIZE);
                    let n = file.read(&mut buf[..want])?;
                    if n == 0 {
                        return Err(AppError::Io("unexpected EOF while exporting C array".to_string()));
                    }
                    f(&buf[..n])?;
                    remaining -= n as u64;
                }
            }
        }
        Ok(())
    }
}

pub fn export_c_array(req: &ExportCArrayRequest) -> AppResult<ExportCArrayResult> {
    let var_name = sanitize_c_identifier(&req.var_name);
    let upper = var_name.to_ascii_uppercase();
    let bytes_per_line = if req.bytes_per_line == 0 {
        16
    } else {
        req.bytes_per_line.min(64)
    };

    let mut source = ExportSource::open(&req.path, req.fill_byte)?;
    let total_size = source.size();
    if req.offset > total_size {
        return Err(AppError::BinFormat(format!(
            "offset 0x{:X} exceeds file size ({total_size} bytes)",
            req.offset
        )));
    }
    let byte_count = match req.length {
        Some(len) => {
            if req.offset.saturating_add(len) > total_size {
                return Err(AppError::BinFormat(format!(
                    "range 0x{:X}..0x{:X} exceeds file size ({total_size} bytes)",
                    req.offset,
                    req.offset.saturating_add(len)
                )));
            }
            len
        }
        None => total_size - req.offset,
    };

    // Pass 1: compute CRC32 over the selected raw bytes.
    let mut hasher = Crc32Hasher::new();
    source.for_each_chunk(req.offset, byte_count, |chunk| {
        hasher.update(chunk);
        Ok(())
    })?;
    let crc32 = hasher.finalize();

    // Pass 2: stream formatted C declaration to optional output file + preview buffer.
    let out_file = if let Some(ref p) = req.output_path {
        if p.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "output path must not be empty".to_string(),
            ));
        }
        let path = Path::new(p);
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        Some(BufWriter::new(File::create(path)?))
    } else {
        None
    };

    let preview_res: AppResult<String> = (|| {
        let mut sink = PreviewSink::new(out_file);
        if req.include_header_guard {
            sink.push_str(&format!("#ifndef {upper}_H\n#define {upper}_H\n\n"))?;
        }

        sink.push_str("#include <stdint.h>\n#include <stddef.h>\n")?;
        if req.use_progmem {
            sink.push_str("#ifdef __AVR__\n#include <avr/pgmspace.h>\n#endif\n")?;
        }
        sink.push_str("\n")?;

        if req.include_crc32 {
            sink.push_str(&format!("#define {upper}_SIZE {byte_count}u\n"))?;
            sink.push_str(&format!("#define {upper}_CRC32 0x{crc32:08X}u\n\n"))?;
        }

        let mut decl = String::new();
        if req.is_static {
            decl.push_str("static ");
        }
        if req.is_const {
            decl.push_str("const ");
        }
        decl.push_str(&format!("uint8_t {var_name}[]"));
        if req.use_progmem {
            decl.push_str(" PROGMEM");
        }
        if req.align_bytes > 0 {
            decl.push_str(&format!(" __attribute__((aligned({})))", req.align_bytes));
        }
        decl.push_str(" = {\n");
        sink.push_str(&decl)?;

        if byte_count == 0 {
            sink.push_str("    /* empty */\n")?;
        } else {
            let mut emitted = 0u64;
            let mut col = 0usize;
            let mut line = String::with_capacity(bytes_per_line * 6 + 8);
            source.for_each_chunk(req.offset, byte_count, |chunk| {
                for &b in chunk {
                    if col == 0 {
                        line.push_str("    ");
                    }
                    line.push_str(&format!("0x{b:02X}"));
                    emitted += 1;
                    let is_last = emitted == byte_count;
                    if !is_last {
                        line.push(',');
                    }
                    col += 1;
                    if col == bytes_per_line || is_last {
                        line.push('\n');
                        sink.push_str(&line)?;
                        line.clear();
                        col = 0;
                    } else {
                        line.push(' ');
                    }
                }
                Ok(())
            })?;
        }

        sink.push_str("};\n")?;
        if req.include_header_guard {
            sink.push_str(&format!("\n#endif /* {upper}_H */\n"))?;
        }
        sink.finish()
    })();

    let preview = match preview_res {
        Ok(p) => p,
        Err(err) => {
            if let Some(ref p) = req.output_path {
                let _ = fs::remove_file(p);
            }
            return Err(err);
        }
    };

    Ok(ExportCArrayResult {
        var_name,
        byte_count,
        crc32,
        preview,
        output_path: req.output_path.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::bin::checksum::compute_crc32_bytes;

    #[test]
    fn sanitizes_c_identifiers() {
        assert_eq!(sanitize_c_identifier("my-fw.v1!"), "my_fw_v1_");
        assert_eq!(sanitize_c_identifier("123data"), "_123data");
        assert_eq!(sanitize_c_identifier("const"), "const_data");
        assert_eq!(sanitize_c_identifier("   "), "firmware_data");
        assert_eq!(sanitize_c_identifier("valid_name_2"), "valid_name_2");
    }

    #[test]
    fn exports_valid_c_header_with_guard_crc_align_and_progmem() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("fw.bin");
        let payload = vec![0xDE, 0xAD, 0xBE, 0xEF, 0x01, 0x02];
        fs::write(&src, &payload).unwrap();
        let out_h = dir.path().join("fw_data.h");

        let req = ExportCArrayRequest {
            path: src.to_string_lossy().into_owned(),
            offset: 0,
            length: None,
            var_name: "123-fw".to_string(),
            is_const: true,
            is_static: true,
            use_progmem: true,
            align_bytes: 8,
            bytes_per_line: 4,
            include_header_guard: true,
            include_crc32: true,
            output_path: Some(out_h.to_string_lossy().into_owned()),
            fill_byte: None,
        };

        let res = export_c_array(&req).unwrap();
        assert_eq!(res.var_name, "_123_fw");
        assert_eq!(res.byte_count, 6);
        assert_eq!(res.crc32, compute_crc32_bytes(&payload));

        let text = fs::read_to_string(&out_h).unwrap();
        assert!(text.contains("#ifndef _123_FW_H"));
        assert!(text.contains("#define _123_FW_H"));
        assert!(text.contains("#define _123_FW_SIZE 6u"));
        assert!(text.contains(&format!("#define _123_FW_CRC32 0x{:08X}u", res.crc32)));
        assert!(text.contains(
            "static const uint8_t _123_fw[] PROGMEM __attribute__((aligned(8))) = {"
        ));
        assert!(text.contains("    0xDE, 0xAD, 0xBE, 0xEF,\n    0x01, 0x02\n};"));
        assert!(text.contains("#endif /* _123_FW_H */"));
        assert_eq!(res.preview, text);
    }

    #[test]
    fn truncates_preview_over_4096_chars() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("big.bin");
        fs::write(&src, vec![0xABu8; 1024]).unwrap();

        let req = ExportCArrayRequest {
            path: src.to_string_lossy().into_owned(),
            offset: 0,
            length: None,
            var_name: "big_blob".to_string(),
            is_const: true,
            is_static: false,
            use_progmem: false,
            align_bytes: 0,
            bytes_per_line: 16,
            include_header_guard: false,
            include_crc32: false,
            output_path: None,
            fill_byte: None,
        };

        let res = export_c_array(&req).unwrap();
        assert_eq!(res.byte_count, 1024);
        assert!(res.preview.contains("preview truncated"));
    }
}
