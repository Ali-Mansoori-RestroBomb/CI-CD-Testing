import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ADMIN_PERMISSIONS } from './adminPermissions.js';

const routesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../routes');

function permissionKeysUsedInRoutes() {
  const used = new Set();
  for (const file of readdirSync(routesDir).filter((n) => n.endsWith('.js'))) {
    const src = readFileSync(path.join(routesDir, file), 'utf8');
    for (const call of src.matchAll(/requirePermission\(([^)]*)\)/g)) {
      for (const key of call[1].matchAll(/'([a-z_]+)'/g)) used.add(key[1]);
    }
  }
  return used;
}

describe('admin permission vocabulary', () => {
  test('every requirePermission key used in routes is declared', () => {
    const undeclared = [...permissionKeysUsedInRoutes()]
      .filter((k) => !ADMIN_PERMISSIONS.includes(k))
      .sort();
    assert.deepEqual(undeclared, [], `undeclared permission keys: ${undeclared.join(', ')}`);
  });

  test('vocabulary has no duplicates', () => {
    assert.equal(new Set(ADMIN_PERMISSIONS).size, ADMIN_PERMISSIONS.length);
  });

  test('finder_analytics is grantable', () => {
    assert.ok(ADMIN_PERMISSIONS.includes('finder_analytics'));
  });

  test('onboarding and support_chat are grantable', async () => {
    const { ADMIN_PERMISSIONS } = await import('./adminPermissions.js');
    assert.ok(ADMIN_PERMISSIONS.includes('onboarding'));
    assert.ok(ADMIN_PERMISSIONS.includes('support_chat'));
  });
});
