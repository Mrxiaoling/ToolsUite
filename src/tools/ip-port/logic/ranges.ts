import type { IPv4Range, PortRange, Result } from './types';

const maxPort = 65535;

function isValidPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= maxPort;
}

function ipToNumber(ip: string): Result<number> {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) {
    return { ok: false, error: 'IP 地址格式不正确' };
  }

  let total = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return { ok: false, error: 'IP 地址格式不正确' };
    }

    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      return { ok: false, error: 'IP 地址格式不正确' };
    }

    total = (total << 8) + value;
  }

  return { ok: true, data: total >>> 0 };
}

function numberToIp(value: number): string {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join('.');
}

export function parsePortRange(input: string): Result<PortRange> {
  const normalized = input.trim();
  if (!normalized) {
    return { ok: false, error: '请输入端口或端口范围' };
  }

  const hyphenParts = normalized.split('-').map((item) => item.trim());
  if (hyphenParts.length === 1) {
    const port = Number(hyphenParts[0]);
    if (!isValidPort(port)) {
      return { ok: false, error: '端口范围需在 1 到 65535 之间' };
    }
    return { ok: true, data: { start: port, end: port } };
  }

  if (hyphenParts.length !== 2) {
    return { ok: false, error: '端口范围格式不正确，请使用 8000-8100 这种格式' };
  }

  const start = Number(hyphenParts[0]);
  const end = Number(hyphenParts[1]);
  if (!isValidPort(start) || !isValidPort(end)) {
    return { ok: false, error: '端口范围需在 1 到 65535 之间' };
  }
  if (start > end) {
    return { ok: false, error: '端口范围起始值不能大于结束值' };
  }

  return { ok: true, data: { start, end } };
}

export function expandPortRange(range: PortRange, limit = 2048): Result<number[]> {
  const count = range.end - range.start + 1;
  if (count > limit) {
    return { ok: false, error: `端口数量不能超过 ${limit} 个` };
  }

  return {
    ok: true,
    data: Array.from({ length: count }, (_, index) => range.start + index),
  };
}

export function parseIPv4Range(input: string): Result<IPv4Range> {
  const normalized = input.trim();
  if (!normalized) {
    return { ok: false, error: '请输入 IP 或 IP 范围' };
  }

  if (normalized.includes('/')) {
    const [baseIp, cidrText] = normalized.split('/');
    const baseResult = ipToNumber(baseIp);
    const cidr = Number(cidrText);

    if (!baseResult.ok || baseResult.data === undefined) {
      return { ok: false, error: baseResult.error };
    }
    if (!Number.isInteger(cidr) || cidr < 0 || cidr > 32) {
      return { ok: false, error: 'CIDR 范围需在 0 到 32 之间' };
    }

    const hostBits = 32 - cidr;
    const mask = cidr === 0 ? 0 : (0xffffffff << hostBits) >>> 0;
    const start = baseResult.data & mask;
    const end = (start | (~mask >>> 0)) >>> 0;

    return { ok: true, data: { start: numberToIp(start), end: numberToIp(end) } };
  }

  const hyphenParts = normalized.split('-').map((item) => item.trim());
  if (hyphenParts.length === 1) {
    const singleResult = ipToNumber(hyphenParts[0]);
    if (!singleResult.ok || singleResult.data === undefined) {
      return { ok: false, error: singleResult.error };
    }

    const value = numberToIp(singleResult.data);
    return { ok: true, data: { start: value, end: value } };
  }

  if (hyphenParts.length !== 2) {
    return { ok: false, error: 'IP 范围格式不正确，请使用 192.168.1.1-192.168.1.20' };
  }

  const startResult = ipToNumber(hyphenParts[0]);
  const endResult = ipToNumber(hyphenParts[1]);
  if (!startResult.ok || startResult.data === undefined) {
    return { ok: false, error: startResult.error };
  }
  if (!endResult.ok || endResult.data === undefined) {
    return { ok: false, error: endResult.error };
  }
  if (startResult.data > endResult.data) {
    return { ok: false, error: 'IP 范围起始值不能大于结束值' };
  }

  return {
    ok: true,
    data: {
      start: numberToIp(startResult.data),
      end: numberToIp(endResult.data),
    },
  };
}

export function expandIPv4Range(range: IPv4Range, limit = 1024): Result<string[]> {
  const startResult = ipToNumber(range.start);
  const endResult = ipToNumber(range.end);
  if (!startResult.ok || startResult.data === undefined) {
    return { ok: false, error: startResult.error };
  }
  if (!endResult.ok || endResult.data === undefined) {
    return { ok: false, error: endResult.error };
  }

  const count = endResult.data - startResult.data + 1;
  if (count > limit) {
    return { ok: false, error: `IP 数量不能超过 ${limit} 个` };
  }

  const startNum = startResult.data;
  return {
    ok: true,
    data: Array.from({ length: count }, (_, index) => numberToIp(startNum + index)),
  };
}

export function isIPv4(value: string): boolean {
  return ipToNumber(value).ok;
}
