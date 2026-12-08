import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeKdsVoiceController } from '../kdsVoice.controller.js';
import { makeScopeGate } from '../../services/chotu/voiceGate.js';

function fakeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
}

const stt = {
  transcribe: async () => ({ transcript: 'ho gaya' }),
};

const tts = {
  synthesize: async () => ({ audio: Buffer.from('WAVDATA') }),
};

const loadOrder = async (rid, oid) =>
  oid === 'o1'
    ? {
        _id: 'o1',
        status: 'preparing',
        tableNumber: 4,
        items: [{ name: 'Americano', quantity: 1 }],
    }
    : null;

const loadVoiceSettings = async () => ({
  mode: 'smart',
  voice: { enabled: true },
});

// Controlled spine for unit tests.
// This does not start the real socket or MongoDB services.
const fakeSpine = {
  runner: {
    onReply: async () => ({
      state: { phase: 'answered' },
      actions: [],
    }),
  },
};

const ctrl = makeKdsVoiceController({
  stt,
  tts,
  loadOrder,
  loadVoiceSettings,
});

describe('kdsVoice controller', () => {
  it('utterance → transcript + command intent', async () => {
    const req = {
      params: { restaurantId: 'r1' },
      user: { restaurantId: 'r1' },
      body: Buffer.from('wav'),
    };

    const res = fakeRes();

    await ctrl.postUtterance(req, res, () => {});

    assert.equal(res.body.transcript, 'ho gaya');
    assert.equal(res.body.kind, 'command');
    assert.equal(res.body.intent, 'done');
  });

  it('utterance rejects a foreign restaurant', async () => {
    const req = {
      params: { restaurantId: 'r2' },
      user: { restaurantId: 'r1' },
      body: Buffer.from('wav'),
    };

    const res = fakeRes();

    await ctrl.postUtterance(req, res, () => {});

    assert.equal(res.statusCode, 403);
  });

  it('callout → text + base64 audio', async () => {
    const req = {
      params: { restaurantId: 'r1' },
      user: { restaurantId: 'r1' },
      body: { orderId: 'o1' },
    };

    const res = fakeRes();

    await ctrl.postCallout(req, res, () => {});

    assert.match(res.body.text, /Americano/);
    assert.equal(
      Buffer.from(res.body.audioBase64, 'base64').toString(),
      'WAVDATA',
    );
  });

  it('callout 404 for an unknown order', async () => {
    const req = {
      params: { restaurantId: 'r1' },
      user: { restaurantId: 'r1' },
      body: { orderId: 'zzz' },
    };

    const res = fakeRes();

    await ctrl.postCallout(req, res, () => {});

    assert.equal(res.statusCode, 404);
  });

  it('utterance 403s when voice is disabled', async () => {
    const gated = makeKdsVoiceController({
      stt,
      tts,
      loadOrder,
      loadVoiceSettings: async () => ({
        mode: 'smart',
        voice: { enabled: false },
      }),
    });

    const req = {
      params: { restaurantId: 'r1' },
      user: { restaurantId: 'r1' },
      body: Buffer.from('wav'),
    };

    const res = fakeRes();

    await gated.postUtterance(req, res, () => {});

    assert.equal(res.statusCode, 403);
  });

  it('callout 403s when not in smart mode', async () => {
    const gated = makeKdsVoiceController({
      stt,
      tts,
      loadOrder,
      loadVoiceSettings: async () => ({
        mode: 'normal',
        voice: { enabled: true },
      }),
    });

    const req = {
      params: { restaurantId: 'r1' },
      user: { restaurantId: 'r1' },
      body: { orderId: 'o1' },
    };

    const res = fakeRes();

    await gated.postCallout(req, res, () => {});

    assert.equal(res.statusCode, 403);
  });
});

// C3 — the surface comes from req.user.role, not from the endpoint.
describe('kdsVoice controller — role is the surface (C3)', () => {
  const say = (transcript) =>
    makeKdsVoiceController({
      stt: { transcribe: async () => ({ transcript }) },
      tts,
      loadOrder,
      loadVoiceSettings,
      loadSpine: () => fakeSpine,
    });

  const run = async (transcript, role) => {
    const req = {
      params: { restaurantId: 'r1' },
      user: { restaurantId: 'r1', role },
      body: Buffer.from('wav'),
    };

    const res = fakeRes();

    await say(transcript).postUtterance(req, res, () => {});

    return res.body;
  };

  it('a chef gets kitchen grammar', async () => {
    assert.equal((await run('ho gaya', 'kitchen')).intent, 'done');
  });

  it("a chef does not get the captain's grammar", async () => {
    assert.notEqual(
      (await run('punch kar do', 'kitchen')).intent,
      'punch',
    );
  });

  it('a floor role on this endpoint gets floor grammar', async () => {
    assert.equal(
      (await run('punch kar do', 'manager')).intent,
      'punch',
    );
  });
});

// C9 — a chef is refused what the KDS would not show them.
describe('kdsVoice controller — scope (C9)', () => {
  const run = async (transcript, role, audits) => {
    const ctrl = makeKdsVoiceController({
      stt: { transcribe: async () => ({ transcript }) },
      tts,
      loadOrder,
      loadVoiceSettings,
      loadSpine: () => fakeSpine,
      scopeGate: makeScopeGate({
        loadRestaurant: async () => null,
        audit: async (row) => {
          audits.push(row);
        },
      }),
    });

    const req = {
      params: { restaurantId: 'r1' },
      user: { restaurantId: 'r1', role, id: 'chef1' },
      body: Buffer.from('wav'),
    };

    const res = fakeRes();

    await ctrl.postUtterance(req, res, () => {});

    return res.body;
  };

  it('chef "Table 4 ka bill kitna hai?" is refused and audited', async () => {
    const audits = [];

    const body = await run(
      'Table 4 ka bill kitna hai?',
      'kitchen',
      audits,
    );

    assert.equal(body.kind, 'refused');
    assert.equal(body.intent, null);
    assert.doesNotMatch(body.speak, /\d/);
    assert.equal(audits[0].domain, 'tables');
  });

  it('chef "ho gaya" still marks done', async () => {
    const audits = [];

    const body = await run('ho gaya', 'kitchen', audits);

    assert.equal(body.intent, 'done');
    assert.equal(audits.length, 0);
  });
});

describe('kdsVoice controller — chef menu questions (PRD §5.1, §7)', () => {
  it('chef "special kya hai" is not refused', async () => {
    const audits = [];

    const ctrl = makeKdsVoiceController({
      stt: {
        transcribe: async () => ({ transcript: 'Special kya hai?' }),
      },
      tts,
      loadOrder,
      loadVoiceSettings,
      scopeGate: makeScopeGate({
        loadRestaurant: async () => null,
        audit: async (row) => {
          audits.push(row);
        },
      }),
    });

    const req = {
      params: { restaurantId: 'r1' },
      user: { restaurantId: 'r1', role: 'kitchen', id: 'chef1' },
      body: Buffer.from('wav'),
    };

    const res = fakeRes();

    await ctrl.postUtterance(req, res, () => {});

    assert.notEqual(res.body.kind, 'refused');
    assert.equal(audits.length, 0);
  });
});