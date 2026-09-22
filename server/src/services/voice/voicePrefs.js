import Restaurant from '../../models/Restaurant.js';

export const VOICE_OUTPUTS = ['auto', 'earpiece', 'speaker'];

/** Pure: an unknown or missing value is 'auto', never an error. */
export function normalizeOutput(v) {
  return VOICE_OUTPUTS.includes(v) ? v : 'auto';
}

/**
 * Pure: who may change whose voice output. Your own, always; anyone's if you
 * run the roster — the same rule as voice enrolment.
 */
export function canEditPrefsFor(user, targetStaffId) {
  if (String(targetStaffId) === String(user?.id)) return true;
  return user?.role === 'owner' || user?.role === 'manager';
}

export async function getVoiceOutput(restaurantId, staffId) {
  const r = await Restaurant.findById(restaurantId).select('voicePrefs').lean();
  const hit = (r?.voicePrefs || []).find((p) => String(p.staffId) === String(staffId));
  return normalizeOutput(hit?.output);
}

export async function setVoiceOutput(restaurantId, staffId, output) {
  const value = normalizeOutput(output);
  // Pull then push: one entry per person, last write wins.
  await Restaurant.updateOne({ _id: restaurantId }, { $pull: { voicePrefs: { staffId } } });
  await Restaurant.updateOne({ _id: restaurantId }, { $push: { voicePrefs: { staffId, output: value } } });
  return value;
}
