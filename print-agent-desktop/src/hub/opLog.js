// print-agent-desktop/src/hub/opLog.js
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'oplog.jsonl';

/**
 * Ops the cloud REFUSED outright — `status: 'error'` from the hub-replay endpoint,
 * which today means an op carrying no staffId/staffRole (an `oplog.jsonl` that
 * survived an agent upgrade from a build before stamping).
 *
 * A sibling file, not a flag inside the op-log, because the two answer different
 * questions: `oplog.jsonl` is what this shift recorded, and this is the short list an
 * owner has to be told about. A refusal is never deleted — it is still a real punch
 * somebody took money for — it just stops being re-sent, because retrying a
 * validation refusal produces the same refusal for ever.
 */
const DEAD_LETTER_FILE = 'oplog.deadletter.jsonl';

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
/**
 * What a machine is holding, read straight off disk.
 *
 * Used by the agent's `agent:hello` (agent.js) — including on a machine that is no
 * longer the hub, which is exactly when it matters: if the owner moves the role while
 * undrained ops sit in `oplog.jsonl`, this is the only channel that can tell them the
 * takings are still on the old counter PC (Important #6). It therefore reads the FILE
 * rather than asking a running hub, because by then there may not be one.
 *
 * Reuses `createOpLog`'s own loader rather than re-parsing the format a second way —
 * a second implementation of "which ops are still pending" is how the two would come
 * to disagree. A read-only instance opens no descriptor.
 *
 * Never throws: this runs in a socket handler in a process that does every store's
 * printing and has no `uncaughtException` handler above it.
 *
 * @returns {{ undrained: number, deadLettered: number }}
 */
export function readOpLogHoldings({ dir }) {
  try {
    const log = createOpLog({ dir });
    const out = { undrained: log.pendingDrain().length, deadLettered: log.deadLetterCount() };
    log.close();
    return out;
  } catch {
    return { undrained: 0, deadLettered: 0 };
  }
}

export function createOpLog({ dir }) {
  const file = path.join(dir, FILE);
  const deadLetterFile = path.join(dir, DEAD_LETTER_FILE);
  let entries = [];
  let byId = new Map();
  let deadLettered = 0;

  const load = () => {
    entries = []; byId = new Map();
    let raw = '';
    // Whether the file, as last known, ends in a newline (or is empty/absent). A
    // power cut mid-write can leave it WITHOUT its trailing newline — see the
    // appender's `write` for what that flag does about it.
    try { raw = fs.readFileSync(file, 'utf8'); } catch { appender.setTerminated(true); return; }
    appender.setTerminated(raw.length === 0 || raw.endsWith('\n'));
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
   * A durable, append-only JSONL writer over one file.
   *
   * The descriptor is opened ONCE and held (lazily, so a hub that never takes an op
   * does not create the file just by starting up), and every append is written and
   * then FSYNCED before it returns.
   *
   * That fsync is the point. `fs.appendFileSync` returns when the bytes reach the
   * page cache; the platter is seconds to tens of seconds behind. The client discards
   * its own copy of an op the moment `/hub/ops` answers (offlineOutbox.js's
   * `persistOp`) and the kitchen is told about the order immediately after the append
   * returns (api.js's `emit`), so in that window the hub's disk is the SOLE holder of
   * the shift's takings. A power cut — the canonical failure this feature exists to
   * survive — must not be able to eat an order that was already acked, cooked and
   * printed. A shift is hundreds of rows; an fsync each is irrelevant beside that.
   */
  const makeAppender = (filePath) => {
    let fd = null;
    // Whether the file, as last known, ends in a newline (or is empty/absent). A
    // power cut mid-write can leave it WITHOUT its trailing newline — see the
    // leading-newline prefix below for why that matters.
    let tail = true;

    const closeFd = () => {
      if (fd === null) return;
      try { fs.closeSync(fd); } catch { /* already gone — nothing to salvage */ }
      fd = null;
    };

    return {
      setTerminated(v) { tail = v; },
      close: closeFd,
      write(record) {
        // If the current tail is NOT terminated (a power cut left a torn,
        // newline-less line behind — see the torn-final-line test), a plain append
        // would concatenate this write onto that garbled tail: one unparseable
        // physical line, and on the NEXT restart both records are lost, not just the
        // torn one. A leading newline closes off the torn tail as its own (still
        // unparseable, but ISOLATED) line, so only the truly torn record is ever
        // lost — never the one written after it.
        const bytes = Buffer.from(`${tail ? '' : '\n'}${JSON.stringify(record)}\n`, 'utf8');
        try {
          if (fd === null) {
            fs.mkdirSync(dir, { recursive: true });
            // 'a' — every write lands at the end of the file as one atomic
            // positioned write, whatever else has it open. The mode applies on
            // creation only, matching the `{ mode: 0o600 }` appendFileSync passed.
            fd = fs.openSync(filePath, 'a', 0o600);
          }
          // Looped, not a bare writeSync: a short write is vanishingly unlikely on a
          // regular file, but "vanishingly unlikely" is what a torn line is made of.
          let written = 0;
          while (written < bytes.length) {
            written += fs.writeSync(fd, bytes, written, bytes.length - written);
          }
          fs.fsyncSync(fd);
        } catch (err) {
          // Drop the descriptor so the next append reopens rather than reusing one in
          // an unknown state, and assume the tail is now unterminated: if this write
          // got part-way out, the next must isolate it as its own line.
          closeFd();
          tail = false;
          // Rethrown, never swallowed. `/hub/ops` answers 500, `postOpToHub` returns
          // null, and the punch falls back to the device's own outbox — from where
          // syncNow drains it back to the hub. Swallowing this would ack an order
          // that is not on disk, the exact thing this module exists to prevent.
          throw err;
        }
        tail = true;
      },
    };
  };

  const appender = makeAppender(file);
  const deadLetterAppender = makeAppender(deadLetterFile);
  const write = (record) => appender.write(record);

  /**
   * How many refused ops this hub is holding. Counted from the file at startup so a
   * restart does not quietly reset the number an owner is being shown.
   */
  const loadDeadLetterCount = () => {
    deadLettered = 0;
    let raw = '';
    try { raw = fs.readFileSync(deadLetterFile, 'utf8'); } catch { return; }
    deadLetterAppender.setTerminated(raw.length === 0 || raw.endsWith('\n'));
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try { if (JSON.parse(line)?.clientOpId) deadLettered += 1; } catch { /* torn tail */ }
    }
  };

  load();
  loadDeadLetterCount();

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
     * Record that the cloud REFUSED these ops outright, and stop re-sending them.
     *
     * `hubReplay.controller.js` answers `status: 'error'` for an op it cannot even
     * attribute (no staffId/staffRole — realistically a log that survived an agent
     * upgrade from a build before stamping). Retrying a validation refusal produces
     * the same refusal for ever, so before this those ops rode every batch for the
     * life of the file — the exact bug `drain.js`'s own header says it exists to
     * prevent.
     *
     * Two writes per op, both durable:
     *  - the full envelope, plus the cloud's reason, to `oplog.deadletter.jsonl`, so
     *    a refused op is still a recoverable punch and not a line in a log file
     *    nobody will read;
     *  - a `drainedAt` marker in the op-log itself, so `pendingDrain()` stops
     *    offering it and a RESTART does not resurrect the loop.
     *
     * The op-log entry is never edited away: the shift's record is what it is.
     *
     * @param {Array<{clientOpId: string, error?: string}>} refusals
     * @returns {number} how many were newly dead-lettered
     */
    deadLetter(refusals) {
      const at = new Date().toISOString();
      let added = 0;
      for (const { clientOpId, error } of refusals || []) {
        const e = byId.get(clientOpId);
        if (!e || e.drainedAt) continue;
        // The dead-letter row first: if the process dies between the two writes, the
        // op is still pending (it gets re-sent, refused again, and re-recorded) —
        // whereas the other order would drop it from the drain with no record of why.
        deadLetterAppender.write({ ...e, error: error || 'refused by the cloud', deadLetteredAt: at });
        deadLettered += 1;
        added += 1;
        e.drainedAt = at;
        e.deadLetteredAt = at;
        write({ clientOpId, seq: e.seq, drainedAt: at, deadLetteredAt: at });
      }
      return added;
    },

    /** How many refused ops this hub is holding, counted from disk at startup. */
    deadLetterCount() { return deadLettered; },

    /**
     * Release the held descriptors. The hub holds one op-log for the life of the
     * process, so production only reaches this when the server closes; tests call it
     * so a run that creates many logs does not hold a descriptor per temp dir.
     *
     * Not a shutdown: every write is already on the platter before it returns, and a
     * later append simply reopens.
     */
    close() { appender.close(); deadLetterAppender.close(); },
  };
}
