// TODO(petpooja-dom): verify every selector against a live Petpooja account on Day 1.
// Each lookup is a fallback chain ordered most-stable → most-fragile.
export const SELECTORS = {
  exportArea: ['[data-test-id="reports-export-area"]', '#reports-export', '.export-panel'],
  exportButton: ['[data-test-id="export-orders-btn"]', 'button[aria-label="Export orders"]', 'button.export'],
  dateFrom: ['[data-test-id="date-from"]', 'input[name="from"]'],
  dateTo: ['[data-test-id="date-to"]', 'input[name="to"]'],
  loginForm: ['form input[type="password"]'],
  userMenu: ['[data-test-id="user-menu"]', '.user-avatar', '#account-menu'],
  downloadLink: ['a[download]', '[data-test-id="download-export"]'],
};

export function firstMatch(chain: string[]): Element | null {
  for (const sel of chain) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}
