/**
 * Tests formula-injection escaping in CSV export.
 * csvSafe() is exported from the controller for fast unit testing.
 */
import { vi, test, expect, describe, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Mock audit
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

// Mock auth
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwner: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
  requireOwnerOrManager: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
  requireRestaurant: (req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  },
}));

import { csvSafe } from '../../controllers/dataExport.controller.js';
import Order from '../../models/Order.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Order.deleteMany({}); });

// ── Unit tests for csvSafe ─────────────────────────────────────────────────────

describe('csvSafe – formula trigger detection', () => {
  test('prefixes = trigger', () => { expect(csvSafe('=SYSTEM("rm -rf /")')).toBe("'=SYSTEM(\"rm -rf /\")"); });
  test('prefixes + trigger', () => { expect(csvSafe('+CMD /c calc')).toBe("'+CMD /c calc"); });
  test('prefixes - trigger', () => { expect(csvSafe('-2+3')).toBe("'-2+3"); });
  test('prefixes @ trigger', () => { expect(csvSafe('@SUM(A1:A10)')).toBe("'@SUM(A1:A10)"); });
  test('prefixes leading TAB', () => { expect(csvSafe('\t=bad')).toBe("'\t=bad"); });
  test('prefixes leading CR', () => { expect(csvSafe('\r=bad')).toBe("'\r=bad"); });
  test('leaves normal string unchanged', () => { expect(csvSafe('Butter Chicken')).toBe('Butter Chicken'); });
  test('leaves number unchanged', () => { expect(csvSafe(42)).toBe(42); });
  test('leaves null unchanged', () => { expect(csvSafe(null)).toBe(null); });
  test('leaves undefined unchanged', () => { expect(csvSafe(undefined)).toBe(undefined); });
  test('leaves Date unchanged', () => {
    const d = new Date('2026-01-01');
    expect(csvSafe(d)).toBe(d);
  });
  test('leaves boolean unchanged', () => { expect(csvSafe(true)).toBe(true); });
  test('does not double-prefix if already prefixed', () => {
    // A previously-safe cell should not be double-prefixed
    const safe = csvSafe('=foo');
    // Applying csvSafe again to the result: "'=foo" starts with ', not a trigger
    expect(csvSafe(safe)).toBe(safe);
  });
});

// ── Integration: malicious customerName comes back neutralised in export ───────

import express from 'express';
import request from 'supertest';
import { exportData } from '../../controllers/dataExport.controller.js';
import { auditMiddleware } from '../../middleware/audit.middleware.js';
import AdmZip from 'adm-zip';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: '000000000000000000000001', restaurantId: req.headers['x-test-rid'] };
    next();
  });
  app.get('/me/data/export', auditMiddleware('export.full'), exportData);
  return app;
}

test('malicious customerName is prefixed with apostrophe in exported orders.csv', async () => {
  const rid = new mongoose.Types.ObjectId();
  await Order.create({
    restaurantId: rid,
    orderNumber: 'INJ-001',
    orderType: 'dine_in',
    total: 100,
    customerName: '=SYSTEM("rm -rf /")',
    items: [{ name: 'Chai', quantity: 1, price: 100 }],
  });

  const app = makeApp();
  const res = await request(app)
    .get('/me/data/export')
    .set('x-test-rid', String(rid))
    .buffer(true)
    .parse((res, fn) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => fn(null, Buffer.concat(chunks)));
    });

  expect(res.status).toBe(200);

  // Extract orders.csv from the zip
  const zip = new AdmZip(res.body);
  const entry = zip.getEntry('orders.csv');
  expect(entry).toBeTruthy();
  const csv = entry.getData().toString('utf8');

  // Must contain the escaped form
  expect(csv).toContain("'=SYSTEM");
  // Must NOT contain a bare formula-leading cell value
  expect(csv).not.toMatch(/,=SYSTEM/);
  expect(csv).not.toMatch(/^=SYSTEM/m);
});

test('normal customerName is not mangled in exported orders.csv', async () => {
  const rid = new mongoose.Types.ObjectId();
  await Order.create({
    restaurantId: rid,
    orderNumber: 'SAFE-001',
    orderType: 'dine_in',
    total: 200,
    customerName: 'Ramesh Patel',
    items: [{ name: 'Dosa', quantity: 2, price: 100 }],
  });

  const app = makeApp();
  const res = await request(app)
    .get('/me/data/export')
    .set('x-test-rid', String(rid))
    .buffer(true)
    .parse((res, fn) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => fn(null, Buffer.concat(chunks)));
    });

  expect(res.status).toBe(200);
  const zip = new AdmZip(res.body);
  const entry = zip.getEntry('orders.csv');
  const csv = entry.getData().toString('utf8');

  // Normal name should appear verbatim
  expect(csv).toContain('Ramesh Patel');
  // Should NOT be prefixed with apostrophe
  expect(csv).not.toContain("'Ramesh Patel");
});
