import axios from './axiosInstance.js';
import { uploadReceipt } from './expenses.js';

const base = (rid) => `/restaurants/${rid}/bills`;
const data = (r) => r.data;

export const listBills = (rid, params = {}) => axios.get(base(rid), { params }).then(data);
export const billsAttention = (rid) => axios.get(`${base(rid)}/attention`).then(data);
export const createBillTemplate = (rid, body) => axios.post(`${base(rid)}/templates`, body).then(data);
export const updateBillTemplate = (rid, id, body) => axios.patch(`${base(rid)}/templates/${id}`, body).then(data);
export const archiveBillTemplate = (rid, id) => axios.post(`${base(rid)}/templates/${id}/archive`).then(data);
export const editOccurrence = (rid, id, body) => axios.patch(`${base(rid)}/occurrences/${id}`, body).then(data);
export const payOccurrence = (rid, id, body) => axios.post(`${base(rid)}/occurrences/${id}/pay`, body).then(data);
export const unpayOccurrence = (rid, id) => axios.post(`${base(rid)}/occurrences/${id}/unpay`).then(data);
export const skipOccurrence = (rid, id) => axios.post(`${base(rid)}/occurrences/${id}/skip`).then(data);

/** The occurrence-level calls bound to one outlet — the shape OccurrenceSheet's `api` prop expects. */
export function billsApiFor(rid) {
  return {
    editOccurrence: (id, body) => editOccurrence(rid, id, body),
    payOccurrence: (id, body) => payOccurrence(rid, id, body),
    unpayOccurrence: (id) => unpayOccurrence(rid, id),
    skipOccurrence: (id) => skipOccurrence(rid, id),
    uploadReceipt: (file) => uploadReceipt(rid, file).then(data),
  };
}
