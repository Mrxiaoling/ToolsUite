import type { Base64HistoryEntry, Base64Result, Base64TextOptions, ImageInfo } from './types';

const HISTORY_KEY = 'tools-unite-base64-history';
const MAX_HISTORY = 20;

export function encodeBase64(text: string, options?: Base64TextOptions): Base64Result {
  if (!text) {
    return { ok: false, error: '请输入要编码的文本' };
  }
  try {
    const encoded = btoa(unescape(encodeURIComponent(text)));
    if (options?.urlSafe) {
      return {
        ok: true,
        data: encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      };
    }
    return { ok: true, data: encoded };
  } catch (e) {
    const errorMsg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: `编码失败: ${errorMsg}` };
  }
}

export function decodeBase64(base64: string, options?: Base64TextOptions): Base64Result {
  if (!base64.trim()) {
    return { ok: false, error: '请输入要解码的 Base64 数据' };
  }

  let cleaned = base64.replace(/\s/g, '').replace(/^data:[^;]+;base64,/, '');

  if (!cleaned) {
    return { ok: false, error: 'Base64 数据为空' };
  }

  const allowUrlSafe = Boolean(options?.urlSafe);
  const validPattern = allowUrlSafe ? /^[A-Za-z0-9+/\-_=]+$/ : /^[A-Za-z0-9+/=]+$/;
  if (!validPattern.test(cleaned)) {
    const invalidChars = [
      ...new Set(
        cleaned
          .replace(allowUrlSafe ? /[A-Za-z0-9+/\-_=]/g : /[A-Za-z0-9+/=]/g, '')
          .slice(0, 10)
      ),
    ].join(' ');
    return { ok: false, error: `Base64 数据包含非法字符: ${invalidChars || '未知字符'}` };
  }

  if (allowUrlSafe) {
    cleaned = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  }

  const withoutPadding = cleaned.replace(/=+$/, '');
  if (withoutPadding.length % 4 === 1) {
    return { ok: false, error: 'Base64 数据长度错误，可能已截断或损坏' };
  }

  // Pad to multiple of 4 when URL-safe unpadded input is provided
  if (allowUrlSafe && cleaned.length % 4 !== 0) {
    cleaned = withoutPadding.padEnd(withoutPadding.length + ((4 - (withoutPadding.length % 4)) % 4), '=');
  }

  try {
    const decoded = decodeURIComponent(escape(atob(cleaned)));
    return { ok: true, data: decoded };
  } catch (e) {
    const errorMsg = e instanceof Error ? e.message : String(e);
    if (errorMsg.includes('InvalidCharacterError') || errorMsg.includes('not valid Base64')) {
      return { ok: false, error: 'Base64 解码失败: 包含无效字符' };
    } else if (errorMsg.includes('URIError')) {
      return { ok: false, error: '解码失败: 数据可能不是 UTF-8 编码的文本' };
    }
    return { ok: false, error: `解码失败: ${errorMsg}` };
  }
}

export function stripDataUrlPrefix(value: string): string {
  return value.replace(/^data:[^;]+;base64,/, '');
}

export function imageToBase64(file: Blob | File): Promise<Base64Result & { mimeType?: string }> {
  return new Promise((resolve) => {
    const mimeType = file.type;
    if (!mimeType || !mimeType.startsWith('image/')) {
      resolve({ ok: false, error: '请选择图片文件' });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve({ ok: true, data: result, mimeType });
    };
    reader.onerror = () => {
      resolve({ ok: false, error: '读取图片失败' });
    };
    reader.readAsDataURL(file);
  });
}

export function base64ToImage(
  base64: string
): Promise<Base64Result & { blob?: Blob; url?: string; info?: ImageInfo }> {
  return new Promise((resolve) => {
    try {
      let cleaned = base64.trim();

      if (!cleaned) {
        resolve({ ok: false, error: '请输入 Base64 图片数据' });
        return;
      }

      cleaned = cleaned.replace(/\s/g, '');

      const validBase64Pattern = /^[A-Za-z0-9+/=]+$/;
      const dataPart = cleaned.startsWith('data:') ? cleaned.split(',')[1] || '' : cleaned;
      if (dataPart && !validBase64Pattern.test(dataPart)) {
        const invalidChars = [...new Set(dataPart.replace(/[A-Za-z0-9+/=]/g, '').slice(0, 10))].join(
          ' '
        );
        resolve({ ok: false, error: `Base64 数据包含非法字符: ${invalidChars || '未知字符'}` });
        return;
      }

      if (!cleaned.startsWith('data:')) {
        cleaned = `data:image/png;base64,${cleaned}`;
      }

      const matches = cleaned.match(/^data:([^;]+);base64,(.+)$/);
      if (!matches) {
        if (!cleaned.includes(';base64,')) {
          resolve({ ok: false, error: '缺少 Base64 标识，格式应为 data:image/png;base64,xxx' });
        } else if (!cleaned.startsWith('data:image/')) {
          resolve({ ok: false, error: 'MIME 类型错误，应为 image/png、image/gif 等图片类型' });
        } else {
          resolve({ ok: false, error: 'Base64 格式错误，请检查数据格式是否正确' });
        }
        return;
      }

      const mimeType = matches[1];
      const data = matches[2];

      if (!mimeType.startsWith('image/')) {
        resolve({ ok: false, error: `不支持的类型: ${mimeType}，请输入图片类型的 Base64 数据` });
        return;
      }

      const dataWithoutPadding = data.replace(/=+$/, '');
      if (dataWithoutPadding.length % 4 === 1) {
        resolve({
          ok: false,
          error: `Base64 数据长度错误 (余数=${dataWithoutPadding.length % 4})，数据可能已截断或损坏`,
        });
        return;
      }

      const paddingMatch = data.match(/(=+)$/);
      if (paddingMatch && paddingMatch[1].length > 2) {
        resolve({ ok: false, error: "Base64 填充字符 '=' 数量过多，最多允许 2 个" });
        return;
      }

      let byteCharacters: string;
      try {
        byteCharacters = atob(data);
      } catch (e) {
        const errorMsg = e instanceof Error ? e.message : String(e);
        if (errorMsg.includes('InvalidCharacterError') || errorMsg.includes('not valid Base64')) {
          resolve({ ok: false, error: 'Base64 解码失败: 包含无效字符，请检查数据是否正确复制' });
        } else {
          resolve({ ok: false, error: `Base64 解码失败: ${errorMsg}` });
        }
        return;
      }

      const byteNumbers = new Array<number>(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      const blob = new Blob([byteArray], { type: mimeType });
      const url = URL.createObjectURL(blob);

      const img = new Image();
      img.onload = () => {
        resolve({
          ok: true,
          data: url,
          blob,
          url,
          info: {
            width: img.width,
            height: img.height,
            format: mimeType.split('/')[1] || 'unknown',
            sizeBytes: blob.size,
          },
        });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        const header = byteArray.slice(0, 8);
        let detectedFormat = '未知';
        if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) {
          detectedFormat = 'PNG';
        } else if (header[0] === 0xff && header[1] === 0xd8) {
          detectedFormat = 'JPEG';
        } else if (header[0] === 0x47 && header[1] === 0x49 && header[2] === 0x46) {
          detectedFormat = 'GIF';
        } else if (header[0] === 0x42 && header[1] === 0x4d) {
          detectedFormat = 'BMP';
        } else if (
          header[0] === 0x52 &&
          header[1] === 0x49 &&
          header[2] === 0x46 &&
          header[3] === 0x46
        ) {
          detectedFormat = 'WebP';
        } else if (byteArray.length < 100) {
          resolve({ ok: false, error: '图片数据太小，可能不是有效的图片' });
          return;
        }

        resolve({
          ok: false,
          error: `无法显示图片 (声明类型: ${mimeType}, 检测类型: ${detectedFormat})，数据可能已损坏或类型不匹配`,
        });
      };
      img.src = url;
    } catch (e) {
      const errorMsg = e instanceof Error ? e.message : String(e);
      resolve({ ok: false, error: `转换失败: ${errorMsg}` });
    }
  });
}

export function createBase64HistoryEntry(
  raw: string,
  mode: Base64HistoryEntry['mode']
): Base64HistoryEntry {
  const preview = raw.length > 60 ? raw.slice(0, 60) + '...' : raw;
  return {
    id: `base64-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    raw,
    mode,
    createdAt: Date.now(),
    preview,
  };
}

export function saveBase64History(entry: Base64HistoryEntry): Base64HistoryEntry[] {
  try {
    const stored = localStorage.getItem(HISTORY_KEY);
    const history: Base64HistoryEntry[] = stored ? JSON.parse(stored) : [];
    const next = [entry, ...history].slice(0, MAX_HISTORY);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export function loadBase64History(): Base64HistoryEntry[] {
  try {
    const stored = localStorage.getItem(HISTORY_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
}

export function removeBase64History(id: string): Base64HistoryEntry[] {
  try {
    const stored = localStorage.getItem(HISTORY_KEY);
    const history: Base64HistoryEntry[] = stored ? JSON.parse(stored) : [];
    const next = history.filter((entry) => entry.id !== id);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export function clearBase64History(): Base64HistoryEntry[] {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignore storage access errors
  }
  return [];
}
