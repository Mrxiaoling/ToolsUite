use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BinSourceFormat {
    Bin,
    Ihex,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BinChecksums {
    pub crc32: u32,
    pub crc16_modbus: u16,
    pub crc16_ccitt_false: u16,
    pub checksum8: u8,
    pub checksum16: u16,
    pub checksum32: u32,
    pub md5: String,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BinByteStats {
    pub ff_count: u64,
    pub zero_count: u64,
    pub entropy: f64,
    pub density_buckets: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeaderField {
    pub name: String,
    pub value: String,
    pub offset: u64,
    pub length: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DetectedHeader {
    pub kind: String,
    pub title: String,
    pub offset: u64,
    pub confidence: String,
    pub fields: Vec<HeaderField>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BinFileSummary {
    pub path: String,
    pub file_name: String,
    pub size: u64,
    pub source_format: BinSourceFormat,
    pub ihex_base_address: Option<u64>,
    pub checksums: BinChecksums,
    pub stats: BinByteStats,
    pub detected_headers: Vec<DetectedHeader>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BinSliceResponse {
    pub offset: u64,
    pub total_size: u64,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BinSearchMode {
    Hex,
    Ascii,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BinSearchRequest {
    pub path: String,
    pub mode: BinSearchMode,
    pub query: String,
    pub start_offset: Option<u64>,
    pub max_results: Option<usize>,
    pub fill_byte: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BinSearchMatch {
    pub offset: u64,
    pub length: usize,
    pub preview: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExtractedString {
    pub offset: u64,
    pub length: usize,
    pub value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StructEndian {
    Little,
    Big,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StructFieldType {
    U8,
    U16,
    U32,
    U64,
    I8,
    I16,
    I32,
    I64,
    F32,
    F64,
    Bytes,
    Ascii,
    Utf8,
    Ipv4,
    Mac,
    Bitfield,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StructFieldDef {
    pub name: String,
    pub field_type: StructFieldType,
    pub offset: Option<u64>,
    pub length: Option<u64>,
    pub length_ref: Option<String>,
    pub endian: Option<StructEndian>,
    pub expected_magic: Option<String>,
    pub description: Option<String>,
    pub bit_labels: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StructTemplate {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub default_endian: StructEndian,
    pub base_offset: u64,
    pub fields: Vec<StructFieldDef>,
    pub builtin: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedStructField {
    pub name: String,
    pub field_type: StructFieldType,
    pub offset: u64,
    pub length: u64,
    pub raw_hex: String,
    pub value: String,
    pub description: Option<String>,
    pub magic_matched: Option<bool>,
    pub bit_details: Option<Vec<String>>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedStructResult {
    pub template_id: String,
    pub template_name: String,
    pub base_offset: u64,
    pub file_size: u64,
    pub fields: Vec<ParsedStructField>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MergeMode {
    Offset,
    Sequential,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MergeCrcOption {
    None,
    Crc32Le,
    Crc32Be,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MergeInputItem {
    pub id: String,
    pub path: String,
    pub label: String,
    pub offset: u64,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MergePlanRequest {
    pub mode: MergeMode,
    pub base_address: u64,
    pub fill_byte: u8,
    pub alignment: u64,
    pub target_total_size: Option<u64>,
    pub append_crc: MergeCrcOption,
    pub items: Vec<MergeInputItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemoryMapSegmentKind {
    Data,
    Gap,
    Overlap,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MemoryMapSegment {
    pub kind: MemoryMapSegmentKind,
    pub label: String,
    pub start: u64,
    pub end: u64,
    pub size: u64,
    pub source_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MergeConflict {
    pub message: String,
    pub start: u64,
    pub end: u64,
    pub source_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MergePreviewResult {
    pub total_size: u64,
    pub payload_size: u64,
    pub base_address: u64,
    pub segments: Vec<MemoryMapSegment>,
    pub conflicts: Vec<MergeConflict>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MergeExecuteResult {
    pub output_path: String,
    pub total_size: u64,
    pub crc32: u32,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BinMergePreset {
    pub id: String,
    pub name: String,
    pub plan: MergePlanRequest,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SplitMode {
    Partitions,
    FixedSize,
    EqualParts,
    TrimPadding,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitPartitionDef {
    pub id: String,
    pub name: String,
    pub offset: u64,
    pub length: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitPlanRequest {
    pub source_path: String,
    pub base_address: u64,
    pub mode: SplitMode,
    pub partitions: Vec<SplitPartitionDef>,
    pub chunk_size: Option<u64>,
    pub part_count: Option<u32>,
    pub pad_last_chunk: bool,
    pub fill_byte: u8,
    pub trim_leading: bool,
    pub trim_trailing: bool,
    pub trim_byte: u8,
    pub output_prefix: Option<String>,
    pub source_fill_byte: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitPreviewItem {
    pub name: String,
    pub file_name: String,
    pub offset: u64,
    pub length: u64,
    pub padded_length: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitPreviewResult {
    pub source_size: u64,
    pub items: Vec<SplitPreviewItem>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitOutputFile {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub crc32: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitExecuteResult {
    pub output_dir: String,
    pub files: Vec<SplitOutputFile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BinSplitPreset {
    pub id: String,
    pub name: String,
    pub base_address: u64,
    pub partitions: Vec<SplitPartitionDef>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportCArrayRequest {
    pub path: String,
    pub offset: u64,
    pub length: Option<u64>,
    pub var_name: String,
    pub is_const: bool,
    pub is_static: bool,
    pub use_progmem: bool,
    pub align_bytes: u32,
    pub bytes_per_line: usize,
    pub include_header_guard: bool,
    pub include_crc32: bool,
    pub output_path: Option<String>,
    pub fill_byte: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportCArrayResult {
    pub var_name: String,
    pub byte_count: u64,
    pub crc32: u32,
    pub preview: String,
    pub output_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HexToBinResult {
    pub output_path: String,
    pub base_address: u64,
    pub size: u64,
    pub crc32: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExtractRangeResult {
    pub output_path: String,
    pub offset: u64,
    pub length: u64,
    pub crc32: u32,
}
