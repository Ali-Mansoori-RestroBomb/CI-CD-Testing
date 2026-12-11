// A warning, never a block: the model decides legibility (spec §4).
export const MIN_SHORT_SIDE = 1000;

export async function checkImageResolution(file) {
  const isHeic = /\.hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type);
  if (!file.type.startsWith('image/') || isHeic) return { ok: true, skipped: true };
  try {
    const bmp = await createImageBitmap(file);
    const shortSide = Math.min(bmp.width, bmp.height);
    bmp.close?.();
    return { ok: shortSide >= MIN_SHORT_SIDE, shortSide };
  } catch {
    return { ok: true, skipped: true };
  }
}
