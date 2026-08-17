import { api } from './api.js';

export function getMarketingConfig(restaurantId) {
  return api.get(`/public/restaurants/${restaurantId}/marketing/config`).then((r) => r.data);
}

export function recordScan(restaurantId, payload) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/scan`, payload).then((r) => r.data);
}

export function generateReview(restaurantId, payload) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/review/generate`, payload).then((r) => r.data);
}

export function submitReview(restaurantId, reviewId, payload) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/review/${reviewId}/submit`, payload).then((r) => r.data);
}

export function claimFollowReward(restaurantId, payload) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/follow/claim`, payload).then((r) => r.data);
}

export function getVouchers(restaurantId, phone) {
  return api
    .get(`/public/restaurants/${restaurantId}/marketing/vouchers`, { params: { phone } })
    .then((r) => r.data);
}

export function shayariReview(restaurantId, reviewId) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/review/${reviewId}/shayari`).then((r) => r.data);
}
