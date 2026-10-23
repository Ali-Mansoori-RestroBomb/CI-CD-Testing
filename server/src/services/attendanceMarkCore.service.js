import { randomUUID } from 'node:crypto';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import AttendanceMark, { MARK_KINDS } from '../models/AttendanceMark.js';
import LeaveRequest from '../models/LeaveRequest.js';
import Restaurant from '../models/Restaurant.js';
import { decideFence, haversineMeters } from './selfMarkFence.service.js';
import { businessDateIST } from './drawerClose.service.js';
import { putPublicObject } from './storage.service.js';
import { applyMarkToRegister } from './selfMarkRegister.service.js';
import { isEmployedOn } from './attendancePrefill.service.js';

/** The consent notice's version. Bumping it re-prompts everyone — do that when
 *  the WORDING changes materially, not for a typo.
 *
 *  'v1' IS BURNED, and must never be set here again. The wording did not
 *  change between v1 and v2; the meaning of the stored value did. Before the
 *  consent gate existed, `selfMark` wrote `acceptedVersion: 'v1'` as a side
 *  effect of a mark, so every person who marked under that code carries a row
 *  asserting they accepted a notice that had not been written yet. Removing
 *  the side-effect write stopped new fabrications but left the old ones in
 *  place — and the gate below reads `acceptedVersion` as a PERMISSION, so
 *  while the constant stayed 'v1' those fabricated rows were what let those
 *  people mark. Bumping to 'v2' asks all of them honestly, for the first
 *  time, and needs no migration: a stale stored version already means "show
 *  the notice". Pinned by "'v1' is burned" in selfMark.controller.test.js. */
export const CONSENT_VERSION = 'v2';

/** The PHONE app's own notice version, accepted and stored separately
 *  (`StaffEmployment.appConsent`) from the kiosk's `selfConsent`: the kiosk
 *  notice talks about a shared tablet, the app's about the person's own phone,
 *  so accepting one is not accepting the other. */
export const APP_CONSENT_VERSION = 'app-v1';

/** Seam for tests. Production always uses the real object store; the node:test
 *  runner has no module mocking, so the uploader is injectable instead. */
let uploader = putPublicObject;
export function __setUploader(fn) { uploader = fn; }

/** A phone (or manager-held phone) fix whose reported accuracy radius is wider
 *  than this, in metres, is refused as `low_accuracy` (Ruling R28). */
export const PHONE_MAX_ACCURACY_M = 100;

export const num = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Same allowlist shape as expenses.controller.js's uploadReceipt and
 *  opsRun.controller.js's uploadOpsPhoto. */
const ALLOWED_SELFIE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** The request-shape refusals that precede everything else. Returns a
 *  { status, body } to send, or null when the input is well formed. Exported so
 *  the kiosk controller can keep them AHEAD of its own restaurant/staff checks
 *  (error precedence is part of its contract) while the core still enforces
 *  them for callers that skip the controller. */
export function precheckMark({ kind, file }) {
  if (!MARK_KINDS.includes(String(kind || ''))) {
    return { status: 400, body: { error: 'kind must be in or out' } };
  }
  // No selfie, no mark. On a shared tablet the photo is the ONLY thing tying
  // this mark to a person — without it the record says nothing more than
  // "someone touched the tablet". This is why a missing photo refuses while a
  // missing location merely flags.
  if (!file?.buffer?.length) return { status: 400, body: { error: 'A selfie is required' } };
  // The photo is the only thing binding a mark to a person on a shared
  // tablet, so a mislabelled or exotic upload (HEIC, PNG-as-jpg, arbitrary
  // bytes) is refused rather than stored public-read under an extension it
  // doesn't match — that would degrade the evidence instead of refusing it.
  if (!ALLOWED_SELFIE_TYPES[file.mimetype]) return { status: 400, body: { error: 'Unsupported file type' } };
  return null;
}

/**
 * Record an attendance mark (kiosk, staff app or manager) and, when accepted,
 * write it through to the day's register. Returns { status, body }; callers
 * translate that to HTTP.
 *
 * Order matters. Everything that can refuse the request outright runs BEFORE
 * the upload, so a rejected mark never costs an object-store write. Once we
 * commit to storing a selfie, the mark is written whatever the fence decides —
 * a refused attempt is evidence.
 *
 * An ACCEPTED mark also writes through into the day's DailyAttendance
 * register (see applyMarkToRegister); a refused mark stops at AttendanceMark
 * and `register` in the response is null.
 *
 * `staffId` must already be a valid ObjectId; the caller owns parsing it from
 * its own transport.
 */
export async function recordMark({
  restaurantId, staffId, kind, file,
  lat = null, lng = null, accuracy = null, isMock = false,
  source, markedBy = null, reason = '', deviceId = '',
  requireLocation = false, refuseOnLeave = false,
  consentVersion,
  staleNoticeError = 'This tablet is showing an out-of-date notice — reload it',
  // Callers that mark ON BEHALF of someone (the manager) word these about the
  // subject; the defaults are the kiosk's / self-mark's wording.
  consentError = 'This person has not accepted the attendance photo notice yet',
  leaveError = 'You are on leave today',
  markerName = '',
}) {
  const refusal = precheckMark({ kind, file });
  if (refusal) return refusal;
  const selfieExt = ALLOWED_SELFIE_TYPES[file.mimetype];

  const restaurant = await Restaurant.findById(restaurantId)
    .select('location settings.hrSelfMarking')
    .lean();
  if (!restaurant) return { status: 404, body: { error: 'Restaurant not found' } };

  // Scoped to this restaurant: a caller must not be able to mark someone from
  // another outlet by guessing an id.
  const staff = await Staff.findOne({ _id: staffId, restaurantId, isActive: true }).select('_id name').lean();
  if (!staff) return { status: 400, body: { error: 'Unknown staff member' } };

  // Same call attendance.controller.js makes, with NO offset argument. The
  // register a self-mark writes into must be the one getDay shows the
  // manager; a different business-day offset would silently split them.
  // Computed here, ahead of the employment check below, because that check
  // needs it.
  const ymd = businessDateIST(new Date());
  const date = new Date(`${ymd}T00:00:00.000Z`);
  const at = new Date();

  const employment = await StaffEmployment.findOne({ restaurantId, staffId }).lean();
  if (!employment) {
    return { status: 400, body: { error: 'This person is not set up in HR yet' } };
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
    return { status: 400, body: { error: 'This person is not employed on this date' } };
  }

  // CONSENT, before anything is captured or stored (spec §8, decision 22).
  //
  // The notice is shown by the caller and accepted through its own endpoint
  // (`acceptConsent` for the kiosk), which is the ONLY writer of
  // `selfConsent`. This core merely refuses a mark that has no acceptance
  // behind it. That split is the whole point: recording consent as a side
  // effect of a mark puts a row in the database asserting that a person
  // accepted a notice they were never shown. A fabricated consent record is
  // worse than no record at all, because it is exactly the artefact a dispute
  // or a regulator would rely on.
  //
  // The comparison is `!== CONSENT_VERSION`, not a truthiness test: a
  // person who accepted v1 has not accepted v2, and a version bump must
  // re-prompt rather than ride on the old acceptance.
  //
  // Which acceptance counts depends on who is holding the camera. The person's
  // own phone (`source: 'app'`) needs the APP notice; a kiosk needs the kiosk
  // notice; a manager marking on someone's behalf takes either, at its
  // current version.
  const kioskOk = employment.selfConsent?.acceptedVersion === CONSENT_VERSION;
  const appOk = employment.appConsent?.acceptedVersion === APP_CONSENT_VERSION;
  const consented = source === 'app' ? appOk : source === 'manager' ? (appOk || kioskOk) : kioskOk;
  if (!consented) {
    return {
      status: 400,
      body: { error: consentError },
    };
  }
  // And the notice the DEVICE showed must be the notice the server is on. A
  // stale bundle could otherwise mark someone under wording it never
  // displayed, once a second device had accepted the new version for them.
  const shown = String(consentVersion || '');
  const shownOk = source === 'app' ? shown === APP_CONSENT_VERSION
    : source === 'manager' ? (shown === CONSENT_VERSION || shown === APP_CONSENT_VERSION)
      : shown === CONSENT_VERSION;
  if (!shownOk) {
    return {
      status: 400,
      body: { error: staleNoticeError },
    };
  }

  // Someone on approved leave today does not get a mark: it would put a
  // present row on a day the register treats as leave. No mark row is
  // written, and nothing is uploaded.
  if (refuseOnLeave) {
    const onLeave = await LeaveRequest.exists({
      restaurantId, staffId, status: 'approved',
      fromYmd: { $lte: ymd }, toYmd: { $gte: ymd },
    });
    if (onLeave) return { status: 400, body: { error: leaveError } };
  }

  const key = `hr/selfies/${restaurantId}/${ymd}/${staffId}-${randomUUID()}.${selfieExt}`;
  let selfieUrl = null;
  try {
    selfieUrl = await uploader({ key, body: file.buffer, contentType: file.mimetype });
  } catch (e) {
    // Same discrimination as expenses.controller.js's uploadReceipt and
    // opsRun.controller.js's uploadOpsPhoto: a storage misconfiguration is a
    // distinct, known failure mode the caller can be told to retry once
    // fixed. Anything else is a genuine bug — swallowing it here (a bare
    // `catch {}`) would hide a transient outage, expired credentials, or a
    // real defect behind one opaque status with nothing in the logs, so it
    // is rethrown to reach the global error handler instead. A mark whose
    // selfie never landed is a mark with no evidence, so it is not written
    // at all either way.
    if (/storage/i.test(e.message || '')) return { status: 503, body: { error: 'Photo storage is not configured' } };
    throw e;
  }

  const [anchorLng, anchorLat] = restaurant.location?.coordinates ?? [null, null];
  lat = num(lat);
  lng = num(lng);
  accuracy = num(accuracy);

  // The client's own distanceMeters/verdict/accepted, if it sent any, are
  // ignored entirely. A device that lies about its verdict must not be able to
  // write a mark.
  let verdict, accepted, distanceMeters;
  if (isMock) {
    // The phone says its location comes from a mock provider: refuse, keep the
    // attempt as evidence.
    verdict = 'mock_location'; accepted = false; distanceMeters = null;
  } else if (requireLocation && (lat === null || lng === null)) {
    verdict = 'no_location'; accepted = false; distanceMeters = null;
  } else if ((source === 'app' || source === 'manager') && lat !== null && lng !== null
    && accuracy !== null && accuracy > PHONE_MAX_ACCURACY_M) {
    // A phone fix this vague proves nothing. decideFence subtracts accuracy
    // from distance, so a fix reporting a 2 km radius would be accepted from
    // anywhere within 2 km — the person's own phone controls that number. The
    // kiosk keeps the subtraction rule alone: it sits at the counter and has
    // no reason to lie. Refused, row kept as evidence (Ruling R28).
    verdict = 'low_accuracy'; accepted = false;
    const aLat = num(anchorLat), aLng = num(anchorLng);
    distanceMeters = aLat !== null && aLng !== null
      ? Math.round(haversineMeters(lat, lng, aLat, aLng) * 10) / 10 : null;
  } else {
    ({ verdict, accepted, distanceMeters } = decideFence({
      lat, lng, accuracy,
      anchorLat: num(anchorLat), anchorLng: num(anchorLng),
      fenceMeters: restaurant.settings?.hrSelfMarking?.fenceMeters ?? 10,
    }));
  }

  // BEFORE the AttendanceMark.create below. Zero prior accepted in-marks means
  // this is the arrival; anything else is a repeat and must not rewrite the
  // morning.
  const priorAcceptedIns = kind === 'in'
    ? await AttendanceMark.countDocuments({ restaurantId, staffId, date, kind: 'in', accepted: true })
    : 0;

  // No auditWrite here — deliberately, not by omission. AttendanceMark is
  // itself the append-only record and already carries deviceId, so a
  // mark needs no separate audit row. Adding one today would silently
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
    deviceId: deviceId || '',
    source, markedBy, reason, mock: !!isMock,
  });

  // NOTHING writes selfConsent here. Consent was checked above and was
  // recorded by its own endpoint when the person accepted the notice.

  // Only an ACCEPTED mark reaches the register. A refused attempt stops at the
  // AttendanceMark above — letting it through would fabricate payroll input
  // from an attempt we rejected.
  let register = null;
  if (accepted) {
    register = await applyMarkToRegister({
      restaurantId, staffId, date, kind, at,
      staffName: staff.name,
      source, markerName, reason,
      isFirstIn: priorAcceptedIns === 0,
    });
  }

  return {
    status: 200,
    body: { accepted, verdict, distanceMeters, kind, name: staff.name || '', at, register },
  };
}
