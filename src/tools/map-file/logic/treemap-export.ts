const SVG_NS = "http://www.w3.org/2000/svg";

const EXPORT_BACKGROUND = "#eef2f8";

function buildExportStyles(dark: boolean): string {
  const groupLabelFill = dark ? "#c8d4e6" : "#44546a";
  return `
  .tile rect { stroke: rgba(255, 255, 255, 0.16); stroke-width: 1; }
  .group-label {
    fill: ${groupLabelFill};
    font-family: "Inter", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    font-size: 11px;
    font-weight: 700;
  }
  .tile-label {
    fill: #ffffff;
    font-family: "Inter", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    font-size: 12px;
    font-weight: 700;
    paint-order: stroke;
    stroke: rgba(0, 0, 0, 0.25);
    stroke-width: 2px;
    stroke-linejoin: round;
  }
  .tile-size {
    fill: rgba(255, 255, 255, 0.85);
    font-family: "Inter", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    font-size: 10px;
    font-weight: 500;
  }
`;
}

export interface ViewBoxSize {
  width: number;
  height: number;
}

export function parseViewBoxAttribute(value: string | null | undefined): ViewBoxSize | null {
  if (!value) return null;
  const parts = value.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) return null;
  const width = parts[2];
  const height = parts[3];
  return width > 0 && height > 0 ? { width, height } : null;
}

export function computeExportSize(size: ViewBoxSize, scale: number): ViewBoxSize {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return {
    width: Math.max(1, Math.round(size.width * safeScale)),
    height: Math.max(1, Math.round(size.height * safeScale))
  };
}

/**
 * 把页面上渲染的 <svg> 复制成可独立打开的 SVG：
 * 补上 xmlns 和显式 width/height（没有尺寸时 <img> 会按 300x150 栅格化，导出必然模糊），
 * 内联样式，并铺一层背景色。
 */
export function buildStandaloneSvg(
  svg: SVGSVGElement,
  scale = 1,
  options?: { background?: string; dark?: boolean }
): { markup: string; width: number; height: number } {
  const background = options?.background ?? EXPORT_BACKGROUND;
  const dark = options?.dark ?? false;
  const viewBox = parseViewBoxAttribute(svg.getAttribute("viewBox")) ?? {
    width: svg.clientWidth || 720,
    height: svg.clientHeight || 520
  };
  const size = computeExportSize(viewBox, scale);

  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", SVG_NS);
  clone.setAttribute("width", String(size.width));
  clone.setAttribute("height", String(size.height));
  clone.setAttribute("viewBox", `0 0 ${viewBox.width} ${viewBox.height}`);

  const doc = clone.ownerDocument;
  const style = doc.createElementNS(SVG_NS, "style");
  style.textContent = buildExportStyles(dark);
  clone.insertBefore(style, clone.firstChild);

  const bgRect = doc.createElementNS(SVG_NS, "rect");
  bgRect.setAttribute("x", "0");
  bgRect.setAttribute("y", "0");
  bgRect.setAttribute("width", String(viewBox.width));
  bgRect.setAttribute("height", String(viewBox.height));
  bgRect.setAttribute("fill", background);
  clone.insertBefore(bgRect, style.nextSibling);

  return { markup: new XMLSerializer().serializeToString(clone), width: size.width, height: size.height };
}

async function renderSvgToCanvas(
  markup: string,
  width: number,
  height: number,
  background = EXPORT_BACKGROUND
): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("SVG 转图片失败"));
    });

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建图片画布");
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function renderPngBytes(
  markup: string,
  width: number,
  height: number,
  background = EXPORT_BACKGROUND
): Promise<Uint8Array> {
  const canvas = await renderSvgToCanvas(markup, width, height, background);
  const data = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!data) throw new Error("PNG 图片生成失败");
  return new Uint8Array(await data.arrayBuffer());
}

export async function renderPngDataUrl(
  markup: string,
  width: number,
  height: number,
  background = EXPORT_BACKGROUND
): Promise<string> {
  const canvas = await renderSvgToCanvas(markup, width, height, background);
  return canvas.toDataURL("image/png");
}
