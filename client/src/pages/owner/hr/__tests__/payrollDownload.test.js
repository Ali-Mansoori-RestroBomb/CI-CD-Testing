import { describe, test, expect, vi, beforeEach } from 'vitest';

// Fix wave C6 (finding N6): both `downloadPayslip` and `downloadPayoutSheet`
// go through the shared `download` helper in api/payroll.js, which uses
// `responseType: 'blob'` — so on a non-2xx, axios hands back
// `err.response.data` as a Blob, not the parsed JSON body, and every caller's
// `err?.response?.data?.error` read is always `undefined`. A real refusal
// (e.g. "This person has no line on this pay run") never reached the page;
// only the generic fallback did. This mirrors reportsPnl.test.js's pattern
// for testing a blob-download helper against a mocked axiosInstance rather
// than through the PayrollPage component (which mocks the whole api module
// and so never exercises this helper).
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn() },
}));

import axiosInstance from '../../../../api/axiosInstance.js';
import { downloadPayslip, downloadPayoutSheet } from '../../../../api/payroll.js';

beforeEach(() => {
  vi.mocked(axiosInstance.get).mockReset();
});

describe('payroll download error surfacing', () => {
  test("a 404 whose blob body is {\"error\": ...} surfaces that exact text", async () => {
    const blob = new Blob(
      [JSON.stringify({ error: 'This person has no line on this pay run' })],
      { type: 'application/json' },
    );
    vi.mocked(axiosInstance.get).mockRejectedValueOnce({
      response: { status: 404, data: blob },
    });

    await expect(downloadPayslip('r1', 'run1', 's1', 'payslip.pdf')).rejects.toMatchObject({
      response: { data: { error: 'This person has no line on this pay run' } },
    });
  });

  test('a non-JSON blob body (an HTML error page) falls through to the generic message, not a thrown SyntaxError', async () => {
    const blob = new Blob(['<html><body>Internal Server Error</body></html>'], { type: 'text/html' });
    vi.mocked(axiosInstance.get).mockRejectedValueOnce({
      response: { status: 500, data: blob },
    });

    let caught;
    try {
      await downloadPayoutSheet('r1', 'run1', 'payout.csv');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    expect(caught.response?.data?.error).toBeUndefined();
  });
});
