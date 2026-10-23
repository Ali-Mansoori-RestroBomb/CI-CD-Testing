import axiosInstance from './axiosInstance.js';

export const getGroupMe = () => axiosInstance.get('/group/me').then((r) => r.data);
export const getGroupSummary = (date) => axiosInstance.get('/group/summary', { params: date ? { date } : {} }).then((r) => r.data);
export const getGroupSalesReport = (type, from, to) =>
  axiosInstance.get(`/group/reports/sales/${type}`, { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const getGroupExpenseReport = (from, to) =>
  axiosInstance.get('/group/reports/expenses', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const getGroupOffersReport = (from, to) =>
  axiosInstance.get('/group/reports/offers', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const getGroupLeaderboard = (metric, from, to) =>
  axiosInstance.get('/group/reports/leaderboard', { params: { ...(metric ? { metric } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const getGroupDiscountsReport = (from, to) =>
  axiosInstance.get('/group/reports/discounts', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const getGroupPaymentsReport = (from, to) =>
  axiosInstance.get('/group/reports/payments', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const enterBranchApi = (rid) => axiosInstance.post(`/group/branches/${rid}/enter`).then((r) => r.data); // → { token, restaurantId, access, branchName }
export const resumeGroupApi = () => axiosInstance.post('/group/resume').then((r) => r.data); // → { user }

export const getGroupTeamMeta = () => axiosInstance.get('/group/members/meta').then((r) => r.data);
// params: { memberId?, limit? } — memberId narrows to one executive's rows.
export const getChainHistory = (params = {}) =>
  axiosInstance.get('/group/history', { params }).then((r) => r.data);
export const changeOwnPassword = (currentPassword, newPassword) =>
  axiosInstance.post('/group/me/password', { currentPassword, newPassword }).then((r) => r.data);

// report ∈ {sales,offers,leaderboard,discounts,payments}
export const groupReportExportUrl = (report, { from, to, format = 'csv', type, metric } = {}) => {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  params.set('format', format);
  if (type) params.set('type', type);
  if (metric) params.set('metric', metric);
  return `${axiosInstance.defaults.baseURL}/group/reports/export/${report}?${params.toString()}`;
};

export const getGroupPnl = (from, to) =>
  axiosInstance.get('/group/finance/pnl', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const getGroupGst = (from, to) =>
  axiosInstance.get('/group/finance/gst', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const getGroupCash = (from, to) =>
  axiosInstance.get('/group/finance/cash', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }).then((r) => r.data);
export const getGroupApprovals = () => axiosInstance.get('/group/finance/approvals').then((r) => r.data);
export const actGroupApproval = (rid, expenseId, action, note) =>
  axiosInstance.post(`/group/finance/approvals/${rid}/${expenseId}`, { action, note }).then((r) => r.data);

export const getGroupTargets = () => axiosInstance.get('/group/finance/targets').then((r) => r.data);
export const putGroupTarget = (body) => axiosInstance.put('/group/finance/targets', body).then((r) => r.data);
export const decideGroupTarget = (id, action, note) =>
  axiosInstance.post(`/group/finance/targets/${id}/decision`, { action, note }).then((r) => r.data);
export const deleteGroupTarget = (id) => axiosInstance.delete(`/group/finance/targets/${id}`).then((r) => r.data);

export const getGroupOffers = () => axiosInstance.get('/group/offers').then((r) => r.data);
export const createGroupOffer = (body) => axiosInstance.post('/group/offers', body).then((r) => r.data);
export const toggleGroupOffers = (body) => axiosInstance.patch('/group/offers/toggle', body).then((r) => r.data);
export const getGroupOfferItems = (rid) =>
  axiosInstance.get('/group/offers/items', { params: { rid } }).then((r) => r.data);
export const previewGroupOfferMatch = (names, restaurantIds) =>
  axiosInstance.post('/group/offers/resolve-preview', { names, restaurantIds }).then((r) => r.data);

export const getChainReviews = (params = {}) =>
  axiosInstance.get('/group/marketing/reviews', { params }).then((r) => r.data);
export const getChainLeads = (params = {}) =>
  axiosInstance.get('/group/marketing/leads', { params }).then((r) => r.data);
export const getChainMarketingStats = () =>
  axiosInstance.get('/group/marketing/stats').then((r) => r.data);
export const getBranchMarketingStatus = () =>
  axiosInstance.get('/group/marketing/status').then((r) => r.data);

// Superadmin
export const listGroups = () => axiosInstance.get('/superadmin/groups').then((r) => r.data);
export const createGroup = (body) => axiosInstance.post('/superadmin/groups', body).then((r) => r.data);
export const getGroup = (id) => axiosInstance.get(`/superadmin/groups/${id}`).then((r) => r.data);
export const attachBranch = (id, body) => axiosInstance.post(`/superadmin/groups/${id}/branches`, body).then((r) => r.data);
export const updateBranchAccess = (id, rid, access) =>
  axiosInstance.patch(`/superadmin/groups/${id}/branches/${rid}`, { access }).then((r) => r.data);
export const detachBranch = (id, rid) => axiosInstance.delete(`/superadmin/groups/${id}/branches/${rid}`).then((r) => r.data);

// Chain owners — superadmin only (spec 2026-10-04).
export const createGroupOwner = (id, body) => axiosInstance.post(`/superadmin/groups/${id}/owners`, body).then((r) => r.data);
export const updateGroupOwner = (id, oid, body) => axiosInstance.patch(`/superadmin/groups/${id}/owners/${oid}`, body).then((r) => r.data);
export const deactivateGroupOwner = (id, oid) => axiosInstance.delete(`/superadmin/groups/${id}/owners/${oid}`).then((r) => r.data);
export const reactivateGroupOwner = (id, oid) => axiosInstance.post(`/superadmin/groups/${id}/owners/${oid}/reactivate`).then((r) => r.data);
export const resetGroupOwnerPassword = (id, oid, password) =>
  axiosInstance.post(`/superadmin/groups/${id}/owners/${oid}/reset-password`, { password }).then((r) => r.data);

// ── Operations ─────────────────────────────────────────────────────────────
// Assign a job into a branch and see what came back across all of them. The
// task itself lives in the OUTLET — nothing operations-shaped is stored at
// group level.
export const listGroupTasks = (date) =>
  axiosInstance.get('/group/operations/tasks', { params: date ? { date } : {} }).then((r) => r.data);
export const createGroupTask = (body) =>
  axiosInstance.post('/group/operations/tasks', body).then((r) => r.data);
export const getGroupCompliance = (from, to) =>
  axiosInstance.get('/group/operations/compliance', {
    params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
  }).then((r) => r.data);
export const listGroupAwards = (from, to) =>
  axiosInstance.get('/group/operations/awards', {
    params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
  }).then((r) => r.data);
export const createGroupAward = (body) =>
  axiosInstance.post('/group/operations/awards', body).then((r) => r.data);
/** Active staff on ONE branch, for the chain composer's person picker. */
export const listBranchStaff = (restaurantId) =>
  axiosInstance.get('/group/operations/staff', { params: { restaurantId } }).then((r) => r.data);
export const reviewGroupTask = (taskId, body) =>
  axiosInstance.post(`/group/operations/tasks/${taskId}/review`, body).then((r) => r.data);
export const updateGroupTask = (taskId, body) =>
  axiosInstance.patch(`/group/operations/tasks/${taskId}`, body).then((r) => r.data);

// ---- Utility bills (chain console) ----
const gb = '/group/bills';
const dataOf = (r) => r.data;
// params: { from?, to?, rid? } → { occurrences, bills, branches: [{ restaurantId, name, access, todayYmd }] }
export const listGroupBills = (params = {}) => axiosInstance.get(gb, { params }).then(dataOf);
// → { rows } — each row has branchName and its branch's own todayYmd
export const getGroupBillsAttention = () => axiosInstance.get(`${gb}/attention`).then(dataOf);
export const createGroupBillTemplate = (rid, body) => axiosInstance.post(`${gb}/${rid}/templates`, body).then(dataOf);
export const updateGroupBillTemplate = (rid, tid, body) => axiosInstance.patch(`${gb}/${rid}/templates/${tid}`, body).then(dataOf);
export const archiveGroupBillTemplate = (rid, tid) => axiosInstance.post(`${gb}/${rid}/templates/${tid}/archive`).then(dataOf);

/** OccurrenceSheet's `api` bound to one branch. No uploadReceipt: the chain has no receipt endpoint, so the field is omitted. */
export function groupBillsApiFor(rid) {
  return {
    editOccurrence: (id, body) => axiosInstance.patch(`${gb}/${rid}/occurrences/${id}`, body).then(dataOf),
    payOccurrence: (id, body) => axiosInstance.post(`${gb}/${rid}/occurrences/${id}/pay`, body).then(dataOf),
    unpayOccurrence: (id) => axiosInstance.post(`${gb}/${rid}/occurrences/${id}/unpay`).then(dataOf),
    skipOccurrence: (id) => axiosInstance.post(`${gb}/${rid}/occurrences/${id}/skip`).then(dataOf),
  };
}

export const subscribeGroupPush = (subscription) => axiosInstance.post('/group/me/push-subscribe', { subscription }).then(dataOf);
export const unsubscribeGroupPush = (endpoint) => axiosInstance.post('/group/me/push-unsubscribe', { endpoint }).then(dataOf);
