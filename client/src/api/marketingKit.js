import axios from './axiosInstance.js';

export function getMarketingStats(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/stats`).then((r) => r.data);
}

export function getMarketingReviews(restaurantId, page = 1) {
  return axios.get(`/restaurants/${restaurantId}/marketing/reviews`, { params: { page } }).then((r) => r.data);
}

export function draftReviewReply(restaurantId, payload) {
  return axios.post(`/restaurants/${restaurantId}/marketing/reviews/reply-draft`, payload).then((r) => r.data);
}

export function lookupVoucher(restaurantId, code) {
  return axios.get(`/restaurants/${restaurantId}/marketing/vouchers/${encodeURIComponent(code)}`).then((r) => r.data);
}

export function redeemVoucher(restaurantId, code) {
  return axios.post(`/restaurants/${restaurantId}/marketing/vouchers/${encodeURIComponent(code)}/redeem`).then((r) => r.data);
}

export function patchMarketingSettings(restaurantId, payload) {
  return axios.patch(`/restaurants/${restaurantId}/marketing/settings`, payload).then((r) => r.data);
}

export function saveTodaySpecial(restaurantId, text) {
  return axios.put(`/restaurants/${restaurantId}/marketing/special`, { text }).then((r) => r.data);
}

/* ---- Google Business Profile connection ---- */
export function getGoogleBusinessStatus(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/google/status`).then((r) => r.data);
}
export function startGoogleBusinessConnect(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/google/connect`).then((r) => r.data);
}
export function getGoogleBusinessLocations(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/google/locations`).then((r) => r.data);
}
export function linkGoogleBusinessLocation(restaurantId, payload) {
  return axios.post(`/restaurants/${restaurantId}/marketing/google/link-location`, payload).then((r) => r.data);
}
export function disconnectGoogleBusiness(restaurantId) {
  return axios.post(`/restaurants/${restaurantId}/marketing/google/disconnect`).then((r) => r.data);
}

export function refreshGoogleData(restaurantId) {
  return axios.post(`/restaurants/${restaurantId}/marketing/google/refresh`).then((r) => r.data);
}

export function requestUpgrade(restaurantId, payload) {
  return axios.post(`/restaurants/${restaurantId}/marketing/upgrade-request`, payload).then((r) => r.data);
}

export function getBroadcasts(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/broadcasts`).then((r) => r.data);
}

export function draftBroadcast(restaurantId, payload) {
  return axios.post(`/restaurants/${restaurantId}/marketing/broadcasts/draft`, payload).then((r) => r.data);
}

export function sendBroadcast(restaurantId, payload) {
  return axios.post(`/restaurants/${restaurantId}/marketing/broadcasts`, payload).then((r) => r.data);
}

export function getTodaysMove(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/today`).then((r) => r.data);
}

export function getCompetitorRadar(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/competitors`).then((r) => r.data);
}

export function getContentPlan(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/social`).then((r) => r.data);
}

export function generateContentPlan(restaurantId) {
  return axios.post(`/restaurants/${restaurantId}/marketing/social/generate`).then((r) => r.data);
}

export function markPostDone(restaurantId, index, posted) {
  return axios.patch(`/restaurants/${restaurantId}/marketing/social/posts/${index}`, { posted }).then((r) => r.data);
}

export function createEvent(restaurantId, payload) {
  return axios.post(`/restaurants/${restaurantId}/marketing/events`, payload).then((r) => r.data);
}

export function getEvents(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/events`).then((r) => r.data);
}

export function announceEvent(restaurantId, eventId) {
  return axios.post(`/restaurants/${restaurantId}/marketing/events/${eventId}/announce`).then((r) => r.data);
}

export function getCateringLeads(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/catering-leads`).then((r) => r.data);
}

export function updateCateringLead(restaurantId, leadId, status) {
  return axios.patch(`/restaurants/${restaurantId}/marketing/catering-leads/${leadId}`, { status }).then((r) => r.data);
}

export function getAttribution(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/marketing/attribution`).then((r) => r.data);
}
