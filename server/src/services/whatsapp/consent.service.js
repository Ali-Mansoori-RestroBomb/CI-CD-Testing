import WhatsappOptIn from '../../models/WhatsappOptIn.js';
import { normalizePhone, phoneVariants } from './phone.js';

export async function setConsent(restaurantId, phone, status, source = '') {
  const p = normalizePhone(phone);
  await WhatsappOptIn.updateOne(
    { restaurantId, phone: p },
    { $set: { status, source } },
    { upsert: true }
  );
}

// A number can hold one record per stored form (bare 10 digits from the
// Marketing Kit, 91-prefixed from POS), so read them all; an 'out' in either wins.
async function consentStatuses(restaurantId, phone) {
  const recs = await WhatsappOptIn.find({ restaurantId, phone: { $in: phoneVariants(phone) } }).select('status').lean();
  return recs.map((r) => r.status);
}

// Opt-OUT model: a customer is messageable unless they've explicitly opted out.
// (Only an explicit status:'out' record blocks them.)
export async function isOptedIn(restaurantId, phone) {
  return !(await consentStatuses(restaurantId, phone)).includes('out');
}

// Stricter gate used during a new number's safe mode: require a DELIBERATE opt-in
// record (status 'in'), not just the absence of an opt-out. Prevents a cold new
// number from blasting business media to recipients who never engaged.
export async function hasExplicitOptIn(restaurantId, phone) {
  const statuses = await consentStatuses(restaurantId, phone);
  return statuses.includes('in') && !statuses.includes('out');
}
