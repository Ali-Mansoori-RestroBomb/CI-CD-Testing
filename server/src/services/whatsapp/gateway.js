import { sessionManager } from './sessionManager.js';
import { evaluateSend, DEFAULT_POLICY } from './antiBanPolicy.js';
import { updateHealth, shouldPause } from './health.js';
import { isOptedIn } from './consent.service.js';
import { normalizePhone } from './phone.js';
import WhatsappInstance from '../../models/WhatsappInstance.js';
import WhatsappSendLog from '../../models/WhatsappSendLog.js';

const jid = (phone) => `${normalizePhone(phone)}@s.whatsapp.net`;

function content(kind, payload) {
  if (kind === 'document') {
    return { document: payload.buffer, mimetype: 'application/pdf', fileName: payload.fileName || 'bill.pdf', caption: payload.caption || '' };
  }
  return { text: payload.text };
}

class Gateway {
  constructor() {
    this._sender = (k, j, c) => sessionManager.sendRaw(k, j, c);
    this._sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  }
  __setSender(fn) { this._sender = fn; }
  __setSleeper(fn) { this._sleep = fn; }

  linkNumber(instanceKey) { return sessionManager.link(instanceKey); }
  getStatus(instanceKey) { return sessionManager.getStatus(instanceKey); }
  unlink(instanceKey) { return sessionManager.unlink(instanceKey); }
  on(...a) { return sessionManager.on(...a); }
  off(...a) { return sessionManager.off(...a); }

  async whatsappSend({ instanceKey, restaurantId = null, to, kind, payload, requireOptIn = true, now = Date.now(), rng = Math.random }) {
    const inst = await WhatsappInstance.findOne({ instanceKey });
    const log = (status, reason = '') =>
      WhatsappSendLog.create({ instanceKey, restaurantId, to: normalizePhone(to), kind, status, reason });

    // 'connected' and 'cooling' both mean the socket is up; 'cooling' sends are
    // then blocked downstream by the anti-ban health gate (reason 'cooling').
    if (!inst || !['connected', 'cooling'].includes(inst.status)) {
      await log('blocked', 'not_connected');
      return { status: 'blocked', reason: 'not_connected' };
    }
    if (requireOptIn && !(await isOptedIn(restaurantId, to))) {
      await log('blocked', 'not_opted_in');
      return { status: 'blocked', reason: 'not_opted_in' };
    }

    const state = {
      status: 'active',
      linkedAt: inst.linkedAt ? +inst.linkedAt : now,
      dailyCount: inst.warmup.dailyCount, dailyYmd: inst.warmup.dailyYmd,
      hourlyCount: inst.warmup.hourlyCount, hourStart: inst.warmup.hourStart,
      healthScore: inst.healthScore, lastSendAt: null,
    };
    const ev = evaluateSend(state, { now, rng, config: DEFAULT_POLICY });
    if (!ev.allow) {
      await log('blocked', ev.reason);
      return { status: 'blocked', reason: ev.reason };
    }

    await this._sleep(ev.delayMs);
    const res = await this._sender(instanceKey, jid(to), content(kind, payload));

    const nextHealth = updateHealth(inst.healthScore, res.ok ? 'sent' : 'failed');
    const patch = {
      'warmup.dailyCount': ev.nextState.dailyCount, 'warmup.dailyYmd': ev.nextState.dailyYmd,
      'warmup.hourlyCount': ev.nextState.hourlyCount, 'warmup.hourStart': ev.nextState.hourStart,
      healthScore: nextHealth,
    };
    if (shouldPause(nextHealth)) patch.status = 'cooling';
    await WhatsappInstance.updateOne({ instanceKey }, { $set: patch });

    if (res.ok) { await log('sent'); return { status: 'sent', reason: '' }; }
    await log('failed', res.error || 'send_failed');
    return { status: 'failed', reason: res.error || 'send_failed' };
  }
}

export const whatsappGateway = new Gateway();
