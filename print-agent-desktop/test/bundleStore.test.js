// print-agent-desktop/test/bundleStore.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { syncBundle, readLocalVersion } from '../src/bundleStore.js';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const HELLO_SHA = sha256('hello');

let dir;
const MANIFEST = {
  version: 'v1abc',
  files: [
    // sha256 of "hello"
    { path: 'index.html', sha256: HELLO_SHA, size: 5 },
  ],
};

const fakeFetch = (manifest, body = 'hello', log = []) => async (url) => {
  log.push(url);
  if (url.includes('/manifest')) return { ok: true, json: async () => manifest };
  return { ok: true, arrayBuffer: async () => new TextEncoder().encode(body).buffer };
};

/**
 * A more capable fake: serves `manifest`, and per-file bodies looked up by the
 * `path` query param (falling back to `defaultBody`). `failOn` throws instead of
 * responding when the requested file path matches, simulating a network blip
 * partway through a sync.
 */
const multiFileFetch = ({ manifest, bodies = {}, defaultBody = 'hello', failOn = null }) => async (url) => {
  if (url.includes('/manifest')) return { ok: true, json: async () => manifest };
  const u = new URL(url);
  const p = u.searchParams.get('path');
  if (failOn && p === failOn) throw new Error('simulated network blip');
  const body = Object.prototype.hasOwnProperty.call(bodies, p) ? bodies[p] : defaultBody;
  return { ok: true, arrayBuffer: async () => new TextEncoder().encode(body).buffer };
};

describe('bundleStore — syncBundle', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubbundle-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('downloads every file and records the version', async () => {
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    assert.equal(res.version, 'v1abc');
    assert.equal(res.downloaded, 1);
    assert.equal(fs.readFileSync(path.join(dir, 'files', 'index.html'), 'utf8'), 'hello');
    assert.equal(readLocalVersion(dir), 'v1abc');
  });

  test('a second sync at the same version downloads nothing', async () => {
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    assert.equal(res.skipped, true);
    assert.equal(res.downloaded, 0);
  });

  test('a file whose hash does not match is rejected, and the version is NOT recorded', async () => {
    const res = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: fakeFetch(MANIFEST, 'TAMPERED'),
    });
    assert.equal(res.error, 'hash-mismatch');
    assert.equal(readLocalVersion(dir), null, 'a half-written bundle must never look complete');
  });

  test('a manifest path that escapes the directory is refused', async () => {
    const evil = { version: 'v2', files: [{ path: '../../escape.js', sha256: 'x'.repeat(64), size: 1 }] };
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(evil) });
    assert.equal(res.error, 'bad-path');
    // Files are staged under <dir>/staging before being swapped into <dir>/files, so
    // '../../escape.js' resolved from either root lands one level ABOVE dir, i.e. as a
    // sibling of the temp dir itself — not two levels up. Check the real target.
    assert.ok(!fs.existsSync(path.join(dir, '..', 'escape.js')));
    assert.ok(!fs.existsSync(path.join(dir, '..', '..', 'escape.js')));
  });

  test('an unreachable server leaves whatever was already there', async () => {
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    const res = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); },
    });
    // 'dns-failed', not the old catch-all 'unreachable'. The word is the whole point:
    // a name that cannot be resolved and a server that answered 404 need opposite
    // responses at the till, and one word for both sent us debugging the wrong thing.
    assert.equal(res.error, 'dns-failed');
    assert.equal(readLocalVersion(dir), 'v1abc', 'the previous good bundle must survive');
  });

  test('an interrupted UPDATE leaves the previous version, bytes and all, exactly as it was', async () => {
    // Sync to A: one file.
    const manifestA = { version: 'vA', files: [{ path: 'index.html', sha256: HELLO_SHA, size: 5 }] };
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: multiFileFetch({ manifest: manifestA }) });
    assert.equal(readLocalVersion(dir), 'vA');

    // Sync to B: two files, the second of which fails mid-download.
    const manifestB = {
      version: 'vB',
      files: [
        { path: 'index.html', sha256: sha256('B-index'), size: 7 },
        { path: 'app.js', sha256: sha256('B-app'), size: 5 },
      ],
    };
    const res = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: multiFileFetch({
        manifest: manifestB,
        bodies: { 'index.html': 'B-index' },
        failOn: 'app.js',
      }),
    });

    // A mid-download throw with no error code — all we can honestly say is 'offline'.
    assert.equal(res.error, 'offline');
    assert.equal(readLocalVersion(dir), 'vA', 'VERSION must still read the last complete version');
    assert.equal(
      fs.readFileSync(path.join(dir, 'files', 'index.html'), 'utf8'),
      'hello',
      "files/ must still hold A's bytes, not a partial mix of A and B"
    );
    assert.ok(!fs.existsSync(path.join(dir, 'files', 'app.js')), 'no partial B file should have leaked into files/');
  });

  test('a mid-swap crash (files/ absent, files.old/ holds the good bundle) is restored before a same-version retry reports success', async () => {
    // Seed the exact crash window the swap protects against: a run was killed between
    // renaming files -> files.old and renaming staging -> files. files/ is ABSENT,
    // files.old/ still holds version A's verified bytes, staging/ holds a fully
    // verified (but never swapped in) B, and VERSION still names A.
    fs.mkdirSync(path.join(dir, 'files.old'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'files.old', 'index.html'), 'hello');
    fs.mkdirSync(path.join(dir, 'staging'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'staging', 'index.html'), 'B-index');
    fs.writeFileSync(path.join(dir, 'VERSION'), 'vA');

    const manifestA = { version: 'vA', files: [{ path: 'index.html', sha256: HELLO_SHA, size: 5 }] };
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(manifestA) });

    assert.equal(res.skipped, true, 'the server is still on the same version, so no re-download is needed once restored');
    assert.equal(readLocalVersion(dir), 'vA');
    assert.equal(
      fs.readFileSync(path.join(dir, 'files', 'index.html'), 'utf8'),
      'hello',
      'files/ must be restored from files.old, not left permanently absent'
    );
    assert.ok(!fs.existsSync(path.join(dir, 'files.old')), 'files.old is discarded once files/ is known to exist again');
  });

  test('a mid-swap crash is restored before an unreachable-server retry too, not destroyed by the sweep', async () => {
    fs.mkdirSync(path.join(dir, 'files.old'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'files.old', 'index.html'), 'hello');
    fs.mkdirSync(path.join(dir, 'staging'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'staging', 'index.html'), 'B-index');
    fs.writeFileSync(path.join(dir, 'VERSION'), 'vA');

    const res = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); },
    });

    assert.equal(res.error, 'dns-failed');
    assert.equal(readLocalVersion(dir), 'vA', 'VERSION must still read the version the restored files/ actually holds');
    assert.equal(
      fs.readFileSync(path.join(dir, 'files', 'index.html'), 'utf8'),
      'hello',
      'files/ must be restored even when the retry itself cannot reach the server — an unreachable ' +
      'server must never be the reason the previous good bundle is destroyed'
    );
  });

  test('a swap failure (e.g. Windows EBUSY/EPERM, simulated here via a locked parent dir) returns the documented shape instead of throwing', async () => {
    // Establish a real bundle at v1abc first, so there is a files/ tree for the next
    // sync's swap to attempt to move out of the way.
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    assert.equal(readLocalVersion(dir), 'v1abc');

    const manifestB = { version: 'v2', files: [{ path: 'index.html', sha256: sha256('B-index'), size: 7 }] };
    // Staging is created and the file downloaded/verified/written normally — only once
    // the last file's bytes are about to be handed back (i.e. right before the swap
    // phase runs) do we lock dir/ against further renames, standing in for a Windows
    // EBUSY/EPERM when another process holds files/ open during a sync.
    const fetchImpl = async (url) => {
      if (url.includes('/manifest')) return { ok: true, json: async () => manifestB };
      fs.chmodSync(dir, 0o500);
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode('B-index').buffer };
    };

    let res;
    try {
      res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl });
    } finally {
      fs.chmodSync(dir, 0o700); // restore write access so afterEach can clean up the temp dir
    }

    assert.equal(res.error, 'swap-failed');
    assert.deepEqual(Object.keys(res).sort(), ['dir', 'downloaded', 'error', 'skipped', 'version']);
    assert.equal(readLocalVersion(dir), 'v1abc', 'a failed swap must not corrupt VERSION or claim a build that is not there');
  });

  test('a successful update removes a file the new manifest drops', async () => {
    const manifestA = {
      version: 'vA',
      files: [
        { path: 'index.html', sha256: HELLO_SHA, size: 5 },
        { path: 'old-chunk.js', sha256: HELLO_SHA, size: 5 },
      ],
    };
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: multiFileFetch({ manifest: manifestA }) });
    assert.ok(fs.existsSync(path.join(dir, 'files', 'old-chunk.js')));

    const manifestB = { version: 'vB', files: [{ path: 'index.html', sha256: HELLO_SHA, size: 5 }] };
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: multiFileFetch({ manifest: manifestB }) });

    assert.equal(res.version, 'vB');
    assert.ok(fs.existsSync(path.join(dir, 'files', 'index.html')));
    assert.ok(!fs.existsSync(path.join(dir, 'files', 'old-chunk.js')), 'a file dropped from the manifest must not survive an update');
  });

  test('an empty files array is rejected, does not stamp VERSION, and does not wedge a later correct sync at the same version', async () => {
    const emptyManifest = { version: 'vEmpty', files: [] };
    const res1 = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(emptyManifest) });
    assert.equal(res1.error, 'bad-manifest');
    assert.equal(readLocalVersion(dir), null);

    const fixedManifest = { version: 'vEmpty', files: [{ path: 'index.html', sha256: HELLO_SHA, size: 5 }] };
    const res2 = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(fixedManifest) });
    assert.equal(res2.skipped, false, 'a correct manifest at the same version string must not be treated as already-synced');
    assert.equal(res2.downloaded, 1);
    assert.equal(readLocalVersion(dir), 'vEmpty');
  });

  test('a manifest missing a version is rejected the same way', async () => {
    const noVersion = { files: [{ path: 'index.html', sha256: HELLO_SHA, size: 5 }] };
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(noVersion) });
    assert.equal(res.error, 'bad-manifest');
    assert.equal(readLocalVersion(dir), null);
  });

  test('stray staging/ and files.old/ left by an interrupted run are cleaned up, not reused', async () => {
    fs.mkdirSync(path.join(dir, 'staging'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'staging', 'stale.txt'), 'leftover');
    fs.mkdirSync(path.join(dir, 'files.old'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'files.old', 'stale.txt'), 'leftover');

    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });

    assert.equal(res.version, 'v1abc');
    assert.equal(readLocalVersion(dir), 'v1abc');
    assert.ok(!fs.existsSync(path.join(dir, 'files.old')), 'files.old must not survive a completed sync');
    assert.ok(!fs.existsSync(path.join(dir, 'staging', 'stale.txt')), 'a stale staging file must not leak into the result');
    assert.equal(fs.readFileSync(path.join(dir, 'files', 'index.html'), 'utf8'), 'hello');
  });

  test('every return path carries the same shape: { version, downloaded, skipped, dir } plus error when present', async () => {
    const ok = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    assert.deepEqual(Object.keys(ok).sort(), ['dir', 'downloaded', 'skipped', 'version']);

    const err = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: async () => { throw new Error('nope'); },
    });
    assert.deepEqual(Object.keys(err).sort(), ['dir', 'downloaded', 'error', 'skipped', 'version']);
  });
});

test('a serverUrl with a trailing slash still builds a single-slash URL', async () => {
  // Jalaram, 2026-09-04. syncSnapshot normalises this value and syncBundle did not, so
  // a configured `https://host/` produced `https://host//api/v1/...`. The API answers
  // that 404, `!res.ok` maps it to the catch-all 'unreachable', and the hub logged
  // "Snapshot updated" and "Bundle not refreshed: unreachable" on consecutive lines
  // while the host was perfectly reachable. The hub had never downloaded the dashboard
  // at all, so every device that switched to it got "Hub not ready".
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-bundle-slash-'));
  const urls = [];
  const body = '<html><head></head><body>POS</body></html>';
  const sha = crypto.createHash('sha256').update(Buffer.from(body)).digest('hex');

  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes('/manifest')) {
      return { ok: true, json: async () => ({ version: 'v9', files: [{ path: 'index.html', sha256: sha, size: body.length }] }) };
    }
    return { ok: true, arrayBuffer: async () => Buffer.from(body) };
  };

  const res = await syncBundle({ serverUrl: 'https://host.example/', dir, fetchImpl });

  assert.equal(res.error, undefined, `expected a clean sync, got ${res.error}`);
  assert.equal(res.version, 'v9');
  for (const u of urls) {
    assert.ok(!u.includes('.example//'), `double slash in ${u}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a 404 is reported as http-404, never as a network failure', async () => {
  // The line a person reads at the till is the only diagnostic they have, so it has to
  // name the cause. On 2026-09-04 the counter PC at Jalaram printed "Bundle not
  // refreshed: unreachable" for what was really a 404 on a doubled slash — and the
  // shop's internet got investigated while a socket to that very host stayed open.
  //
  // 'unreachable' was one word for four causes: a thrown fetch, an abort, a 404 and a
  // 401. Each needs a different response, so each now has a different name.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-bundle-404-'));
  const res = await syncBundle({
    serverUrl: 'https://x', dir,
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  assert.equal(res.error, 'http-404', 'a server that ANSWERED must not be called unreachable');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an expired agent token reads as http-401, not as a dead network', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-bundle-401-'));
  const res = await syncBundle({
    serverUrl: 'https://x', dir,
    fetchImpl: async () => ({ ok: false, status: 401 }),
  });
  assert.equal(res.error, 'http-401');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a timeout says timeout — the server never answered, a third thing again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-bundle-timeout-'));
  const res = await syncBundle({
    serverUrl: 'https://x', dir,
    fetchImpl: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); },
  });
  assert.equal(res.error, 'timeout');
  fs.rmSync(dir, { recursive: true, force: true });
});
