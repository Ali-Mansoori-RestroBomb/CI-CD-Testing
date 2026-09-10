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
  const modelPerms = quotedList(read(join(serverRoot, 'src/models/Admin.js')), 'permissions: {');
  const apiPerms = quotedList(read(join(serverRoot, 'src/controllers/adminManagement.controller.js')), 'VALID_PERMISSIONS');
  const uiSource = read(join(repoRoot, 'client/src/pages/superadmin/AdminManagementPage.jsx'));

  test('the model accepts content and content_publish', () => {
    assert.ok(modelPerms.includes('content'));
    assert.ok(modelPerms.includes('content_publish'));
  });

  test('the admin API accepts them too', () => {
    assert.ok(apiPerms.includes('content'));
    assert.ok(apiPerms.includes('content_publish'));
  });

  test('the dashboard offers them as checkboxes', () => {
    assert.match(uiSource, /key: 'content'/);
    assert.match(uiSource, /key: 'content_publish'/);
  });

  test('the model enum and the API list have not drifted apart', () => {
    assert.deepEqual([...modelPerms].sort(), [...apiPerms].sort());
  });
});
