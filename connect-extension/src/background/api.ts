import type { AgentConfig, ExportEnvelope } from '../shared/types';

export async function claimPairing(
  serverUrl: string,
  { code, agentId, version }: { code: string; agentId: string; version: string }
): Promise<{ token: string; serverUrl: string }> {
  const res = await fetch(`${serverUrl}/api/v1/connect-agent/pair/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, agentId, platform: 'chrome', version }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.code || `pair_claim_failed_${res.status}`);
  }
  return res.json();
}

function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function uploadExport(cfg: AgentConfig, envelopes: ExportEnvelope[]): Promise<{ importId: string; status: string }> {
  const fd = new FormData();
  for (const e of envelopes) {
    fd.append('files', base64ToBlob(e.bytesBase64, e.mime), e.filename);
  }
  const res = await fetch(`${cfg.serverUrl}/api/v1/connect/agent/imports`, {
    method: 'POST',
    headers: { 'X-Connect-Agent-Token': cfg.token, 'X-Connect-Source': 'extension' },
    body: fd,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.code || `upload_failed_${res.status}`);
  }
  return res.json();
}

export async function pollImport(cfg: AgentConfig, importId: string): Promise<{ status: string; counts?: Record<string, number> }> {
  const res = await fetch(`${cfg.serverUrl}/api/v1/connect/agent/imports/${importId}`, {
    headers: { 'X-Connect-Agent-Token': cfg.token },
  });
  if (!res.ok) throw new Error(`poll_failed_${res.status}`);
  return res.json();
}
