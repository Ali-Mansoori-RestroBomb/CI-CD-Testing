// print-agent-desktop/test/requireAdministrator.test.js
//
// pkg embeds no manifest at all, so the built exe ran non-elevated no matter
// how it was launched — including the Startup-folder shortcut the installer
// creates for auto-launch at boot, which has no "right-click > Run as
// administrator" to fall back to, so auto-launch was silently broken.
//
// This proves the patch actually lands a real requireAdministrator manifest
// in the binary's PE resources, not just that the function runs without
// throwing — read back the resulting file's own bytes, not the input we fed
// it forward.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NtExecutable, NtExecutableResource } from 'resedit';
import { patchToRequireAdministrator } from '../installer/requireAdministrator.js';

const RT_MANIFEST = 24;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILT_EXE = path.resolve(HERE, '../dist/restrobomb-print-agent-desktop.exe');

/**
 * `build:exe` now runs this patch automatically, so the dist exe can no
 * longer be trusted as an "unpatched" fixture — it's the very thing this
 * patch produces. Strip any existing RT_MANIFEST resource from a copy so
 * the "before" side of this test is genuinely unpatched, regardless of
 * whether the exe on disk already went through the build pipeline's own
 * patch step.
 */
function stripManifest(srcPath, destPath) {
  const exe = NtExecutable.from(fs.readFileSync(srcPath));
  const res = NtExecutableResource.from(exe);
  res.removeResourceEntry(RT_MANIFEST, 1);
  res.outputResource(exe);
  fs.writeFileSync(destPath, Buffer.from(exe.generate()));
}

/**
 * A copy of the exe whose manifest reads asInvoker — i.e. what `pkg` itself emits — so a
 * test can prove the patch flips the level without discarding the rest of the manifest.
 */
function asInvokerCopy(srcPath, destPath) {
  const exe = NtExecutable.from(fs.readFileSync(srcPath));
  const res = NtExecutableResource.from(exe);
  const entry = res.entries.find((e) => e.type === RT_MANIFEST);
  const xml = Buffer.from(entry.bin).toString('utf8').replace(/^\uFEFF/, '').replace(/level="[^"]*"/, 'level="asInvoker"');
  res.replaceResourceEntryFromString(RT_MANIFEST, entry.id, entry.lang, xml);
  res.outputResource(exe);
  fs.writeFileSync(destPath, Buffer.from(exe.generate()));
}

describe('requireAdministrator manifest patch', () => {
  let workDir, input, output;

  before(() => {
    if (!fs.existsSync(BUILT_EXE)) {
      throw new Error(`No built exe at ${BUILT_EXE} — run "npm run build:exe" first.`);
    }
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-reqadmin-'));
    input = path.join(workDir, 'in.exe');
    output = path.join(workDir, 'out.exe');
    stripManifest(BUILT_EXE, input);
  });

  after(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('the unpatched fixture genuinely carries neither string — proves the fixture itself, not just the patch function', () => {
    const originalBytes = fs.readFileSync(input).toString('latin1');
    assert.doesNotMatch(originalBytes, /requireAdministrator/);
  });

  test('the patched exe carries a requireAdministrator manifest in its own bytes', () => {
    patchToRequireAdministrator(input, output);
    const bytes = fs.readFileSync(output).toString('latin1');
    assert.match(bytes, /requestedExecutionLevel/);
    assert.match(bytes, /requireAdministrator/);
  });

  test('keeps the exe\'s own compatibility manifest and only changes the elevation level', () => {
    // pkg's Node base binary ships a manifest declaring supportedOS (Windows 10/11).
    // Replacing it wholesale with a bare one made the exe run in Windows 7 compat mode —
    // the likeliest reason a patched 1.4.0 would not start on a real PC. Only the
    // requestedExecutionLevel may change.
    const withManifest = path.join(workDir, 'with-manifest.exe');
    asInvokerCopy(BUILT_EXE, withManifest);
    const before = NtExecutableResource.from(NtExecutable.from(fs.readFileSync(withManifest)));
    const original = Buffer.from(before.entries.find((e) => e.type === RT_MANIFEST).bin).toString('utf8');
    assert.match(original, /supportedOS/, 'fixture must carry the original compat manifest');
    const kept = path.join(workDir, 'kept.exe');
    patchToRequireAdministrator(withManifest, kept);
    const after = NtExecutableResource.from(NtExecutable.from(fs.readFileSync(kept)));
    const patched = Buffer.from(after.entries.find((e) => e.type === RT_MANIFEST).bin).toString('utf8');
    assert.match(patched, /level="requireAdministrator"/);
    assert.doesNotMatch(patched, /asInvoker/);
    assert.equal((patched.match(/supportedOS/g) || []).length, (original.match(/supportedOS/g) || []).length);
    assert.equal(after.entries.filter((e) => e.type === RT_MANIFEST).length, 1, 'exactly one manifest');
  });

  test('defaults to overwriting the input file in place when no output path is given', () => {
    const inPlace = path.join(workDir, 'inplace.exe');
    stripManifest(BUILT_EXE, inPlace);
    patchToRequireAdministrator(inPlace);
    const bytes = fs.readFileSync(inPlace).toString('latin1');
    assert.match(bytes, /requireAdministrator/);
  });

  test('the actual build:exe output already carries the manifest — the pipeline wiring works end to end', () => {
    const bytes = fs.readFileSync(BUILT_EXE).toString('latin1');
    assert.match(bytes, /requireAdministrator/, 'dist exe should already be patched by "npm run build:exe" — if this fails, the pipeline wiring (package.json\'s build:exe script) is broken, not this module');
  });
});
