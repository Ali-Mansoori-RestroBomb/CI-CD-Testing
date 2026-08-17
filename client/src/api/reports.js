import axios from './axiosInstance.js';

// ── Sales reports (summary/trend/hourly/items/category/payments/channels) ──
export async function fetchSalesReport(restaurantId, type, params) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/sales/${type}`, { params: { ...params, format: 'json' } });
  return data;
}

export async function downloadSalesReportCsv(restaurantId, type, params, filenameHint) {
  const response = await axios.get(`/restaurants/${restaurantId}/reports/sales/${type}`, { params: { ...params, format: 'csv' }, responseType: 'blob' });
  const url = URL.createObjectURL(response.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sales-${type}-${filenameHint || 'report'}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchGstReport(restaurantId, from, to) {
  const { data } = await axios.get(
    `/restaurants/${restaurantId}/reports/gst`,
    { params: { from, to, format: 'json' } }
  );
  return data;
}

// Bare <a href="..."> won't carry the Bearer auth header from the auth store,
// so we fetch the binary as a blob (with axios's auth interceptor) and trigger
// the download via an object URL + synthetic <a> click.
export async function downloadGstReport(restaurantId, from, to, format) {
  const response = await axios.get(
    `/restaurants/${restaurantId}/reports/gst`,
    { params: { from, to, format }, responseType: 'blob' }
  );
  const blob = response.data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `gst-report-${from}-to-${to}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchPnlReport(restaurantId, from, to, compare = false) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/pnl`, { params: { from, to, compare, format: 'json' } });
  return data;
}

export async function downloadPnlReport(restaurantId, from, to, format) {
  const response = await axios.get(`/restaurants/${restaurantId}/reports/pnl`, { params: { from, to, format }, responseType: 'blob' });
  const url = URL.createObjectURL(response.data);
  const a = document.createElement('a');
  a.href = url; a.download = `pnl-${from}-to-${to}.${format}`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

export async function listPnlAdjustments(restaurantId, from, to) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/pnl/adjustments`, { params: { from, to } });
  return data.adjustments;
}

export async function createPnlAdjustment(restaurantId, body) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/reports/pnl/adjustments`, body);
  return data.adjustment;
}

export async function deletePnlAdjustment(restaurantId, id) {
  await axios.delete(`/restaurants/${restaurantId}/reports/pnl/adjustments/${id}`);
}

// ── Master Register (monthly drawer audit ledger) ──
export async function fetchMasterRegister(restaurantId, month) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/master`, { params: { month } });
  return data;
}

// ── Give-aways & Offers reports ──
export async function fetchGiveawayReport(restaurantId, params) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/giveaways`, { params });
  return data;
}

export async function fetchOfferReport(restaurantId, params) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/offers`, { params });
  return data;
}

// Running two-pool cash position (cash-in-hand + cash-in-bank, cumulative + today) + fixed float.
export async function fetchCashPosition(restaurantId) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/cash-position`);
  return data;
}
