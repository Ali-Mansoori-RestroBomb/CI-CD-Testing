/**
 * Shrink a phone photo before upload.
 *
 * Prod's nginx refuses request bodies over ~1 MB (413 before Express ever sees
 * them), and a phone camera photo — especially from a GPS-stamp camera app — is
 * 2-5 MB. So Ops checklist photos failed with "Could not complete this task."
 * and receipts likewise. Downscaling to 1600px on the long side at JPEG 0.8
 * keeps a checklist / receipt photo perfectly legible at ~200-400 KB, and is
 * far faster on shop Wi-Fi.
 *
 * Never makes things worse: a non-image, a small file, an unsupported browser
 * or any failure returns the original file untouched.
 */
export const COMPRESS_MAX_SIDE = 1600;
export const COMPRESS_QUALITY = 0.8;
/** Files at or under this are uploaded as they are. */
export const COMPRESS_SKIP_BELOW = 400 * 1024;

export async function compressImage(file, { maxSide = COMPRESS_MAX_SIDE, quality = COMPRESS_QUALITY } = {}) {
  try {
    if (!file || !/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(file.type || '')) return file;
    if (file.size <= COMPRESS_SKIP_BELOW) return file;
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;

    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // JPEG has no transparency: without this, a transparent PNG's background turns black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file;
    const name = (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    return file;
  }
}
