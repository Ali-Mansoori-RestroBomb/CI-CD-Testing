import { EventEmitter } from 'node:events';
// Baileys 7.x uses NAMED ESM exports.
import { makeWASocket, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import { useMongoAuthState, clearMongoAuthState } from './mongoAuthState.js';
import { OWNER_TOKEN, HEARTBEAT_MS, acquireInstanceLease, renewLeases, releaseInstanceLease } from './instanceLock.js';
import { readUpsert } from './inbound.js';

// Reconnect circuit-breaker: reconnect-storming (especially on conflict/replaced) is exactly
// the abnormal behavior WhatsApp temp-bans numbers for — so back off exponentially and, after
// too many rapid closes, STOP auto-reconnecting and pause the instance for a manual re-link.
const BASE_BACKOFF_MS = 3000;
const MAX_BACKOFF_MS = 300000; // 5 min ceiling
const MAX_ATTEMPTS = 6;        // consecutive reconnects before the circuit opens
const MAX_CONFLICTS = 3;       // conflict/replaced closes before the circuit opens (sooner)

export class SessionManager extends EventEmitter {
  constructor() {
    super();
    this.sockets = new Map();
    this.lastQr = new Map(); // instanceKey -> latest unscanned QR string
    this.socketFactory = null; // injected in tests; null => real Baileys
    this.ownerToken = OWNER_TOKEN; // overridable in tests to simulate a 2nd process
    this._heartbeat = null;
    this.reconnect = new Map(); // instanceKey -> { attempts, conflicts, timer }
  }

  _clearReconnect(instanceKey) {
    const rc = this.reconnect.get(instanceKey);
    if (rc?.timer) clearTimeout(rc.timer);
    this.reconnect.delete(instanceKey);
  }

  /** Decide whether to reconnect (with backoff) or trip the circuit and pause. */
  _scheduleReconnect(instanceKey, lastDisconnect) {
    const code = lastDisconnect?.error?.output?.statusCode;
    const msg = String(lastDisconnect?.error?.message || '');
    const isConflict = code === DisconnectReason.connectionReplaced || /conflict|replaced/i.test(msg);

    const rc = this.reconnect.get(instanceKey) || { attempts: 0, conflicts: 0, timer: null };
    if (rc.timer) { clearTimeout(rc.timer); rc.timer = null; }
    rc.attempts += 1;
    if (isConflict) rc.conflicts += 1;

    if (rc.conflicts >= MAX_CONFLICTS || rc.attempts >= MAX_ATTEMPTS) {
      console.warn(`[whatsapp] ${instanceKey}: circuit open after ${rc.attempts} reconnects (${rc.conflicts} conflict) — pausing, no auto-reconnect. Re-link to resume.`);
      this._clearReconnect(instanceKey);
      this._setStatus(instanceKey, 'cooling').catch(() => {});
      releaseInstanceLease(instanceKey, this.ownerToken).catch(() => {});
      this.emit('circuit_open', { instanceKey, attempts: rc.attempts, conflicts: rc.conflicts });
      return;
    }

    const backoff = Math.min(BASE_BACKOFF_MS * 2 ** (rc.attempts - 1), MAX_BACKOFF_MS);
    const jitter = Math.random() * 0.3 * backoff;
    rc.timer = setTimeout(() => this.link(instanceKey).catch(() => {}), backoff + jitter);
    rc.timer.unref?.();
    this.reconnect.set(instanceKey, rc);
  }

  configure({ socketFactory, ownerToken } = {}) {
    if (socketFactory !== undefined) this.socketFactory = socketFactory;
    if (ownerToken !== undefined) this.ownerToken = ownerToken;
  }

  _startHeartbeat() {
    if (this._heartbeat) return;
    this._heartbeat = setInterval(() => {
      renewLeases([...this.sockets.keys()], this.ownerToken).catch(() => {});
    }, HEARTBEAT_MS);
    // Don't keep the event loop alive just for the heartbeat.
    this._heartbeat.unref?.();
  }

  stopHeartbeat() {
    if (this._heartbeat) { clearInterval(this._heartbeat); this._heartbeat = null; }
  }

  /** Best-effort: release every lease this process holds (call on shutdown). */
  async releaseAllLeases() {
    this.stopHeartbeat();
    await Promise.all([...this.sockets.keys()].map((k) => releaseInstanceLease(k, this.ownerToken).catch(() => {})));
  }

  /**
   * The latest unscanned QR, read from Mongo (not the local `lastQr` Map) so a
   * cluster worker that never handled the link request can still answer a
   * poll correctly — see the class comment on `qr` in the schema and
   * sessionManagerQrCluster.test.js. `lastQr` itself is kept only as a
   * same-process fast path elsewhere in this file; nothing depends on it for
   * correctness any more.
   */
  async getQr(instanceKey) {
    const i = await WhatsappInstance.findOne({ instanceKey }).select('qr').lean();
    return i?.qr || this.lastQr.get(instanceKey) || null;
  }

  async _setStatus(instanceKey, status, extra = {}) {
    await WhatsappInstance.updateOne(
      { instanceKey },
      {
        $set: { status, ...extra },
        $setOnInsert: { purpose: instanceKey === 'platform' ? 'platform' : 'restaurant' },
      },
      { upsert: true }
    );
    this.emit('status', { instanceKey, status });
  }

  async link(instanceKey) {
    // Single-instance guard: never open a second socket for a number another
    // process already holds — that triggers WhatsApp's "conflict/replaced" loop.
    const owned = await acquireInstanceLease(instanceKey, this.ownerToken);
    if (!owned) {
      console.warn(`[whatsapp] instance ${instanceKey} is held by another process — skipping connect on this one`);
      return;
    }
    this._startHeartbeat();
    // Replace any existing socket for this key: detach its listeners and end it so a
    // stale socket's late events can't corrupt the new session's status/lease.
    const prevSock = this.sockets.get(instanceKey);
    if (prevSock) {
      try { prevSock.ev?.removeAllListeners?.(); prevSock.end?.(); } catch { /* ignore */ }
      this.sockets.delete(instanceKey);
    }
    // A number sitting at logged_out holds no live session. Any keys still stored for
    // it are dead (left by a 401 close before that path cleared them) and WhatsApp
    // refuses them instantly — no QR ever appears. Start the owner's re-link fresh.
    const current = await WhatsappInstance.findOne({ instanceKey }).select('status').lean();
    if (current?.status === 'logged_out') await this._forgetSession(instanceKey);
    const { state, saveCreds } = await useMongoAuthState(instanceKey);
    const factory = this.socketFactory || (async (opts) => {
      let version;
      try { ({ version } = await fetchLatestBaileysVersion()); } catch { version = undefined; }
      return makeWASocket({ ...opts, version });
    });
    const sock = await factory({
      auth: state,
      printQRInTerminal: false,
      browser: ['RestroBomb', 'Chrome', '1.0'],
    });
    this.sockets.set(instanceKey, sock);
    await this._setStatus(instanceKey, 'connecting');

    sock.ev.on('creds.update', () => { saveCreds().catch(() => {}); });
    // Inbound (B5.1, #210). The manager only READS the envelope and re-emits;
    // what a reply means belongs to Chotu, not to the socket layer (C8).
    sock.ev.on('messages.upsert', (upsert) => {
      if (this.sockets.get(instanceKey) !== sock) return; // a replaced socket's late events
      let messages = [];
      try { messages = readUpsert(upsert); } catch { return; }
      for (const m of messages) this.emit('inbound', { instanceKey, message: m });
    });
    sock.ev.on('connection.update', async (u) => {
      // Ignore events from a socket that's already been replaced for this key.
      if (this.sockets.get(instanceKey) !== sock) return;
      try {
        if (u.qr) {
          this.lastQr.set(instanceKey, u.qr);
          await this._setStatus(instanceKey, 'qr', { qr: u.qr });
          this.emit('qr', { instanceKey, qr: u.qr });
        }
        if (u.connection === 'open') {
          this.lastQr.delete(instanceKey);
          this._clearReconnect(instanceKey); // healthy connection — reset the circuit breaker
          await this._setStatus(instanceKey, 'connected', { qr: null });
          // Set linkedAt ONCE (the number's age drives warmup/safe-mode). A transient reconnect
          // must not reset it, or the age never grows. unlink() resets it for a fresh re-link.
          await WhatsappInstance.updateOne(
            { instanceKey, $or: [{ linkedAt: null }, { linkedAt: { $exists: false } }] },
            { $set: { linkedAt: new Date() } },
          ).catch(() => {});
        }
        if (u.connection === 'close') {
          const code = u.lastDisconnect?.error?.output?.statusCode;
          if (code === DisconnectReason.loggedOut || code === 401) {
            await this._setStatus(instanceKey, 'logged_out', { qr: null });
            this.sockets.delete(instanceKey);
            this._clearReconnect(instanceKey);
            await this._forgetSession(instanceKey);
            await releaseInstanceLease(instanceKey, this.ownerToken);
          } else if (code === 403) {
            await this._setStatus(instanceKey, 'banned', { qr: null });
            this.sockets.delete(instanceKey);
            this._clearReconnect(instanceKey);
            await releaseInstanceLease(instanceKey, this.ownerToken);
          } else {
            // transient — reconnect with exponential backoff, or trip the circuit breaker
            this.sockets.delete(instanceKey);
            this._scheduleReconnect(instanceKey, u.lastDisconnect);
          }
        }
      } catch (err) {
        await WhatsappInstance.updateOne(
          { instanceKey },
          { $set: { lastError: String(err?.message || err) } }
        ).catch(() => {});
      }
    });
  }

  /** Drop a dead session's keys and link date, so the next link shows a fresh QR and restarts warm-up. */
  async _forgetSession(instanceKey) {
    await clearMongoAuthState(instanceKey);
    await WhatsappInstance.updateOne({ instanceKey }, { $set: { linkedAt: null } });
  }

  async getStatus(instanceKey) {
    const i = await WhatsappInstance.findOne({ instanceKey }).lean();
    // No instance yet = never linked → "not connected" (not the transient 'connecting').
    return { status: i?.status || 'logged_out' };
  }

  async sendRaw(instanceKey, jid, content) {
    const sock = this.sockets.get(instanceKey);
    if (!sock) return { ok: false, error: 'no_session' };
    try {
      await sock.sendMessage(jid, content);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }

  async unlink(instanceKey) {
    const sock = this.sockets.get(instanceKey);
    try { await sock?.logout?.(); } catch { /* ignore */ }
    this.sockets.delete(instanceKey);
    this._clearReconnect(instanceKey);
    await clearMongoAuthState(instanceKey);
    await releaseInstanceLease(instanceKey, this.ownerToken);
    // Reset linkedAt so a fresh re-link restarts warmup/safe-mode from day 0 (conservative).
    await WhatsappInstance.updateOne({ instanceKey }, { $set: { status: 'logged_out', linkedAt: null, qr: null } });
  }
}

export const sessionManager = new SessionManager();
