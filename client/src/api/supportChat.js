import axios from './axiosInstance.js';

// Support chat. Server: controllers/supportChat.{owner,admin}.controller.js.
const owner = (rid) => `/restaurants/${rid}/support/chat`;
// Explicit multipart type: axiosInstance carries a JSON default and axios re-serialises FormData under it (see api/hub.js).
const multipart = { headers: { 'Content-Type': 'multipart/form-data' } };

/** crypto.randomUUID is undefined on the offline hub's LAN origin (not a secure context). */
export const newClientMsgId = () => {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
};

const fileForm = (file) => { const f = new FormData(); f.append('file', file); return f; };

export const getOwnerChat = (rid) => axios.get(owner(rid)).then((r) => r.data);
export const sendOwnerMessage = (rid, payload) => axios.post(`${owner(rid)}/messages`, payload).then((r) => r.data);
export const getOwnerOlder = (rid, before) => axios.get(`${owner(rid)}/messages`, { params: { before } }).then((r) => r.data);
export const markOwnerRead = (rid) => axios.post(`${owner(rid)}/read`);
export const uploadOwnerAttachment = (rid, file) => axios.post(`${owner(rid)}/attachments`, fileForm(file), multipart).then((r) => r.data);
// Chat route, not the legacy /support/tickets one: that carries requireActivePlan, and a
// suspended or expired store may still rate its conversation.
export const submitOwnerSatisfaction = (rid, ticketId, rating, comment) =>
  axios.post(`${owner(rid)}/satisfaction`, { ticketId, rating, ...(comment ? { comment } : {}) }).then((r) => r.data);

const admin = '/superadmin/support-chat';
export const getPool = () => axios.get(`${admin}/pool`).then((r) => r.data);
export const getMine = () => axios.get(`${admin}/mine`).then((r) => r.data);
export const claimTicket = (id) => axios.post(`${admin}/${id}/claim`).then((r) => r.data);
export const releaseTicket = (id) => axios.post(`${admin}/${id}/release`).then((r) => r.data);
export const resolveTicket = (id) => axios.post(`${admin}/${id}/resolve`).then((r) => r.data);
export const reassignTicket = (id, adminId) => axios.post(`${admin}/${id}/reassign`, { adminId }).then((r) => r.data);
export const getThread = (id, before) => axios.get(`${admin}/${id}/messages`, { params: before ? { before } : {} }).then((r) => r.data);
export const sendAdminMessage = (id, payload) => axios.post(`${admin}/${id}/messages`, payload).then((r) => r.data);
export const markAdminRead = (id) => axios.post(`${admin}/${id}/read`);
export const revealContact = (id) => axios.get(`${admin}/${id}/contact`).then((r) => r.data);
export const patchTicket = (id, patch) => axios.patch(`${admin}/${id}`, patch).then((r) => r.data);
export const addNote = (id, body) => axios.post(`${admin}/${id}/notes`, { body }).then((r) => r.data);
export const uploadAdminAttachment = (id, file) => axios.post(`${admin}/${id}/attachments`, fileForm(file), multipart).then((r) => r.data);
