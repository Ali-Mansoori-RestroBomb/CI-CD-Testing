import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';

/**
 * task-7 review, Minor 10. `OpsPage.test.jsx`'s auth-store mock always
 * returns a real `restaurantId`, matching every OTHER test in that file's
 * needs — but that means nothing in this feature ever exercised the render
 * BEFORE the auth store has hydrated, which is a real render this page gets:
 * `useAuthStore`'s `user` starts `null` until the persisted store rehydrates
 * (see store/authStore.js's `persist` usage). A separate file, with its own
 * mock returning `user: null`, is used here rather than making the shared
 * mock in OpsPage.test.jsx a per-test-overridable `vi.fn()` — that would
 * touch every existing test in that file for the sake of this one case.
 */
vi.mock('../../../api/ops.js', () => ({
  getOpsToday: vi.fn(),
  tickOpsEntry: vi.fn(),
  uploadOpsPhoto: vi.fn(),
  // vi.mock's factory REPLACES the module, so an export missing here is
  // `undefined` at the call site rather than a passthrough. OpsPage imports
  // these for the Tasks tab.
  getOpsReport: vi.fn(),
  listOpsAwards: vi.fn(),
  createOpsAward: vi.fn(),
  listOpsTasks: vi.fn(),
  createOpsTask: vi.fn(),
  updateOpsTask: vi.fn(),
  submitOpsTask: vi.fn(),
  reviewOpsTask: vi.fn(),
  listOpsProcesses: vi.fn(),
  createOpsProcess: vi.fn(),
  updateOpsProcess: vi.fn(),
  deleteOpsProcess: vi.fn(),
}));
vi.mock('../../../api/staff.js', () => ({
  listStaffNames: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: null }),
}));

import { getOpsToday } from '../../../api/ops.js';
import OpsPage from '../OpsPage.jsx';

describe('OpsPage before the auth store has hydrated', () => {
  it('does not fetch with an undefined restaurantId', async () => {
    render(<OpsPage />);
    // Give any stray effect a turn to fire before asserting the negative.
    await waitFor(() => expect(getOpsToday).not.toHaveBeenCalled());
  });
});
