/**
 * escposLogo.js — Convert a shop logo image into ESC/POS raster bytes (GS v 0).
 *
 * Plain JavaScript + browser `<canvas>`, zero external dependencies. Transparent
 * PNG pixels are composited onto white before thresholding so logos print dark
 * ink on white paper rather than solid black boxes.
 */
import { RASTER_HEADER } from "./escposCommands";

const MAX_LOGO_WIDTH_DOTS = 280;
const MAX_LOGO_HEIGHT_DOTS = 120;
const DOTS_PER_COL = 12;
const LUMINANCE_THRESHOLD = 200;

/**
 * Pure encoder: pack RGBA pixel data into a `GS v 0` ESC/POS raster bit image.
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba   Flat RGBA buffer (4 bytes/pixel)
 * @param {number} width                        Image width in pixels (> 0)
 * @param {number} height                       Image height in pixels (> 0)
 * @param {number} [threshold=200]              Luminance below this becomes black (1)
 * @returns {Uint8Array}
 */
export function encodeRasterBitmap(
  rgba,
  width,
  height,
  threshold = LUMINANCE_THRESHOLD,
) {
  if (width <= 0 || height <= 0) {
    throw new RangeError("Logo dimensions must be positive");
  }

  const widthBytes = Math.ceil(width / 8);
  const out = new Uint8Array(
    RASTER_HEADER.length + 4 + widthBytes * height,
  );

  let offset = 0;
  for (const b of RASTER_HEADER) out[offset++] = b;
  out[offset++] = widthBytes & 0xff;
  out[offset++] = (widthBytes >> 8) & 0xff;
  out[offset++] = height & 0xff;
  out[offset++] = (height >> 8) & 0xff;

  for (let y = 0; y < height; y++) {
    for (let xByte = 0; xByte < widthBytes; xByte++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const x = xByte * 8 + bit;
        if (x >= width) continue;

        const idx = (y * width + x) * 4;
        const alpha = rgba[idx + 3] / 255;
        // Composite onto white so transparent areas stay blank on paper.
        const r = rgba[idx] * alpha + 255 * (1 - alpha);
        const g = rgba[idx + 1] * alpha + 255 * (1 - alpha);
        const b = rgba[idx + 2] * alpha + 255 * (1 - alpha);
        const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

        if (luminance < threshold) {
          byte |= 1 << (7 - bit);
        }
      }
      out[offset++] = byte;
    }
  }

  return out;
}

/**
 * Load an image URL or data URL into an offscreen canvas and convert it to
 * ESC/POS raster bytes sized for the printer's column width.
 *
 * Returns `null` on any load failure, CORS taint, timeout, or non-browser
 * environment so receipt printing never fails because of a logo.
 *
 * @param {string} logoSrc
 * @param {number} [cols=32]
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<Uint8Array|null>}
 */
export async function renderLogoRaster(
  logoSrc,
  cols = 32,
  { timeoutMs = 2000 } = {},
) {
  if (
    !logoSrc ||
    typeof document === "undefined" ||
    typeof Image === "undefined"
  ) {
    return null;
  }

  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      const timer = setTimeout(
        () => reject(new Error("Logo load timed out")),
        timeoutMs,
      );

      image.onload = () => {
        clearTimeout(timer);
        resolve(image);
      };
      image.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Logo failed to load"));
      };

      if (!logoSrc.startsWith("data:")) {
        image.crossOrigin = "anonymous";
      }
      image.src = logoSrc;
    });

    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) return null;

    // Match the HTML fallback's `max-width: 85%`, capped so BLE transfer stays
    // quick and reliable even on small-buffer 58 mm printers.
    const maxWidth = Math.max(
      8,
      Math.min(MAX_LOGO_WIDTH_DOTS, Math.floor(cols * DOTS_PER_COL * 0.85)),
    );
    const scale = Math.min(
      1,
      maxWidth / naturalW,
      MAX_LOGO_HEIGHT_DOTS / naturalH,
    );
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const imageData = ctx.getImageData(0, 0, targetW, targetH);
    return encodeRasterBitmap(imageData.data, targetW, targetH);
  } catch {
    return null;
  }
}
