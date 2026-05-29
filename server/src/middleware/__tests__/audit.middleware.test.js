import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));
import { auditWrite } from '../../services/audit.service.js';
import { auditMiddleware } from '../audit.middleware.js';

beforeEach(() => { auditWrite.mockClear(); });

test('middleware writes audit log after successful response', async () => {
  const app = express();
  app.get('/x', auditMiddleware('read.orders'), (req, res) => {
    req.auditTargetCount = 7;
    res.json({ ok: true });
  });
  await request(app).get('/x').expect(200);
  // res.on('finish') fires asynchronously; allow microtask flush
  await new Promise(r => setImmediate(r));
  expect(auditWrite).toHaveBeenCalledWith(expect.objectContaining({
    action: 'read.orders',
    targetCount: 7,
  }));
});

test('middleware does not write on 5xx responses', async () => {
  const app = express();
  app.get('/x', auditMiddleware('read.orders'), (req, res) => res.status(500).end());
  await request(app).get('/x');
  await new Promise(r => setImmediate(r));
  expect(auditWrite).not.toHaveBeenCalled();
});

test('middleware reads actorType, actorId, ip, userAgent from req', async () => {
  const app = express();
  app.set('trust proxy', true);
  app.get('/x', (req, _res, next) => { req.user = { id: 'u1', restaurantId: 'r1' }; next(); }, auditMiddleware('read.brain.pulse'), (_req, res) => res.json({ ok: true }));
  await request(app).get('/x').set('User-Agent', 'TestAgent/1.0').expect(200);
  await new Promise(r => setImmediate(r));
  const call = auditWrite.mock.calls[0][0];
  expect(call.actorType).toBe('user');
  expect(call.actorId).toBe('u1');
  expect(call.userAgent).toBe('TestAgent/1.0');
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

test('middleware on 5xx response → audit NOT written', async () => {
  const app = express();
  app.get('/x', auditMiddleware('read.orders'), (_req, res) => res.status(500).end());
  await request(app).get('/x');
  await new Promise(r => setImmediate(r));
  expect(auditWrite).not.toHaveBeenCalled();
});

test('middleware on 4xx response → audit IS written (only 5xx skipped)', async () => {
  const app = express();
  app.get('/x', auditMiddleware('read.orders'), (_req, res) => res.status(404).json({ error: 'not found' }));
  await request(app).get('/x');
  await new Promise(r => setImmediate(r));
  expect(auditWrite).toHaveBeenCalledWith(expect.objectContaining({
    action: 'read.orders',
    metadata: expect.objectContaining({ statusCode: 404 }),
  }));
});

test('middleware with no req.user → actorType is "system"', async () => {
  const app = express();
  // No user attached — should fall through to 'system'
  app.get('/x', auditMiddleware('system.action'), (_req, res) => res.json({ ok: true }));
  await request(app).get('/x').expect(200);
  await new Promise(r => setImmediate(r));
  const call = auditWrite.mock.calls[0][0];
  expect(call.actorType).toBe('system');
  expect(call.actorId).toBeUndefined();
});
