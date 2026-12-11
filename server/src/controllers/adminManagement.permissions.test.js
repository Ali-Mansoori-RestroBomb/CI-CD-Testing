// The permission vocabulary lives in three files. This test exists because
// they drift: the dashboard offers a checkbox the API then refuses.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repoRoot = join(serverRoot, '..');

const read = (p) => readFileSync(p, 'utf8');

/** Permission strings quoted inside a source file's array literal. */
function quotedList(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `could not find ${marker}`);

  // Handle Mongoose schema fields where enum is nested (e.g., "permissions: { type: ..., enum: [...] }")
  // by locating the enum: key's opening bracket before extracting the array.
  let sliceStart = start;
  const enumPos = source.indexOf('enum:', start);

  // If enum: is found in the near vicinity, it's likely nested; find its opening bracket
  if (enumPos !== -1 && enumPos - start < 200) {
    const enumBracket = source.indexOf('[', enumPos);
    if (enumBracket !== -1) {
      sliceStart = enumBracket;
    }
  }

  const block = source.slice(sliceStart, source.indexOf(']', sliceStart));
  return [...block.matchAll(/'([a-z_]+)'/g)].map(([, v]) => v);
}

describe('content permissions', () => {
  const modelPerms = quotedList(read(join(serverRoot, 'src/config/adminPermissions.js')), 'export const ADMIN_PERMISSIONS');
  const apiSource = read(join(serverRoot, 'src/controllers/adminManagement.controller.js'));
  const uiSource = read(join(repoRoot, 'client/src/pages/superadmin/AdminManagementPage.jsx'));

  test('the model accepts content and content_publish', () => {
    assert.ok(modelPerms.includes('content'));
    assert.ok(modelPerms.includes('content_publish'));
  });

  // createAdmin used to keep its own hardcoded list, which silently dropped
  // platform_health / audit_log / business_metrics ticked in the dashboard.
  test('the admin API filters against the shared vocabulary, not its own list', () => {
    assert.match(apiSource, /import \{ ADMIN_PERMISSIONS \} from '\.\.\/config\/adminPermissions\.js'/);
    assert.match(apiSource, /permissions\.filter\(\(p\) => ADMIN_PERMISSIONS\.includes\(p\)\)/);
    assert.doesNotMatch(apiSource, /VALID_PERMISSIONS\s*=\s*\[/);
  });

  test('the dashboard offers them as checkboxes', () => {
    assert.match(uiSource, /key: 'content'/);
    assert.match(uiSource, /key: 'content_publish'/);
  });

  test('every permission the dashboard offers is one the API accepts', () => {
    const uiPerms = [...uiSource.matchAll(/key: '([a-z_]+)'/g)].map(([, v]) => v);
    assert.deepEqual(uiPerms.filter((p) => !modelPerms.includes(p)), []);
  });

  test('the dashboard offers each permission once', () => {
    const uiPerms = [...uiSource.matchAll(/key: '([a-z_]+)'/g)].map(([, v]) => v);
    assert.deepEqual(uiPerms.filter((p, i) => uiPerms.indexOf(p) !== i), []);
  });
});
