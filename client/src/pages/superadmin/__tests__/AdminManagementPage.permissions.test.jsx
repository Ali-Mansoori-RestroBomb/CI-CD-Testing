// client/src/pages/superadmin/__tests__/AdminManagementPage.permissions.test.jsx
import { describe, it, expect } from 'vitest';
import { PERMISSIONS } from '../AdminManagementPage.jsx';
import { ADMIN_PERMISSIONS } from '../../../../../server/src/config/adminPermissions.js';

/**
 * `PERMISSIONS` here is a hand-maintained mirror of the server's
 * `ADMIN_PERMISSIONS` enum. A key added to one side and not the other is the
 * mirror image of the finder_analytics bug this phase exists to fix: either
 * a checkbox nobody can grant, or a checkbox that saves fine client-side and
 * then 400s (or gets silently stripped) because Mongoose's enum rejects it.
 */
describe('AdminManagementPage PERMISSIONS vs server ADMIN_PERMISSIONS', () => {
  const clientKeys = PERMISSIONS.map((p) => p.key);
  const serverKeys = ADMIN_PERMISSIONS;

  it('has no client checkbox for a key the server does not grant', () => {
    const extra = clientKeys.filter((k) => !serverKeys.includes(k));
    expect(extra, `client-only keys missing from server ADMIN_PERMISSIONS: ${extra.join(', ')}`).toEqual([]);
  });

  it('has a checkbox for every key the server can grant', () => {
    const missing = serverKeys.filter((k) => !clientKeys.includes(k));
    expect(missing, `server keys with no client checkbox: ${missing.join(', ')}`).toEqual([]);
  });
});
