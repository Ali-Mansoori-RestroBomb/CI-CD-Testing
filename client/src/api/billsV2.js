import axios from './axiosInstance.js';
import { compressImage } from '../utils/compressImage.js';

/** Supplier bills on inventory v2 (spec 2026-10-05 §6.2). */
const base = (rid) => `/restaurants/${rid}/inventory/v2/bills`;

// Prod nginx refuses bodies over ~1 MB (see utils/compressImage.js). Photos are
// shrunk first; a PDF cannot be, so the sheet refuses one this big up front.
export const MAX_BILL_UPLOAD_BYTES = 1_000_000;

export const billsConfig = (rid) => axios.get(`${base(rid)}/config`);
export const listBills = (rid, params = {}) => axios.get(base(rid), { params });
export const getBill = (rid, id) => axios.get(`${base(rid)}/${id}`);
export const createBill = (rid, body) => axios.post(base(rid), body);
export const updateBill = (rid, id, body) => axios.patch(`${base(rid)}/${id}`, body);
export const postBill = (rid, id) => axios.post(`${base(rid)}/${id}/post`);
export const voidBill = (rid, id, reason) => axios.post(`${base(rid)}/${id}/void`, { reason });
export const removeBillFile = (rid, id, index) => axios.delete(`${base(rid)}/${id}/files/${index}`);
export const extractBill = (rid, id) => axios.post(`${base(rid)}/${id}/extract`);

/**
 * Bill text needs more pixels than a receipt, so start at 2000 px / JPEG 0.85
 * and step down only as far as needed to get under the upload limit. Returns
 * the first result that fits, else the smallest attempt.
 */
export const BILL_SHRINK_STEPS = [
  { maxSide: 2000, quality: 0.85 },
  { maxSide: 2000, quality: 0.75 },
  { maxSide: 1600, quality: 0.75 },
  { maxSide: 1400, quality: 0.7 },
];

export async function shrinkBillFile(original) {
  let last = original;
  for (const step of BILL_SHRINK_STEPS) {
    last = await compressImage(original, step);
    if (!last || last.size <= MAX_BILL_UPLOAD_BYTES) return last;
  }
  return last;
}

export async function uploadBillFile(rid, id, file) {
  const fd = new FormData();
  fd.append('file', file);
  // Explicit multipart header: the instance's JSON default would serialise the FormData away.
  return axios.post(`${base(rid)}/${id}/files`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
}
