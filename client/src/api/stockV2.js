import axios from './axiosInstance.js';

/**
 * Every inventory v2 call, in one place.
 *
 * The base path carries the `/v2` segment because the legacy endpoints are still
 * live for flag-off outlets — the two must never be reachable through the same
 * helper, or a screen would silently read one system and write the other.
 */
const base = (rid) => `/restaurants/${rid}/inventory/v2`;

export const listStock = (rid) => axios.get(`${base(rid)}/stock`);
export const ingredientHistory = (rid, id, params = {}) => axios.get(`${base(rid)}/stock/${id}/history`, { params });

export const countStock = (rid, id, body) => axios.post(`${base(rid)}/stock/${id}/count`, body);
export const addStock = (rid, id, body) => axios.post(`${base(rid)}/stock/${id}/add`, body);
export const wasteStock = (rid, id, body) => axios.post(`${base(rid)}/stock/${id}/waste`, body);

export const previewProduce = (rid, id) => axios.get(`${base(rid)}/stock/${id}/produce`);
export const produceStock = (rid, id, body) => axios.post(`${base(rid)}/stock/${id}/produce`, body);

export const createIngredient = (rid, body) => axios.post(`${base(rid)}/ingredients`, body);
export const updateIngredient = (rid, id, body) => axios.patch(`${base(rid)}/ingredients/${id}`, body);
export const deleteIngredient = (rid, id) => axios.delete(`${base(rid)}/ingredients/${id}`);

export const acceptSuggestedPar = (rid, id) =>
  axios.post(`${base(rid)}/ingredients/${id}/accept-suggested-par`);
export const acceptAllSuggestedPars = (rid, body = { onlyUnset: true }) =>
  axios.post(`${base(rid)}/ingredients/accept-suggested-pars`, body);
