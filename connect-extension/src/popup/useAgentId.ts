const AGENT_ID_KEY = 'connect.agentId';

export async function getOrCreateAgentId(): Promise<string> {
  const out = await chrome.storage.local.get([AGENT_ID_KEY]);
  const existing = out[AGENT_ID_KEY] as string | undefined;
  if (existing) return existing;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ [AGENT_ID_KEY]: id });
  return id;
}
