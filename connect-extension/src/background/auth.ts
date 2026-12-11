import type { AgentConfig } from '../shared/types';
import { STORAGE_KEYS } from '../shared/config';

export async function saveConfig(cfg: AgentConfig): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.config]: cfg });
}

export async function loadConfig(): Promise<AgentConfig | null> {
  const out = await chrome.storage.local.get([STORAGE_KEYS.config]);
  return (out[STORAGE_KEYS.config] as AgentConfig) ?? null;
}

export async function clearConfig(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEYS.config);
}

export async function isPaired(): Promise<boolean> {
  return (await loadConfig()) !== null;
}
