// Voice biometric enrollment (Sling L2 gate). Each staff member enrolls their OWN
// voiceprint — a non-reversible speaker embedding computed ON-DEVICE — so Chotu can
// tell one person from everyone else in earshot. The client embeds locally and POSTs
// the vector; raw audio never reaches the server.
//
// staffId comes from the token, never the body. An enrolment is a claim about WHOSE
// voice this is, and letting a client assert that for someone else would let one
// person register their voice as another's and command the till as them.
import Restaurant from '../models/Restaurant.js';

export const EMBED_DIM = 256; // must match tools/speaker/export_encoder_e2e.py
const MAX_ENROLLMENTS = 20;

const publicRow = (e) => ({
  id: String(e._id), label: e.label, staffId: e.staffId ? String(e.staffId) : null,
  channel: e.channel || 'unknown',
  dim: e.dim, enrolledAt: e.enrolledAt,
});

/** Owner and manager manage the whole roster; everyone else sees only themselves. */
const managesRoster = (user) => user?.role === 'owner' || user?.role === 'manager';

export async function listEnrollments(req, res) {
  const r = await Restaurant.findById(req.user.restaurantId).select('voiceEnrollments').lean();
  if (!r) return res.status(404).json({ error: 'Restaurant not found' });
  const all = r.voiceEnrollments || [];
  const mine = managesRoster(req.user)
    ? all
    : all.filter((e) => String(e.staffId) === String(req.user?.id));
  // never ship the raw vector in the LIST (it's delivered with the voice config instead)
  res.json({ enrollments: mine.map(publicRow) });
}

export async function addEnrollment(req, res) {
  const { label, channel = 'unknown', vector, dim } = req.body || {};
  const staffId = req.user?.id || null;
  if (!label || typeof label !== 'string') return res.status(400).json({ error: 'label required' });
  if (!Array.isArray(vector) || !Number.isInteger(dim)) return res.status(400).json({ error: 'vector[] and dim required' });
  if (dim !== EMBED_DIM) return res.status(400).json({ error: `dim must be ${EMBED_DIM}` });
  if (vector.length !== dim) return res.status(400).json({ error: 'vector.length must equal dim' });
  if (vector.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return res.status(400).json({ error: 'vector must be finite numbers' });

  const r = await Restaurant.findById(req.user.restaurantId).select('voiceEnrollments');
  if (!r) return res.status(404).json({ error: 'Restaurant not found' });
  if ((r.voiceEnrollments || []).length >= MAX_ENROLLMENTS) return res.status(400).json({ error: 'enrollment limit reached' });
  r.voiceEnrollments.push({
    label: label.trim().slice(0, 60),
    staffId,
    // Which audio path this was captured on. Verification fails on channel
    // MISMATCH rather than bandwidth, so a print taken over the headset must be
    // matched against headset audio — see verifyOwner.
    channel: String(channel).slice(0, 30),
    vector,
    dim,
    enrolledAt: new Date(),
  });
  await r.save();
  const created = r.voiceEnrollments[r.voiceEnrollments.length - 1];
  res.status(201).json({ id: String(created._id) });
}

export async function deleteEnrollment(req, res) {
  const r = await Restaurant.findById(req.user.restaurantId).select('voiceEnrollments');
  if (!r) return res.status(404).json({ error: 'Restaurant not found' });
  const before = r.voiceEnrollments.length;
  // Someone else's print is reported as NOT FOUND rather than forbidden: whether a
  // given id exists is not a staff member's business.
  r.voiceEnrollments = r.voiceEnrollments.filter((e) => {
    if (String(e._id) !== String(req.params.id)) return true;
    return !(managesRoster(req.user) || String(e.staffId) === String(req.user?.id));
  });
  if (r.voiceEnrollments.length === before) return res.status(404).json({ error: 'enrollment not found' });
  await r.save();
  res.json({ ok: true });
}
