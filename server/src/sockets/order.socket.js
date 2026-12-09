import { verifyToken } from '../services/auth.service.js';
import { canAccessPath } from '../config/modules.js';
import { CUSTOM_ROLE } from '../middleware/modulePermissions.middleware.js';
import { RIDER_COOKIE } from '../services/cookieAuth.js';
import WaitlistEntry from '../models/WaitlistEntry.js';
import Restaurant from '../models/Restaurant.js';
import PrintJob from '../models/PrintJob.js';
import StaffVoiceSession from '../models/StaffVoiceSession.js';
import { attachVoiceSession, createVoiceSessionStore } from './voiceSession.socket.js';
import { getSpine } from '../services/voice/dialog/spine.instance.js';
import { getVoiceOutput } from '../services/voice/voicePrefs.js';
import { hasPlanFeature } from '../config/plans.js';
import { staffRoom, supportRoom, agentRoom, agentKeyRoom, kdsRoom, emitToBoards } from './rooms.js';
import { isStrictIpv4 } from '../utils/ipv4.js';
import { notifyPrintFailed, notifyPrintOk } from '../services/printAlerts.service.js';

const voiceSessionStore = createVoiceSessionStore(StaffVoiceSession);

let _io = null;

/** Register the Socket.IO server instance so non-socket modules can emit. */
export function registerIo(io) {
  _io = io;
}

// Aggregator ring events are noisy — only fan out to screens that actually
// render the modal, so idle Reviews/Analytics tabs don't beep or re-render.
const SCREEN_GATED_EVENTS = new Set([
  'aggregator:ring',
  'aggregator:ring_done',
  'order:new_aggregator',
]);
const RING_SCREENS = ['kds', 'dashboard', 'tablemap', 'orders'];

/**
 * Returns a curried emitter `(restaurantId, event, payload) => void`. For
 * screen-gated events (aggregator ring), fans out to each `screen:<rid>:<s>`
 * room so only clients that called screen:register receive them. Otherwise
 * emits to the whole restaurant room. No-op if io is not yet registered.
 */
export function getSocketEmitter() {
  return (restaurantId, event, payload) => {
    if (!_io) return;
    if (SCREEN_GATED_EVENTS.has(event)) {
      for (const screen of RING_SCREENS) {
        _io.to(`screen:${restaurantId}:${screen}`).emit(event, payload);
      }
    } else {
      // Through emitToBoards rather than straight at the shared room: this
      // emitter takes the event name as an argument, so it is the one path here
      // that could carry a board event without any call site naming it. Today
      // it only ever carries the two ring events above, and for anything that
      // is not a board event this behaves exactly as it did.
      emitToBoards(_io, restaurantId, event, payload);
    }
  };
}

/**
 * May this staff socket receive live order traffic?
 *
 * The shared room carries order:new, order:updated and waitlist:* (print:job
 * has since moved to the agent-only room). Until now ANY authenticated staff
 * token joined it, so a member restricted to Menu still received every order
 * over the websocket — the HTTP layer was governed and the realtime layer was
 * not. This gate governs the staff room too, so the two stay in step.
 *
 * Mirrors the HTTP rule exactly, including the strict allow-list a from-scratch
 * role gets, so the two cannot disagree about the same person.
 *
 * @param {{ role?: string, modulePerms?: string[] }} payload decoded JWT
 */
export function socketCanReceiveOrders(payload) {
  const perms = payload?.modulePerms;
  const strict = payload?.role === CUSTOM_ROLE;
  return canAccessPath(perms, '/rid/orders', 'GET', { strict });
}

/**
 * Pull the rider JWT out of a raw Cookie header. Riders authenticate by httpOnly
 * cookie — the Fleet app never holds the token in JS — so the socket handshake
 * carries it here rather than in `auth.token` like the staff namespace.
 */
export function parseRiderCookie(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== RIDER_COOKIE) continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw) || null;
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * Drop the live socket(s) of one paired screen, now.
 *
 * The handshake resolves the device token once, at connect. Revocation is the
 * only control a device token has — there is no expiry — so without this a TV
 * revoked from the dashboard would keep receiving the live feed until it
 * reconnected, which a screen powered on in a kitchen never does. HTTP already
 * refuses it on the next request; this closes the same gap on the socket.
 *
 * Scoped to one token, not the room: revoking one screen must not blank the
 * others in the same kitchen.
 *
 * @param {string} restaurantId
 * @param {string} token the revoked device token
 * @returns {Promise<number>} how many sockets were dropped
 */
export async function disconnectKdsDevice(restaurantId, token) {
  if (!_io || !restaurantId || !token) return 0;
  const sockets = await _io.in(kdsRoom(String(restaurantId))).fetchSockets();
  let dropped = 0;
  for (const s of sockets) {
    if (s.data?.kdsToken !== token) continue;
    s.disconnect(true);
    dropped += 1;
  }
  return dropped;
}

/**
 * Drop the live socket(s) of one paired print agent, now.
 *
 * Same gap as `disconnectKdsDevice` above, for print agents: `$pull`ing a
 * `printAgents[]` entry only refuses the agent's *next* auth attempt — an
 * already-connected agent keeps its socket, stays in `agentRoom`, and keeps
 * receiving (and printing) every `print:job` broadcast indefinitely. A
 * restaurant that re-pairs or replaces a device without this would end up
 * with the old, revoked agent silently printing every ticket a second time
 * alongside the new one.
 *
 * Scoped to one agentToken, not the room: revoking one agent must not drop
 * every other print agent connected for the same restaurant.
 *
 * @param {string} restaurantId
 * @param {string} agentToken the revoked agent's token
 * @returns {Promise<number>} how many sockets were dropped
 */
export async function disconnectPrintAgent(restaurantId, agentToken) {
  if (!_io || !restaurantId || !agentToken) return 0;
  const sockets = await _io.in(agentRoom(String(restaurantId))).fetchSockets();
  let dropped = 0;
  for (const s of sockets) {
    if (s.data?.agentToken !== agentToken) continue;
    s.disconnect(true);
    dropped += 1;
  }
  return dropped;
}

/** Emit to one rider's room on the /rider namespace. No-op if io isn't registered. */
export function emitToRider(riderId, event, payload) {
  if (!_io || !riderId) return;
  _io.of('/rider').to(`rider:${riderId}`).emit(event, payload);
}

/**
 * Wire the screen rooms for a socket already admitted to this restaurant's live
 * traffic — the shared room for a staff session, `kds:${rid}` for a screen.
 *
 * Screen rooms carry only the aggregator ring countdown, so this grants nothing
 * a caller does not already receive; it narrows who gets beeped. Shared by staff
 * sessions and paired kitchen screens so the two cannot drift apart.
 */
function attachScreenRooms(socket, rid) {
  socket.on('screen:register', ({ screen } = {}) => {
    if (!screen || typeof screen !== 'string') return;
    if (!socket.data.maySeeOrders) return;
    socket.data.screen = screen;
    socket.join(`screen:${rid}:${screen}`);
  });
  socket.on('screen:deregister', () => {
    if (socket.data.screen) {
      socket.leave(`screen:${rid}:${socket.data.screen}`);
      socket.data.screen = null;
    }
  });
}

/**
 * Put a print-agent socket in exactly the per-key rooms its device is assigned.
 *
 * Called twice — once at connect from the persisted assignment, once more after
 * `agent:hello` has reconciled what the device reports against what the owner
 * set. Idempotent, and it LEAVES keys that were taken away, so a device demoted
 * in the dashboard stops receiving that printer's tickets without a reconnect.
 *
 * @param {import('socket.io').Socket} socket
 * @param {string} rid
 * @param {string[]} [keys] the device's printerKeys
 */
function syncAgentKeyRooms(socket, rid, keys) {
  const next = new Set((keys || []).map(String).filter(Boolean));
  const prev = socket.data.printerKeys || new Set();
  for (const k of prev) if (!next.has(k)) socket.leave(agentKeyRoom(rid, k));
  for (const k of next) if (!prev.has(k)) socket.join(agentKeyRoom(rid, k));
  socket.data.printerKeys = next;
}

export function attachOrderSocket(io) {
  registerIo(io);
  // Authenticated restaurant/owner/kitchen connections, a paired kitchen screen
  // (kdsToken), or a WebSocket print agent (agentToken)
  io.on('connection', async (socket) => {
    const token = socket.handshake.auth?.token;
    const kdsToken = socket.handshake.auth?.kdsToken;
    const agentToken = socket.handshake.auth?.agentToken;

    if (token) {
      let payload;
      try {
        payload = verifyToken(token);
      } catch {
        socket.disconnect(true);
        return;
      }
      const restaurantId = payload.restaurantId;
      if (!restaurantId) {
        socket.disconnect(true);
        return;
      }
      const rid = String(restaurantId);
      socket.data.restaurantId = rid;
      socket.data.role = 'staff';
      // Only join the live-order room if this member may see orders (#28).
      // Without this the realtime layer leaks everything the HTTP layer refuses.
      const maySeeOrders = socketCanReceiveOrders(payload);
      socket.data.maySeeOrders = maySeeOrders;
      if (maySeeOrders) {
        socket.join(`restaurant:${rid}`);
        // Staff-only fan-out. Same gate, so no human's subscriptions change —
        // it exists so events that are nobody's business on a kitchen wall
        // (a bill's contents, a payment, a par acceptance) have a room a device
        // is not in. See STAFF_ONLY_ROOM.
        socket.join(staffRoom(rid));
      }

      // Support chat replies: owner and manager only (2026-10-02 spec), never
      // kitchen/cashier — those sessions share staffRoom.
      if (payload.role === 'owner' || payload.role === 'manager') socket.join(supportRoom(rid));

      // Screen rooms carry the aggregator ring broadcasts — same gate.
      attachScreenRooms(socket, rid);

      // Chotu's person-centric spine. The rooms above address a SCREEN; this
      // addresses the PERSON holding the phone. Registration is opt-in from the
      // client, so a staff member who never sends voice:register is unaffected.
      if (payload.id) {
        attachVoiceSession(socket, {
          staffId: String(payload.id),
          restaurantId: rid,
          sessions: voiceSessionStore,
          prefs: { get: ({ restaurantId: r, staffId: st }) => getVoiceOutput(r, st) },
          // F2 (#179): while this person is talking, routine whispers wait. The
          // spine is resolved per event, not here — getSpine() is null until the
          // first tick after boot, and a socket can connect before that.
          speaking: {
            markSpeaking: (sid, ms) => getSpine()?.whisperer.markSpeaking(sid, ms),
            flushDeferred: (sid) => getSpine()?.whisperer.flushDeferred(sid) ?? 0,
          },
        });
      }
      return;
    }

    /**
     * A paired kitchen screen (Android TV). It has no JWT and no user behind it,
     * so it authenticates by device token — the same one allowKdsDevice resolves
     * over HTTP, revocable per screen from the dashboard.
     *
     * It emits nothing but screen registration; every write the board makes goes
     * over HTTP, where the eight-route mount governs it.
     *
     * What it RECEIVES is bounded the same way, by room rather than by rule. A
     * screen is deliberately NOT in `restaurant:${rid}`: that room carries
     * eighteen event families, among them the printed bill, and an exclusion
     * list would be defeated by the next event somebody emits there. It holds
     * `kds:${rid}` instead, which carries exactly the four events the board
     * consumes, mirrored by `emitToBoards`. The other three it needs — the
     * aggregator ring — arrive through the screen room it registers below.
     *
     * Adding a screen to `restaurant:${rid}` would undo all of that in one line.
     */
    if (kdsToken) {
      const restaurant = await Restaurant.findOne({ 'kdsDevices.token': kdsToken }, '_id').lean();
      if (!restaurant) {
        socket.disconnect(true);
        return;
      }
      const rid = String(restaurant._id);
      socket.data.restaurantId = rid;
      socket.data.role = 'kds_device';
      // Stashed so a revoke can find and drop this exact screen's live socket.
      // The handshake is checked once, at connect; without this, revoking a TV
      // that is already connected would not take effect until it reconnected —
      // never, on a powered screen. See disconnectKdsDevice.
      socket.data.kdsToken = kdsToken;
      // A screen exists to show the board — there is no narrower version of it,
      // and no per-module ticks behind a device to consult.
      socket.data.maySeeOrders = true;
      // The device's own room, and the only broadcast room it joins.
      socket.join(kdsRoom(rid));
      attachScreenRooms(socket, rid);
      return;
    }

    if (agentToken) {
      // Look up by either the new printAgents[] array OR the legacy printAgentToken (deprecated, one release).
      // `printAgents` comes along because the persisted key assignment — not what
      // the agent reports on hello — decides which jobs this socket may receive.
      const restaurant = await Restaurant.findOne(
        {
          $or: [
            { 'printAgents.token': agentToken },
            { printAgentToken: agentToken },
          ],
        },
        '_id printAgents'
      ).lean();
      if (!restaurant) {
        socket.disconnect(true);
        return;
      }
      const restaurantId = restaurant._id.toString();
      socket.data.agentToken = agentToken;  // stash for use in agent:hello handler (T10)
      socket.join(`restaurant:${restaurantId}`);
      // Print jobs go here and nowhere else — the payload is the whole bill.
      socket.join(agentRoom(restaurantId));
      socket.data.restaurantId = restaurantId;
      socket.data.role = 'print_agent';

      // Join the per-key rooms straight away rather than waiting for hello: the
      // replay below runs before the agent has said anything, and an agent that
      // reconnects mid-service must not be handed another printer's tickets.
      const agents = restaurant.printAgents || [];
      const mine = agents.find((a) => a.token === agentToken);
      syncAgentKeyRooms(socket, restaurantId, mine?.printerKeys);
      // Keys claimed by ANY paired device. A key in nobody's list has no owner to
      // route to, so it stays a broadcast and the agent-side fallback prints it.
      const claimedKeys = new Set(agents.flatMap((a) => a.printerKeys || []).map(String));

      socket.on('agent:hello', async (payload) => {
        if (socket.data.role !== 'print_agent') return;
        const { agentId, version, printerKeys, lanAddresses, snapshotVersion, snapshotAt,
          bundleVersion, undrainedOps, deadLetteredOps } = payload || {};
        if (!agentId) return;
        const agentToken = socket.data.agentToken;
        // A timestamp must actually parse — an agent-reported value gets no more
        // trust than any other field an agent reports (lanAddresses above is the
        // same story: validate, don't just cap length).
        let parsedSnapshotAt = null;
        if (snapshotAt) {
          const d = new Date(snapshotAt);
          if (!Number.isNaN(d.getTime())) parsedSnapshotAt = d;
        }
        // Op-log holdings (Important #6). Same rule as every other agent-reported
        // field: validate, don't just accept. Anything that is not a sane whole
        // count becomes 0 rather than being stored — a negative or a string here
        // would render as nonsense in Settings, and a stale value left behind
        // because a bad one was refused would send an owner chasing takings that
        // are not there.
        const asCount = (v) => (Number.isInteger(v) && v >= 0 ? Math.min(v, 1_000_000) : 0);
        try {
          // PERF-018: this handler is also the agent's 30 s heartbeat. It used to
          // make up to five Restaurant round trips (seed keys, main update, legacy
          // fallback, re-read keys, re-read hub role); now it is at most two: the
          // key seed below, and ONE findOneAndUpdate that writes the entry and
          // returns everything the rest of the handler needs.
          //
          // Agent-reported keys seed the entry, but never overwrite an owner
          // assignment — every agent build reports ['bill','kot'], so clobbering
          // would collapse KOT routing back to a single printer on reconnect.
          //
          // KNOWN QUIRK, deliberately preserved: this filter tests the WHOLE array,
          // so while ANY printer in the shop is manually assigned, no other agent's
          // reported keys are seeded (they stay as they are, often []). Seeding
          // them per-element would change which device prints bills/KOTs in live
          // shops (an Android agent always reports ['bill','kot'] and the newest
          // socket in a key room wins), so that fix ships separately, after a
          // prod data check — not inside a performance change.
          if (Array.isArray(printerKeys)) {
            await Restaurant.updateOne(
              { _id: restaurant._id, 'printAgents.token': agentToken, 'printAgents.printerKeysManual': { $ne: true } },
              { $set: { 'printAgents.$.printerKeys': printerKeys.map(String).slice(0, 32) } }
            ).catch(() => {});
          }
          const $set = {
            'printAgents.$[me].agentId': String(agentId).slice(0, 200),
            'printAgents.$[me].version': version ? String(version).slice(0, 64) : undefined,
            'printAgents.$[me].lastSeenAt': new Date(),
            // Capped: an agent reporting dozens of interfaces (VPNs, virtual
            // adapters) must not grow the document without bound.
            'printAgents.$[me].lanAddresses': Array.isArray(lanAddresses)
              ? lanAddresses.map(String).filter(isStrictIpv4).slice(0, 8)
              : undefined,
            // Explicit null (not undefined) when the agent reports none — unlike
            // version/lanAddresses, a device that legitimately loses its snapshot
            // (or was never the hub) must have that reflected, not leave a stale
            // version/timestamp from whenever it last held one.
            'printAgents.$[me].snapshotVersion': snapshotVersion ? String(snapshotVersion).slice(0, 64) : null,
            'printAgents.$[me].snapshotAt': parsedSnapshotAt,
            // The dashboard build this machine can SERVE during an outage. Null on
            // the same terms as snapshotVersion: a hub that loses its bundle must
            // stop claiming one. Without this a hub with no dashboard looked
            // identical to a healthy one from the cloud, which is how Jalaram's
            // stayed broken for weeks — connected agent, fresh snapshot, and no
            // page to serve.
            'printAgents.$[me].bundleVersion': bundleVersion ? String(bundleVersion).slice(0, 64) : null,
            'printAgents.$[me].undrainedOps': asCount(undrainedOps),
            'printAgents.$[me].deadLetteredOps': asCount(deadLetteredOps),
          };
          const arrayFilters = [{ 'me.token': agentToken }];
          // The hub-role fields ride along so the reply below needs no second read.
          // (Queried with the update, not reused from connect time, so a revoked
          // role / changed port / flag or plan change reaches the agent within one
          // heartbeat.)
          let roleDoc = await Restaurant.findOneAndUpdate(
            { _id: restaurant._id, 'printAgents.token': agentToken },
            { $set },
            {
              arrayFilters,
              new: true,
              projection: { 'printAgents.token': 1, 'printAgents.printerKeys': 1, 'flags.offlineHub': 1, hub: 1, plan: 1 },
              lean: true,
            }
          );
          if (roleDoc) {
            // Re-sync the key rooms from what was actually persisted — an owner
            // assignment (printerKeysManual) outranks what the agent just reported.
            const persisted = (roleDoc.printAgents || []).find((a) => a.token === agentToken);
            syncAgentKeyRooms(socket, restaurantId, persisted?.printerKeys);
          } else {
            // No printAgents[] entry: an agent paired via the deprecated single
            // printAgentToken field. Rare; keep its original shape.
            await Restaurant.updateOne(
              { _id: restaurant._id },
              {
                $set: {
                  'printAgentStatus.agentId': String(agentId).slice(0, 200),
                  'printAgentStatus.version': version ? String(version).slice(0, 64) : undefined,
                  'printAgentStatus.printerKeys': Array.isArray(printerKeys)
                    ? printerKeys.map(String).slice(0, 32)
                    : undefined,
                  'printAgentStatus.lastSeenAt': new Date(),
                },
              }
            );
            syncAgentKeyRooms(socket, restaurantId, undefined);
            roleDoc = await Restaurant.findOne(
              { _id: restaurant._id },
              { 'flags.offlineHub': 1, hub: 1, plan: 1 }
            ).lean();
          }

          /**
           * Tell this agent whether IT is the shop's offline hub, and on what port.
           *
           * Nothing else ever tells the agent — setHub only writes Restaurant.hub in
           * the cloud, and the only prior reader of that field served the CLIENT
           * (getHub/pickHubUrl), never the agent. Without this, an owner could
           * designate a hub and nothing would ever listen on it.
           *
           * Emitted on EVERY hello — including the 30s heartbeat re-send in
           * agent.js — so a revoked role, a changed port, or the flag going off
           * all reach the agent within one heartbeat, not just on reconnect. The
           * agent side (print-agent-desktop/src/agent.js) applies this through
           * hub/lifecycle.js's startHub()/stopHub(), which are already idempotent and
           * generation-guarded, so re-asserting the same role on every heartbeat is
           * safe by construction — see hubLifecycle.test.js.
           *
           * The `offlineMode` plan feature (Growth+) is the outer gate on GET/PUT
           * /me/hub (see restaurant.routes.js) — but this socket push is what
           * actually starts a hub process on the counter PC, so it must be gated the
           * same way, not just at the HTTP routes. A restaurant that loses the
           * offlineMode feature (plan downgrade, expiry) while `flags.offlineHub`
           * stays set on the doc must not keep getting `enabled: true` here. Mirrors
           * requirePlanFeature's own check (planFeatures.js) rather than re-deriving
           * the plan table inline.
           */
          const isDesignatedHub = roleDoc?.hub?.agentId != null
            && String(roleDoc.hub.agentId) === String(agentId);
          const hubEnabled = !!roleDoc?.flags?.offlineHub
            && isDesignatedHub
            && hasPlanFeature(roleDoc, 'offlineMode');
          socket.emit('hub:role', {
            enabled: hubEnabled,
            port: roleDoc?.hub?.port || 7180,
          });

          console.log(`[print] Agent ${agentId} hello (v${version}, keys=${(printerKeys || []).join(',')}) for restaurant ${restaurantId}`);
        } catch (e) {
          console.error('[print] agent:hello handler error:', e.message);
        }
      });

      socket.on('print:ack', async (payload) => {
        if (socket.data.role !== 'print_agent') return;
        const rid = socket.data.restaurantId;
        const { jobId, status, error: errMsg, agentId } = payload || {};
        if (!jobId || !rid) return;
        try {
          if (status === 'ok') {
            const acked = await PrintJob.findOneAndUpdate(
              { _id: jobId, restaurantId: restaurant._id, status: 'pending' },
              {
                $set: {
                  status: 'printed',
                  printedAt: new Date(),
                  'agentAcked.agentId': agentId || null,
                  'agentAcked.status': 'printed',
                  'agentAcked.ackedAt': new Date(),
                },
                $inc: { attempts: 1 },
              }
            );
            console.log(`[print] WebSocket agent acknowledged job ${jobId}`);
            // Failed-print alerts: only when THIS ack moved the job pending→printed
            // (a null here is a duplicate/late ack). Not awaited, never throws.
            if (acked) notifyPrintOk(io, rid, acked);
          } else {
            const fr = errMsg ? String(errMsg).slice(0, 200) : 'print error';
            const acked = await PrintJob.findOneAndUpdate(
              { _id: jobId, restaurantId: restaurant._id, status: 'pending' },
              {
                $set: {
                  status: 'failed',
                  printedAt: new Date(),
                  failReason: fr,
                  'agentAcked.agentId': agentId || null,
                  'agentAcked.status': 'failed',
                  'agentAcked.ackedAt': new Date(),
                  'agentAcked.errorMessage': fr,
                },
                $inc: { attempts: 1 },
              }
            );
            console.error(`[print] WebSocket agent failed job ${jobId}: ${fr}`);
            // Failed-print alerts: only when THIS ack moved the job pending→failed.
            // Not awaited, never throws — see services/printAlerts.service.js.
            if (acked) notifyPrintFailed(io, rid, acked, { error: fr, reason: 'failed' });
          }
        } catch (e) {
          console.error('[print] print:ack handler error:', e.message);
        }
      });

      try {
        const since = new Date(Date.now() - 30 * 60 * 1000);
        const pendingJobs = await PrintJob.find({
          restaurantId: restaurant._id,
          status: 'pending',
          createdAt: { $gte: since },
        })
          .sort({ createdAt: 1 })
          .lean();
        // Replay only what this device can print. An agent with no keys on record
        // (legacy pairing, or one that has never said hello) still gets the lot —
        // that is the pre-key behaviour and the only thing that keeps those
        // outlets printing. An orphan key nobody claims also goes out, so a
        // mis-mapped station falls back rather than sitting in the queue for an
        // hour and expiring unprinted.
        const ownKeys = socket.data.printerKeys;
        const mayPrint = (key) => !ownKeys?.size || ownKeys.has(key) || !claimedKeys.has(key);

        let replayed = 0;
        for (const job of pendingJobs) {
          const key = job.printerKey || 'bill';
          if (!mayPrint(key)) continue;
          socket.emit('print:job', {
            jobId: job._id.toString(),
            printerKey: key,
            payload: job.payload,
            label: job.label,
            type: job.type,
          });
          replayed += 1;
        }
        if (replayed > 0) {
          console.log(`[print] Replayed ${replayed}/${pendingJobs.length} pending job(s) to WebSocket print agent`);
        }
      } catch (e) {
        console.error('[print] Replay error:', e.message);
      }
      return;
    }

    socket.disconnect(true);
  });

  // Rider namespace: authenticated from the httpOnly rider cookie (the Fleet app
  // has no token in JS). One room per rider so a run only reaches its own rider.
  const riderNs = io.of('/rider');
  riderNs.on('connection', (socket) => {
    const token = parseRiderCookie(socket.handshake.headers?.cookie);
    if (!token) { socket.disconnect(true); return; }
    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      socket.disconnect(true);
      return;
    }
    const riderId = payload?.riderId ?? payload?.id;
    if (payload?.role !== 'rider' || !riderId) { socket.disconnect(true); return; }
    socket.join(`rider:${riderId}`);
  });

  // Customer namespace: no auth; join by orderId or table for status/session updates
  const customerNs = io.of('/customer');
  customerNs.on('connection', (socket) => {
    socket.on('join_order', (payload) => {
      const orderId = payload?.orderId;
      if (orderId && typeof orderId === 'string') {
        socket.join(`order:${orderId}`);
      }
    });
    socket.on('join_table', (payload) => {
      const restaurantId = payload?.restaurantId?.toString?.() ?? payload?.restaurantId;
      const tableId = payload?.tableId?.toString?.() ?? payload?.tableId;
      if (restaurantId && tableId) {
        socket.join(`table:${restaurantId}:${tableId}`);
      }
    });
    socket.on('join_group', (payload) => {
      const groupId = payload?.groupId?.toString?.() ?? payload?.groupId;
      if (groupId && typeof groupId === 'string') {
        socket.join(`group:${groupId}`);
      }
    });
    socket.on('join', (room) => {
      if (room && typeof room === 'string' && room.startsWith('session:')) {
        socket.join(room);
      }
    });
    socket.on('join_waitlist', (payload) => {
      const restaurantId = payload?.restaurantId?.toString?.() ?? payload?.restaurantId;
      if (restaurantId && typeof restaurantId === 'string') {
        socket.join(`waitlist:${restaurantId}`);
      }
    });
    socket.on('join_menu', (payload) => {
      const restaurantId = payload?.restaurantId?.toString?.() ?? payload?.restaurantId;
      if (restaurantId && typeof restaurantId === 'string') {
        socket.join(`menu:${restaurantId}`);
      }
    });
    socket.on('join_waitlist_entry', async (payload) => {
      const entryId = payload?.entryId?.toString?.() ?? payload?.entryId;
      const viewToken = payload?.viewToken;
      if (!entryId || !viewToken) return;
      const entry = await WaitlistEntry.findOne({ _id: entryId }).select('viewToken').lean();
      if (entry && entry.viewToken === viewToken) {
        socket.join(`waitlist-entry:${entryId}`);
      }
    });
  });
}

/**
 * Emit `order:new` to the kitchen/staff room for a restaurant.
 * Guard: imported orders (dataOrigin.kind !== 'native') are silently skipped —
 * they must not trigger kitchen alerts or print jobs on historical data import.
 *
 * @param {import('socket.io').Server} io
 * @param {string} restaurantId
 * @param {object} order  plain object (call .toObject() before passing)
 */
export function emitOrderNew(io, restaurantId, order) {
  if (order?.dataOrigin?.kind && order.dataOrigin.kind !== 'native') return;
  if (!io || !restaurantId) return;
  // Chotu's kitchen question is opened inside emitToBoards, for every punch path.
  emitToBoards(io, restaurantId, 'order:new', order);
}

/** Emit waitlist update to restaurant room and optionally to a specific entry room. */
export function emitWaitlistUpdate(io, restaurantId, payload) {
  if (!io) return;
  io.to(`waitlist:${restaurantId}`).emit('waitlist:updated', payload);
}

/** Emit status for a single waitlist entry (for customer watching that entry). */
export function emitWaitlistEntryStatus(io, entryId, payload) {
  if (!io) return;
  io.of('/customer').to(`waitlist-entry:${entryId}`).emit('waitlist:status', payload);
}
