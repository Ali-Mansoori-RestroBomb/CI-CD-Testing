import { randomUUID } from 'node:crypto';
import Restaurant from '../models/Restaurant.js';
import PairingSession from '../models/PairingSession.js';
import { generateShortCode, normalizeShortCode } from '../utils/shortCode.js';

const PAIRING_TTL_MS = 10 * 60 * 1000;

/** Trim + cap + charset for a claiming device's self-reported id.
 *
 * `deviceId` has no natural limit — it comes straight from the tablet. It ends
 * up as `req.user.id = 'kiosk:' + deviceId` on every authenticated kiosk
 * request, and that id is written as an audit `actorId` typed `ObjectId`
 * elsewhere. A non-ObjectId string thrown there is swallowed by a try/catch
 * and the audit row is silently dropped — losing audit rows quietly is worse
 * than refusing an odd deviceId loudly at the one place it is minted. */
const DEVICE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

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
    if (!DEVICE_ID_RE.test(deviceId)) {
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
    const { deviceId } = req.params;
    // The filter requires the row to already be present, not just the pull to
    // run: `$pull` against a document whose `hrKiosks` field doesn't exist at
    // all reports `modifiedCount: 1` in this driver/server combination even
    // though nothing changed, so `modifiedCount` alone can't tell "pulled a
    // row" from "there was never a row" — a ghost deviceId would silently 200.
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
