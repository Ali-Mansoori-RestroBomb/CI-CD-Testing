// Voice biometric enrollment (Sling L2 gate). Owner/manager enrolls a voiceprint (a
// non-reversible speaker embedding computed ON-DEVICE) so only enrolled voices wake the mic.
// The client embeds locally and POSTs the vector — raw audio never reaches the server.
import Restaurant from '../models/Restaurant.js';

export const EMBED_DIM = 256; // must match tools/speaker/export_encoder_e2e.py
const MAX_ENROLLMENTS = 20;

const publicRow = (e) => ({
  id: String(e._id), label: e.label, staffId: e.staffId ? String(e.staffId) : null,
  dim: e.dim, enrolledAt: e.enrolledAt,
});

export async function listEnrollments(req, res) {
  const r = await Restaurant.findById(req.user.restaurantId).select('voiceEnrollments').lean();
  if (!r) return res.status(404).json({ error: 'Restaurant not found' });
  // never ship the raw vector in the LIST (it's delivered with the voice config instead)
  res.json({ enrollments: (r.voiceEnrollments || []).map(publicRow) });
}

export async function addEnrollment(req, res) {
  const { label, staffId = null, vector, dim } = req.body || {};
  if (!label || typeof label !== 'string') return res.status(400).json({ error: 'label required' });
  if (!Array.isArray(vector) || !Number.isInteger(dim)) return res.status(400).json({ error: 'vector[] and dim required' });
  if (dim !== EMBED_DIM) return res.status(400).json({ error: `dim must be ${EMBED_DIM}` });
  if (vector.length !== dim) return res.status(400).json({ error: 'vector.length must equal dim' });
  if (vector.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return res.status(400).json({ error: 'vector must be finite numbers' });

  const r = await Restaurant.findById(req.user.restaurantId).select('voiceEnrollments');
  if (!r) return res.status(404).json({ error: 'Restaurant not found' });
  if ((r.voiceEnrollments || []).length >= MAX_ENROLLMENTS) return res.status(400).json({ error: 'enrollment limit reached' });
  r.voiceEnrollments.push({ label: label.trim().slice(0, 60), staffId, vector, dim, enrolledAt: new Date() });
  await r.save();
  const created = r.voiceEnrollments[r.voiceEnrollments.length - 1];
  res.status(201).json({ id: String(created._id) });
}

export async function deleteEnrollment(req, res) {
  const r = await Restaurant.findById(req.user.restaurantId).select('voiceEnrollments');
  if (!r) return res.status(404).json({ error: 'Restaurant not found' });
  const before = r.voiceEnrollments.length;
  r.voiceEnrollments = r.voiceEnrollments.filter((e) => String(e._id) !== String(req.params.id));
  if (r.voiceEnrollments.length === before) return res.status(404).json({ error: 'enrollment not found' });
  await r.save();
  res.json({ ok: true });
}
