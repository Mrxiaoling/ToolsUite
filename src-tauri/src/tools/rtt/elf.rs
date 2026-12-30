use std::fs;
use std::path::Path;

use object::{Object, ObjectSection, ObjectSymbol};

use crate::core::error::{AppError, AppResult};
use crate::tools::rtt::types::ElfSymbolInfo;

pub const DEFAULT_RTT_SYMBOL: &str = "_SEGGER_RTT";

/// Resolves an RTT control block symbol (default `_SEGGER_RTT`) from an ELF32/ELF64 file.
pub fn resolve_elf_symbol(elf_path: &str, symbol_name: Option<&str>) -> AppResult<ElfSymbolInfo> {
    let trimmed_path = elf_path.trim();
    if trimmed_path.is_empty() {
        return Err(AppError::Elf("ELF path must not be empty".to_string()));
    }

    let path = Path::new(trimmed_path);
    if !path.exists() {
        return Err(AppError::Elf(format!(
            "ELF file does not exist: {}",
            trimmed_path
        )));
    }

    let bytes = fs::read(path)
        .map_err(|err| AppError::Elf(format!("failed to read ELF file {}: {}", trimmed_path, err)))?;

    let target_symbol = symbol_name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(DEFAULT_RTT_SYMBOL);

    let obj = object::File::parse(&bytes[..])
        .map_err(|err| AppError::Elf(format!("failed to parse ELF file {}: {}", trimmed_path, err)))?;

    let found = obj
        .symbols()
        .chain(obj.dynamic_symbols())
        .find(|sym| sym.name().ok() == Some(target_symbol));

    let Some(symbol) = found else {
        return Err(AppError::Elf(format!(
            "symbol '{}' not found in ELF file {}",
            target_symbol, trimmed_path
        )));
    };

    let section_name = symbol
        .section_index()
        .and_then(|idx| obj.section_by_index(idx).ok())
        .and_then(|sec| sec.name().ok().map(str::to_string));

    Ok(ElfSymbolInfo {
        elf_path: trimmed_path.to_string(),
        symbol_name: target_symbol.to_string(),
        address: symbol.address(),
        size: symbol.size(),
        section_name,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// Builds a minimal valid little-endian ELF64 object containing a `.bss` section
    /// and a symbol table with a single global symbol.
    fn build_minimal_elf64(symbol_name: &str, symbol_addr: u64, symbol_size: u64) -> Vec<u8> {
        let shstrtab: Vec<u8> = b"\0.bss\0.symtab\0.strtab\0.shstrtab\0".to_vec();
        let sh_bss_name: u32 = 1;
        let sh_symtab_name: u32 = 6;
        let sh_strtab_name: u32 = 14;
        let sh_shstrtab_name: u32 = 22;

        let mut strtab = vec![0u8];
        let sym_name_offset = strtab.len() as u32;
        strtab.extend_from_slice(symbol_name.as_bytes());
        strtab.push(0);

        // Two Elf64_Sym entries (24 bytes each): STN_UNDEF + target symbol
        let mut symtab = vec![0u8; 48];
        symtab[24..28].copy_from_slice(&sym_name_offset.to_le_bytes()); // st_name
        symtab[28] = 0x11; // st_info: STB_GLOBAL (1) << 4 | STT_OBJECT (1)
        symtab[29] = 0; // st_other
        symtab[30..32].copy_from_slice(&1u16.to_le_bytes()); // st_shndx = .bss (section 1)
        symtab[32..40].copy_from_slice(&symbol_addr.to_le_bytes()); // st_value
        symtab[40..48].copy_from_slice(&symbol_size.to_le_bytes()); // st_size

        let ehdr_size = 64usize;
        let symtab_offset = ehdr_size;
        let strtab_offset = symtab_offset + symtab.len();
        let shstrtab_offset = strtab_offset + strtab.len();
        let shdr_offset = shstrtab_offset + shstrtab.len();
        let shdr_entsize = 64usize;
        let shnum = 5u16; // NULL, .bss, .symtab, .strtab, .shstrtab

        let mut buf = vec![0u8; shdr_offset + (shnum as usize) * shdr_entsize];

        // ELF64 Header
        buf[0..4].copy_from_slice(b"\x7fELF");
        buf[4] = 2; // ELFCLASS64
        buf[5] = 1; // ELFDATA2LSB
        buf[6] = 1; // EV_CURRENT
        buf[16..18].copy_from_slice(&2u16.to_le_bytes()); // e_type = ET_EXEC
        buf[18..20].copy_from_slice(&0xB7u16.to_le_bytes()); // e_machine = EM_AARCH64
        buf[20..24].copy_from_slice(&1u32.to_le_bytes()); // e_version
        buf[40..48].copy_from_slice(&(shdr_offset as u64).to_le_bytes()); // e_shoff
        buf[52..54].copy_from_slice(&(ehdr_size as u16).to_le_bytes()); // e_ehsize
        buf[58..60].copy_from_slice(&(shdr_entsize as u16).to_le_bytes()); // e_shentsize
        buf[60..62].copy_from_slice(&shnum.to_le_bytes()); // e_shnum
        buf[62..64].copy_from_slice(&4u16.to_le_bytes()); // e_shstrndx = .shstrtab

        // Payload sections
        buf[symtab_offset..strtab_offset].copy_from_slice(&symtab);
        buf[strtab_offset..shstrtab_offset].copy_from_slice(&strtab);
        buf[shstrtab_offset..shdr_offset].copy_from_slice(&shstrtab);

        let write_shdr = |buf: &mut [u8],
                          idx: usize,
                          name: u32,
                          sh_type: u32,
                          flags: u64,
                          addr: u64,
                          offset: u64,
                          size: u64,
                          link: u32,
                          info: u32,
                          entsize: u64| {
            let base = shdr_offset + idx * shdr_entsize;
            buf[base..base + 4].copy_from_slice(&name.to_le_bytes());
            buf[base + 4..base + 8].copy_from_slice(&sh_type.to_le_bytes());
            buf[base + 8..base + 16].copy_from_slice(&flags.to_le_bytes());
            buf[base + 16..base + 24].copy_from_slice(&addr.to_le_bytes());
            buf[base + 24..base + 32].copy_from_slice(&offset.to_le_bytes());
            buf[base + 32..base + 40].copy_from_slice(&size.to_le_bytes());
            buf[base + 40..base + 44].copy_from_slice(&link.to_le_bytes());
            buf[base + 44..base + 48].copy_from_slice(&info.to_le_bytes());
            buf[base + 48..base + 56].copy_from_slice(&1u64.to_le_bytes()); // addralign
            buf[base + 56..base + 64].copy_from_slice(&entsize.to_le_bytes());
        };

        // 0: NULL
        // 1: .bss (SHT_NOBITS = 8, SHF_WRITE | SHF_ALLOC = 3)
        write_shdr(&mut buf, 1, sh_bss_name, 8, 3, symbol_addr, 0, symbol_size, 0, 0, 0);
        // 2: .symtab (SHT_SYMTAB = 2, link = 3 (.strtab), info = 1 (first global))
        write_shdr(
            &mut buf,
            2,
            sh_symtab_name,
            2,
            0,
            0,
            symtab_offset as u64,
            symtab.len() as u64,
            3,
            1,
            24,
        );
        // 3: .strtab (SHT_STRTAB = 3)
        write_shdr(
            &mut buf,
            3,
            sh_strtab_name,
            3,
            0,
            0,
            strtab_offset as u64,
            strtab.len() as u64,
            0,
            0,
            0,
        );
        // 4: .shstrtab (SHT_STRTAB = 3)
        write_shdr(
            &mut buf,
            4,
            sh_shstrtab_name,
            3,
            0,
            0,
            shstrtab_offset as u64,
            shstrtab.len() as u64,
            0,
            0,
            0,
        );

        buf
    }

    #[test]
    fn resolves_default_segger_rtt_symbol_from_elf64() {
        let dir = tempfile::tempdir().unwrap();
        let elf_path = dir.path().join("firmware.elf");
        let bytes = build_minimal_elf64("_SEGGER_RTT", 0x2000_0400, 0xA8);
        let mut f = fs::File::create(&elf_path).unwrap();
        f.write_all(&bytes).unwrap();

        let info = resolve_elf_symbol(elf_path.to_str().unwrap(), None).unwrap();
        assert_eq!(info.symbol_name, "_SEGGER_RTT");
        assert_eq!(info.address, 0x2000_0400);
        assert_eq!(info.size, 0xA8);
        assert_eq!(info.section_name.as_deref(), Some(".bss"));
    }

    #[test]
    fn returns_error_when_symbol_missing() {
        let dir = tempfile::tempdir().unwrap();
        let elf_path = dir.path().join("firmware.elf");
        let bytes = build_minimal_elf64("OTHER_SYMBOL", 0x2000_0100, 16);
        fs::write(&elf_path, bytes).unwrap();

        let err = resolve_elf_symbol(elf_path.to_str().unwrap(), Some("_SEGGER_RTT"))
            .unwrap_err();
        assert_eq!(err.code(), "elf");
        assert!(err.to_string().contains("_SEGGER_RTT"));
    }

    #[test]
    fn returns_error_for_invalid_elf_and_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let bad_path = dir.path().join("corrupt.elf");
        fs::write(&bad_path, b"not an elf binary").unwrap();

        let bad_err = resolve_elf_symbol(bad_path.to_str().unwrap(), None).unwrap_err();
        assert_eq!(bad_err.code(), "elf");

        let missing_path = dir.path().join("does_not_exist.elf");
        let missing_err = resolve_elf_symbol(missing_path.to_str().unwrap(), None).unwrap_err();
        assert_eq!(missing_err.code(), "elf");
    }
}
