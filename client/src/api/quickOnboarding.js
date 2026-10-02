import axios from './axiosInstance.js';

// Instant onboarding. Server: controllers/quickOnboarding.controller.js.
export const quickCreate = (body) => axios.post('/superadmin/restaurants/quick', body).then((r) => r.data);
export const getQuickStatus = (rid) => axios.get(`/superadmin/restaurants/quick/${rid}/status`).then((r) => r.data);
// Issues a new one-time owner password. The response is the quick-create shape;
// its password must only ever reach <CredentialsCard>.
export const resetOwnerPassword = (rid) => axios.post(`/superadmin/restaurants/${rid}/reset-owner-password`).then((r) => r.data);

// Blob download through axios: the dashboard and API are different origins in
// production, so a raw relative href would hit the dashboard host.
export function downloadQrPdfs(restaurant) {
  return axios
    .get(`/superadmin/restaurants/${restaurant._id}/table-qrs.pdf`, { responseType: 'blob' })
    .then(({ data }) => {
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `table-qrs-${restaurant.slug || restaurant._id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    });
}
