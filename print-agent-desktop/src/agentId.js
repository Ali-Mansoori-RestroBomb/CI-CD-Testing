import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';

const ID_FILE = path.join(os.homedir(), '.restrobomb-print-agent', 'agent-id');

/** Returns a stable per-install UUID. Generated on first call, persisted to disk. */
export function getAgentId() {
  try {
    if (fs.existsSync(ID_FILE)) {
      const id = fs.readFileSync(ID_FILE, 'utf-8').trim();
      if (id) return id;
    }
  } catch { /* fall through */ }
  const id = crypto.randomUUID();
  try {
    fs.mkdirSync(path.dirname(ID_FILE), { recursive: true });
    fs.writeFileSync(ID_FILE, id, 'utf-8');
  } catch (err) {
    console.error('[agentId] could not persist:', err.message);
  }
  return id;
}
