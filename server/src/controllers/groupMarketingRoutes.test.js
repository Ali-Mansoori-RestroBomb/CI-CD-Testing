import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import app from '../app.js';
import { collectMountedPaths } from '../config/routeCoverage.js';
import { groupModuleForPath } from '../config/groupModules.js';

describe('marketing routes are mounted and governed', () => {
  test('all four are reachable', () => {
    const paths = collectMountedPaths(app, '/api/v1/group').map((p) => p.slice('/api/v1'.length));
    for (const p of [
      '/group/marketing/reviews',
      '/group/marketing/leads',
      '/group/marketing/stats',
      '/group/marketing/status',
    ]) {
      assert.ok(paths.includes(p), `${p} is not mounted`);
    }
  });

  test('each resolves to the marketing module, so the drift guard is satisfied', () => {
    for (const p of ['/group/marketing/reviews', '/group/marketing/status']) {
      assert.equal(groupModuleForPath(p), 'marketing');
    }
  });
});
