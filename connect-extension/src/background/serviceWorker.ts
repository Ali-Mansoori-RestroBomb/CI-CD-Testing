import { MSG, isMessage } from '../shared/messages';
import { SYNC_ALARM, DEFAULT_SYNC_INTERVAL_MIN, STORAGE_KEYS } from '../shared/config';
import { loadConfig, isPaired } from './auth';
import { enqueue, drainOnce, peekQueue } from './jobQueue';
import { uploadExport } from './api';
import { shouldSync, type SyncTrigger } from './sync';
import type { SyncStatus } from '../shared/types';

async function getStatus(): Promise<SyncStatus> {
  const out = await chrome.storage.local.get([STORAGE_KEYS.syncStatus]);
  return (out[STORAGE_KEYS.syncStatus] as SyncStatus) ?? { lastSyncedAt: null, lastResult: null };
}
async function setStatus(s: SyncStatus): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.syncStatus]: s });
}

export async function runSync(trigger: SyncTrigger): Promise<{ ran: boolean; importId?: string; error?: string }> {
  const cfg = await loadConfig();
  if (!cfg) return { ran: false };
  const status = await getStatus();
  if (!shouldSync(status, Date.now(), trigger)) return { ran: false };
  if ((await peekQueue()).length === 0) return { ran: false };
  try {
    const result = await drainOnce((envs) => uploadExport(cfg, envs));
    await setStatus({ lastSyncedAt: Date.now(), lastResult: { ok: true, count: result ? 1 : 0 } });
    return { ran: true, importId: result?.importId };
  } catch (e) {
    await setStatus({ ...status, lastResult: { ok: false, errorCode: (e as Error).message } });
    return { ran: false, error: (e as Error).message };
  }
}

export async function handleMessage(msg: unknown): Promise<Record<string, unknown>> {
  if (!isMessage(msg)) return { ignored: true };
  switch (msg.type) {
    case MSG.STATUS_REQUEST: {
      const paired = await isPaired();
      const status = await getStatus();
      return { state: paired ? (status.lastResult?.ok === false ? 'error' : 'idle') : 'unpaired', status };
    }
    case MSG.EXPORT_CAPTURED: {
      const envelope = (msg as { envelope?: unknown }).envelope;
      if (envelope) { await enqueue([envelope as never]); return { queued: true }; }
      return { queued: false };
    }
    case MSG.SYNC_NOW:
      return runSync('manual');
    case MSG.POS_TAB_FOCUSED:
      return runSync('tab_focus');
    default:
      return { ignored: true };
  }
}

// --- Registration (not exercised by unit tests) ---
if (typeof chrome !== 'undefined' && chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.alarms.create(SYNC_ALARM, { periodInMinutes: DEFAULT_SYNC_INTERVAL_MIN });
  });
  chrome.runtime.onStartup.addListener(() => { runSync('startup'); });
  chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === SYNC_ALARM) runSync('alarm'); });
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    handleMessage(msg).then(sendResponse);
    return true;
  });
}
