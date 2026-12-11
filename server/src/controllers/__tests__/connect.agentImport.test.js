import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { vi, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';

vi.mock('../../services/connect/runner.service.js', () => ({ runImport: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../services/audit.service.js', () => ({ auditWrite: vi.fn() }));

import Restaurant from '../../models/Restaurant.js';
import ConnectImport from '../../models/ConnectImport.js';
import connectRoutes from '../../routes/connect.routes.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); await ConnectImport.deleteMany({}); });

function app() {
  const a = express();
  a.use('/api/v1/connect', connectRoutes);
  return a;
}

async function makeRestaurantWithAgentAndConsent() {
  return Restaurant.create({
    name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
    connect: { dpa: { acceptedAt: new Date(), version: 'v0.1' }, minorAttestation: { acceptedAt: new Date(), version: 'v0.1' } },
    connectAgents: [{ token: 'tok-1', agentId: 'agent-1', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
}

test('agent upload without token → 401', async () => {
  const res = await request(app())
    .post('/api/v1/connect/agent/imports')
    .attach('files', Buffer.from('a,b\n1,2'), 'orders.csv');
  expect(res.status).toBe(401);
});

test('agent upload with valid token → 200 + creates ConnectImport for that restaurant', async () => {
  const r = await makeRestaurantWithAgentAndConsent();
  const res = await request(app())
    .post('/api/v1/connect/agent/imports')
    .set('X-Connect-Agent-Token', 'tok-1')
    .attach('files', Buffer.from('a,b\n1,2'), 'orders.csv');
  expect(res.status).toBe(200);
  expect(res.body.importId).toBeTruthy();
  const ci = await ConnectImport.findById(res.body.importId);
  expect(String(ci.restaurantId)).toBe(String(r._id));
});

test('agent upload before DPA accepted → 412', async () => {
  await Restaurant.create({
    name: 'R3', owner: { name: 'n', email: 'a3@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-3', agentId: 'agent-3', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
  const res = await request(app())
    .post('/api/v1/connect/agent/imports')
    .set('X-Connect-Agent-Token', 'tok-3')
    .attach('files', Buffer.from('a,b\n1,2'), 'orders.csv');
  expect(res.status).toBe(412);
  expect(res.body.code).toBe('DPA_NOT_ACCEPTED');
});
