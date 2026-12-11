// Shared by the owner pop-up and the admin desk.
/**
 * Idempotent merge. A server message replaces its optimistic copy (matched by
 * clientMsgId, which the sender's own POST response and socket echo both carry),
 * is dropped if its _id is already present, and otherwise appends.
 */
export function mergeMessage(list, msg) {
  if (!msg) return list;
  if (msg._id && list.some((m) => m._id === msg._id)) return list;
  if (msg.clientMsgId) {
    const i = list.findIndex((m) => m.clientMsgId === msg.clientMsgId);
    if (i !== -1) { const next = list.slice(); next[i] = msg; return next; }
  }
  return [...list, msg];
}
