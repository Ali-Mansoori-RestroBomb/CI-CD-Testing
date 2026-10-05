import axios from './axiosInstance.js';
import { compressImage } from '../utils/compressImage.js';

export function listExpenses(restaurantId, params = {}) {
  return axios.get(`/restaurants/${restaurantId}/expenses`, { params });
}
export function getExpense(restaurantId, id) {
  return axios.get(`/restaurants/${restaurantId}/expenses/${id}`);
}
export function expensesSummary(restaurantId, params = {}) {
  return axios.get(`/restaurants/${restaurantId}/expenses/summary`, { params });
}
export function createExpense(restaurantId, body) {
  return axios.post(`/restaurants/${restaurantId}/expenses`, body);
}
export function voidExpense(restaurantId, id, reason) {
  return axios.post(`/restaurants/${restaurantId}/expenses/${id}/void`, { reason });
}
export function editExpense(restaurantId, id, body) {
  return axios.patch(`/restaurants/${restaurantId}/expenses/${id}`, body);
}
export function listExpenseCategories(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/expenses/categories`);
}
export function createExpenseCategory(restaurantId, body) {
  return axios.post(`/restaurants/${restaurantId}/expenses/categories`, body);
}
export function archiveExpenseCategory(restaurantId, id) {
  return axios.post(`/restaurants/${restaurantId}/expenses/categories/${id}/archive`);
}
export async function uploadReceipt(restaurantId, original) {
  // Same 1 MB nginx limit as Ops photos — shrink a camera receipt first.
  const file = await compressImage(original);
  const fd = new FormData();
  fd.append('file', file);
  return axios.post(`/restaurants/${restaurantId}/expenses/receipt`, fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
}
export function listPending(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/expenses/pending`);
}
export function approveExpense(restaurantId, id, note) {
  return axios.post(`/restaurants/${restaurantId}/expenses/${id}/approve`, { note });
}
export function rejectExpense(restaurantId, id, note) {
  return axios.post(`/restaurants/${restaurantId}/expenses/${id}/reject`, { note });
}
export function getExpenseSettings(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/expenses/settings`);
}
export function updateExpenseSettings(restaurantId, body) {
  return axios.put(`/restaurants/${restaurantId}/expenses/settings`, body);
}
