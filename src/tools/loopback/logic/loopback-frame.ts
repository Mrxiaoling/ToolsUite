// 回环测试的帧协议：串口/TCP 都是字节流，直接比对"一次读到多少字节"必然误判丢包，
// 因此发送时给每个包加序号，接收侧按序号对齐，才能得到可信的丢包率。
//
//   AA 55 | seq(2, BE) | len(2, BE) | payload(len) | xor(1)
//
// 帧头 2 字节 + 序号 2 字节 + 长度 2 字节 + 校验 1 字节 = 7 字节开销。
export const FRAME_HEAD = [0xaa, 0x55] as const;
export const FRAME_OVERHEAD = 7;
export const MAX_PAYLOAD_BYTES = 4096;
export const MAX_SEQ = 0xffff;

export interface DecodedFrame {
  seq: number;
  payload: Uint8Array;
  checksumOk: boolean;
  frameBytes: number;
}

function checksum(bytes: Uint8Array, start: number, end: number): number {
  let value = 0;
  for (let index = start; index < end; index += 1) value ^= bytes[index];
  return value;
}

export function encodeFrame(seq: number, payload: Uint8Array): Uint8Array {
  if (payload.length > MAX_PAYLOAD_BYTES) {
    throw new Error(`负载超过 ${MAX_PAYLOAD_BYTES} 字节上限`);
  }
  const safeSeq = seq & MAX_SEQ;
  const frame = new Uint8Array(FRAME_OVERHEAD + payload.length);
  frame[0] = FRAME_HEAD[0];
  frame[1] = FRAME_HEAD[1];
  frame[2] = (safeSeq >>> 8) & 0xff;
  frame[3] = safeSeq & 0xff;
  frame[4] = (payload.length >>> 8) & 0xff;
  frame[5] = payload.length & 0xff;
  frame.set(payload, 6);
  frame[6 + payload.length] = checksum(frame, 2, 6 + payload.length);
  return frame;
}

function findHead(buffer: Uint8Array): number {
  for (let index = 0; index + 1 < buffer.length; index += 1) {
    if (buffer[index] === FRAME_HEAD[0] && buffer[index + 1] === FRAME_HEAD[1]) return index;
  }
  return -1;
}

/**
 * 增量解码器：接收的字节流可能被任意拆分或粘包，这里只负责还原出完整帧。
 * 遇到非法长度或校验错误会向后重新同步，不会卡死在脏数据上。
 */
export class LoopbackFrameDecoder {
  private buffer = new Uint8Array(0);

  get bufferedBytes(): number {
    return this.buffer.length;
  }

  reset(): void {
    this.buffer = new Uint8Array(0);
  }

  push(chunk: Uint8Array): DecodedFrame[] {
    if (chunk.length > 0) {
      const merged = new Uint8Array(this.buffer.length + chunk.length);
      merged.set(this.buffer, 0);
      merged.set(chunk, this.buffer.length);
      this.buffer = merged;
    }

    const frames: DecodedFrame[] = [];
    for (;;) {
      const head = findHead(this.buffer);
      if (head < 0) {
        if (this.buffer.length > 1) this.buffer = this.buffer.slice(this.buffer.length - 1);
        break;
      }
      if (head > 0) this.buffer = this.buffer.slice(head);

      if (this.buffer.length < 6) break;
      const payloadLength = (this.buffer[4] << 8) | this.buffer[5];
      if (payloadLength > MAX_PAYLOAD_BYTES) {
        this.buffer = this.buffer.slice(1);
        continue;
      }

      const frameBytes = FRAME_OVERHEAD + payloadLength;
      if (this.buffer.length < frameBytes) break;

      const payload = this.buffer.slice(6, 6 + payloadLength);
      frames.push({
        seq: (this.buffer[2] << 8) | this.buffer[3],
        payload,
        checksumOk: checksum(this.buffer, 2, 6 + payloadLength) === this.buffer[frameBytes - 1],
        frameBytes,
      });
      this.buffer = this.buffer.slice(frameBytes);
    }
    return frames;
  }
}

export function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export function parseHexInput(hex: string): Uint8Array | null {
  const cleaned = hex.replace(/\s+/g, '').replace(/0x/gi, '').replace(/[,{}[\]]/g, '');
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 2 !== 0) return null;
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) return null;
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(cleaned.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}
