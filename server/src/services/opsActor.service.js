import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';

/**
 * The display name to snapshot for whoever is acting.
 *
 * The owner special case is the reason this is shared rather than copied: an
 * owner's JWT id is the RESTAURANT id, not a Staff id, so a plain
 * Staff.findById returns nothing and the record silently falls back to an
 * email. opsRun.controller.js already has this logic privately; the task
 * controllers need it too, and a third copy is how one of them gets fixed and
 * the others do not.
 */
export async function resolveActorName(req) {
  const id = req.user?.id;
  if (!id) return req.user?.email || '';
  if (req.user?.role === 'owner') {
    const restaurant = await Restaurant.findById(id).select('owner.name').lean();
    return restaurant?.owner?.name || req.user?.email || '';
  }
  const staff = await Staff.findById(id).select('name').lean();
  return staff?.name || req.user?.email || '';
}

/** The actor object history events and createdBy both take. */
export async function staffActor(req) {
  return { kind: 'staff', userId: req.user?.id || null, name: await resolveActorName(req) };
}
