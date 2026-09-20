import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import AttendanceMark, { MARK_KINDS } from '../models/AttendanceMark.js';
import Restaurant from '../models/Restaurant.js';
import { decideFence } from '../services/selfMarkFence.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';
import { putPublicObject } from '../services/storage.service.js';
import { applyMarkToRegister } from '../services/selfMarkRegister.service.js';
import { liveEmployments, isEmployedOn } from '../services/attendancePrefill.service.js';

/** The consent notice's version. Bumping it re-prompts everyone — do that when
 *  the WORDING changes materially, not for a typo. */
export const CONSENT_VERSION = 'v1';

/** Seam for tests. Production always uses the real object store; the node:test
 *  runner has no module mocking, so the uploader is injectable instead. */
let uploader = putPublicObject;
export function __setUploader(fn) { uploader = fn; }

const num = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Same allowlist shape as expenses.controller.js's uploadReceipt and
 *  opsRun.controller.js's uploadOpsPhoto. */
const ALLOWED_SELFIE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * A staff member marks themselves in or out on a paired kiosk.
 *
 * Order matters. Everything that can refuse the request outright runs BEFORE
 * the upload, so a rejected mark never costs an object-store write. Once we
 * commit to storing a selfie, the mark is written whatever the fence decides —
 * a refused attempt is evidence.
 *
 * An ACCEPTED mark also writes through into the day's DailyAttendance
 * register (see applyMarkToRegister); a refused mark stops at AttendanceMark
 * and `register` in the response is null.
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
    if (!MARK_KINDS.includes(kind)) {
      return res.status(400).json({ error: 'kind must be in or out' });
    }

    // No selfie, no mark. On a shared tablet the photo is the ONLY thing tying
    // this mark to a person — without it the record says nothing more than
    // "someone touched the tablet". This is why a missing photo refuses while a
    // missing location merely flags.
    if (!req.file?.buffer?.length) {
      return res.status(400).json({ error: 'A selfie is required' });
    }

    // The photo is the only thing binding a mark to a person on a shared
    // tablet, so a mislabelled or exotic upload (HEIC, PNG-as-jpg, arbitrary
    // bytes) is refused rather than stored public-read under an extension it
    // doesn't match — that would degrade the evidence instead of refusing it.
    const selfieExt = ALLOWED_SELFIE_TYPES[req.file.mimetype];
    if (!selfieExt) return res.status(400).json({ error: 'Unsupported file type' });

    const restaurant = await Restaurant.findById(restaurantId)
      .select('location settings.hrSelfMarking')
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

    // Scoped to this restaurant: a kiosk must not be able to mark someone from
    // another outlet by guessing an id.
    const staff = await Staff.findOne({ _id: staffId, restaurantId, isActive: true }).select('_id name').lean();
    if (!staff) return res.status(400).json({ error: 'Unknown staff member' });

    // Same call attendance.controller.js makes, with NO offset argument. The
    // register a self-mark writes into must be the one getDay shows the
    // manager; a different business-day offset would silently split them.
    // Computed here, ahead of the employment check below, because that check
    // now needs it.
    const ymd = businessDateIST(new Date());
    const date = new Date(`${ymd}T00:00:00.000Z`);
    const at = new Date();

    const employment = await StaffEmployment.findOne({ restaurantId, staffId }).lean();
    if (!employment) {
      return res.status(400).json({ error: 'This person is not set up in HR yet' });
    }
    // Same window the register's own prefill applies (isEmployedOn,
    // attendancePrefill.service.js) — both boundaries inclusive. A departed
    // person can be `isActive: true` with `exitedOn` in the past
    // (staffEmployment.controller.js:listPeople decouples the two
    // deliberately, so a disabled login doesn't erase the exit date), and
    // someone set up ahead of their start date is active today too. Either
    // way, a mark here would fabricate a register row for a day project A
    // deliberately excludes them from — and project C would bill from it.
    if (!isEmployedOn(employment, date)) {
      return res.status(400).json({ error: 'This person is not employed on this date' });
    }

    const key = `hr/selfies/${restaurantId}/${ymd}/${staffId}-${randomUUID()}.${selfieExt}`;
    let selfieUrl = null;
    try {
      selfieUrl = await uploader({ key, body: req.file.buffer, contentType: req.file.mimetype });
    } catch (e) {
      // Same discrimination as expenses.controller.js's uploadReceipt and
      // opsRun.controller.js's uploadOpsPhoto: a storage misconfiguration is a
      // distinct, known failure mode the kiosk can be told to retry once
      // fixed. Anything else is a genuine bug — swallowing it here (a bare
      // `catch {}`) would hide a transient outage, expired credentials, or a
      // real defect behind one opaque status with nothing in the logs, so it
      // is rethrown to reach the global error handler instead. A mark whose
      // selfie never landed is a mark with no evidence, so it is not written
      // at all either way.
      if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Photo storage is not configured' });
      throw e;
    }

    const [anchorLng, anchorLat] = restaurant.location?.coordinates ?? [null, null];
    const lat = num(req.body?.lat);
    const lng = num(req.body?.lng);
    const accuracy = num(req.body?.accuracy);

    // The client's own distanceMeters/verdict/accepted, if it sent any, are
    // ignored entirely. A kiosk that lies about its verdict must not be able to
    // write a mark.
    const { verdict, accepted, distanceMeters } = decideFence({
      lat, lng, accuracy,
      anchorLat: num(anchorLat), anchorLng: num(anchorLng),
      fenceMeters: restaurant.settings?.hrSelfMarking?.fenceMeters ?? 10,
    });

    // BEFORE the AttendanceMark.create below. Zero prior accepted in-marks means
    // this is the arrival; anything else is a repeat and must not rewrite the
    // morning.
    const priorAcceptedIns = kind === 'in'
      ? await AttendanceMark.countDocuments({ restaurantId, staffId, date, kind: 'in', accepted: true })
      : 0;

    // No auditWrite here — deliberately, not by omission. AttendanceMark is
    // itself the append-only record and already carries deviceId, so a
    // self-mark needs no separate audit row. Adding one today would silently
    // DROP it: ConnectAuditLog.actorId is an ObjectId and actorType's enum has
    // no device value, so 'kiosk:' + deviceId can never cast — the same gap
    // Task 5's review named as OPEN for the kiosk pairing/revoke routes. Do
    // not "fix" this absence by adding a lossy auditWrite call before
    // ConnectAuditLog admits a device principal.
    await AttendanceMark.create({
      restaurantId, staffId, date, kind, at,
      selfieKey: key, selfieUrl,
      lat, lng, accuracy, distanceMeters,
      verdict, accepted,
      deviceId: req.kiosk?.deviceId || '',
    });

    // Recorded once, on the first mark — never restamped, or the record would
    // say the person consented today rather than when they actually did.
    if (!employment.selfConsent?.acceptedAt) {
      await StaffEmployment.updateOne(
        { _id: employment._id, 'selfConsent.acceptedAt': null },
        { $set: { 'selfConsent.acceptedAt': at, 'selfConsent.acceptedVersion': CONSENT_VERSION } },
      );
    }

    // Only an ACCEPTED mark reaches the register. A refused attempt stops at the
    // AttendanceMark above — letting it through would fabricate payroll input
    // from an attempt we rejected.
    let register = null;
    if (accepted) {
      register = await applyMarkToRegister({
        restaurantId, staffId, date, kind, at,
        staffName: staff.name,
        isFirstIn: priorAcceptedIns === 0,
      });
    }

    return res.json({
      accepted, verdict, distanceMeters, kind,
      name: staff.name || '', at, register,
    });
  } catch (err) { return next(err); }
}

/**
 * The names the kiosk shows, and what each person has already done today.
 *
 * Carries NO wage field. The tablet sits unattended on a counter where any
 * customer can see it; compensation belongs to the owner's screen. The
 * RESPONSE SHAPE below is what makes that true: every person is an object
 * literal of four scalars, nothing spread or passed through, for the reason
 * staff.controller.js:list records the hard way. `liveEmployments` itself
 * carries no projection — its other caller, `buildPrefillEntries`, reads
 * dutyStart/weeklyOff/joinedOn/exitedOn off the same StaffEmployment
 * documents — so the safety here comes from what this handler BUILDS, not
 * from what it queries. Do not "simplify" the four-field literal into a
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

    const liveIds = new Set(
      live.filter((e) => isEmployedOn(e, date)).map((e) => String(e.staffId))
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
      }))
      // Explicit locale: `localeCompare` with none depends on the Node
      // build's default ICU locale, so the grid's order for non-ASCII names
      // (diacritics, other scripts) would not be stable across cluster nodes
      // serving the same tablet.
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));

    return res.json({ date: ymd, people, consentVersion: CONSENT_VERSION });
  } catch (err) { return next(err); }
}
