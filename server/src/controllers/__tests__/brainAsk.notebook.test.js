import { test, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

vi.mock('../../services/brainBudget.js', () => ({
  checkAndIncrementBrainBudget: vi.fn().mockResolvedValue({ allowed: true }),
}));

const { default: Restaurant } = await import('../../models/Restaurant.js');
const { default: ChotuNote } = await import('../../models/ChotuNote.js');
const ctrl = await import('../brain.controller.js');

let mongo;
let rid;
let staffId;
let askMock;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

afterAll(async () => {
  ctrl.__setBrainForTest(null);
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), ChotuNote.deleteMany({})]);

  const restaurant = await Restaurant.create({
    name: 'Notebook Test Cafe',
    owner: {
      name: 'Test Owner',
      email: `notebook-${Date.now()}@example.test`,
      phone: '9000000000',
      passwordHash: 'test-hash',
    },
    plan: {
      tier: 'custom',
      isActive: true,
      featureOverrides: { brainAsk: true },
    },
  });

  rid = restaurant._id.toString();
  staffId = new mongoose.Types.ObjectId().toString();
  askMock = vi.fn().mockResolvedValue({ answer: 'Notebook context received' });
  ctrl.__setBrainForTest({ ask: askMock });
});

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

for (const role of ['owner', 'manager']) {
  test(`${role} can Ask Chotu with sanitized Notebook and selected-note context`, async () => {
    const note = await ChotuNote.create({
      restaurantId: rid,
      staffId,
      kind: 'alert',
      topic: 'sales',
      title: 'Sales insight',
      body: 'Sales increased today',
      source: 'brain-insights',
      businessDay: '2026-11-26',
      dedupeKey: `ask-${role}-${staffId}`,
      facts: {
        brainPanel: 'pulse',
        category: 'sales',
        value: 1200,
        secret: 'must not pass',
      },
    });

    const req = {
      user: { id: staffId, role, restaurantId: rid },
      params: { restaurantId: rid },
      body: {
        question: 'Summarise today',
        noteId: String(note._id),
        notebookContext: {
          active_view: 'aaj',
          active_panel: 'sales',
          business_day: '2026-11-26',
          daily_summary: {
            score: 82,
            reasons: ['Sales increased', 123, 'Orders increased'],
            myReply: 'Reviewed today',
          },
          ignored_field: 'must-not-forward',
        },
      },
    };
    const res = mockRes();

    await ctrl.askOwner(req, res, (error) => {
      throw error;
    });

    expect(res.statusCode).toBe(200);
    expect(askMock).toHaveBeenCalledTimes(1);

    const payload = askMock.mock.calls[0][0];
    expect(payload.question).toBe('Summarise today');
    expect(payload.notebook_context).toEqual({
      active_view: 'aaj',
      active_panel: 'sales',
      business_day: '2026-11-26',
      daily_summary: {
        score: 82,
        reasons: ['Sales increased', 'Orders increased'],
        myReply: 'Reviewed today',
      },
      selected_note: {
        id: String(note._id),
        title: 'Sales insight',
        body: 'Sales increased today',
        kind: 'alert',
        topic: 'sales',
        source: 'brain-insights',
        deepLink: null,
        businessDay: '2026-11-26',
        facts: {
          brainPanel: 'pulse',
          category: 'sales',
          value: 1200,
        },
      },
    });
    expect(payload.notebook_context.ignored_field).toBeUndefined();
    expect(payload.notebook_context.selected_note.facts.secret).toBeUndefined();
  });
}



test.each([
  ['another staff member', () => ({ restaurantId: rid, staffId: new mongoose.Types.ObjectId().toString() })],
  ['another outlet', () => ({ restaurantId: new mongoose.Types.ObjectId().toString(), staffId })],
])('Ask Chotu cannot retrieve a selected note belonging to %s', async (_label, ownerFields) => {
  const note = await ChotuNote.create({
    ...ownerFields(),
    kind: 'alert',
    topic: 'sales',
    title: 'Private note',
    body: 'Private content',
    source: 'brain-insights',
    businessDay: '2026-11-26',
    dedupeKey: `foreign-${new mongoose.Types.ObjectId()}`,
  });

  const req = {
    user: { id: staffId, role: 'owner', restaurantId: rid },
    params: { restaurantId: rid },
    body: { question: 'Summarise this note', noteId: String(note._id) },
  };
  const res = mockRes();

  await ctrl.askOwner(req, res, (error) => {
    throw error;
  });

  expect(res.statusCode).toBe(404);
  expect(askMock).not.toHaveBeenCalled();
});
