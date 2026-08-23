import axiosInstance from './axiosInstance.js';

/** Parties still waiting, each carrying `position` and `estimatedWaitMinutes`. */
export const getWaitlist = (rid) =>
  axiosInstance.get(`/restaurants/${rid}/waitlist`).then((r) => r.data);

export const addWaitlistParty = (rid, body) =>
  axiosInstance.post(`/restaurants/${rid}/waitlist`, body).then((r) => r.data);

/** `status` is 'seated' | 'cancelled'; seating also takes a `tableId`. */
export const updateWaitlistEntry = (rid, entryId, body) =>
  axiosInstance.patch(`/restaurants/${rid}/waitlist/${entryId}`, body).then((r) => r.data);

/** Seat-now / overdue hints. Shared with Table map, which reads the same endpoint. */
export const getSeatingSuggestions = (rid) =>
  axiosInstance.get(`/restaurants/${rid}/seating-suggestions`).then((r) => r.data);

export const getSpots = (rid) =>
  axiosInstance.get(`/restaurants/${rid}/tables`).then((r) => r.data);
