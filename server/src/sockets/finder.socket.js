// Finder group Socket.IO layer (B3 Group Decision).
//
// Node owns all real-time for the Finder feature — the brain stays HTTP-only.
// A dedicated `/finder` namespace hosts per-group rooms (`group:<shortCode>`):
//   - group:join  → join the room
//   - group:send  → sanitize + persist to the shared `finder_groups` Mongo
//                   collection, then broadcast `group:message` to the room
//   - group:touch → relay `group:updated` to the room so HTTP state changes
//                   (members joining, decision finalised, etc.) feel live

/** Trim, reject non-strings/empties, cap at 500 chars. Returns null when unusable. */
export function _sanitizeMessage(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (!t) return null;
  return t.slice(0, 500);
}

/**
 * Attach the Finder group namespace.
 * @param io  Socket.IO server.
 * @param groupColl  () => Mongo collection for `finder_groups` (shared DB).
 *                   Deferred factory so the connection is resolved at call time.
 * @returns { _onSend } — the send handler, exposed for unit testing.
 */
export function attachFinderSocket(io, { groupColl }) {
  // Rooms are per-namespace in Socket.IO: a socket that joined a room on
  // `/finder` is ONLY reachable via `nsp.to(room)`, not `io.to(room)`. Capture
  // the namespace and broadcast on it so messages actually reach members.
  const nsp = io.of('/finder');

  async function _onSend({ shortCode, deviceId, username, text }) {
    const clean = _sanitizeMessage(text);
    if (!clean || !shortCode || !deviceId) return;
    const coll = groupColl();
    const g = await coll.findOne({ shortCode });
    if (!g) return;
    // Only members of the group may post.
    const isMember = (g.members || []).some((m) => m.deviceId === deviceId);
    if (!isMember) return;
    const msg = { deviceId, username: username || 'Guest', text: clean, ts: new Date() };
    const messages = [...(g.messages || []), msg].slice(-100);
    await coll.updateOne({ shortCode }, { $set: { messages } });
    nsp.to(`group:${shortCode}`).emit('group:message', {
      username: msg.username,
      text: clean,
      ts: msg.ts,
    });
  }

  nsp.on('connection', (socket) => {
    socket.on('group:join', ({ shortCode } = {}) => {
      if (shortCode) socket.join(`group:${shortCode}`);
    });
    socket.on('group:send', (payload) => {
      _onSend(payload || {}).catch(() => {});
    });
    socket.on('group:touch', ({ shortCode } = {}) => {
      if (shortCode) nsp.to(`group:${shortCode}`).emit('group:updated', { shortCode });
    });
  });

  return { _onSend };
}
