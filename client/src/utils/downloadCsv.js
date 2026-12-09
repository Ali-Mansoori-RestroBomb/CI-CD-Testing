/**
 * downloadCsv — trigger a CSV file download in the browser.
 * Uses the same Blob + synthetic <a> click pattern as downloadGstReport /
 * downloadPnlReport in api/reports.js, but works with a plain string
 * instead of a server blob (no auth header needed).
 *
 * @param {string} filename  e.g. "expense-report-2026-06-01-to-2026-06-30.csv"
 * @param {string} csvText   The full CSV string content
 */
export function downloadCsv(filename, csvText) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
