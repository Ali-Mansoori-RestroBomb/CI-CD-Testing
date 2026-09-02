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
    const byPath = Object.fromEntries(m.files.map((f) => [f.path, f]));
    const paths = m.files.map((f) => f.path).sort();
    assert.deepEqual(paths, ['assets/app.js', 'index.html']);
    // Pinned to the fixtures' actual byte length, not merely "> 0" — a manifest
    // that reported the wrong size (e.g. always 1, or a stat() size that doesn't
    // match what was hashed) would previously have slipped past this test.
    assert.equal(byPath['index.html'].size, Buffer.byteLength('<html>hi</html>'));
    assert.equal(byPath['assets/app.js'].size, Buffer.byteLength('console.log(1)'));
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

  test('a repeat call for an unchanged build reuses the cached manifest without re-reading any files', (t) => {
    // Prime: whatever the tree currently looks like, get a manifest for it once.
    const first = buildManifest(dir);

    // Now spy on fs.readFileSync — the same `fs` module object the controller
    // imports, so this spy observes the controller's own reads — and call again
    // with nothing changed on disk. A regression that re-walks and re-hashes on
    // every request (the original DoS: 175 files re-read and re-SHA256'd per
    // call) would trip this immediately.
    const spy = t.mock.method(fs, 'readFileSync');
    const second = buildManifest(dir);

    assert.equal(spy.mock.callCount(), 0);
    assert.equal(second.version, first.version);
    assert.deepEqual(second, first);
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

  test('resolveBundleFile refuses a sibling directory that shares a string prefix', () => {
    // Regression guard for the `root + path.sep` boundary specifically: if that were
    // weakened to a bare `startsWith(root)`, a sibling directory whose name merely
    // starts with the root's name (dist-secrets vs dist) would incorrectly pass.
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-prefix-'));
    const root = path.join(parent, 'dist');
    const sibling = path.join(parent, 'dist-secrets');
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(sibling, 'secret.txt'), 'top secret');
    try {
      assert.equal(resolveBundleFile(root, '../dist-secrets/secret.txt'), null);
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  });

  test('resolveBundleFile refuses a symlink that escapes the bundle directory', (t) => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-outside-'));
    const secretFile = path.join(outsideDir, 'secret.txt');
    fs.writeFileSync(secretFile, 'top secret');
    const linkPath = path.join(dir, 'escape-link');

    try {
      fs.symlinkSync(secretFile, linkPath);
    } catch (err) {
      fs.rmSync(outsideDir, { recursive: true, force: true });
      t.skip(`platform cannot create symlinks: ${err.message}`);
      return;
    }

    try {
      // path.resolve is purely lexical: 'escape-link' resolves to a path that IS
      // lexically inside `dir`, so only the real-path (symlink-resolved) check can
      // catch this.
      assert.equal(resolveBundleFile(dir, 'escape-link'), null);
    } finally {
      fs.rmSync(linkPath, { force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  test('resolveBundleFile does not throw for a path that does not exist', () => {
    assert.doesNotThrow(() => resolveBundleFile(dir, 'assets/does-not-exist.js'));
  });
});
