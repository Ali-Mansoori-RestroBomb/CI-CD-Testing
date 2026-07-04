import Restaurant from '../models/Restaurant.js';
import { whatsappGateway } from '../services/whatsapp/gateway.js';
import { sessionManager } from '../services/whatsapp/sessionManager.js';
import { instanceKeyFor } from '../services/whatsapp/instanceKey.js';
import { setConsent } from '../services/whatsapp/consent.service.js';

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
    res.json({ qr: sessionManager.getQr(instanceKey), status });
  } catch (err) { next(err); }
}

// GET /whatsapp/status
export async function getStatus(req, res, next) {
  try {
    const { instanceKey } = keyFor(req);
    const { status } = await whatsappGateway.getStatus(instanceKey);
    res.json({ status, instanceKey });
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
    if (Object.keys(patch).length) await Restaurant.updateOne({ _id: restaurantId }, { $set: patch });
    const r = await Restaurant.findById(restaurantId).select('settings.whatsapp').lean();
    res.json({ whatsapp: r?.settings?.whatsapp || {} });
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
