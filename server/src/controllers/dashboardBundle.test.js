import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildManifest, resolveBundleFile } from './dashboardBundle.controller.js';

let dir;

describe('dashboardBundle — buildManifest', () => {
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-bundle-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), '<html>hi</html>');
    fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'console.log(1)');
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('lists every file with a hash and a size', () => {
    const m = buildManifest(dir);
    const paths = m.files.map((f) => f.path).sort();
    assert.deepEqual(paths, ['assets/app.js', 'index.html']);
    for (const f of m.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/);
      assert.ok(f.size > 0);
    }
  });

  test('the version changes when any file changes, so a stale hub is detectable', () => {
    const before1 = buildManifest(dir).version;
    fs.writeFileSync(path.join(dir, 'index.html'), '<html>changed</html>');
    assert.notEqual(buildManifest(dir).version, before1);
  });

  test('a missing dist directory yields an empty manifest rather than throwing', () => {
    const m = buildManifest(path.join(dir, 'does-not-exist'));
    assert.deepEqual(m.files, []);
  });

  // In the same describe as buildManifest on purpose: a sibling describe's tests run
  // AFTER this one's `after` hook has deleted the fixture directory.
  test('resolveBundleFile resolves a normal path', () => {
    assert.equal(resolveBundleFile(dir, 'assets/app.js'), path.join(dir, 'assets/app.js'));
  });

  test('resolveBundleFile refuses to escape the bundle directory', () => {
    for (const evil of ['../../../etc/passwd', '/etc/passwd', 'assets/../../secret', '..\\..\\win.ini']) {
      assert.equal(resolveBundleFile(dir, evil), null, `must refuse ${evil}`);
    }
  });
});
