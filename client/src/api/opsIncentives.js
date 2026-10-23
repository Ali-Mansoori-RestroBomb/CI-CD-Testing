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
