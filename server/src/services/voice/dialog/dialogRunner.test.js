import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDialogRunner } from './dialogRunner.js';
import { createQuestion } from './dialogMachine.js';

const T0 = 1_000_000;

function harness({ questions = [] } = {}) {
  const saved = [];
  const whispers = [];
  const writes = [];
  const surfaced = [];
  const store = {
    async findDue() { return questions.filter((q) => q.phase !== 'answered'); },
    async findOpenFor(staffId) {
      return questions.find((q) => q.askedOf === String(staffId) && q.phase === 'asked') || null;
    },
    async save(s) {
      saved.push(s);
      const i = questions.findIndex((q) => q.id === s.id);
      if (i >= 0) questions[i] = s;
    },
    async create(s) { questions.push(s); return s; },
  };
  const whisperer = { whisper: async (a) => { whispers.push(a); } };
  const applyWrite = async (a) => { writes.push(a); };
  const surface = async (a) => { surfaced.push(a); };
  return {
    runner: createDialogRunner({ store, whisperer, applyWrite, surface, now: () => T0 }),
    saved, whispers, writes, surfaced, questions,
  };
}

describe('dialog runner', () => {
  it('a due question whispers to the person asked', async () => {
    const q = createQuestion({
      id: 'q1', askedOf: 's1', about: { orderId: 'o1' },
      expecting: 'item_ready', escalateTo: 'h1', firstAskAt: T0,
    });
    const h = harness({ questions: [q] });
    await h.runner.tick();
    assert.equal(h.whispers.length, 1);
    assert.equal(h.whispers[0].staffId, 's1');
    assert.equal(h.whispers[0].lineId, 'ask_item_ready');
    assert.equal(h.whispers[0].priority, 'routine');
  });

  it('an escalation is whispered as urgent so it interrupts', async () => {
    const spent = {
      ...createQuestion({
        id: 'q1', askedOf: 's1', about: { orderId: 'o1' },
        expecting: 'item_ready', escalateTo: 'h1', firstAskAt: T0,
      }),
      phase: 'asked', asksUsed: 4,
    };
    const h = harness({ questions: [spent] });
    await h.runner.tick();
    assert.equal(h.whispers.length, 1);
    assert.equal(h.whispers[0].staffId, 'h1');
    assert.equal(h.whispers[0].priority, 'urgent');
    assert.equal(h.writes.length, 0, 'escalating must not invent a status');
  });

  it('solo: a dropped question is surfaced on screen, never whispered into the void', async () => {
    const spent = {
      ...createQuestion({
        id: 'q1', askedOf: 'owner1', about: { orderId: 'o1' },
        expecting: 'item_ready', escalateTo: null, firstAskAt: T0,
      }),
      phase: 'asked', asksUsed: 4,
    };
    const h = harness({ questions: [spent] });
    await h.runner.tick();
    assert.equal(h.surfaced.length, 1);
    assert.deepEqual(h.surfaced[0].about, { orderId: 'o1' });
    assert.equal(h.whispers.length, 0);
  });

  it('a reply from the asked person applies the write', async () => {
    const q = {
      ...createQuestion({
        id: 'q1', askedOf: 's1', about: { orderId: 'o1' },
        expecting: 'item_ready', firstAskAt: T0,
      }),
      phase: 'asked', asksUsed: 1, replyOpenUntil: T0 + 90_000,
    };
    const h = harness({ questions: [q] });
    await h.runner.onReply({ from: 's1', intent: 'done', woken: false });
    assert.equal(h.writes.length, 1);
    assert.deepEqual(h.writes[0].about, { orderId: 'o1' });
  });

  it('a reply with no open question writes nothing', async () => {
    const h = harness({ questions: [] });
    await h.runner.onReply({ from: 's1', intent: 'done', woken: true });
    assert.equal(h.writes.length, 0);
  });

  it('ask() persists the question with its tenant', async () => {
    const h = harness();
    await h.runner.ask({
      id: 'q9', restaurantId: 'r1', askedOf: 's1', about: { orderId: 'o1' },
      expecting: 'item_ready', escalateTo: 'h1',
    });
    assert.equal(h.questions.length, 1);
    assert.equal(h.questions[0].restaurantId, 'r1');
    assert.equal(h.questions[0].phase, 'pending');
  });
});
