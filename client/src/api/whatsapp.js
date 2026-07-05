import axios from './axiosInstance.js';

// Owner WhatsApp integration API (Growth+; server routes in whatsapp.routes.js).
export const linkWhatsapp = (rid) =>
  axios.post(`/restaurants/${rid}/whatsapp/link`).then((r) => r.data);

export const getWhatsappQr = (rid) =>
  axios.get(`/restaurants/${rid}/whatsapp/qr`).then((r) => r.data);

export const getWhatsappStatus = (rid) =>
  axios.get(`/restaurants/${rid}/whatsapp/status`).then((r) => r.data);

export const unlinkWhatsapp = (rid) =>
  axios.delete(`/restaurants/${rid}/whatsapp/link`).then((r) => r.data);

export const updateWhatsappSettings = (rid, body) =>
  axios.patch(`/restaurants/${rid}/whatsapp/settings`, body).then((r) => r.data);

export const setWhatsappConsent = (rid, phone, status) =>
  axios.post(`/restaurants/${rid}/whatsapp/consent`, { phone, status }).then((r) => r.data);

export const getWhatsappCustomers = (rid, search) =>
  axios.get(`/restaurants/${rid}/whatsapp/customers`, { params: search ? { search } : {} }).then((r) => r.data);
