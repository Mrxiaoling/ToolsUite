import { invoke } from '@tauri-apps/api/core';
import { convertValue } from './convert';
import type { HexConvertOptions, HexDataFormat, Result } from './types';

export interface HexDesktopConvertRequest {
  input: string;
  sourceFormat: HexDataFormat;
  targetFormat: HexDataFormat;
  hexStyle?: HexConvertOptions['hexStyle'];
}

export function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function convertHexValue(
  input: string,
  sourceFormat: HexDataFormat,
  targetFormat: HexDataFormat,
  options?: HexConvertOptions
): Promise<Result<string>> {
  const requiresDesktop = sourceFormat === 'gbk' || targetFormat === 'gbk';

  if (isDesktopRuntime()) {
    try {
      return await invoke<Result<string>>('tu_convert_hex_value', {
        request: {
          input,
          sourceFormat,
          targetFormat,
          hexStyle: options?.hexStyle,
        } satisfies HexDesktopConvertRequest,
      });
    } catch (error) {
      if (requiresDesktop) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      // Fallback to pure-TS implementation if backend command is unavailable
      return convertValue(input, sourceFormat, targetFormat, options);
    }
  }

  if (requiresDesktop) {
    return { ok: false, error: 'GBK 转换仅支持桌面环境，请使用 Tauri 启动应用' };
  }

  return convertValue(input, sourceFormat, targetFormat, options);
}
