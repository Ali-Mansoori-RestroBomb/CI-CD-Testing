import axios from './axiosInstance.js';

// Instant onboarding. Server: controllers/quickOnboarding.controller.js.
export const quickCreate = (body) => axios.post('/superadmin/restaurants/quick', body).then((r) => r.data);
export const getQuickStatus = (rid) => axios.get(`/superadmin/restaurants/quick/${rid}/status`).then((r) => r.data);

// Blob download through axios: the dashboard and API are different origins in
// production, so a raw relative href would hit the dashboard host.
export function downloadQrPdfs(restaurant) {
  return axios
    .get(`/superadmin/marketing-kits/${restaurant._id}/qr-pdfs`, { responseType: 'blob' })
    .then(({ data }) => {
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `qr-pdfs-${restaurant.slug || restaurant._id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    });
}
