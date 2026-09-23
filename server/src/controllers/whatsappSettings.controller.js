import Restaurant from '../models/Restaurant.js';
import Customer from '../models/Customer.js';
import WhatsappOptIn from '../models/WhatsappOptIn.js';
import WhatsappInstance from '../models/WhatsappInstance.js';
import { whatsappGateway } from '../services/whatsapp/gateway.js';
import { sessionManager } from '../services/whatsapp/sessionManager.js';
import { instanceKeyFor } from '../services/whatsapp/instanceKey.js';
import { isInSafeMode, DEFAULT_POLICY } from '../services/whatsapp/antiBanPolicy.js';
import { setConsent } from '../services/whatsapp/consent.service.js';
import { normalizePhone } from '../services/whatsapp/phone.js';

function keyFor(req) {
  const restaurantId = req.user.restaurantId;
  return { restaurantId, instanceKey: instanceKeyFor({ _id: restaurantId }) };
}

// POST /whatsapp/link — start (or resume) linking the restaurant's number.
// The QR arrives asynchronously; poll GET /whatsapp/qr for it.
export async function linkNumber(req, res, next) {
  try {
    const { restaurantId, instanceKey } = keyFor(req);
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { 'integrations.whatsapp.instanceKey': instanceKey } });
    await whatsappGateway.linkNumber(instanceKey);
    res.status(202).json({ status: 'connecting', instanceKey });
  } catch (err) { next(err); }
}

// GET /whatsapp/qr — latest unscanned QR (null once connected) + current status.
export async function getQr(req, res, next) {
  try {
    const { instanceKey } = keyFor(req);
    const { status } = await whatsappGateway.getStatus(instanceKey);
    // getQr is async — it reads Mongo, not just this worker's own memory, so a
    // poll answered by a different cluster worker than the one that generated
    // the QR still sees it. See sessionManagerQrCluster.test.js.
    res.json({ qr: await sessionManager.getQr(instanceKey), status });
  } catch (err) { next(err); }
}

// GET /whatsapp/status
//
// Also reports safe mode (BUG-013): for its first `safeModeDays` after linking, a
// number sends e-bills as plain text ONLY — no link, no PDF, regardless of the
// owner's custom wording (ebillDelivery.js) — that's a deliberate anti-ban
// measure, not a bug, but the Settings screen had no way to tell the owner why
// their custom template and invoice link weren't going out. `linkedAt` missing
// (never successfully scanned yet) reads as safe mode too — conservative, same
// as the gateway's own isInSafeMode.
export async function getStatus(req, res, next) {
  try {
    const { instanceKey } = keyFor(req);
    const { status } = await whatsappGateway.getStatus(instanceKey);
    const inst = await WhatsappInstance.findOne({ instanceKey }).select('linkedAt').lean();
    const safeMode = !inst?.linkedAt || isInSafeMode({ linkedAt: +inst.linkedAt }, Date.now(), DEFAULT_POLICY);
    const safeModeDaysLeft = inst?.linkedAt
      ? Math.max(0, DEFAULT_POLICY.safeModeDays - Math.floor((Date.now() - inst.linkedAt) / 86400000))
      : DEFAULT_POLICY.safeModeDays;
    res.json({ status, instanceKey, safeMode, safeModeDaysLeft });
  } catch (err) { next(err); }
}

// DELETE /whatsapp/link — log out + clear the session.
export async function unlinkNumber(req, res, next) {
  try {
    const { instanceKey } = keyFor(req);
    await whatsappGateway.unlink(instanceKey);
    res.json({ status: 'logged_out' });
  } catch (err) { next(err); }
}

// PATCH /whatsapp/settings — toggle e-bill / pulse delivery.
export async function updateSettings(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const patch = {};
    if (typeof req.body?.ebillEnabled === 'boolean') patch['settings.whatsapp.ebillEnabled'] = req.body.ebillEnabled;
    if (typeof req.body?.pulseEnabled === 'boolean') patch['settings.whatsapp.pulseEnabled'] = req.body.pulseEnabled;
    if (typeof req.body?.ebillMessageTemplate === 'string') patch['settings.whatsapp.ebillMessageTemplate'] = req.body.ebillMessageTemplate;
    if (typeof req.body?.ebillSafeModeTemplate === 'string') patch['settings.whatsapp.ebillSafeModeTemplate'] = req.body.ebillSafeModeTemplate;
    if (Object.keys(patch).length) await Restaurant.updateOne({ _id: restaurantId }, { $set: patch });
    const r = await Restaurant.findById(restaurantId).select('settings.whatsapp').lean();
    res.json({ whatsapp: r?.settings?.whatsapp || {} });
  } catch (err) { next(err); }
}

// GET /whatsapp/customers — saved customers with their opt-out status (opt-out model:
// everyone is opted in by default; owner can opt any customer out).
export async function listCustomers(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { search } = req.query;
    const filter = { restaurantId, phone: { $exists: true, $ne: '' } };
    if (search) {
      const re = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: re }, { phone: re }];
    }
    const [customers, optOuts] = await Promise.all([
      Customer.find(filter).sort({ lastSeenAt: -1 }).limit(200).select('name phone').lean(),
      WhatsappOptIn.find({ restaurantId, status: 'out' }).select('phone').lean(),
    ]);
    const outSet = new Set(optOuts.map((o) => o.phone));
    const list = customers.map((c) => ({
      name: c.name || '',
      phone: c.phone,
      optedOut: outSet.has(normalizePhone(c.phone)),
    }));
    res.json({ customers: list });
  } catch (err) { next(err); }
}

// POST /whatsapp/consent — owner records a customer opt-in / opt-out.
export async function setConsentHandler(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { phone, status } = req.body || {};
    if (!phone || !['in', 'out'].includes(status)) {
      return res.status(400).json({ error: 'phone and status (in|out) are required' });
    }
    await setConsent(restaurantId, phone, status, 'owner_dashboard');
    res.json({ ok: true });
  } catch (err) { next(err); }
}
