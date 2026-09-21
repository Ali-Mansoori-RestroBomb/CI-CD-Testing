import axiosInstance from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/hr/payroll`;

export const getRules = (rid) => axiosInstance.get(`${base(rid)}/rules`).then((r) => r.data);
export const saveRules = (rid, rules) => axiosInstance.put(`${base(rid)}/rules`, { rules }).then((r) => r.data);

export const listRuns = (rid) => axiosInstance.get(base(rid)).then((r) => r.data);
export const computeRun = (rid, year, month) =>
  axiosInstance.post(`${base(rid)}/${year}/${month}/compute`).then((r) => r.data);
export const getRun = (rid, runId) => axiosInstance.get(`${base(rid)}/${runId}`).then((r) => r.data);
export const deleteRun = (rid, runId) => axiosInstance.delete(`${base(rid)}/${runId}`).then((r) => r.data);
export const approveRun = (rid, runId) => axiosInstance.post(`${base(rid)}/${runId}/approve`).then((r) => r.data);
export const payRun = (rid, runId, paymentMode) =>
  axiosInstance.post(`${base(rid)}/${runId}/pay`, { paymentMode }).then((r) => r.data);

/**
 * Both downloads go through axios and an object URL rather than a bare
 * `<a href>`: the link would carry no Authorization header, and these endpoints
 * are owner-only. Same shape as `api/reports.js`'s CSV and PDF downloads.
 */
async function download(url, filename) {
  const response = await axiosInstance.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(response.data);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export const downloadPayslip = (rid, runId, staffId, filename = 'payslip.pdf') =>
  download(`${base(rid)}/${runId}/payslip/${staffId}`, filename);

export const downloadPayoutSheet = (rid, runId, filename = 'payout.csv') =>
  download(`${base(rid)}/${runId}/payout-sheet`, filename);
