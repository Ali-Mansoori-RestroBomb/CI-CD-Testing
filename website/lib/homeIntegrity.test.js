// The homepage's CMS content points at code — captured frames, drawn
// characters, rendered section ids. The prebuild refuses content whose
// pointers no longer land.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { integrityProblems } from './integrity.js';
import { CODE_CONTENT } from './codeContent.js';

const home = () => JSON.parse(JSON.stringify(CODE_CONTENT['/']));
const check = (content) => integrityProblems({ route: '/', schemaKey: 'home', content });

test('today\'s homepage content passes', () => {
  assert.deepEqual(check(home()), []);
});

test('a journey out of step with its frames is caught', () => {
  const content = home();
  content.journeys.floor.pop();
  assert.match(check(content).join('\n'), /journey "floor" has 4 steps but 5 captured frames/);
});

test('a character characters.jsx does not export is caught', () => {
  const content = home();
  content.journeys.kiosk[0].char = 'CharDragon';
  assert.match(check(content).join('\n'), /"CharDragon"/);
});

test('a rail section the page does not render is caught', () => {
  const content = home();
  content.sections[0].id = 'nowhere';
  assert.match(check(content).join('\n'), /#nowhere/);
});
