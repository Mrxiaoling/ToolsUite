import { create, type QRCodeSegment } from 'qrcode';
import type { ErrorCorrectionLevel } from './types';

/** 二维码模块矩阵：`modules[row][col]` 为 true 表示该模块是深色。 */
export interface QrMatrix {
  modules: boolean[][];
  size: number;
  version: number;
  errorCorrectionLevel: ErrorCorrectionLevel;
}

/** 把 HEX 字符串转成字节数组，容忍空格与 `0x` 前缀。 */
export function hexStringToBytes(hex: string): Uint8Array {
  const cleaned = hex.replace(/\s+/g, '').replace(/0x/gi, '');
  if (cleaned.length === 0) {
    throw new Error('HEX 内容为空');
  }
  if (cleaned.length % 2 !== 0) {
    throw new Error('HEX 字符串长度必须为偶数');
  }
  if (!/^[0-9a-f]+$/i.test(cleaned)) {
    throw new Error('HEX 字符串包含非法字符');
  }
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(cleaned.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * 得到二维码的模块矩阵（纯计算，不依赖 canvas）。
 */
export function buildQrMatrix(
  text: string,
  isHex: boolean,
  errorCorrectionLevel: ErrorCorrectionLevel
): QrMatrix {
  let segments: string | QRCodeSegment[];

  if (isHex) {
    const bytes = hexStringToBytes(text);
    segments = [{ mode: 'byte', data: bytes }];
  } else {
    segments = text;
  }

  const qrCode = create(segments, { errorCorrectionLevel });

  const modules: boolean[][] = [];
  const size = qrCode.modules.size;
  for (let row = 0; row < size; row += 1) {
    modules[row] = [];
    for (let col = 0; col < size; col += 1) {
      modules[row][col] = qrCode.modules.get(row, col) === 1;
    }
  }

  return {
    modules,
    size,
    version: qrCode.version,
    errorCorrectionLevel,
  };
}
