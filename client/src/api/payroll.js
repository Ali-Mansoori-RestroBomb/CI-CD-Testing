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
 *
 * `responseType: 'blob'` means a non-2xx response also arrives as a Blob —
 * axios does not know to parse it as JSON just because the request failed —
 * so `err.response.data` is a Blob and every caller's
 * `err?.response?.data?.error` read is always `undefined`, hiding the
 * server's real refusal behind the generic fallback message. Read the Blob
 * back to text and parse it here, once, so both callers keep their existing
 * read unchanged.
 */
async function download(url, filename) {
  try {
    const response = await axiosInstance.get(url, { responseType: 'blob' });
    const href = URL.createObjectURL(response.data);
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  } catch (err) {
    const blob = err?.response?.data;
    // Only a Blob needs this treatment — an error that never reached the
    // server (network failure, request setup) has no such body.
    if (blob instanceof Blob) {
      try {
        const text = await blob.text();
        err.response.data = JSON.parse(text);
      } catch {
        // Not JSON (an HTML error page, an empty body, ...) — leave
        // `err.response.data` as the Blob it was. A SyntaxError here must
        // never escape and replace the real error being rethrown below.
      }
    }
    throw err;
  }
}

export const downloadPayslip = (rid, runId, staffId, filename = 'payslip.pdf') =>
  download(`${base(rid)}/${runId}/payslip/${staffId}`, filename);

export const downloadPayoutSheet = (rid, runId, filename = 'payout.csv') =>
  download(`${base(rid)}/${runId}/payout-sheet`, filename);
