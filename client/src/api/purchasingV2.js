import axios from './axiosInstance.js';

/** Purchasing on inventory v2. Legacy PO endpoints live in api/inventory.js; never mix the two. */
const base = (rid) => `/restaurants/${rid}/inventory/v2/purchasing`;

export const listSuggestions = (rid) => axios.get(`${base(rid)}/suggestions`);
export const listOrders = (rid, status, supplierId) => axios.get(`${base(rid)}/orders`, { params: { ...(status ? { status } : {}), ...(supplierId ? { supplierId } : {}) } });
export const getOrderTimeline = (rid, id) => axios.get(`${base(rid)}/orders/${id}/timeline`);
export const getOrder = (rid, id) => axios.get(`${base(rid)}/orders/${id}`);
export const createOrder = (rid, body) => axios.post(`${base(rid)}/orders`, body);
export const updateOrder = (rid, id, body) => axios.patch(`${base(rid)}/orders/${id}`, body);
export const cancelOrder = (rid, id) => axios.post(`${base(rid)}/orders/${id}/cancel`);
/** A partial order where the rest is never coming: it becomes received as it stands. No stock moves. */
export const closeOrder = (rid, id) => axios.post(`${base(rid)}/orders/${id}/close`);
export const sendOrder = (rid, id, via) => axios.post(`${base(rid)}/orders/${id}/send`, { via });
export const markSent = (rid, id, via) => axios.post(`${base(rid)}/orders/${id}/mark-sent`, { via });
export const confirmOrder = (rid, id, expectedDeliveryAt) => axios.post(`${base(rid)}/orders/${id}/confirm`, { expectedDeliveryAt });
export const receiveOrder = (rid, id, body) => axios.post(`${base(rid)}/orders/${id}/receive`, body);
