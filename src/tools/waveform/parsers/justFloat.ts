import { MAX_WAVEFORM_CHANNELS, type WaveformParsedSample } from '../types';

/** VOFA+ JustFloat frame tail: +Infinity in IEEE-754 float32 LE (`00 00 80 7F`) */
export const JUSTFLOAT_TAIL = new Uint8Array([0x00, 0x00, 0x80, 0x7f]);
const MAX_PAYLOAD_BYTES = MAX_WAVEFORM_CHANNELS * 4;
const MAX_PENDING_BYTES = 4096;

/**
 * Streaming byte parser for VOFA+ JustFloat protocol.
 * Scans for `00 00 80 7F` tail marker, decodes 1..16 finite float32 LE values,
 * and cleanly resyncs on malformed frames.
 */
export class JustFloatParser {
  private pending = new Uint8Array(0);

  reset(): void {
    this.pending = new Uint8Array(0);
  }

  pushBytes(chunk: Uint8Array): WaveformParsedSample[] {
    if (chunk.length === 0) return [];

    let buf: Uint8Array;
    if (this.pending.length === 0) {
      buf = chunk;
    } else {
      buf = new Uint8Array(this.pending.length + chunk.length);
      buf.set(this.pending, 0);
      buf.set(chunk, this.pending.length);
    }

    const out: WaveformParsedSample[] = [];
    let scanStart = 0;

    while (scanStart <= buf.length - 4) {
      const tailIdx = findTail(buf, scanStart);
      if (tailIdx === -1) {
        break;
      }

      const payloadLen = tailIdx - scanStart;
      if (
        payloadLen >= 4 &&
        payloadLen <= MAX_PAYLOAD_BYTES &&
        payloadLen % 4 === 0
      ) {
        const channelCount = payloadLen / 4;
        const view = new DataView(buf.buffer, buf.byteOffset + scanStart, payloadLen);
        const values: number[] = new Array(channelCount);
        let valid = true;

        for (let ch = 0; ch < channelCount; ch++) {
          const val = view.getFloat32(ch * 4, true);
          if (!Number.isFinite(val)) {
            valid = false;
            break;
          }
          values[ch] = val;
        }

        if (valid) {
          out.push({ values });
        }
      }

      // Advance past the tail marker (both on valid decode and on resync drop)
      scanStart = tailIdx + 4;
    }

    const remainingLen = buf.length - scanStart;
    if (remainingLen === 0) {
      this.pending = new Uint8Array(0);
    } else if (remainingLen > MAX_PENDING_BYTES) {
      // Keep enough trailing bytes to catch a valid frame + split tail marker
      const keep = MAX_PAYLOAD_BYTES + 3;
      this.pending = buf.slice(buf.length - keep);
    } else {
      this.pending = buf.slice(scanStart);
    }

    return out;
  }
}

function findTail(buf: Uint8Array, from: number): number {
  const limit = buf.length - 4;
  for (let i = from; i <= limit; i++) {
    if (
      buf[i] === 0x00 &&
      buf[i + 1] === 0x00 &&
      buf[i + 2] === 0x80 &&
      buf[i + 3] === 0x7f
    ) {
      return i;
    }
  }
  return -1;
}
