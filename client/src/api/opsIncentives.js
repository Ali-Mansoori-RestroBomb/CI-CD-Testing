import axiosInstance from './axiosInstance.js';

/**
 * Staff-wise Ops "People" report. `scope` is `{ restaurantId }` for one outlet
 * (/restaurants/:rid/ops/people) or `{}` / no restaurantId for the chain
 * console (/group/operations/people, which takes `restaurantId` as a filter
 * inside `params` instead).
 */
const base = (scope) => (scope?.restaurantId ? `/restaurants/${scope.restaurantId}/ops/people` : '/group/operations/people');

export const getPeopleReport = (scope, params = {}) =>
  axiosInstance.get(base(scope), { params }).then((r) => r.data);

/** The CSV as a Blob, through the authenticated instance (the header carries the token). */
export const downloadPeopleCsv = (scope, params = {}) =>
  axiosInstance.get(`${base(scope)}.csv`, { params, responseType: 'blob' }).then((r) => r.data);

/* ---- Rules and cases ------------------------------------------------------
 * `scope` is `{ restaurantId }` for an outlet, `{}` for the chain console. */
const rulesBase = (scope) => (scope?.restaurantId ? `/restaurants/${scope.restaurantId}/ops/rules` : '/group/operations/rules');
const casesBase = (scope) => (scope?.restaurantId ? `/restaurants/${scope.restaurantId}/ops/cases` : '/group/operations/cases');

export const listOpsRules = (scope) => axiosInstance.get(rulesBase(scope)).then((r) => r.data);
export const createOpsRule = (scope, body) => axiosInstance.post(rulesBase(scope), body).then((r) => r.data);
/** PATCH replaces `condition` and `items` whole: always send the full sub-objects. */
export const updateOpsRule = (scope, ruleId, body) => axiosInstance.patch(`${rulesBase(scope)}/${ruleId}`, body).then((r) => r.data);

/** `{ cases, pendingCount }`. */
export const listOpsCases = (scope, params = {}) => axiosInstance.get(casesBase(scope), { params }).then((r) => r.data);
export const decideOpsCase = (scope, caseId, body) => axiosInstance.post(`${casesBase(scope)}/${caseId}/decide`, body).then((r) => r.data);
export const reverseOpsCase = (scope, caseId, body) => axiosInstance.post(`${casesBase(scope)}/${caseId}/reverse`, body).then((r) => r.data);
