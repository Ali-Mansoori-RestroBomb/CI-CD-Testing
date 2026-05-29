import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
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

test('GET /agent/imports/:id returns status for the agent\'s own restaurant', async () => {
  const r = await Restaurant.create({
    name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-1', agentId: 'a1', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
  const ci = await ConnectImport.create({ restaurantId: r._id, status: 'ingesting' });
  const res = await request(app()).get(`/api/v1/connect/agent/imports/${ci._id}`).set('X-Connect-Agent-Token', 'tok-1');
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('ingesting');
});

test('GET /agent/imports/:id for another restaurant\'s import → 404', async () => {
  const r = await Restaurant.create({
    name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-1', agentId: 'a1', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
  const otherCi = await ConnectImport.create({ restaurantId: new mongoose.Types.ObjectId(), status: 'completed' });
  const res = await request(app()).get(`/api/v1/connect/agent/imports/${otherCi._id}`).set('X-Connect-Agent-Token', 'tok-1');
  expect(res.status).toBe(404);
});
