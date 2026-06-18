import axios from './axiosInstance.js';

export async function fetchGstReport(restaurantId, from, to) {
  const { data } = await axios.get(
    `/restaurants/${restaurantId}/reports/gst`,
    { params: { from, to, format: 'json' } }
  );
  return data;
}

// Bare <a href="..."> won't carry the Bearer auth header from the auth store,
// so we fetch the binary as a blob (with axios's auth interceptor) and trigger
// the download via an object URL + synthetic <a> click.
export async function downloadGstReport(restaurantId, from, to, format) {
  const response = await axios.get(
    `/restaurants/${restaurantId}/reports/gst`,
    { params: { from, to, format }, responseType: 'blob' }
  );
  const blob = response.data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `gst-report-${from}-to-${to}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
