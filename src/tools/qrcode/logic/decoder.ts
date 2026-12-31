import jsQR from 'jsqr';
import type { DecodeResult } from './types';

/**
 * Decode a QR code from an image File or Blob.
 */
export function decodeQRCode(file: File | Blob): Promise<DecodeResult> {
  return new Promise((resolve) => {
    if (!file) {
      resolve({ ok: false, error: '请选择图片文件' });
      return;
    }

    if (file.type && !file.type.startsWith('image/')) {
      resolve({ ok: false, error: '请上传图片文件' });
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      if (!dataUrl) {
        resolve({ ok: false, error: '读取文件失败' });
        return;
      }

      void decodeQRFromDataUrl(dataUrl).then(resolve);
    };

    reader.onerror = () => {
      resolve({ ok: false, error: '读取文件失败' });
    };

    reader.readAsDataURL(file);
  });
}

/**
 * Decode a QR code from a data URL.
 */
export function decodeQRFromDataUrl(dataUrl: string): Promise<DecodeResult> {
  return new Promise((resolve) => {
    if (!dataUrl) {
      resolve({ ok: false, error: '请提供图片数据' });
      return;
    }

    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ ok: false, error: '无法创建画布' });
          return;
        }

        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'dontInvert',
        });

        if (code && code.data) {
          resolve({ ok: true, text: code.data });
          return;
        }

        const codeInverted = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        });

        if (codeInverted && codeInverted.data) {
          resolve({ ok: true, text: codeInverted.data });
        } else {
          resolve({
            ok: false,
            error: '未能识别二维码，请确保图片包含清晰的二维码图案',
          });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        resolve({ ok: false, error: `解析失败: ${message}` });
      }
    };

    img.onerror = () => {
      resolve({ ok: false, error: '图片加载失败，请检查文件是否损坏' });
    };

    img.src = dataUrl;
  });
}
