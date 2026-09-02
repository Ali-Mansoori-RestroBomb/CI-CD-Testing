// print-agent-desktop/src/hub/opLog.js
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'oplog.jsonl';

/**
 * Everything a stored record may carry besides the bookkeeping fields this module
 * owns (`seq`, `receivedAt`, `drainedAt`). `append()` builds the stored record from
 * exactly this list — never by spreading the caller's object — because a caller
 * (a route handler, or a future path that reconstructs an op from a catch-up entry
 * for a re-post) sending a `drainedAt` of its own would otherwise be stored
 * verbatim: `pendingDrain()` would skip that op for ever, and the order it
 * describes would be logged, cooked, printed and settled while never reaching the
 * cloud. This is the one place that decides what's durable; it must not trust the
 * shape of whatever is handed to it.
 */
const ENVELOPE_FIELDS = [
  'clientOpId', 'opType', 'ref', 'targetOrderId', 'tableId', 'targetTableId',
  'deviceId', 'clientTs', 'payload', 'staffId', 'staffRole',
];

function pickEnvelope(op) {
  const picked = {};
  for (const key of ENVELOPE_FIELDS) {
    if (op[key] !== undefined) picked[key] = op[key];
  }
  return picked;
}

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
  // Whether the file, as last known, ends in a newline (or is empty/absent). A
  // power cut mid-write can leave the file WITHOUT its trailing newline — see
  // `write()` below for why that matters and what this flag does about it.
  let terminated = true;

  const load = () => {
    entries = []; byId = new Map();
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { terminated = true; return; }
    terminated = raw.length === 0 || raw.endsWith('\n');
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      let parsed;
      // A half-written final line is the expected outcome of a power cut, not a
      // corruption to panic over. Skip it; everything before it is intact.
      try { parsed = JSON.parse(line); } catch { continue; }
      if (!parsed?.clientOpId) continue;
      const existing = byId.get(parsed.clientOpId);
      if (existing) { Object.assign(existing, parsed); continue; }
      // A line with no `opType` is a bookkeeping MARKER (markDrained's own write
      // is exactly `{clientOpId, seq, drainedAt}`, no opType), not a full op. If
      // it arrives here with nothing already in byId to merge into — the op line
      // itself never made it to disk, whether to this same torn-write hazard or
      // any other loss — promoting it to a first-class entry would create a
      // ghost: an itemless "order" with no opType/payload/ref/deviceId that
      // opToOrder() still happily renders, handed to every screen that calls
      // GET /hub/ops. Drop it instead: it is a marker for something already
      // gone, not a stored op to recover.
      if (!parsed.opType) continue;
      entries.push(parsed);
      byId.set(parsed.clientOpId, parsed);
    }
  };

  /**
   * The append-mode descriptor, opened once and held. Lazily, because a hub that
   * never takes an op should not create the file just by starting up.
   */
  let fd = null;

  const closeFd = () => {
    if (fd === null) return;
    try { fs.closeSync(fd); } catch { /* already gone — nothing to salvage */ }
    fd = null;
  };

  const openFd = () => {
    if (fd !== null) return fd;
    fs.mkdirSync(dir, { recursive: true });
    // 'a' — every write lands at the end of the file as one atomic positioned
    // write, whatever else has the file open. The mode applies on creation only,
    // matching the `{ mode: 0o600 }` the previous appendFileSync passed.
    fd = fs.openSync(file, 'a', 0o600);
    return fd;
  };

  const write = (record) => {
    // If the file's current tail is NOT terminated (a power cut left a torn,
    // newline-less line behind — see the torn-final-line test), a plain append
    // would concatenate this write onto that garbled tail: one unparseable
    // physical line, and on the NEXT restart both records are lost, not just
    // the torn one. A leading newline here closes off the torn tail as its own
    // (still unparseable, but ISOLATED) line, so only the truly torn record is
    // ever lost — never the one written after it.
    const prefix = terminated ? '' : '\n';
    const bytes = Buffer.from(`${prefix}${JSON.stringify(record)}\n`, 'utf8');
    try {
      const handle = openFd();
      // Looped, not a bare writeSync: a short write is vanishingly unlikely on a
      // regular file, but "vanishingly unlikely" is what a torn line is made of.
      let written = 0;
      while (written < bytes.length) {
        written += fs.writeSync(handle, bytes, written, bytes.length - written);
      }
      // THE POINT OF THIS MODULE. `appendFileSync` returns when the bytes reach the
      // page cache; the platter is seconds to tens of seconds behind. The client
      // discards its own copy of the op the moment `/hub/ops` answers
      // (offlineOutbox.js's persistOp) and the kitchen is told about the order
      // immediately after this returns (api.js's `emit`), so between those two
      // points the hub's disk is the SOLE holder of the shift's takings. A power
      // cut — the canonical failure this feature exists to survive — must not be
      // able to eat an order that was already acked, cooked and printed. A shift is
      // hundreds of rows; the cost of an fsync each is irrelevant next to that.
      fs.fsyncSync(handle);
    } catch (err) {
      // Drop the descriptor so the next append reopens rather than reusing one that
      // may be in an unknown state, and assume the tail is now unterminated: if this
      // write got part-way out, the next one must isolate it as its own line instead
      // of concatenating onto it.
      closeFd();
      terminated = false;
      // Rethrown, never swallowed. `/hub/ops` answers 500, `postOpToHub` returns
      // null, and the punch falls back to the device's own outbox — from where
      // syncNow drains it back to the hub. Swallowing this would ack an order that
      // is not on disk, which is the exact thing this function exists to prevent.
      throw err;
    }
    terminated = true;
  };

  load();

  return {
    append(op) {
      if (!op?.clientOpId) throw new Error('op requires a clientOpId');
      const existing = byId.get(op.clientOpId);
      if (existing) return existing;
      const record = { ...pickEnvelope(op), seq: entries.length + 1, receivedAt: new Date().toISOString() };
      write(record);
      entries.push(record);
      byId.set(record.clientOpId, record);
      return record;
    },
    all() { return entries.slice(); },
    /**
     * The stored record for this clientOpId, or undefined.
     *
     * Used by the `/hub/ops` route to tell a RETRY apart from a new punch before it
     * assigns a reference: `append()` already de-duplicates, but by the time it does
     * the caller has burned a number off the device's daily counter, so a dropped
     * response would leave a hole in that till's numbering ("A-3" then "A-5").
     */
    get(clientOpId) { return byId.get(clientOpId); },
    since(seq) {
      // A garbage `?since=` (non-numeric, or absent) must fall back to "everything",
      // not silently to "nothing": `Number('abc') > x` is always false, and a screen
      // reading an empty catch-up would believe itself caught up when it is not.
      const n = Number(seq);
      const from = Number.isFinite(n) ? n : 0;
      return entries.filter((e) => e.seq > from);
    },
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
    /**
     * Release the held descriptor. The hub holds one op-log for the life of the
     * process, so production only reaches this when the server closes; tests call it
     * so a run that creates many logs does not hold a descriptor per temp dir.
     *
     * Not a shutdown: every write is already on the platter before it returns, and a
     * later append simply reopens.
     */
    close() { closeFd(); },
  };
}
