import { EventEmitter } from 'node:events';
// Baileys 7.x uses NAMED ESM exports.
import { makeWASocket, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import { useMongoAuthState, clearMongoAuthState } from './mongoAuthState.js';
import { OWNER_TOKEN, HEARTBEAT_MS, acquireInstanceLease, renewLeases, releaseInstanceLease } from './instanceLock.js';

export class SessionManager extends EventEmitter {
  constructor() {
    super();
    this.sockets = new Map();
    this.lastQr = new Map(); // instanceKey -> latest unscanned QR string
    this.socketFactory = null; // injected in tests; null => real Baileys
    this.ownerToken = OWNER_TOKEN; // overridable in tests to simulate a 2nd process
    this._heartbeat = null;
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

  getQr(instanceKey) { return this.lastQr.get(instanceKey) || null; }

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
    sock.ev.on('connection.update', async (u) => {
      // Ignore events from a socket that's already been replaced for this key.
      if (this.sockets.get(instanceKey) !== sock) return;
      try {
        if (u.qr) {
          this.lastQr.set(instanceKey, u.qr);
          await this._setStatus(instanceKey, 'qr');
          this.emit('qr', { instanceKey, qr: u.qr });
        }
        if (u.connection === 'open') {
          this.lastQr.delete(instanceKey);
          await this._setStatus(instanceKey, 'connected', { linkedAt: new Date() });
        }
        if (u.connection === 'close') {
          const code = u.lastDisconnect?.error?.output?.statusCode;
          if (code === DisconnectReason.loggedOut || code === 401) {
            await this._setStatus(instanceKey, 'logged_out');
            this.sockets.delete(instanceKey);
            await releaseInstanceLease(instanceKey, this.ownerToken);
          } else if (code === 403) {
            await this._setStatus(instanceKey, 'banned');
            this.sockets.delete(instanceKey);
            await releaseInstanceLease(instanceKey, this.ownerToken);
          } else {
            // transient — reconnect with jittered backoff
            this.sockets.delete(instanceKey);
            setTimeout(() => this.link(instanceKey).catch(() => {}), 3000 + Math.random() * 5000);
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
    await clearMongoAuthState(instanceKey);
    await releaseInstanceLease(instanceKey, this.ownerToken);
    await WhatsappInstance.updateOne({ instanceKey }, { $set: { status: 'logged_out' } });
  }
}

export const sessionManager = new SessionManager();
