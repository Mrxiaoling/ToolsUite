export type BinSourceFormat = 'bin' | 'ihex';

export interface BinChecksums {
  crc32: number;
  crc16_modbus: number;
  crc16_ccitt_false: number;
  checksum8: number;
  checksum16: number;
  checksum32: number;
  md5: string;
  sha256: string;
}

export interface BinByteStats {
  ff_count: number;
  zero_count: number;
  entropy: number;
  density_buckets: number[];
}

export interface HeaderField {
  name: string;
  value: string;
  offset: number;
  length: number;
}

export interface DetectedHeader {
  kind: string;
  title: string;
  offset: number;
  confidence: string;
  fields: HeaderField[];
}

export interface BinFileSummary {
  path: string;
  file_name: string;
  size: number;
  source_format: BinSourceFormat;
  ihex_base_address: number | null;
  checksums: BinChecksums;
  stats: BinByteStats;
  detected_headers: DetectedHeader[];
}

export interface BinSliceResponse {
  offset: number;
  total_size: number;
  bytes: number[];
}

export type BinSearchMode = 'hex' | 'ascii';

export interface BinSearchRequest {
  path: string;
  mode: BinSearchMode;
  query: string;
  start_offset: number | null;
  max_results: number | null;
  fill_byte: number | null;
}

export interface BinSearchMatch {
  offset: number;
  length: number;
  preview: string;
}

export interface ExtractedString {
  offset: number;
  length: number;
  value: string;
}

export type StructEndian = 'little' | 'big';

export type StructFieldType =
  | 'u8'
  | 'u16'
  | 'u32'
  | 'u64'
  | 'i8'
  | 'i16'
  | 'i32'
  | 'i64'
  | 'f32'
  | 'f64'
  | 'bytes'
  | 'ascii'
  | 'utf8'
  | 'ipv4'
  | 'mac'
  | 'bitfield';

export interface StructFieldDef {
  name: string;
  field_type: StructFieldType;
  offset: number | null;
  length: number | null;
  length_ref: string | null;
  endian: StructEndian | null;
  expected_magic: string | null;
  description: string | null;
  bit_labels: string[] | null;
}

export interface StructTemplate {
  id: string;
  name: string;
  description: string | null;
  default_endian: StructEndian;
  base_offset: number;
  fields: StructFieldDef[];
  builtin: boolean;
  updated_at: string;
}

export interface ParsedStructField {
  name: string;
  field_type: StructFieldType;
  offset: number;
  length: number;
  raw_hex: string;
  value: string;
  description: string | null;
  magic_matched: boolean | null;
  bit_details: string[] | null;
  error: string | null;
}

export interface ParsedStructResult {
  template_id: string;
  template_name: string;
  base_offset: number;
  file_size: number;
  fields: ParsedStructField[];
}

export type MergeMode = 'offset' | 'sequential';

export type MergeCrcOption = 'none' | 'crc32_le' | 'crc32_be';

export interface MergeInputItem {
  id: string;
  path: string;
  label: string;
  offset: number;
  enabled: boolean;
}

export interface MergePlanRequest {
  mode: MergeMode;
  base_address: number;
  fill_byte: number;
  alignment: number;
  target_total_size: number | null;
  append_crc: MergeCrcOption;
  items: MergeInputItem[];
}

export type MemoryMapSegmentKind = 'data' | 'gap' | 'overlap';

export interface MemoryMapSegment {
  kind: MemoryMapSegmentKind;
  label: string;
  start: number;
  end: number;
  size: number;
  source_ids: string[];
}

export interface MergeConflict {
  message: string;
  start: number;
  end: number;
  source_ids: string[];
}

export interface MergePreviewResult {
  total_size: number;
  payload_size: number;
  base_address: number;
  segments: MemoryMapSegment[];
  conflicts: MergeConflict[];
  warnings: string[];
}

export interface MergeExecuteResult {
  output_path: string;
  total_size: number;
  crc32: number;
  sha256: string;
}

export interface BinMergePreset {
  id: string;
  name: string;
  plan: MergePlanRequest;
  updated_at: string;
}

export type SplitMode = 'partitions' | 'fixed_size' | 'equal_parts' | 'trim_padding';

export interface SplitPartitionDef {
  id: string;
  name: string;
  offset: number;
  length: number;
}

export interface SplitPlanRequest {
  source_path: string;
  base_address: number;
  mode: SplitMode;
  partitions: SplitPartitionDef[];
  chunk_size: number | null;
  part_count: number | null;
  pad_last_chunk: boolean;
  fill_byte: number;
  trim_leading: boolean;
  trim_trailing: boolean;
  trim_byte: number;
  output_prefix: string | null;
  source_fill_byte: number | null;
}

export interface SplitPreviewItem {
  name: string;
  file_name: string;
  offset: number;
  length: number;
  padded_length: number;
}

export interface SplitPreviewResult {
  source_size: number;
  items: SplitPreviewItem[];
  warnings: string[];
}

export interface SplitOutputFile {
  name: string;
  path: string;
  size: number;
  crc32: number;
}

export interface SplitExecuteResult {
  output_dir: string;
  files: SplitOutputFile[];
}

export interface BinSplitPreset {
  id: string;
  name: string;
  base_address: number;
  partitions: SplitPartitionDef[];
  updated_at: string;
}

export interface ExportCArrayRequest {
  path: string;
  offset: number;
  length: number | null;
  var_name: string;
  is_const: boolean;
  is_static: boolean;
  use_progmem: boolean;
  align_bytes: number;
  bytes_per_line: number;
  include_header_guard: boolean;
  include_crc32: boolean;
  output_path: string | null;
  fill_byte: number | null;
}

export interface ExportCArrayResult {
  var_name: string;
  byte_count: number;
  crc32: number;
  preview: string;
  output_path: string | null;
}

export interface HexToBinResult {
  output_path: string;
  base_address: number;
  size: number;
  crc32: number;
}

export interface ExtractRangeResult {
  output_path: string;
  offset: number;
  length: number;
  crc32: number;
}
