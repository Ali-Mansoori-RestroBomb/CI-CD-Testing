/**
 * TDD test for resolveStockLinkPieces helper.
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/resolveStockLinkPieces.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveStockLinkPieces } from './resolveStockLinkPieces.js';

const link = { quantityPerSale: 1 };

test('piece-unit + Npc label → parsed pieces', () => {
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: '4pc' }), 4);
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: '6pc' }), 6);
  assert.equal(resolveStockLinkPieces(link, 'pcs', { variantLabel: '12 pieces' }), 12);
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: '4' }), 4);
});

test('size/zone labels do NOT parse → quantityPerSale', () => {
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: '500ml' }), 1);
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: 'Large' }), 1);
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: 'Half' }), 1);
});

test('no variant → quantityPerSale (default 1)', () => {
  assert.equal(resolveStockLinkPieces(link, 'piece', {}), 1);
  assert.equal(resolveStockLinkPieces({ quantityPerSale: 2 }, 'piece', {}), 2);
});

test('non-piece ingredient never auto-parses; converts quantityPerSale', () => {
  // 22 g link on a kg ingredient → 0.022 kg
  assert.equal(resolveStockLinkPieces({ quantityPerSale: 22, unit: 'g' }, 'kg', { variantLabel: '4pc' }), 0.022);
});

test('explicit variantQuantities override wins', () => {
  const l = { quantityPerSale: 1, variantQuantities: [{ variantKey: '4pc', quantity: 5 }] };
  assert.equal(resolveStockLinkPieces(l, 'piece', { variantKey: '4pc' }), 5);
});
