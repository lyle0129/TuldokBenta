/**
 * Unit tests for escposLogo.js (ESC/POS GS v 0 raster bitmap encoder)
 */
import { describe, it, expect } from "vitest";
import { encodeRasterBitmap, renderLogoRaster } from "../utils/escposLogo";

describe("encodeRasterBitmap", () => {
  it("emits the GS v 0 header with little-endian widthBytes and height", () => {
    // 10x2 white image → widthBytes = ceil(10/8) = 2, height = 2
    const rgba = new Uint8ClampedArray(10 * 2 * 4).fill(255);
    const out = encodeRasterBitmap(rgba, 10, 2);

    // Header: GS(0x1D) v(0x76) 0(0x30) m(0x00) xL(2) xH(0) yL(2) yH(0)
    expect(Array.from(out.slice(0, 8))).toEqual([
      0x1d, 0x76, 0x30, 0x00, 0x02, 0x00, 0x02, 0x00,
    ]);
    // 8 header bytes + 2 * 2 raster data bytes = 12
    expect(out.length).toBe(12);
    // All white → all zero raster bytes
    expect(Array.from(out.slice(8))).toEqual([0, 0, 0, 0]);
  });

  it("packs dark pixels MSB-first and treats transparent pixels as white", () => {
    // 8x1 row:
    // px 0: opaque black       → 1 (bit 7 = 0x80)
    // px 1: transparent black  → 0 (composited over white!)
    // px 2: opaque cyan-blue   → 1 (lum ~129 < 200, bit 5 = 0x20)
    // px 3: opaque white       → 0
    // px 4: opaque navy        → 1 (bit 3 = 0x08)
    // px 5..7: white           → 0
    const rgba = new Uint8ClampedArray([
      0, 0, 0, 255,       // px 0: black
      0, 0, 0, 0,         // px 1: transparent
      0, 174, 239, 255,   // px 2: cyan logo accent
      255, 255, 255, 255, // px 3: white
      10, 46, 92, 255,    // px 4: navy text
      255, 255, 255, 255, // px 5: white
      255, 255, 255, 255, // px 6: white
      255, 255, 255, 255, // px 7: white
    ]);

    const out = encodeRasterBitmap(rgba, 8, 1);
    expect(out[8]).toBe(0x80 | 0x20 | 0x08);
  });

  it("throws RangeError for non-positive dimensions", () => {
    expect(() => encodeRasterBitmap(new Uint8ClampedArray(0), 0, 4)).toThrow(
      RangeError,
    );
    expect(() => encodeRasterBitmap(new Uint8ClampedArray(0), 4, 0)).toThrow(
      RangeError,
    );
  });
});

describe("renderLogoRaster", () => {
  it("returns null gracefully when logoSrc is empty", async () => {
    expect(await renderLogoRaster("")).toBeNull();
    expect(await renderLogoRaster(null)).toBeNull();
  });
});
