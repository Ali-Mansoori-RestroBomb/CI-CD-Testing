import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import AttendanceMark from '../models/AttendanceMark.js';
import Restaurant from '../models/Restaurant.js';
import { businessDateIST } from '../services/drawerClose.service.js';
import { recordMark, precheckMark, num, CONSENT_VERSION, __setUploader } from '../services/attendanceMarkCore.service.js';
import { liveEmployments, isEmployedOn } from '../services/attendancePrefill.service.js';

export { CONSENT_VERSION, __setUploader };

/**
 * A staff member marks themselves in or out on a paired kiosk.
 *
 * The kiosk-specific checks live here (the kiosk owns this restaurant, the
 * outlet has self-marking on, the staffId parses); everything about the mark
 * itself is attendanceMarkCore.service.js's `recordMark`. Error precedence is
 * unchanged: request shape, then restaurant, then the switch, then the person.
 */
export async function selfMark(req, res, next) {
  try {
    const { restaurantId } = req.params;
    // Defense in depth, same shape as the owner-route controllers' own
    // assertRestaurantMatch alongside requireOutletMatch: the mount-level
    // requireKioskOwnsRestaurant already enforces this, but a handler reused
    // elsewhere someday must not be able to forget it.
    if (String(req.kiosk?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const kind = String(req.body?.kind || '');
    const refusal = precheckMark({ kind, file: req.file });
    if (refusal) return res.status(refusal.status).json(refusal.body);

    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.hrSelfMarking')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.settings?.hrSelfMarking?.enabled !== true) {
      return res.status(403).json({ error: 'Self-marking is not switched on for this restaurant' });
    }

    // A malformed id is a 400, not a CastError 500.
    if (!mongoose.isValidObjectId(String(req.body?.staffId))) {
      return res.status(400).json({ error: 'Unknown staff member' });
    }
    const staffId = new mongoose.Types.ObjectId(String(req.body.staffId));

    const { status, body } = await recordMark({
      restaurantId, staffId, kind, file: req.file,
      lat: num(req.body?.lat), lng: num(req.body?.lng), accuracy: num(req.body?.accuracy),
      source: 'kiosk', deviceId: req.kiosk?.deviceId || '',
      requireLocation: false, refuseOnLeave: false,
      consentVersion: req.body?.consentVersion,
    });
    return res.status(status).json(body);
  } catch (err) { return next(err); }
}

/**
 * Record that a person accepted the consent notice (spec §8, decision 22).
 *
 * ITS OWN ENDPOINT, not a field on the mark. The spec requires the notice
 * before the camera opens, and the acceptance is a separate act from marking:
 * a person can accept and then walk away, and the mark endpoint must be able
 * to REFUSE for want of consent. Folded into the mark request, the consent
 * gate could never refuse anything — the same request would both assert and
 * satisfy it — and "no mark without consent" would be unenforceable and
 * untestable. Splitting them is what makes `selfMark`'s 400 real.
 *
 * Kiosk-gated like the mark itself. The tablet is still only asserting that a
 * person tapped "I agree"; what this buys is that the assertion is made at the
 * moment the notice was on screen, and is recorded once rather than
 * manufactured afterwards from a mark.
 */
export async function acceptConsent(req, res, next) {
  try {
    const { restaurantId } = req.params;
    // Same defense-in-depth as selfMark/kioskRoster.
    if (String(req.kiosk?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const restaurant = await Restaurant.findById(restaurantId).select('settings.hrSelfMarking').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    // The same switch the other two kiosk endpoints obey: an outlet that has
    // switched self-marking off must not be collecting consent for it.
    if (restaurant.settings?.hrSelfMarking?.enabled !== true) {
      return res.status(403).json({ error: 'Self-marking is not switched on for this restaurant' });
    }

    // A tablet running an older bundle shows older wording. Recording that as
    // acceptance of the CURRENT notice would be the same fabrication this
    // endpoint exists to prevent, so it is refused rather than coerced.
    if (String(req.body?.version || '') !== CONSENT_VERSION) {
      return res.status(400).json({ error: 'This tablet is showing an out-of-date notice — reload it' });
    }

    if (!mongoose.isValidObjectId(String(req.body?.staffId))) {
      return res.status(400).json({ error: 'Unknown staff member' });
    }
    const staffId = new mongoose.Types.ObjectId(String(req.body.staffId));
    const staff = await Staff.findOne({ _id: staffId, restaurantId, isActive: true }).select('_id').lean();
    if (!staff) return res.status(400).json({ error: 'Unknown staff member' });

    // No isEmployedOn check: consent is not date-bound, and `selfMark` refuses
    // an out-of-window person anyway. Consent is a record of a notice having
    // been read, not a permission to work today.
    const employment = await StaffEmployment.findOne({ restaurantId, staffId }).select('_id').lean();
    if (!employment) return res.status(400).json({ error: 'This person is not set up in HR yet' });

    // The filter is on the VERSION, not on `acceptedAt: null` as the old
    // side-effect write was. That filter could never overwrite a stored v1
    // with a v2 acceptance — a version bump would have re-prompted the person
    // for ever and never recorded the answer. On the same version this is a
    // no-op, so re-accepting does not restamp the date they actually agreed.
    await StaffEmployment.updateOne(
      { _id: employment._id, 'selfConsent.acceptedVersion': { $ne: CONSENT_VERSION } },
      { $set: { 'selfConsent.acceptedAt': new Date(), 'selfConsent.acceptedVersion': CONSENT_VERSION } },
    );

    return res.json({ ok: true, consentVersion: CONSENT_VERSION });
  } catch (err) { return next(err); }
}

/**
 * The names the kiosk shows, and what each person has already done today.
 *
 * Carries NO wage field. The tablet sits unattended on a counter where any
 * customer can see it; compensation belongs to the owner's screen. The
 * RESPONSE SHAPE below is what makes that true: every person is an object
 * literal of five scalars — the four the grid draws, plus which consent
 * notice they have accepted — nothing spread or passed through, for the
 * reason staff.controller.js:list records the hard way. `liveEmployments`
 * itself carries no projection — its other caller, `buildPrefillEntries`,
 * reads dutyStart/weeklyOff/joinedOn/exitedOn off the same StaffEmployment
 * documents — so the safety here comes from what this handler BUILDS, not
 * from what it queries. Do not "simplify" the five-field literal into a
 * spread of an employment or staff document; that would remove the only
 * thing standing between a wage field and this response.
 *
 * "Who's live" reuses `liveEmployments` (attendancePrefill.service.js) rather
 * than a third copy of the active-staff-with-an-employment-row join — the
 * same rule the register's own open path and the self-mark write-through
 * already share. The employment-window filter (`isEmployedOn`, both
 * boundaries inclusive) is applied here too, same as `buildPrefillEntries`
 * applies it for the register: a roster that lists a departed or
 * not-yet-joined person invites a tap that `selfMark` must then refuse for
 * the identical reason, and the two endpoints must agree on who is listable.
 */
export async function kioskRoster(req, res, next) {
  try {
    const { restaurantId } = req.params;
    // Same defense-in-depth as selfMark above: the mount-level
    // requireKioskOwnsRestaurant already enforces this, but a handler reused
    // elsewhere someday must not be able to forget it.
    if (String(req.kiosk?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const restaurant = await Restaurant.findById(restaurantId).select('settings.hrSelfMarking').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    // Same switch selfMark obeys (:80 above). A tablet at an outlet that
    // switched self-marking off must not keep rendering the team's names on
    // an unattended counter — names, not wages, but the two endpoints of one
    // feature read the same switch.
    if (restaurant.settings?.hrSelfMarking?.enabled !== true) {
      return res.status(403).json({ error: 'Self-marking is not switched on for this restaurant' });
    }

    const ymd = businessDateIST(new Date());
    const date = new Date(`${ymd}T00:00:00.000Z`);

    const [{ activeStaff, live }, marks] = await Promise.all([
      liveEmployments(restaurantId),
      AttendanceMark.find({ restaurantId, date, accepted: true }).select('staffId kind').lean(),
    ]);

    const listable = live.filter((e) => isEmployedOn(e, date));
    const liveIds = new Set(listable.map((e) => String(e.staffId)));
    // Which notice each person has accepted, so the tablet knows who to show
    // the notice to BEFORE opening the camera. One scalar, read explicitly off
    // `selfConsent` — see the wage note above: nothing is spread out of an
    // employment document into this response, ever.
    const consentBy = new Map(
      listable.map((e) => [String(e.staffId), e.selfConsent?.acceptedVersion ?? null])
    );
    const inBy = new Set(marks.filter((m) => m.kind === 'in').map((m) => String(m.staffId)));
    const outBy = new Set(marks.filter((m) => m.kind === 'out').map((m) => String(m.staffId)));

    const people = activeStaff
      .filter((s) => liveIds.has(String(s._id)))
      .map((s) => ({
        staffId: String(s._id),
        name: s.name || '',
        markedIn: inBy.has(String(s._id)),
        markedOut: outBy.has(String(s._id)),
        // null (or an older string) means: show the notice before the camera.
        consentAcceptedVersion: consentBy.get(String(s._id)) ?? null,
      }))
      // Explicit locale: `localeCompare` with none depends on the Node
      // build's default ICU locale, so the grid's order for non-ASCII names
      // (diacritics, other scripts) would not be stable across cluster nodes
      // serving the same tablet.
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));

    return res.json({ date: ymd, people, consentVersion: CONSENT_VERSION });
  } catch (err) { return next(err); }
}
