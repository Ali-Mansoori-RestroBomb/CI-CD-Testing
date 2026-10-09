import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveMime } from './mime.js';

test('declared allowed types pass through', () => {
  assert.equal(resolveMime({ mimetype: 'image/jpeg', originalname: 'a.jpg' }), 'image/jpeg');
  assert.equal(resolveMime({ mimetype: 'application/pdf', originalname: 'menu.pdf' }), 'application/pdf');
});

test('iPhone HEIC sent as octet-stream or empty is accepted by extension', () => {
  assert.equal(resolveMime({ mimetype: 'application/octet-stream', originalname: 'IMG_0001.HEIC' }), 'image/heic');
  assert.equal(resolveMime({ mimetype: '', originalname: 'IMG_0002.heif' }), 'image/heif');
});

test('anything else is refused', () => {
  assert.equal(resolveMime({ mimetype: 'image/gif', originalname: 'a.gif' }), null);
  assert.equal(resolveMime({ mimetype: 'application/octet-stream', originalname: 'menu.docx' }), null);
});
