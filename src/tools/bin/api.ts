import { invoke } from '@tauri-apps/api/core';
import type {
  BinFileSummary,
  BinMergePreset,
  BinSearchMatch,
  BinSearchRequest,
  BinSliceResponse,
  BinSplitPreset,
  ExportCArrayRequest,
  ExportCArrayResult,
  ExtractRangeResult,
  ExtractedString,
  HexToBinResult,
  MergeExecuteResult,
  MergePlanRequest,
  MergePreviewResult,
  ParsedStructResult,
  SplitExecuteResult,
  SplitPlanRequest,
  SplitPreviewResult,
  StructTemplate,
} from './types';

export function formatApiError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; code?: unknown };
    if (typeof obj.message === 'string') {
      return typeof obj.code === 'string' ? `[${obj.code}] ${obj.message}` : obj.message;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

export async function binInspectFile(
  path: string,
  fillByte?: number | null
): Promise<BinFileSummary> {
  return invoke<BinFileSummary>('bin_inspect_file', {
    path,
    fillByte: fillByte ?? null,
  });
}

export async function binReadSlice(
  path: string,
  offset: number,
  length: number,
  fillByte?: number | null
): Promise<BinSliceResponse> {
  return invoke<BinSliceResponse>('bin_read_slice', {
    path,
    offset,
    length,
    fillByte: fillByte ?? null,
  });
}

export async function binSearchBytes(
  request: BinSearchRequest
): Promise<BinSearchMatch[]> {
  return invoke<BinSearchMatch[]>('bin_search_bytes', { request });
}

export async function binExtractStrings(
  path: string,
  minLen?: number | null,
  limit?: number | null,
  fillByte?: number | null
): Promise<ExtractedString[]> {
  return invoke<ExtractedString[]>('bin_extract_strings', {
    path,
    minLen: minLen ?? null,
    limit: limit ?? null,
    fillByte: fillByte ?? null,
  });
}

export async function binParseStruct(
  path: string,
  template: StructTemplate,
  overrideOffset?: number | null,
  fillByte?: number | null
): Promise<ParsedStructResult> {
  return invoke<ParsedStructResult>('bin_parse_struct', {
    path,
    template,
    overrideOffset: overrideOffset ?? null,
    fillByte: fillByte ?? null,
  });
}

export async function binConvertHexToBin(
  hexPath: string,
  outputPath: string,
  fillByte: number
): Promise<HexToBinResult> {
  return invoke<HexToBinResult>('bin_convert_hex_to_bin', {
    hexPath,
    outputPath,
    fillByte,
  });
}

export async function binExtractRange(
  path: string,
  offset: number,
  length: number,
  outputPath: string,
  fillByte?: number | null
): Promise<ExtractRangeResult> {
  return invoke<ExtractRangeResult>('bin_extract_range', {
    path,
    offset,
    length,
    outputPath,
    fillByte: fillByte ?? null,
  });
}

export async function binExportCArray(
  request: ExportCArrayRequest
): Promise<ExportCArrayResult> {
  return invoke<ExportCArrayResult>('bin_export_c_array', { request });
}

export async function binPreviewMerge(
  request: MergePlanRequest
): Promise<MergePreviewResult> {
  return invoke<MergePreviewResult>('bin_preview_merge', { request });
}

export async function binExecuteMerge(
  request: MergePlanRequest,
  outputPath: string
): Promise<MergeExecuteResult> {
  return invoke<MergeExecuteResult>('bin_execute_merge', {
    request,
    outputPath,
  });
}

export async function binListMergePresets(): Promise<BinMergePreset[]> {
  return invoke<BinMergePreset[]>('bin_list_merge_presets');
}

export async function binSaveMergePreset(
  preset: BinMergePreset
): Promise<BinMergePreset[]> {
  return invoke<BinMergePreset[]>('bin_save_merge_preset', { preset });
}

export async function binDeleteMergePreset(id: string): Promise<BinMergePreset[]> {
  return invoke<BinMergePreset[]>('bin_delete_merge_preset', { id });
}

export async function binPreviewSplit(
  request: SplitPlanRequest
): Promise<SplitPreviewResult> {
  return invoke<SplitPreviewResult>('bin_preview_split', { request });
}

export async function binExecuteSplit(
  request: SplitPlanRequest,
  outputDir: string
): Promise<SplitExecuteResult> {
  return invoke<SplitExecuteResult>('bin_execute_split', {
    request,
    outputDir,
  });
}

export async function binListSplitPresets(): Promise<BinSplitPreset[]> {
  return invoke<BinSplitPreset[]>('bin_list_split_presets');
}

export async function binSaveSplitPreset(
  preset: BinSplitPreset
): Promise<BinSplitPreset[]> {
  return invoke<BinSplitPreset[]>('bin_save_split_preset', { preset });
}

export async function binDeleteSplitPreset(id: string): Promise<BinSplitPreset[]> {
  return invoke<BinSplitPreset[]>('bin_delete_split_preset', { id });
}

export async function binListStructTemplates(): Promise<StructTemplate[]> {
  return invoke<StructTemplate[]>('bin_list_struct_templates');
}

export async function binSaveStructTemplate(
  template: StructTemplate
): Promise<StructTemplate[]> {
  return invoke<StructTemplate[]>('bin_save_struct_template', { template });
}

export async function binDeleteStructTemplate(
  id: string
): Promise<StructTemplate[]> {
  return invoke<StructTemplate[]>('bin_delete_struct_template', { id });
}
