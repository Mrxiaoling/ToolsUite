const BLOCKED_TAGS = new Set(["script", "iframe", "object", "embed", "applet"]);

function isUnsafeUri(value: string): boolean {
  const normalized = value.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  return normalized.startsWith("javascript:") || normalized.startsWith("vbscript:") || normalized.startsWith("data:text/html");
}

function sanitizeElementTree(root: Element): void {
  const stack: Element[] = [root];
  while (stack.length > 0) {
    const el = stack.pop()!;
    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
        continue;
      }
      if ((name === "href" || name === "xlink:href" || name === "src") && isUnsafeUri(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }

    const children = Array.from(el.children);
    for (const child of children) {
      if (BLOCKED_TAGS.has(child.tagName.toLowerCase())) {
        child.remove();
      } else {
        stack.push(child);
      }
    }
  }
}

/**
 * Safely parses an SVG markup string using DOMParser, strips executable/unsafe tags
 * and inline event handlers, and imports the clean SVG element into the target document.
 * Renders exclusively via safe DOM node insertion (replaceChildren).
 */
export function parseAndSanitizeSvg(svgMarkup: string, targetDocument: Document = document): SVGSVGElement | null {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(svgMarkup, "image/svg+xml");
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() === "parsererror") {
    return null;
  }

  sanitizeElementTree(root);
  const imported = targetDocument.importNode(root, true);
  if (imported.tagName.toLowerCase() !== "svg") {
    return null;
  }
  return imported as unknown as SVGSVGElement;
}
