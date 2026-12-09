import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Mock audit
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

// Mock auth
vi.mock('../../middleware/auth.middleware.js', () => ({
  requireOwnerOrManager: (_req, _res, next) => next(),
  requireOwner: (_req, _res, next) => next(),
}));

// Mock runner + firstPulse to keep import route from running real logic
vi.mock('../../services/connect/runner.service.js', () => ({ runImport: vi.fn() }));
vi.mock('../../services/connect/firstPulse.service.js', () => ({ buildFirstPulse: vi.fn() }));

import connectRoutes from '../../routes/connect.routes.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/connect', connectRoutes);
  return app;
}

// ─── GET /consent/dpa edge cases ─────────────────────────────────────────────

test('GET /consent/dpa?version=v0.1 → 200 with text/markdown body', async () => {
  const app = makeApp();
  const res = await request(app).get('/api/v1/connect/consent/dpa?version=v0.1');
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/text\/markdown/);
  expect(res.headers['x-dpa-version']).toBe('v0.1');
  expect(res.text.length).toBeGreaterThan(0);
});

test('GET /consent/dpa (no version param) → defaults to v0.1', async () => {
  const app = makeApp();
  const res = await request(app).get('/api/v1/connect/consent/dpa');
  expect(res.status).toBe(200);
  // default is v0.1
  expect(res.headers['x-dpa-version']).toBe('v0.1');
});

test('GET /consent/dpa?version=v0.99.999 (valid format, does not exist) → 404 DPA_VERSION_UNKNOWN', async () => {
  const app = makeApp();
  const res = await request(app).get('/api/v1/connect/consent/dpa?version=v0.99.999');
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('DPA_VERSION_UNKNOWN');
});

test('GET /consent/dpa?version=../../../etc/passwd → 404 (path traversal blocked)', async () => {
  const app = makeApp();
  // The controller strips non-[a-z0-9.\-] chars: ../ → '' then 'etc' + 'passwd' remain
  // After stripping, safeVersion will be something like 'etcpasswd', which won't match any file
  const res = await request(app).get('/api/v1/connect/consent/dpa?version=../../../etc/passwd');
  expect(res.status).toBe(404);
  // Should NOT serve /etc/passwd
  expect(res.text).not.toContain('root:');
  expect(res.text).not.toContain('/bin/bash');
});

test('GET /consent/dpa?version=<script>alert(1)</script> → 404 (special chars stripped)', async () => {
  const app = makeApp();
  const res = await request(app).get('/api/v1/connect/consent/dpa?version=%3Cscript%3Ealert%281%29%3C%2Fscript%3E');
  expect(res.status).toBe(404);
  // Must not crash or reflect script tag
  expect(res.body.code).toBe('DPA_VERSION_UNKNOWN');
});

test('GET /consent/dpa?version=v0.1 content-type is text/markdown', async () => {
  const app = makeApp();
  const res = await request(app).get('/api/v1/connect/consent/dpa?version=v0.1');
  expect(res.status).toBe(200);
  // Verify Content-Type header specifically
  expect(res.headers['content-type']).toMatch(/text\/markdown/);
});
