import type { EyePattern, GenerateOptions, GenerateResult } from './types';
import { buildQrMatrix } from './matrix';

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function renderEye(
  ctx: CanvasRenderingContext2D,
  startRow: number,
  startCol: number,
  moduleSize: number,
  fgColor: string,
  bgColor: string,
  eyePattern: EyePattern
) {
  const cx = (startCol + 3.5) * moduleSize;
  const cy = (startRow + 3.5) * moduleSize;
  const outerSize = 7 * moduleSize;
  const midSize = 5 * moduleSize;
  const innerSize = 3 * moduleSize;

  switch (eyePattern) {
    case 'circle': {
      ctx.fillStyle = fgColor;
      ctx.beginPath();
      ctx.arc(cx, cy, outerSize / 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = bgColor;
      ctx.beginPath();
      ctx.arc(cx, cy, midSize / 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = fgColor;
      ctx.beginPath();
      ctx.arc(cx, cy, innerSize / 2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'diamond': {
      const drawDiamond = (side: number, fill: string) => {
        ctx.save();
        ctx.fillStyle = fill;
        ctx.translate(cx, cy);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-side / 2, -side / 2, side, side);
        ctx.restore();
      };
      drawDiamond(outerSize * 0.78, fgColor);
      drawDiamond(midSize * 0.78, bgColor);
      drawDiamond(innerSize * 0.78, fgColor);
      break;
    }
    case 'rounded': {
      const r = moduleSize * 1.2;
      ctx.fillStyle = fgColor;
      roundRect(ctx, startCol * moduleSize, startRow * moduleSize, outerSize, outerSize, r);
      ctx.fill();

      ctx.fillStyle = bgColor;
      roundRect(
        ctx,
        (startCol + 1) * moduleSize,
        (startRow + 1) * moduleSize,
        midSize,
        midSize,
        r * 0.65
      );
      ctx.fill();

      ctx.fillStyle = fgColor;
      roundRect(
        ctx,
        (startCol + 2) * moduleSize,
        (startRow + 2) * moduleSize,
        innerSize,
        innerSize,
        r * 0.45
      );
      ctx.fill();
      break;
    }
    default: {
      ctx.fillStyle = fgColor;
      ctx.fillRect(startCol * moduleSize, startRow * moduleSize, outerSize, outerSize);

      ctx.fillStyle = bgColor;
      ctx.fillRect((startCol + 1) * moduleSize, (startRow + 1) * moduleSize, midSize, midSize);

      ctx.fillStyle = fgColor;
      ctx.fillRect((startCol + 2) * moduleSize, (startRow + 2) * moduleSize, innerSize, innerSize);
      break;
    }
  }
}

function renderEyeSvg(
  startRow: number,
  startCol: number,
  moduleSize: number,
  fgColor: string,
  bgColor: string,
  eyePattern: EyePattern
): string {
  const fg = escapeXmlAttr(fgColor);
  const bg = escapeXmlAttr(bgColor);
  const x = startCol * moduleSize;
  const y = startRow * moduleSize;
  const cx = (startCol + 3.5) * moduleSize;
  const cy = (startRow + 3.5) * moduleSize;
  const outer = 7 * moduleSize;
  const mid = 5 * moduleSize;
  const inner = 3 * moduleSize;

  switch (eyePattern) {
    case 'circle':
      return [
        `<circle cx="${cx}" cy="${cy}" r="${outer / 2}" fill="${fg}" />`,
        `<circle cx="${cx}" cy="${cy}" r="${mid / 2}" fill="${bg}" />`,
        `<circle cx="${cx}" cy="${cy}" r="${inner / 2}" fill="${fg}" />`,
      ].join('');
    case 'diamond': {
      const s1 = outer * 0.78;
      const s2 = mid * 0.78;
      const s3 = inner * 0.78;
      return [
        `<rect x="${cx - s1 / 2}" y="${cy - s1 / 2}" width="${s1}" height="${s1}" fill="${fg}" transform="rotate(45 ${cx} ${cy})" />`,
        `<rect x="${cx - s2 / 2}" y="${cy - s2 / 2}" width="${s2}" height="${s2}" fill="${bg}" transform="rotate(45 ${cx} ${cy})" />`,
        `<rect x="${cx - s3 / 2}" y="${cy - s3 / 2}" width="${s3}" height="${s3}" fill="${fg}" transform="rotate(45 ${cx} ${cy})" />`,
      ].join('');
    }
    case 'rounded': {
      const r = moduleSize * 1.2;
      return [
        `<rect x="${x}" y="${y}" width="${outer}" height="${outer}" rx="${r}" fill="${fg}" />`,
        `<rect x="${x + moduleSize}" y="${y + moduleSize}" width="${mid}" height="${mid}" rx="${r * 0.65}" fill="${bg}" />`,
        `<rect x="${x + 2 * moduleSize}" y="${y + 2 * moduleSize}" width="${inner}" height="${inner}" rx="${r * 0.45}" fill="${fg}" />`,
      ].join('');
    }
    default:
      return [
        `<rect x="${x}" y="${y}" width="${outer}" height="${outer}" fill="${fg}" />`,
        `<rect x="${x + moduleSize}" y="${y + moduleSize}" width="${mid}" height="${mid}" fill="${bg}" />`,
        `<rect x="${x + 2 * moduleSize}" y="${y + 2 * moduleSize}" width="${inner}" height="${inner}" fill="${fg}" />`,
      ].join('');
  }
}

function drawLogo(
  ctx: CanvasRenderingContext2D,
  canvasSize: number,
  logoDataUrl: string,
  logoSizeRatio: number
) {
  return new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxLogoSize = canvasSize * logoSizeRatio;
      const logoSize = Math.min(maxLogoSize, Math.max(img.width, 1), Math.max(img.height, 1));
      const x = (canvasSize - logoSize) / 2;
      const y = (canvasSize - logoSize) / 2;

      ctx.fillStyle = '#FFFFFF';
      const padding = Math.max(4, logoSize * 0.06);
      roundRect(ctx, x - padding, y - padding, logoSize + padding * 2, logoSize + padding * 2, 8);
      ctx.fill();

      ctx.drawImage(img, x, y, logoSize, logoSize);
      resolve();
    };
    img.onerror = () => reject(new Error('Logo 图片加载失败'));
    img.src = logoDataUrl;
  });
}

function getEyePositions(qrSize: number) {
  return [
    { row: 0, col: 0 },
    { row: 0, col: qrSize - 7 },
    { row: qrSize - 7, col: 0 },
  ];
}

function isInEye(
  row: number,
  col: number,
  eyePositions: Array<{ row: number; col: number }>
): boolean {
  for (const eye of eyePositions) {
    if (row >= eye.row && row <= eye.row + 6 && col >= eye.col && col <= eye.col + 6) {
      return true;
    }
  }
  return false;
}

function isInEyeSeparator(
  row: number,
  col: number,
  eyePositions: Array<{ row: number; col: number }>
): boolean {
  for (const eye of eyePositions) {
    if (row >= eye.row - 1 && row <= eye.row + 7 && col >= eye.col - 1 && col <= eye.col + 7) {
      if (row >= eye.row && row <= eye.row + 6 && col >= eye.col && col <= eye.col + 6) {
        return false;
      }
      return true;
    }
  }
  return false;
}

/**
 * Generate a standalone SVG string for the QR code (works in Node & Browser).
 */
export function generateQRCodeSvg(options: GenerateOptions): GenerateResult {
  try {
    const {
      text,
      isHex,
      foregroundColor,
      backgroundColor,
      errorCorrectionLevel,
      size,
      logoDataUrl,
      logoSizeRatio,
      eyePattern,
      margin,
    } = options;

    if (!text.trim()) {
      return { ok: false, error: '请输入内容' };
    }

    const matrix = buildQrMatrix(text, isHex, errorCorrectionLevel);
    const qrSize = matrix.size;
    const totalModules = qrSize + margin * 2;
    const moduleSize = size / totalModules;
    const eyePositions = getEyePositions(qrSize);

    const fg = escapeXmlAttr(foregroundColor);
    const bg = escapeXmlAttr(backgroundColor);
    const rects: string[] = [];

    for (let row = 0; row < qrSize; row += 1) {
      for (let col = 0; col < qrSize; col += 1) {
        if (isInEye(row, col, eyePositions) || isInEyeSeparator(row, col, eyePositions)) {
          continue;
        }
        if (matrix.modules[row][col]) {
          const x = (margin + col) * moduleSize;
          const y = (margin + row) * moduleSize;
          rects.push(
            `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${(moduleSize + 0.2).toFixed(2)}" height="${(moduleSize + 0.2).toFixed(2)}" fill="${fg}" />`
          );
        }
      }
    }

    const eyes = eyePositions
      .map((eye) =>
        renderEyeSvg(margin + eye.row, margin + eye.col, moduleSize, foregroundColor, backgroundColor, eyePattern)
      )
      .join('');

    let logoSvg = '';
    if (logoDataUrl) {
      const logoSize = size * logoSizeRatio;
      const lx = (size - logoSize) / 2;
      const ly = (size - logoSize) / 2;
      const pad = Math.max(4, logoSize * 0.06);
      logoSvg = [
        `<rect x="${(lx - pad).toFixed(2)}" y="${(ly - pad).toFixed(2)}" width="${(logoSize + pad * 2).toFixed(2)}" height="${(logoSize + pad * 2).toFixed(2)}" rx="8" fill="#FFFFFF" />`,
        `<image href="${escapeXmlAttr(logoDataUrl)}" x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" width="${logoSize.toFixed(2)}" height="${logoSize.toFixed(2)}" preserveAspectRatio="xMidYMid meet" />`,
      ].join('');
    }

    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
      `<rect width="${size}" height="${size}" fill="${bg}" />`,
      rects.join(''),
      eyes,
      logoSvg,
      `</svg>`,
    ].join('');

    return { ok: true, svg };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Generate a QR code PNG data URL via Canvas.
 */
export async function generateQRCode(options: GenerateOptions): Promise<GenerateResult> {
  try {
    const {
      text,
      isHex,
      foregroundColor,
      backgroundColor,
      errorCorrectionLevel,
      size,
      logoDataUrl,
      logoSizeRatio,
      eyePattern,
      margin,
    } = options;

    if (!text.trim()) {
      return { ok: false, error: '请输入内容' };
    }

    const matrix = buildQrMatrix(text, isHex, errorCorrectionLevel);
    const qrSize = matrix.size;
    const totalModules = qrSize + margin * 2;
    const moduleSize = size / totalModules;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: false, error: '无法创建画布' };
    }

    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, size, size);

    const eyePositions = getEyePositions(qrSize);

    ctx.fillStyle = foregroundColor;
    for (let row = 0; row < qrSize; row += 1) {
      for (let col = 0; col < qrSize; col += 1) {
        const x = (margin + col) * moduleSize;
        const y = (margin + row) * moduleSize;
        const isDark = matrix.modules[row][col];

        if (isInEye(row, col, eyePositions)) {
          continue;
        }

        if (isInEyeSeparator(row, col, eyePositions)) {
          if (isDark) {
            ctx.fillStyle = backgroundColor;
            ctx.fillRect(x, y, Math.ceil(moduleSize), Math.ceil(moduleSize));
            ctx.fillStyle = foregroundColor;
          }
          continue;
        }

        if (isDark) {
          ctx.fillRect(x, y, Math.ceil(moduleSize), Math.ceil(moduleSize));
        }
      }
    }

    for (const eye of eyePositions) {
      renderEye(
        ctx,
        margin + eye.row,
        margin + eye.col,
        moduleSize,
        foregroundColor,
        backgroundColor,
        eyePattern
      );
    }

    if (logoDataUrl) {
      await drawLogo(ctx, size, logoDataUrl, logoSizeRatio);
    }

    const dataUrl = canvas.toDataURL('image/png');
    return { ok: true, dataUrl };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, error: message };
  }
}

export async function renderQRCodeToCanvas(
  canvas: HTMLCanvasElement,
  options: GenerateOptions
): Promise<GenerateResult> {
  try {
    const result = await generateQRCode(options);
    if (!result.ok || !result.dataUrl) {
      return result;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: false, error: '无法获取画布上下文' };
    }

    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => {
        canvas.width = options.size;
        canvas.height = options.size;
        ctx.drawImage(img, 0, 0);
        resolve();
      };
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = result.dataUrl!;
    });

    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, error: message };
  }
}
