import PairingSession from '../models/PairingSession.js';
import Restaurant from '../models/Restaurant.js';
import { randomUUID } from 'crypto';
import { generateShortCode, formatShortCode, normalizeShortCode } from '../utils/shortCode.js';

const PAIRING_TTL_MS = 10 * 60 * 1000;

let _warnedDefaultUrl = false;
/**
 * The server URL embedded in the QR payload + returned on /pair/claim.
 * Falls back to the prod URL when env vars are unset — DANGEROUS in staging/dev
 * because operators pasting that URL into an agent will accidentally point it at
 * production. Warns once if the fallback is hit in a non-production NODE_ENV.
 */
function publicServerUrl() {
  const fromEnv = process.env.PUBLIC_API_BASE_URL || process.env.API_BASE_URL;
  if (fromEnv) return fromEnv;
  if (!_warnedDefaultUrl && process.env.NODE_ENV !== 'production') {
    console.warn(
      '[pairing] Neither PUBLIC_API_BASE_URL nor API_BASE_URL is set. ' +
        'Pairing payloads will embed the production URL — operators may accidentally ' +
        'point agents at prod. Set one of these env vars in non-prod environments.'
    );
    _warnedDefaultUrl = true;
  }
  return 'https://api.restrobomb.com';
}

/**
 * POST /api/v1/restaurants/me/print-agent/pair/start
 * Auth: requireOwner
 * Body: { deviceLabel?: string }
 * Returns: { pairingId, shortCode, qrPayload, expiresAt }
 */
export async function startPairing(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });

    const deviceLabel = String(req.body?.deviceLabel || '').trim().slice(0, 80) || undefined;

    // Retry up to 5 times on shortCode collision.
    let session = null;
    for (let attempt = 0; attempt < 5 && !session; attempt++) {
      const code = generateShortCode();
      try {
        session = await PairingSession.create({
          restaurantId,
          shortCode: code,
          agentToken: randomUUID(),
          deviceLabel,
          expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
        });
      } catch (err) {
        if (err?.code === 11000) continue; // unique-index collision, retry
        throw err;
      }
    }
    if (!session) {
      return res.status(500).json({ error: 'Could not allocate a unique pairing code' });
    }

    const qrPayload = JSON.stringify({
      v: 1,
      url: publicServerUrl(),
      code: session.shortCode,
    });

    res.json({
      pairingId: session._id.toString(),
      shortCode: formatShortCode(session.shortCode),
      qrPayload,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/v1/print-agent/pair/claim
 * Unauthenticated; rate-limited at the route layer.
 * Body: { code, agentId, platform: 'windows'|'android', appVersion }
 * Returns: { token, serverUrl }
 */
export async function claimPairing(req, res, next) {
  try {
    const { code: rawCode, agentId, platform, appVersion } = req.body || {};
    if (!rawCode || !agentId || !['windows', 'android'].includes(platform)) {
      return res.status(400).json({ error: 'code, agentId, and platform required' });
    }
    const code = normalizeShortCode(rawCode);
    const now = new Date();

    // Atomic claim: only the FIRST caller flips status pending → claimed.
    // Subsequent concurrent calls see a null result and resolve idempotently below.
    // deviceKind: 'print_agent' keeps this from also matching a pending KDS pairing
    // session in the same collection — every existing/legacy row already defaults to
    // 'print_agent' (see PairingSession.js), so this changes nothing for real agents.
    const claimed = await PairingSession.findOneAndUpdate(
      { shortCode: code, deviceKind: 'print_agent', expiresAt: { $gt: now }, status: 'pending' },
      {
        $set: {
          status: 'claimed',
          claimedByAgentId: agentId,
          claimedByPlatform: platform,
          claimedAt: now,
        },
      },
      { new: true }
    );

    if (claimed) {
      // We won the race. Push the new entry to Restaurant.printAgents[].
      await Restaurant.updateOne(
        { _id: claimed.restaurantId },
        {
          $push: {
            printAgents: {
              token: claimed.agentToken,
              agentId,
              deviceLabel: claimed.deviceLabel,
              platform,
              version: String(appVersion || '').slice(0, 64) || undefined,
              createdAt: now,
              lastSeenAt: null,
            },
          },
        }
      );
      return res.json({
        token: claimed.agentToken,
        serverUrl: publicServerUrl(),
      });
    }

    // findOneAndUpdate returned null: either the code is invalid/expired,
    // or the session has already been claimed. Distinguish with a follow-up read.
    // Same deviceKind scoping as above — a KDS code must read back as not-found here too.
    const existing = await PairingSession.findOne({
      shortCode: code,
      deviceKind: 'print_agent',
      expiresAt: { $gt: now },
    });
    if (!existing) {
      return res.status(404).json({ error: 'invalid_or_expired' });
    }
    // Must be claimed (atomic update with status:pending didn't match).
    if (existing.claimedByAgentId === agentId) {
      // Same agent retrying; return the same token without re-pushing.
      return res.json({
        token: existing.agentToken,
        serverUrl: publicServerUrl(),
      });
    }
    return res.status(409).json({ error: 'already_claimed' });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/v1/restaurants/me/kds/pair/start
 * Auth: requireOwnerOrManager
 * Body: { deviceLabel?: string }
 *
 * Same machinery as the print-agent pairing — only the deviceKind differs, so a
 * screen code can never pair a printer and vice versa. Registered on its own
 * restaurantKdsRouter (see pairing.routes.js), mounted at
 * /api/v1/restaurants/me/kds in app.js — deliberately NOT under /print-agent,
 * since pairing a screen is generalised away from print-agent pairing.
 *
 * Gated on Restaurant.flags.tvKds — OFF everywhere by default (standing
 * rollout rule: new features ship flag-gated, Sip & Kush first). The Settings
 * UI hides the "Pair a kitchen screen" button when the flag is off, but that
 * alone doesn't stop someone calling this endpoint directly, so the refusal
 * lives here too. claimKdsPairing and revokeKdsDevice are deliberately NOT
 * gated — a screen paired while the flag was on must stay revocable after
 * it's turned off, and the TV itself has no notion of the flag at all.
 */
export async function startKdsPairing(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const restaurant = await Restaurant.findById(restaurantId).select('flags.tvKds').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.flags?.tvKds !== true) {
      return res.status(403).json({ error: 'Kitchen screens are not enabled for this restaurant' });
    }
    const deviceLabel = String(req.body?.deviceLabel || '').trim().slice(0, 80) || undefined;

    let session = null;
    for (let attempt = 0; attempt < 5 && !session; attempt++) {
      try {
        session = await PairingSession.create({
          restaurantId,
          shortCode: generateShortCode(),
          agentToken: randomUUID(),
          deviceKind: 'kds',
          deviceLabel,
          expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
        });
      } catch (err) {
        if (err?.code === 11000) continue;
        throw err;
      }
    }
    if (!session) return res.status(500).json({ error: 'Could not allocate a unique pairing code' });

    res.json({
      pairingId: session._id.toString(),
      shortCode: formatShortCode(session.shortCode),
      expiresAt: session.expiresAt,
    });
  } catch (err) { next(err); }
}

/**
 * POST /api/v1/kds/pair/claim
 * Unauthenticated; rate-limited at the route layer (its own limiter — see
 * kdsClaimRateLimit in pairing.routes.js — so a wedged print agent retrying its
 * claim can't spend a kitchen screen's rate-limit budget from the same NAT IP).
 * Body: { code, deviceId, platform: 'android_tv', appVersion? }
 *
 * Registered on its own publicKdsRouter (see pairing.routes.js), mounted at
 * /api/v1/kds in app.js — deliberately NOT under /print-agent.
 */
export async function claimKdsPairing(req, res, next) {
  try {
    const { code: rawCode, deviceId, platform, appVersion } = req.body || {};
    if (!rawCode || !deviceId || platform !== 'android_tv') {
      return res.status(400).json({ error: 'code, deviceId, and platform are required' });
    }
    const code = normalizeShortCode(rawCode);
    const now = new Date();

    const claimed = await PairingSession.findOneAndUpdate(
      { shortCode: code, deviceKind: 'kds', expiresAt: { $gt: now }, status: 'pending' },
      { $set: { status: 'claimed', claimedByAgentId: deviceId, claimedAt: now } },
      { new: true },
    );

    if (claimed) {
      const row = {
        token: claimed.agentToken,
        deviceId: String(deviceId),
        platform: 'android_tv',
        screen: 'kitchen',
        createdAt: now,
        lastSeenAt: null,
      };
      if (claimed.deviceLabel) row.deviceLabel = claimed.deviceLabel;
      const version = String(appVersion || '').slice(0, 64);
      if (version) row.version = version;
      /**
       * REPLACE any row this outlet already holds for the same deviceId, in one
       * atomic pipeline update. A TV keeps its deviceId across an unpair, and a
       * plain $push left the old row behind: two rows with one deviceId, so the
       * dashboard listed the screen twice (one forever "offline") and anything
       * matched by deviceId hit whichever came first. Pull-then-push as two writes
       * would leave a window with no row at all; $pull and $push on one path in a
       * single update document are a conflict, hence the pipeline.
       *
       * Pipeline stages do no casting and treat a "$..." string as a field path,
       * so every value from the request goes in through $literal. Scoped to this
       * restaurant: a TV re-paired to a different outlet leaves the old outlet's
       * row for that owner to revoke.
       */
      await Restaurant.updateOne(
        { _id: claimed.restaurantId },
        [{
          $set: {
            kdsDevices: {
              $concatArrays: [
                {
                  $filter: {
                    input: { $ifNull: ['$kdsDevices', []] },
                    cond: { $ne: ['$$this.deviceId', { $literal: String(deviceId) }] },
                  },
                },
                [{ $literal: row }],
              ],
            },
          },
        }],
      );
      return res.json({
        token: claimed.agentToken,
        serverUrl: publicServerUrl(),
        // Which outlet this screen now belongs to. Every route a device may call is
        // /restaurants/:restaurantId/..., and pairing is the only moment the TV can
        // learn its own id — without it a screen cannot read a single thing, nor
        // notice that it has been revoked.
        restaurantId: String(claimed.restaurantId),
      });
    }

    // Lost the race, or the code is wrong/expired. A retry from the SAME device is
    // idempotent — a TV that missed our response must not end up unpairable.
    const existing = await PairingSession.findOne({
      shortCode: code, deviceKind: 'kds', expiresAt: { $gt: now },
    }).lean();
    if (existing && existing.status === 'claimed' && existing.claimedByAgentId === deviceId) {
      return res.json({
        token: existing.agentToken,
        serverUrl: publicServerUrl(),
        restaurantId: String(existing.restaurantId),
      });
    }
    return res.status(404).json({ error: 'That code is not valid. Ask for a new one.' });
  } catch (err) { next(err); }
}

/**
 * GET /api/v1/print-agent/version
 * Unauthenticated. Agents poll this on every socket connect to detect updates.
 * Versions and URLs are configured via env vars at deploy time.
 *
 * Five device kinds, one endpoint. `kds` is the Android TV board
 * (`print-agent-android/tv-kds/`), which polls this on every launch — it has no
 * socket, so a launch is its only checkpoint. It shares the endpoint rather than
 * getting its own because the shape is identical and the TV already talks to this
 * origin; splitting it would mean a second unauthenticated route to keep in step.
 */
export function getAgentVersion(req, res) {
  res.json({
    windows: {
      latest: process.env.PRINT_AGENT_WINDOWS_VERSION || '0.0.0',
      url: process.env.PRINT_AGENT_WINDOWS_URL || null,
    },
    android: {
      latest: process.env.PRINT_AGENT_ANDROID_VERSION || '0.0.0',
      url: process.env.PRINT_AGENT_ANDROID_URL || null,
    },
    kds: {
      latest: process.env.PRINT_AGENT_KDS_VERSION || '0.0.0',
      url: process.env.PRINT_AGENT_KDS_URL || null,
    },
    // The Android POS shell (print-agent-android/pos-shell) — the counter/captain
    // till. A fourth device kind on the same unauthenticated route rather than a
    // route of its own, because it is the same question: "is my APK current?".
    // Its UpdateChecker reads THIS key and no other; reading `android` would offer a
    // till the print agent's APK, which has a different applicationId, so Android
    // would install it alongside and the till would never update.
    posShell: {
      latest: process.env.PRINT_AGENT_POS_SHELL_VERSION || '0.0.0',
      url: process.env.PRINT_AGENT_POS_SHELL_URL || null,
    },
    // Chotu, the voice app (chotu-android/) — #164. A fifth key on this route for
    // the reason the fourth one is here: it is the same question, and a second
    // unauthenticated route would be a second thing to keep in step.
    //
    // Its own key, not `android`, and that is load-bearing rather than tidy:
    // com.restrobomb.chotu is a different applicationId from
    // com.restrobomb.printagent, so offering Chotu the print agent's APK would
    // make Android install a second app beside it and the phone would never
    // update. Env vars are CHOTU_ANDROID_* rather than PRINT_AGENT_CHOTU_*
    // because Chotu is not a print agent and sharing the prefix invites someone
    // to set the wrong one.
    chotu: {
      latest: process.env.CHOTU_ANDROID_VERSION || '0.0.0',
      url: process.env.CHOTU_ANDROID_URL || null,
    },
    // The Android staff attendance app (print-agent-android/staff-app). Same route,
    // its own key: its UpdateChecker reads `staffApp` and never another device's APK.
    staffApp: {
      latest: process.env.PRINT_AGENT_STAFF_APP_VERSION || '0.0.0',
      url: process.env.PRINT_AGENT_STAFF_APP_URL || null,
    },
  });
}
