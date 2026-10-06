import axios from './axiosInstance.js';

/** v2 suppliers, item memory and GST defaults (spec 2026-10-05 §6.1). */
const base = (rid) => `/restaurants/${rid}/inventory/v2`;

export const listSuppliersV2 = (rid) => axios.get(`${base(rid)}/suppliers`);
export const createSupplierV2 = (rid, body) => axios.post(`${base(rid)}/suppliers`, body);
export const updateSupplierV2 = (rid, id, body) => axios.patch(`${base(rid)}/suppliers/${id}`, body);
export const deleteSupplierV2 = (rid, id) => axios.delete(`${base(rid)}/suppliers/${id}`);
export const listSupplierItems = (rid, id) => axios.get(`${base(rid)}/suppliers/${id}/items`);
export const prefillLine = (rid, { supplierId, ingredientId }) =>
  axios.get(`${base(rid)}/prefill`, { params: { supplierId, ingredientId } });
export const gstSuggest = (rid, { name, category }) =>
  axios.get(`${base(rid)}/gst/suggest`, { params: { name, category } });
export const gstRates = (rid) => axios.get(`${base(rid)}/gst/rates`);

/** Supplier ledger and payments (spec §15.3) — behind flags.supplierBillsV2. */
export const suppliersSummary = (rid, params = {}) => axios.get(`${base(rid)}/suppliers/summary`, { params });
export const supplierLedger = (rid, id, params = {}) => axios.get(`${base(rid)}/suppliers/${id}/ledger`, { params });
export const supplierLedgerCsv = (rid, id, params = {}) =>
  axios.get(`${base(rid)}/suppliers/${id}/ledger`, { params: { ...params, format: 'csv' }, responseType: 'blob' });
export const recordSupplierPayment = (rid, id, body) => axios.post(`${base(rid)}/suppliers/${id}/payments`, body);
