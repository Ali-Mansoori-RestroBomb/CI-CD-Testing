import axios from './axiosInstance.js';

// Superadmin: platform WhatsApp number (daily Pulse) + fleet-wide send stats.
export const linkPlatform = () =>
  axios.post('/superadmin/whatsapp/platform/link').then((r) => r.data);
export const getPlatformQr = () =>
  axios.get('/superadmin/whatsapp/platform/qr').then((r) => r.data);
export const getPlatformStatus = () =>
  axios.get('/superadmin/whatsapp/platform/status').then((r) => r.data);
export const unlinkPlatform = () =>
  axios.delete('/superadmin/whatsapp/platform/link').then((r) => r.data);
export const getWhatsappStats = () =>
  axios.get('/superadmin/whatsapp/stats').then((r) => r.data);
