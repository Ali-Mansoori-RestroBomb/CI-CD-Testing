import type { ExportEnvelope } from '../../../shared/types';

const PETPOOJA_URL_RE = /^https:\/\/([a-z0-9-]+\.)*petpooja\.com\//i;

export function isAllowedPetpoojaUrl(url: string): boolean {
  return PETPOOJA_URL_RE.test(url);
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export async function captureViaFetch(url: string, entity: ExportEnvelope['entity']): Promise<ExportEnvelope> {
  if (!isAllowedPetpoojaUrl(url)) throw new Error('cross_origin_url_rejected');
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`capture_fetch_failed_${res.status}`);
  const buf = await res.arrayBuffer();
  return {
    entity,
    filename: url.split('/').pop() || `${entity}.csv`,
    mime: res.headers.get('content-type') || 'text/csv',
    bytesBase64: arrayBufferToBase64(buf),
    capturedAt: Date.now(),
  };
}
