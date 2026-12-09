/**
 * Turn an owner-uploaded logo into what a thermal printer can actually print.
 *
 * Thermal heads are 1-bit: a dot is burned or it is not. There is no grey. A
 * colour or photographic logo therefore has to be reduced to pure black/white,
 * and doing that naively (plain threshold) destroys any soft edge or gradient.
 * We use Floyd–Steinberg dithering, which pushes each pixel's quantisation error
 * into its neighbours and preserves the *impression* of tone on a 1-bit device.
 *
 * Runs in the browser on purpose: canvas already decodes every format an owner
 * might upload (PNG/JPEG/WebP/SVG), which keeps a native image dependency out of
 * the server. It also means the owner previews the real monochrome output before
 * saving, instead of discovering it on paper.
 */

/** 58mm paper ≈ 384 dots. Must stay a multiple of 8 — GS v 0 addresses whole bytes. */
export const PRINTER_DOTS_58MM = 384;
/** 80mm paper ≈ 576 dots. */
export const PRINTER_DOTS_80MM = 576;

/**
 * Convert an ImageData-like buffer to packed 1-bit rows using Floyd–Steinberg.
 *
 * @param {{data: Uint8ClampedArray, width: number, height: number}} img RGBA pixels
 * @param {number} threshold 0-255; higher burns more dots (darker print)
 * @returns {{ rows: Uint8Array, width: number, height: number }} 1 = black dot
 */
export function ditherToPackedRows(img, threshold = 128) {
  const { width, height } = img;
  const src = img.data;

  // Greyscale first, in a Float32 so error diffusion can push values out of 0-255.
  const grey = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = src[i * 4], g = src[i * 4 + 1], b = src[i * 4 + 2], a = src[i * 4 + 3];
    // Composite onto white — a transparent PNG logo must not come out as a black slab.
    const alpha = a / 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    grey[i] = lum * alpha + 255 * (1 - alpha);
  }

  const bytesPerRow = width / 8;
  const rows = new Uint8Array(bytesPerRow * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const old = grey[i];
      const isBlack = old < threshold;
      const next = isBlack ? 0 : 255;
      const err = old - next;

      if (isBlack) {
        // MSB-first within each byte, matching GS v 0.
        rows[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }

      // Floyd–Steinberg: 7/16 right, 3/16 below-left, 5/16 below, 1/16 below-right.
      if (x + 1 < width) grey[i + 1] += (err * 7) / 16;
      if (y + 1 < height) {
        if (x > 0) grey[i + width - 1] += (err * 3) / 16;
        grey[i + width] += (err * 5) / 16;
        if (x + 1 < width) grey[i + width + 1] += (err * 1) / 16;
      }
    }
  }

  return { rows, width, height };
}

/** base64 for a Uint8Array, without pulling in a dependency. */
export function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * Full pipeline: an image File/Blob → { dataUrl, escpos, width, height } ready to
 * PUT to /restaurants/me/logo.
 *
 * Width is snapped DOWN to a multiple of 8 and the image is letterboxed on white,
 * so the logo keeps its aspect ratio and never gets a black background.
 *
 * @param {Blob|File} file
 * @param {{ dots?: number, threshold?: number, maxHeightDots?: number }} opts
 */
export async function fileToPrintableLogo(file, opts = {}) {
  const dots = Math.floor((opts.dots ?? PRINTER_DOTS_58MM) / 8) * 8;
  const threshold = opts.threshold ?? 128;
  const maxHeight = opts.maxHeightDots ?? 240;

  const bitmap = await loadImage(file);

  // Fit inside dots x maxHeight, preserving aspect.
  const scale = Math.min(dots / bitmap.width, maxHeight / bitmap.height, 1);
  const drawW = Math.max(1, Math.round(bitmap.width * scale));
  const drawH = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dots;
  canvas.height = drawH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, Math.floor((dots - drawW) / 2), 0, drawW, drawH);

  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { rows } = ditherToPackedRows(img, threshold);

  // Paint the dithered result back so the preview is exactly what will print.
  const out = ctx.createImageData(canvas.width, canvas.height);
  const bytesPerRow = canvas.width / 8;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const on = (rows[y * bytesPerRow + (x >> 3)] >> (7 - (x & 7))) & 1;
      const p = (y * canvas.width + x) * 4;
      const v = on ? 0 : 255;
      out.data[p] = v; out.data[p + 1] = v; out.data[p + 2] = v; out.data[p + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    escpos: bytesToBase64(rows),
    width: canvas.width,
    height: canvas.height,
  };
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); resolve(im); };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image file')); };
    im.src = url;
  });
}
