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

describe('the manifest never advertises a file the file route cannot serve', () => {
  // This one disagreement bricked the offline hub for its whole life. `res.sendFile`
  // refuses dotfiles by default, so `icons/.gitkeep` — a zero-byte placeholder Vite
  // copies from client/public into dist — 404'd every time, while the manifest listed
  // it because a plain readdir sees it. syncBundle fails the WHOLE sync on one bad file
  // and throws its staging away, so Jalaram's hub reported "holding nothing" on every
  // cycle from the day it was set up. An outage would have left every tablet with no
  // page to load.
  let d;
  before(() => {
    d = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-bundle-dot-'));
    fs.mkdirSync(path.join(d, 'icons'), { recursive: true });
    fs.mkdirSync(path.join(d, '.well-known'), { recursive: true });
    fs.writeFileSync(path.join(d, 'index.html'), '<html>hi</html>');
    fs.writeFileSync(path.join(d, 'icons', '.gitkeep'), '');
    fs.writeFileSync(path.join(d, 'icons', 'logo.png'), 'PNG');
    fs.writeFileSync(path.join(d, '.DS_Store'), 'junk');
    fs.writeFileSync(path.join(d, '.well-known', 'assetlinks.json'), '[]');
  });
  after(() => fs.rmSync(d, { recursive: true, force: true }));

  test('a dot-prefixed FILENAME is left out — it is the one the hub choked on', () => {
    const paths = buildManifest(d).files.map((f) => f.path);
    assert.ok(!paths.includes('icons/.gitkeep'), '.gitkeep must not be advertised');
    assert.ok(!paths.includes('.DS_Store'), 'OS junk must not be advertised either');
  });

  test('a dot-DIRECTORY is kept — .well-known serves fine and Android app links need it', () => {
    // The reason the rule tests the basename and not the whole path. Dropping this
    // would silently break app-link verification to fix an unrelated bug.
    const paths = buildManifest(d).files.map((f) => f.path);
    assert.ok(paths.includes('.well-known/assetlinks.json'));
  });

  test('ordinary files are untouched', () => {
    const paths = buildManifest(d).files.map((f) => f.path).sort();
    assert.deepEqual(paths, ['.well-known/assetlinks.json', 'icons/logo.png', 'index.html']);
  });

  test('every file the manifest lists can actually be resolved for sending', () => {
    // The invariant the whole bug was a violation of: advertise nothing you cannot
    // serve. Anything the manifest names must resolve inside the bundle and exist.
    for (const f of buildManifest(d).files) {
      const abs = resolveBundleFile(d, f.path);
      assert.ok(abs, `${f.path} must resolve`);
      assert.ok(fs.existsSync(abs), `${f.path} must exist on disk`);
      assert.ok(!path.basename(abs).startsWith('.'), `${f.path} would be refused by res.sendFile`);
    }
  });
});
