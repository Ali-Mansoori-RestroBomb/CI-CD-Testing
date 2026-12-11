import { randomUUID } from 'node:crypto';
import Restaurant from '../models/Restaurant.js';
import PairingSession from '../models/PairingSession.js';
import { generateShortCode, normalizeShortCode } from '../utils/shortCode.js';

const PAIRING_TTL_MS = 10 * 60 * 1000;

/** Trim + cap + charset for a claiming device's self-reported id.
 *
 * `deviceId` has no natural limit — it comes straight from the tablet. What
 * this cap buys: it keeps an attacker-controlled string bounded and free of
 * control characters on `Restaurant.hrKiosks`, the hottest document per
 * tenant, and on `req.user.id = 'kiosk:' + deviceId`, which every
 * authenticated kiosk request carries.
 *
 * It does NOT fix audit attribution, and must not be read as if it did.
 * `services/audit.service.js`'s `auditWrite` types `actorId` as an
 * `ObjectId` (`models/ConnectAuditLog.js`), and `actorType`'s enum is
 * `['user', 'system', 'brain', 'cron']` with no device value — `'kiosk:' +`
 * any `deviceId`, capped or not, can never cast to an `ObjectId`, so a
 * kiosk-attributed `auditWrite` call still throws inside its own swallowed
 * try/catch and the row is still silently dropped. That gap is OPEN: closing
 * it needs `actorId` to admit a non-ObjectId form, or `actorType` to gain a
 * device value — a change to a shared model with other consumers, and a
 * design decision for whichever task first wires a kiosk-attributed
 * `auditWrite` call (Task 6 owns the kiosk write path). Until then,
 * `AttendanceMark.deviceId` carries per-mark attribution as a secondary
 * trail. */
const DEVICE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

/** `.` and `..` pass DEVICE_ID_RE and are unrevokable through a path segment.
 *
 * `DELETE /:restaurantId/hr/kiosks/:deviceId` puts the id in a path SEGMENT.
 * A browser (and any conforming URL parser) removes dot segments before the
 * request leaves, so `DELETE .../hr/kiosks/..` arrives as `DELETE .../hr/` —
 * a different route, 404. `revokeKiosk`'s `$pull` matches on `deviceId` and
 * nothing else, so no other request removes that row either: the token would
 * be permanent short of DB surgery. Revocation is the only control the spec
 * has over a stolen or rogue tablet, which is why it is owner-only.
 *
 * Only `.` and `..` are dot segments per RFC 3986 — `...` is an ordinary name
 * that normalisation leaves alone, so it needs no special case.
 *
 * NO AMOUNT OF ESCAPING FIXES THE CALLER'S HALF, and an earlier version of
 * this comment claimed it did. `encodeURIComponent` leaves `.` unescaped (it
 * is unreserved), and an explicit `%2E` is normalised away identically: the
 * WHATWG URL Standard defines a double-dot path segment as `..` OR an ASCII
 * case-insensitive match for `.%2e`, `%2e.` or `%2e%2e`. Verified —
 * `new URL('/a/b/%2E%2E', 'https://x').pathname === '/a/'`. The caller
 * therefore sends the id as a QUERY PARAMETER instead
 * (`DELETE .../hr/kiosks?deviceId=..`, mounted beside the path form in
 * hr.routes.js), which is not a path segment and is not normalised.
 *
 * This guard is still the primary fix and must stay: it means nothing paired
 * from now on can be unrevokable at all, whatever URL shape a future caller
 * picks. The residual is a row paired BEFORE this guard existed — the query
 * form now revokes it from the dashboard; a caller stuck on the path form
 * would need `curl --path-as-is` or a DB update. The feature is unreleased, so
 * that set should be empty outside dev data. */
const DOT_SEGMENT_RE = /^\.{1,2}$/;

function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * Issue a pairing code for a counter tablet.
 *
 * Refuses when the store has no `location` on file. Pairing a kiosk that cannot
 * be fenced would mean every mark silently returning `no_location` — the
 * feature would appear to work while enforcing nothing, which is worse than
 * refusing to start.
 */
export async function startKioskPairing(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await Restaurant.findById(restaurantId).select('location').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (!Array.isArray(restaurant.location?.coordinates) || restaurant.location.coordinates.length !== 2) {
      return res.status(400).json({
        error: 'Set the restaurant location before pairing a kiosk — the geofence has nothing to measure against',
      });
    }

    const deviceLabel = String(req.body?.deviceLabel || '').trim().slice(0, 80) || undefined;

    let session = null;
    for (let attempt = 0; attempt < 5 && !session; attempt++) {
      try {
        session = await PairingSession.create({
          restaurantId,
          shortCode: generateShortCode(),
          agentToken: randomUUID(),
          deviceKind: 'hr_kiosk',
          deviceLabel,
          expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
        });
      } catch (err) {
        if (err?.code === 11000) continue;  // short-code collision among pending
        throw err;
      }
    }
    if (!session) return res.status(500).json({ error: 'Could not allocate a unique pairing code' });

    return res.json({
      pairingId: session._id.toString(),
      shortCode: session.shortCode,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

/**
 * The tablet redeems its code. Unauthenticated by necessity — the device has no
 * session and does not yet know which outlet it belongs to.
 *
 * Deliberately NOT gated on the hrms flag or the plan: a kiosk paired while the
 * flag was on must stay claimable through a retry, and the tablet has no notion
 * of either. The gates that matter run on the marking route, every time.
 */
export async function claimKioskPairing(req, res, next) {
  try {
    const { code: rawCode, deviceId: rawDeviceId } = req.body || {};
    if (!rawCode || !rawDeviceId) {
      return res.status(400).json({ error: 'code and deviceId are required' });
    }

    const deviceId = String(rawDeviceId).trim();
    if (!DEVICE_ID_RE.test(deviceId) || DOT_SEGMENT_RE.test(deviceId)) {
      return res.status(400).json({
        error: 'deviceId must be 1-64 characters of letters, digits, ".", "_", or "-"',
      });
    }

    const code = normalizeShortCode(rawCode);
    const now = new Date();

    // Atomic: two tablets racing on the same code, only one wins.
    const claimed = await PairingSession.findOneAndUpdate(
      { shortCode: code, deviceKind: 'hr_kiosk', expiresAt: { $gt: now }, status: 'pending' },
      { $set: { status: 'claimed', claimedByAgentId: deviceId, claimedAt: now } },
      { new: true },
    );

    if (claimed) {
      // Extra requirement A: a unique multikey index on hrKiosks.token only
      // rejects a collision ACROSS restaurant documents — Mongo dedupes index
      // keys within a single document's array, so nothing at the schema level
      // stops two rows in the SAME restaurant sharing a token. Guard the push
      // itself: only add the row if this token is not already present on the
      // document. The filter (not a read-then-write) is what makes this
      // race-safe.
      const pushResult = await Restaurant.updateOne(
        { _id: claimed.restaurantId, 'hrKiosks.token': { $ne: claimed.agentToken } },
        {
          $push: {
            hrKiosks: {
              token: claimed.agentToken,
              deviceId,
              deviceLabel: claimed.deviceLabel,
              createdAt: now,
              lastSeenAt: null,
            },
          },
        },
      );

      if (!pushResult.matchedCount) {
        // Either the restaurant vanished between the two writes, or (the case
        // this guard exists for) this token is already sitting on the
        // document. Either way, attributing this claim to a second row would
        // make `requireHrKiosk`'s token lookup ambiguous — refuse loudly
        // instead of silently duplicating.
        return res.status(409).json({ error: 'token_conflict' });
      }

      return res.json({
        token: claimed.agentToken,
        // Every route the kiosk calls is /restaurants/:restaurantId/hr/..., and
        // pairing is the only moment it can learn its own outlet id.
        restaurantId: String(claimed.restaurantId),
      });
    }

    // Lost the race, or wrong/expired code. A retry from the SAME device is
    // idempotent — a tablet that missed our response must not end up unpairable,
    // and must not pair itself a second time.
    const existing = await PairingSession.findOne({
      shortCode: code, deviceKind: 'hr_kiosk', expiresAt: { $gt: now },
    }).lean();
    if (existing?.status === 'claimed' && existing.claimedByAgentId === deviceId) {
      return res.json({ token: existing.agentToken, restaurantId: String(existing.restaurantId) });
    }

    return res.status(400).json({ error: 'That code is not valid any more' });
  } catch (err) { return next(err); }
}

export async function listKiosks(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const doc = await Restaurant.findById(restaurantId).select('hrKiosks').lean();
    if (!doc) return res.status(404).json({ error: 'Restaurant not found' });
    const now = Date.now();
    return res.json({
      // Tokens are deliberately projected out. The dashboard never needs one,
      // and a credential that reaches a browser is a credential in a log.
      kiosks: (doc.hrKiosks ?? []).map((k) => ({
        deviceId: k.deviceId,
        deviceLabel: k.deviceLabel || '',
        lastSeenAt: k.lastSeenAt || null,
        createdAt: k.createdAt,
        // Same 90s liveness window print-agent status already uses.
        connected: !!k.lastSeenAt && now - new Date(k.lastSeenAt).getTime() < 90_000,
      })),
    });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

export async function revokeKiosk(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    // Path segment OR `?deviceId=` — hr.routes.js mounts both, because a
    // `.`/`..` id cannot survive a path segment at all (see DOT_SEGMENT_RE).
    // Not `String(raw)`: Express's default query parser turns
    // `?deviceId=a&deviceId=b` into an ARRAY, which `String()` would flatten
    // to 'a,b' and then 404 on, and a missing one into `undefined`, which it
    // would flatten to the literal 'undefined'. Both are rejected outright so
    // that no $pull ever runs against a value the caller did not send.
    const raw = req.params?.deviceId ?? req.query?.deviceId;
    if (typeof raw !== 'string' || raw === '') {
      return res.status(400).json({ error: 'deviceId is required' });
    }
    const deviceId = raw;
    // The filter requires the row to already be present, not just the pull to
    // run: `{ timestamps: true }` on RestaurantSchema (models/Restaurant.js)
    // appends `$set: { updatedAt }` to every `updateOne` that matches, so
    // `modifiedCount` is >= 1 whenever the restaurant document matches —
    // regardless of whether `$pull` actually removed anything. That holds
    // whether or not `hrKiosks` has any rows at all, so `modifiedCount` alone
    // can't tell "pulled a row" from "there was never a matching row" — a
    // ghost deviceId, even on a restaurant that already has OTHER paired
    // kiosks, would silently 200.
    const r = await Restaurant.updateOne(
      { _id: restaurantId, 'hrKiosks.deviceId': String(deviceId) },
      { $pull: { hrKiosks: { deviceId: String(deviceId) } } },
    );
    if (!r.matchedCount) return res.status(404).json({ error: 'No such kiosk' });
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
