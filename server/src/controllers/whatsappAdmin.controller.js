import WhatsappSendLog from '../models/WhatsappSendLog.js';
import WhatsappInstance from '../models/WhatsappInstance.js';
import { whatsappGateway } from '../services/whatsapp/gateway.js';
import { sessionManager } from '../services/whatsapp/sessionManager.js';
import { PLATFORM_INSTANCE_KEY } from '../services/whatsapp/instanceKey.js';

// --- Platform number (RestroBomb's own; sends the daily Pulse) ---

export async function linkPlatform(req, res, next) {
  try {
    await whatsappGateway.linkNumber(PLATFORM_INSTANCE_KEY);
    res.status(202).json({ status: 'connecting' });
  } catch (err) { next(err); }
}

export async function getPlatformQr(req, res, next) {
  try {
    const { status } = await whatsappGateway.getStatus(PLATFORM_INSTANCE_KEY);
    // getQr is async — see sessionManagerQrCluster.test.js (BUG-012): it reads
    // Mongo, not just this worker's own memory, since a poll can land on a
    // different cluster worker than the one that generated the QR.
    res.json({ qr: await sessionManager.getQr(PLATFORM_INSTANCE_KEY), status });
  } catch (err) { next(err); }
}

export async function getPlatformStatus(req, res, next) {
  try {
    const { status } = await whatsappGateway.getStatus(PLATFORM_INSTANCE_KEY);
    res.json({ status });
  } catch (err) { next(err); }
}

export async function unlinkPlatform(req, res, next) {
  try {
    await whatsappGateway.unlink(PLATFORM_INSTANCE_KEY);
    res.json({ status: 'logged_out' });
  } catch (err) { next(err); }
}

// --- Fleet-wide stats: Pulse (platform text) + e-bill (document) sends ---

export async function getStats(req, res, next) {
  try {
    const failedOrBlocked = { $in: ['failed', 'blocked'] };
    const [pulseSent, pulseFailed, ebillSent, ebillFailed, restConnected, restTotal, platformInst, recent] = await Promise.all([
      WhatsappSendLog.countDocuments({ instanceKey: PLATFORM_INSTANCE_KEY, kind: 'text', status: 'sent' }),
      WhatsappSendLog.countDocuments({ instanceKey: PLATFORM_INSTANCE_KEY, status: failedOrBlocked }),
      WhatsappSendLog.countDocuments({ kind: 'document', status: 'sent' }),
      WhatsappSendLog.countDocuments({ kind: 'document', status: failedOrBlocked }),
      WhatsappInstance.countDocuments({ purpose: 'restaurant', status: 'connected' }),
      WhatsappInstance.countDocuments({ purpose: 'restaurant' }),
      WhatsappInstance.findOne({ instanceKey: PLATFORM_INSTANCE_KEY }).lean(),
      WhatsappSendLog.find({}).sort({ ts: -1 }).limit(20).lean(),
    ]);
    res.json({
      platform: { status: platformInst?.status || 'logged_out', pulseSent, pulseFailed },
      ebill: { sent: ebillSent, failed: ebillFailed },
      restaurants: { connected: restConnected, total: restTotal },
      recent: recent.map((r) => ({ instanceKey: r.instanceKey, to: r.to, kind: r.kind, status: r.status, reason: r.reason, ts: r.ts })),
    });
  } catch (err) { next(err); }
}
