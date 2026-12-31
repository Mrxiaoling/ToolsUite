use base64::Engine;
use data_encoding::BASE32_NOPAD;
use encoding_rs::GBK;
use serde::Deserialize;

use crate::tools::unite::ApiResponse;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HexConvertRequest {
    pub input: String,
    pub source_format: String,
    pub target_format: String,
    pub hex_style: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HexDataFormat {
    Utf8,
    Utf16Le,
    Utf16Be,
    Gbk,
    Hex,
    Base64,
    Base32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HexOutputStyle {
    Compact,
    Space,
    Cpp,
}

impl HexDataFormat {
    fn parse(value: &str) -> Result<Self, String> {
        match value.trim().to_ascii_lowercase().as_str() {
            "utf8" => Ok(Self::Utf8),
            "utf16le" => Ok(Self::Utf16Le),
            "utf16be" => Ok(Self::Utf16Be),
            "gbk" => Ok(Self::Gbk),
            "hex" => Ok(Self::Hex),
            "base64" => Ok(Self::Base64),
            "base32" => Ok(Self::Base32),
            _ => Err(format!("Unsupported format: {}", value)),
        }
    }
}

impl HexOutputStyle {
    fn parse(value: Option<&str>) -> Self {
        match value.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
            Some("space") => Self::Space,
            Some("cpp") => Self::Cpp,
            _ => Self::Compact,
        }
    }
}

fn encode_utf16(input: &str, big_endian: bool) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(input.len() * 2);
    for unit in input.encode_utf16() {
        let pair = if big_endian {
            unit.to_be_bytes()
        } else {
            unit.to_le_bytes()
        };
        bytes.extend_from_slice(&pair);
    }
    bytes
}

fn decode_utf16(bytes: &[u8], big_endian: bool) -> Result<String, String> {
    if bytes.len() % 2 != 0 {
        return Err(if big_endian {
            "UTF-16 BE byte length must be even".to_string()
        } else {
            "UTF-16 LE byte length must be even".to_string()
        });
    }

    let units = bytes
        .chunks_exact(2)
        .map(|chunk| {
            if big_endian {
                u16::from_be_bytes([chunk[0], chunk[1]])
            } else {
                u16::from_le_bytes([chunk[0], chunk[1]])
            }
        })
        .collect::<Vec<_>>();

    String::from_utf16(&units)
        .map_err(|_| "Input cannot be parsed with the selected format".to_string())
}

fn normalize_hex_string(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }

    let cpp_tokens = trimmed
        .split(|ch: char| ch.is_whitespace() || matches!(ch, ',' | '{' | '}' | '[' | ']'))
        .filter(|token| !token.is_empty())
        .collect::<Vec<_>>();

    if !cpp_tokens.is_empty()
        && cpp_tokens
            .iter()
            .all(|token| token.starts_with("0x") || token.starts_with("0X"))
    {
        let mut normalized = String::with_capacity(cpp_tokens.len() * 2);
        for token in cpp_tokens {
            let value = &token[2..];
            if value.is_empty()
                || value.len() > 2
                || !value.chars().all(|ch| ch.is_ascii_hexdigit())
            {
                return Err("HEX input contains invalid characters".to_string());
            }
            if value.len() == 1 {
                normalized.push('0');
            }
            normalized.push_str(value);
        }
        return Ok(normalized);
    }

    let normalized = trimmed
        .chars()
        .filter(|ch| !ch.is_whitespace() && *ch != ',')
        .collect::<String>();

    if !normalized.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err("HEX input contains non-hex characters".to_string());
    }
    if normalized.len() % 2 != 0 {
        return Err("HEX input length must be even".to_string());
    }

    Ok(normalized)
}

fn decode_hex_bytes(input: &str) -> Result<Vec<u8>, String> {
    let normalized = normalize_hex_string(input)?;
    if normalized.is_empty() {
        return Ok(Vec::new());
    }

    normalized
        .as_bytes()
        .chunks_exact(2)
        .map(|chunk| {
            std::str::from_utf8(chunk)
                .map_err(|_| "HEX input contains invalid characters".to_string())
                .and_then(|pair| {
                    u8::from_str_radix(pair, 16)
                        .map_err(|_| "HEX input contains invalid characters".to_string())
                })
        })
        .collect()
}

fn decode_base64_bytes(input: &str) -> Result<Vec<u8>, String> {
    let normalized = input
        .chars()
        .filter(|ch| !ch.is_whitespace())
        .collect::<String>();
    if normalized.is_empty() {
        return Ok(Vec::new());
    }

    base64::engine::general_purpose::STANDARD
        .decode(normalized.as_bytes())
        .map_err(|_| "Base64 input is invalid".to_string())
}

fn decode_base32_bytes(input: &str) -> Result<Vec<u8>, String> {
    let normalized = input
        .chars()
        .filter(|ch| !ch.is_whitespace())
        .collect::<String>()
        .to_ascii_uppercase();
    if normalized.is_empty() {
        return Ok(Vec::new());
    }
    if !normalized
        .chars()
        .all(|ch| matches!(ch, 'A'..='Z' | '2'..='7' | '='))
    {
        return Err("Base32 input is invalid".to_string());
    }

    BASE32_NOPAD
        .decode(normalized.trim_end_matches('=').as_bytes())
        .map_err(|_| "Base32 input is invalid".to_string())
}

fn format_hex(bytes: &[u8], style: HexOutputStyle) -> String {
    let pairs = bytes
        .iter()
        .map(|byte| format!("{:02X}", byte))
        .collect::<Vec<_>>();

    match style {
        HexOutputStyle::Compact => pairs.join(""),
        HexOutputStyle::Space => pairs.join(" "),
        HexOutputStyle::Cpp => format!(
            "{{ {} }}",
            pairs
                .iter()
                .map(|pair| format!("0x{}", pair))
                .collect::<Vec<_>>()
                .join(", ")
        ),
    }
}

fn encode_bytes(input: &str, format: HexDataFormat) -> Result<Vec<u8>, String> {
    match format {
        HexDataFormat::Utf8 => Ok(input.as_bytes().to_vec()),
        HexDataFormat::Utf16Le => Ok(encode_utf16(input, false)),
        HexDataFormat::Utf16Be => Ok(encode_utf16(input, true)),
        HexDataFormat::Gbk => {
            let (bytes, _, had_errors) = GBK.encode(input);
            if had_errors {
                return Err("Input cannot be parsed with the selected format".to_string());
            }
            Ok(bytes.into_owned())
        }
        HexDataFormat::Hex => decode_hex_bytes(input),
        HexDataFormat::Base64 => decode_base64_bytes(input),
        HexDataFormat::Base32 => decode_base32_bytes(input),
    }
}

fn decode_bytes(
    bytes: &[u8],
    format: HexDataFormat,
    style: HexOutputStyle,
) -> Result<String, String> {
    match format {
        HexDataFormat::Utf8 => String::from_utf8(bytes.to_vec())
            .map_err(|_| "Output cannot be generated with the selected format".to_string()),
        HexDataFormat::Utf16Le => decode_utf16(bytes, false),
        HexDataFormat::Utf16Be => decode_utf16(bytes, true),
        HexDataFormat::Gbk => {
            let (text, _, had_errors) = GBK.decode(bytes);
            if had_errors {
                return Err("Output cannot be generated with the selected format".to_string());
            }
            Ok(text.into_owned())
        }
        HexDataFormat::Hex => Ok(format_hex(bytes, style)),
        HexDataFormat::Base64 => Ok(base64::engine::general_purpose::STANDARD.encode(bytes)),
        HexDataFormat::Base32 => Ok(BASE32_NOPAD.encode(bytes)),
    }
}

#[tauri::command]
pub fn tu_convert_hex_value(request: HexConvertRequest) -> ApiResponse<String> {
    let source_format = match HexDataFormat::parse(&request.source_format) {
        Ok(value) => value,
        Err(error) => return ApiResponse::err(error),
    };
    let target_format = match HexDataFormat::parse(&request.target_format) {
        Ok(value) => value,
        Err(error) => return ApiResponse::err(error),
    };
    let hex_style = HexOutputStyle::parse(request.hex_style.as_deref());

    match encode_bytes(&request.input, source_format)
        .and_then(|bytes| decode_bytes(&bytes, target_format, hex_style))
    {
        Ok(data) => ApiResponse::ok(data),
        Err(error) => ApiResponse::err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_utf8_to_hex_styles() {
        let bytes = encode_bytes("OpenAI", HexDataFormat::Utf8).unwrap();
        assert_eq!(
            decode_bytes(&bytes, HexDataFormat::Hex, HexOutputStyle::Compact).unwrap(),
            "4F70656E4149"
        );
        assert_eq!(
            decode_bytes(&bytes, HexDataFormat::Hex, HexOutputStyle::Space).unwrap(),
            "4F 70 65 6E 41 49"
        );
        assert_eq!(
            decode_bytes(&bytes, HexDataFormat::Hex, HexOutputStyle::Cpp).unwrap(),
            "{ 0x4F, 0x70, 0x65, 0x6E, 0x41, 0x49 }"
        );
    }

    #[test]
    fn parses_cpp_hex_and_converts_gbk_roundtrip() {
        let gbk_hex = tu_convert_hex_value(HexConvertRequest {
            input: "豫H1753".to_string(),
            source_format: "gbk".to_string(),
            target_format: "hex".to_string(),
            hex_style: Some("cpp".to_string()),
        });
        assert!(gbk_hex.ok);
        let cpp_value = gbk_hex.data.unwrap();

        let restored = tu_convert_hex_value(HexConvertRequest {
            input: cpp_value,
            source_format: "hex".to_string(),
            target_format: "gbk".to_string(),
            hex_style: None,
        });
        assert!(restored.ok);
        assert_eq!(restored.data.as_deref(), Some("豫H1753"));
    }

    #[test]
    fn converts_utf16_base64_and_base32_roundtrip() {
        let utf16le = tu_convert_hex_value(HexConvertRequest {
            input: "OpenAI".to_string(),
            source_format: "utf16le".to_string(),
            target_format: "hex".to_string(),
            hex_style: Some("compact".to_string()),
        });
        assert_eq!(utf16le.data.as_deref(), Some("4F00700065006E0041004900"));

        let utf16be_back = tu_convert_hex_value(HexConvertRequest {
            input: "004F00700065006E00410049".to_string(),
            source_format: "hex".to_string(),
            target_format: "utf16be".to_string(),
            hex_style: None,
        });
        assert_eq!(utf16be_back.data.as_deref(), Some("OpenAI"));

        let b64 = tu_convert_hex_value(HexConvertRequest {
            input: "Embedded".to_string(),
            source_format: "utf8".to_string(),
            target_format: "base64".to_string(),
            hex_style: None,
        });
        assert_eq!(b64.data.as_deref(), Some("RW1iZWRkZWQ="));

        let b32 = tu_convert_hex_value(HexConvertRequest {
            input: "RW1iZWRkZWQ=".to_string(),
            source_format: "base64".to_string(),
            target_format: "base32".to_string(),
            hex_style: None,
        });
        assert!(b32.ok);
        let back = tu_convert_hex_value(HexConvertRequest {
            input: b32.data.unwrap(),
            source_format: "base32".to_string(),
            target_format: "utf8".to_string(),
            hex_style: None,
        });
        assert_eq!(back.data.as_deref(), Some("Embedded"));
    }

    #[test]
    fn rejects_invalid_inputs() {
        let odd_hex = tu_convert_hex_value(HexConvertRequest {
            input: "ABC".to_string(),
            source_format: "hex".to_string(),
            target_format: "utf8".to_string(),
            hex_style: None,
        });
        assert!(!odd_hex.ok);

        let bad_fmt = tu_convert_hex_value(HexConvertRequest {
            input: "hi".to_string(),
            source_format: "unknown".to_string(),
            target_format: "utf8".to_string(),
            hex_style: None,
        });
        assert!(!bad_fmt.ok);
    }
}
