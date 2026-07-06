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

// Opt-OUT model: a customer is messageable unless they've explicitly opted out.
// (Only an explicit status:'out' record blocks them.)
export async function isOptedIn(restaurantId, phone) {
  const p = normalizePhone(phone);
  const rec = await WhatsappOptIn.findOne({ restaurantId, phone: p }).lean();
  return rec?.status !== 'out';
}

// Stricter gate used during a new number's safe mode: require a DELIBERATE opt-in
// record (status 'in'), not just the absence of an opt-out. Prevents a cold new
// number from blasting business media to recipients who never engaged.
export async function hasExplicitOptIn(restaurantId, phone) {
  const p = normalizePhone(phone);
  const rec = await WhatsappOptIn.findOne({ restaurantId, phone: p }).lean();
  return rec?.status === 'in';
}
