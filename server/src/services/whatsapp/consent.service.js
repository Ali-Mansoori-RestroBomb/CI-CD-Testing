import WhatsappOptIn from '../../models/WhatsappOptIn.js';
import { normalizePhone } from './phone.js';

export async function setConsent(restaurantId, phone, status, source = '') {
  const p = normalizePhone(phone);
  await WhatsappOptIn.updateOne(
    { restaurantId, phone: p },
    { $set: { status, source } },
    { upsert: true }
  );
}

export async function isOptedIn(restaurantId, phone) {
  const p = normalizePhone(phone);
  const rec = await WhatsappOptIn.findOne({ restaurantId, phone: p }).lean();
  return rec?.status === 'in';
}
