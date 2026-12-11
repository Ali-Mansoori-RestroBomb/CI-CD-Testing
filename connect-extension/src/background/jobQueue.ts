import type { ExportEnvelope } from '../shared/types';

const QUEUE_KEY = 'connect.queue';

export async function peekQueue(): Promise<ExportEnvelope[]> {
  const out = await chrome.storage.local.get([QUEUE_KEY]);
  return (out[QUEUE_KEY] as ExportEnvelope[]) ?? [];
}

export async function enqueue(envelopes: ExportEnvelope[]): Promise<void> {
  const q = await peekQueue();
  await chrome.storage.local.set({ [QUEUE_KEY]: [...q, ...envelopes] });
}

async function setQueue(q: ExportEnvelope[]): Promise<void> {
  await chrome.storage.local.set({ [QUEUE_KEY]: q });
}

export async function drainOnce(
  uploader: (envelopes: ExportEnvelope[]) => Promise<{ importId: string; status: string }>
): Promise<{ importId: string; status: string } | null> {
  const q = await peekQueue();
  if (q.length === 0) return null;
  const result = await uploader(q);
  await setQueue([]);
  return result;
}
