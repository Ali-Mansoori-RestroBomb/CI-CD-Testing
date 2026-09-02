// print-agent-desktop/src/hub/opLog.js
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'oplog.jsonl';

/**
 * The shift's orders, as an append-only file.
 *
 * JSON Lines rather than a database: `node:sqlite` does not exist on the pinned Node
 * and every real driver is a native module `pkg` cannot bundle. A shift is hundreds of
 * rows, and append-only is exactly the shape of the data — every op is written once and
 * never edited except to record that it reached the cloud.
 *
 * It is also the RECOVERY artifact. The spec asked for a separate export file beside a
 * database; one file that is both cannot disagree with itself, and a human can read it.
 *
 * Retained after draining rather than truncated: a disputed shift is exactly when
 * someone needs to see what the tills actually recorded.
 */
export function createOpLog({ dir }) {
  const file = path.join(dir, FILE);
  let entries = [];
  let byId = new Map();

  const load = () => {
    entries = []; byId = new Map();
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return; }
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      let parsed;
      // A half-written final line is the expected outcome of a power cut, not a
      // corruption to panic over. Skip it; everything before it is intact.
      try { parsed = JSON.parse(line); } catch { continue; }
      if (!parsed?.clientOpId) continue;
      const existing = byId.get(parsed.clientOpId);
      if (existing) { Object.assign(existing, parsed); continue; }
      entries.push(parsed);
      byId.set(parsed.clientOpId, parsed);
    }
  };

  const write = (record) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  };

  load();

  return {
    append(op) {
      if (!op?.clientOpId) throw new Error('op requires a clientOpId');
      const existing = byId.get(op.clientOpId);
      if (existing) return existing;
      const record = { ...op, seq: entries.length + 1, receivedAt: new Date().toISOString() };
      write(record);
      entries.push(record);
      byId.set(record.clientOpId, record);
      return record;
    },
    all() { return entries.slice(); },
    since(seq) { return entries.filter((e) => e.seq > Number(seq || 0)); },
    pendingDrain() { return entries.filter((e) => !e.drainedAt); },
    /** Record that these ops reached the cloud. Appended, not rewritten — the file stays append-only. */
    markDrained(clientOpIds) {
      const at = new Date().toISOString();
      for (const id of clientOpIds) {
        const e = byId.get(id);
        if (!e || e.drainedAt) continue;
        e.drainedAt = at;
        write({ clientOpId: id, seq: e.seq, drainedAt: at });
      }
    },
    count() { return entries.length; },
  };
}
