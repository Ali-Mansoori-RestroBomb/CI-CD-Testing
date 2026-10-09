const BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', pdf: 'application/pdf',
};
const ALLOWED = new Set(Object.values(BY_EXT));

/** Browsers routinely send HEIC as '' or application/octet-stream, so fall back to the extension. */
export function resolveMime({ mimetype, originalname }) {
  const declared = String(mimetype || '').toLowerCase();
  if (ALLOWED.has(declared)) return declared;
  const ext = String(originalname || '').split('.').pop().toLowerCase();
  return BY_EXT[ext] || null;
}

export const EXT_FOR_MIME = Object.fromEntries(Object.entries(BY_EXT).map(([ext, m]) => [m, ext]));
