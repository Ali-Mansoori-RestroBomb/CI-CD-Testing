import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll } from 'vitest';
import Restaurant from '../../models/Restaurant.js';
import { requireConnectAgent } from '../connectAgent.middleware.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

function app() {
  const a = express();
  a.get('/x', requireConnectAgent, (req, res) => res.json({ rid: String(req.restaurant._id), agentId: req.connectAgentId }));
  return a;
}

test('rejects missing token with 401', async () => {
  const res = await request(app()).get('/x');
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_TOKEN_MISSING');
});

test('rejects unknown token with 401', async () => {
  const res = await request(app()).get('/x').set('X-Connect-Agent-Token', 'nope');
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('AGENT_REVOKED');
});

test('accepts a valid token and sets req.restaurant + req.connectAgentId', async () => {
  const r = await Restaurant.create({
    name: 'R', owner: { name: 'n', email: 'a@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-abc', agentId: 'agent-1', platform: 'chrome', installedAt: new Date(), lastSeenAt: new Date() }],
  });
  const res = await request(app()).get('/x').set('X-Connect-Agent-Token', 'tok-abc');
  expect(res.status).toBe(200);
  expect(res.body.rid).toBe(String(r._id));
  expect(res.body.agentId).toBe('agent-1');
});

test('updates lastSeenAt on the matched agent', async () => {
  const old = new Date(Date.now() - 3600_000);
  const r = await Restaurant.create({
    name: 'R2', owner: { name: 'n', email: 'a2@b.c', phone: '1', passwordHash: 'h' },
    connectAgents: [{ token: 'tok-xyz', agentId: 'agent-2', platform: 'chrome', installedAt: old, lastSeenAt: old }],
  });
  await request(app()).get('/x').set('X-Connect-Agent-Token', 'tok-xyz');
  // lastSeenAt bump is fire-and-forget; allow a tick
  await new Promise((r2) => setTimeout(r2, 100));
  const fresh = await Restaurant.findById(r._id);
  expect(fresh.connectAgents[0].lastSeenAt.getTime()).toBeGreaterThan(old.getTime());
});
