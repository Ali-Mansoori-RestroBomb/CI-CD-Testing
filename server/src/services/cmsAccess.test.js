import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isCmsOnlyAdmin, canUseCms, CMS_PERMISSIONS } from './cmsAccess.js';

describe('cmsAccess', () => {
  test('the website permissions are exactly content and content_publish', () => {
    assert.deepEqual([...CMS_PERMISSIONS].sort(), ['content', 'content_publish']);
  });

  describe('isCmsOnlyAdmin', () => {
    test('a writer holding only content is CMS-only', () => {
      assert.equal(isCmsOnlyAdmin({ role: 'support', permissions: ['content'] }), true);
    });
    test('an editor holding both website permissions is CMS-only', () => {
      assert.equal(isCmsOnlyAdmin({ role: 'sales', permissions: ['content', 'content_publish'] }), true);
    });
    test('an admin with a platform module as well is not', () => {
      assert.equal(isCmsOnlyAdmin({ role: 'support', permissions: ['dashboard', 'content'] }), false);
    });
    test('root never is, whatever its token lists', () => {
      assert.equal(isCmsOnlyAdmin({ role: 'root', permissions: ['content'] }), false);
    });
    test('an admin with no permissions is not — superadmin login backfills them', () => {
      assert.equal(isCmsOnlyAdmin({ role: 'support', permissions: [] }), false);
      assert.equal(isCmsOnlyAdmin({ role: 'support' }), false);
    });
  });

  describe('canUseCms', () => {
    test('content or content_publish grants it', () => {
      assert.equal(canUseCms({ role: 'support', permissions: ['content'] }), true);
      assert.equal(canUseCms({ role: 'support', permissions: ['content_publish'] }), true);
      assert.equal(canUseCms({ role: 'support', permissions: ['dashboard', 'content'] }), true);
    });
    test('root is granted by role even though its token omits the website permissions', () => {
      assert.equal(canUseCms({ role: 'root', permissions: ['dashboard', 'leads'] }), true);
    });
    test('neither permission refuses', () => {
      assert.equal(canUseCms({ role: 'support', permissions: ['dashboard'] }), false);
      assert.equal(canUseCms({ role: 'sales', permissions: [] }), false);
      assert.equal(canUseCms({ role: 'sales' }), false);
    });
  });
});
