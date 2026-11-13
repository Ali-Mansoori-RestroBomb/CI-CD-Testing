// client/src/api/chotu.js
// Chotu ki notebook (B7.1, #214). Every call is gated server-side by
// flags.chotuNotes + the chotuFull plan feature; a store without them 404s, which
// is why the page checks the tier before it renders anything.
import axios from './axiosInstance.js';

const base = (restaurantId) => `/restaurants/${restaurantId}/chotu`;

/** 'off' | 'light' | 'full' — what this store and person are entitled to. */
export const fetchTier = (restaurantId) =>
  axios.get(`${base(restaurantId)}/tier`).then((r) => r.data);

/** The notebook's one payload: today's score, what needs attention, today's notes, goals. */
export const fetchToday = (restaurantId) =>
  axios.get(`${base(restaurantId)}/today`).then((r) => r.data);

/**
 * The KYA HUA stream. `before` is the cursor the previous page returned, so a
 * filter change starts a fresh stream rather than paging into the old one.
 */
export const fetchNotes = (restaurantId, { status, topic, before, limit } = {}) =>
  axios.get(`${base(restaurantId)}/notes`, { params: { status, topic, before, limit } }).then((r) => r.data);

/** The mood calendar's window. No dates = the last five weeks. */
export const fetchDays = (restaurantId, { from, to } = {}) =>
  axios.get(`${base(restaurantId)}/days`, { params: { from, to } }).then((r) => r.data);

/**
 * B8.1 (#217) — one screen's strip and its marks, in one call.
 * `{ screen, note|null, more, marks[] }`. `note: null` means show nothing.
 */
export const fetchStrip = (restaurantId, screen) =>
  axios.get(`${base(restaurantId)}/strip`, { params: { screen } }).then((r) => r.data);

export const markNoteRead = (restaurantId, id) =>
  axios.post(`${base(restaurantId)}/notes/${id}/read`).then((r) => r.data);

export const markNoteDone = (restaurantId, id) =>
  axios.post(`${base(restaurantId)}/notes/${id}/done`).then((r) => r.data);

export const snoozeNote = (restaurantId, id, minutes) =>
  axios.post(`${base(restaurantId)}/notes/${id}/snooze`, { minutes }).then((r) => r.data);
