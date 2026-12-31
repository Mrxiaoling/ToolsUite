export type ErrorCorrectionLevel = 'L' | 'M' | 'Q' | 'H';

export type EyePattern = 'square' | 'circle' | 'diamond' | 'rounded';

export interface GenerateOptions {
  /** The text content to encode */
  text: string;
  /** Whether the input is a HEX string */
  isHex: boolean;
  /** Foreground color (CSS color value) */
  foregroundColor: string;
  /** Background color (CSS color value) */
  backgroundColor: string;
  /** Error correction level */
  errorCorrectionLevel: ErrorCorrectionLevel;
  /** QR code size in pixels */
  size: number;
  /** Base64-encoded logo image data URL (optional) */
  logoDataUrl?: string;
  /** Logo size ratio relative to the QR code (0~1) */
  logoSizeRatio: number;
  /** Finder pattern (码眼) style */
  eyePattern: EyePattern;
  /** Margin (quiet zone) in modules */
  margin: number;
}

export interface GenerateResult {
  ok: boolean;
  dataUrl?: string;
  svg?: string;
  error?: string;
}

export interface DecodeResult {
  ok: boolean;
  text?: string;
  error?: string;
}
