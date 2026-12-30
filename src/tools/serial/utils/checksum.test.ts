import { describe, expect, it } from 'vitest';
import {
  appendChecksum,
  buildTxPayload,
  bytesToAscii,
  bytesToHex,
  checksum8,
  crc16CcittFalse,
  crc16Modbus,
  crc32,
  parseHexInput,
  xor8,
} from './checksum';

describe('serial checksum & payload helpers', () => {
  it('computes standard CRC16-Modbus vector', () => {
    // 01 03 00 00 00 02 -> C4 0B (LE), CRC = 0x0BC4
    const data = [0x01, 0x03, 0x00, 0x00, 0x00, 0x02];
    expect(crc16Modbus(data)).toBe(0x0bc4);
    expect(bytesToHex(appendChecksum(data, 'crc16_modbus_le'))).toBe(
      '01 03 00 00 00 02 C4 0B'
    );
    expect(bytesToHex(appendChecksum(data, 'crc16_modbus_be'))).toBe(
      '01 03 00 00 00 02 0B C4'
    );
  });

  it('computes standard CRC16-CCITT-FALSE vector', () => {
    const ascii = new TextEncoder().encode('123456789');
    expect(crc16CcittFalse(ascii)).toBe(0x29b1);
    const appended = appendChecksum([0x31, 0x32], 'crc16_ccitt_be');
    expect(appended.length).toBe(4);
    const expected = crc16CcittFalse([0x31, 0x32]);
    expect(appended[2]).toBe((expected >>> 8) & 0xff);
    expect(appended[3]).toBe(expected & 0xff);
  });

  it('computes standard CRC32 vector', () => {
    const ascii = new TextEncoder().encode('123456789');
    expect(crc32(ascii)).toBe(0xcbf43926);
    const le = appendChecksum(ascii, 'crc32_le');
    expect(Array.from(le.slice(-4))).toEqual([0x26, 0x39, 0xf4, 0xcb]);
    const be = appendChecksum(ascii, 'crc32_be');
    expect(Array.from(be.slice(-4))).toEqual([0xcb, 0xf4, 0x39, 0x26]);
  });

  it('computes checksum8 and xor8', () => {
    const data = [0xaa, 0x55, 0x01, 0x02];
    expect(checksum8(data)).toBe((0xaa + 0x55 + 0x01 + 0x02) & 0xff);
    expect(xor8(data)).toBe(0xaa ^ 0x55 ^ 0x01 ^ 0x02);
    expect(appendChecksum(data, 'checksum8').at(-1)).toBe(checksum8(data));
    expect(appendChecksum(data, 'xor8').at(-1)).toBe(xor8(data));
    expect(appendChecksum(data, 'none').length).toBe(data.length);
  });

  it('parses hex input and formats hex/ascii', () => {
    expect(parseHexInput('0xAA, 55-0D:0A')).toEqual({
      bytes: new Uint8Array([0xaa, 0x55, 0x0d, 0x0a]),
      error: null,
    });
    expect(parseHexInput('   ').error).toBeNull();
    expect(parseHexInput('   ').bytes.length).toBe(0);
    expect(parseHexInput('ABC').error).toBeTruthy();
    expect(parseHexInput('ZZ').error).toBeTruthy();
    expect(bytesToHex([0x01, 0x0a, 0xff])).toBe('01 0A FF');
    expect(bytesToAscii([0x41, 0x54, 0x0d, 0x0a, 0xff])).toBe('AT...');
  });

  it('builds TX payload with EOL and checksum', () => {
    const modbus = buildTxPayload('hex', '01 03 00 00 00 02', 'none', 'crc16_modbus_le');
    expect(modbus.error).toBeNull();
    expect(bytesToHex(modbus.bytes)).toBe('01 03 00 00 00 02 C4 0B');

    const at = buildTxPayload('ascii', 'AT+VER', 'cr_lf', 'none');
    expect(at.error).toBeNull();
    expect(bytesToAscii(at.bytes)).toBe('AT+VER..');
    expect(Array.from(at.bytes.slice(-2))).toEqual([0x0d, 0x0a]);

    const invalid = buildTxPayload('hex', '01 0', 'none', 'none');
    expect(invalid.error).toBeTruthy();
    expect(invalid.bytes.length).toBe(0);
  });

  it('supports checksum skipBytes for frame headers', () => {
    const res = buildTxPayload('hex', 'AA 55 C9 01 01', 'none', 'checksum8', 2);
    expect(res.error).toBeNull();
    expect(bytesToHex(res.bytes)).toBe('AA 55 C9 01 01 CB');

    const tooShort = buildTxPayload('hex', 'AA 55', 'none', 'checksum8', 2);
    expect(tooShort.error).toBeTruthy();
    expect(tooShort.bytes.length).toBe(0);

    const noSkip = appendChecksum([0xaa, 0x55, 0x01], 'xor8', 0);
    expect(noSkip.at(-1)).toBe(0xaa ^ 0x55 ^ 0x01);

    const skip2Xor = appendChecksum([0xaa, 0x55, 0x01, 0x02], 'xor8', 2);
    expect(skip2Xor.at(-1)).toBe(0x01 ^ 0x02);
  });
});
