/**
 * B5.1 (#210) — reading a `messages.upsert` from Baileys.
 *
 * The platform session was send-only until now, so every shape here is new
 * ground. The payloads are the ones Baileys 7 actually emits: a plain
 * `conversation`, a quoted `extendedTextMessage`, the ephemeral and view-once
 * wrappers a disappearing-messages chat puts around both, and the group,
 * broadcast, own-message and history-sync traffic that must be dropped before
 * anything downstream sees it.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readUpsert } from './inbound.js';

const PHONE = '919812345678';
const JID = `${PHONE}@s.whatsapp.net`;

const upsert = (messages, type = 'notify') => ({ type, messages });
const msg = ({ key = {}, ...rest } = {}) => ({
  messageTimestamp: 1763040000,
  pushName: 'Sahil',
  ...rest,
  key: { remoteJid: JID, fromMe: false, id: 'BAE5A1B2C3D4E5F6', ...key },
});

describe('readUpsert', () => {
  test('a plain text reply', () => {
    const out = readUpsert(upsert([msg({ message: { conversation: '4' } })]));
    assert.equal(out.length, 1);
    assert.equal(out[0].phone, PHONE);
    assert.equal(out[0].text, '4');
    assert.equal(out[0].id, 'BAE5A1B2C3D4E5F6');
    assert.equal(out[0].pushName, 'Sahil');
  });

  test('a reply quoting Chotu\'s own message', () => {
    const out = readUpsert(upsert([msg({
      message: {
        extendedTextMessage: {
          text: 'band karo',
          contextInfo: { stanzaId: 'X', participant: '919000000000@s.whatsapp.net' },
        },
      },
    })]));
    assert.deepEqual(out.map((m) => m.text), ['band karo']);
  });

  test('the disappearing-messages wrapper is unwrapped, not dropped', () => {
    const out = readUpsert(upsert([msg({
      message: { ephemeralMessage: { message: { conversation: '3' } } },
    })]));
    assert.deepEqual(out.map((m) => m.text), ['3']);
  });

  test('the view-once wrapper too', () => {
    const out = readUpsert(upsert([msg({
      message: { viewOnceMessageV2: { message: { extendedTextMessage: { text: 'kam' } } } },
    })]));
    assert.deepEqual(out.map((m) => m.text), ['kam']);
  });

  test('a group message is never read — Chotu answers people, not rooms', () => {
    const out = readUpsert(upsert([msg({
      key: { remoteJid: '120363012345678901@g.us', participant: JID },
      message: { conversation: '4' },
    })]));
    assert.deepEqual(out, []);
  });

  test('a status/broadcast post is never read', () => {
    for (const remoteJid of ['status@broadcast', '919812345678@broadcast']) {
      assert.deepEqual(readUpsert(upsert([msg({ key: { remoteJid }, message: { conversation: '4' } })])), []);
    }
  });

  test('our own outgoing message is never read back as a reply', () => {
    const out = readUpsert(upsert([msg({ key: { fromMe: true }, message: { conversation: '4' } })]));
    assert.deepEqual(out, []);
  });

  test('history sync (type "append") is never read — those are old messages', () => {
    const out = readUpsert(upsert([msg({ message: { conversation: '4' } })], 'append'));
    assert.deepEqual(out, []);
  });

  test('a message with no text at all is dropped', () => {
    const shapes = [
      { imageMessage: { mimetype: 'image/jpeg' } },
      { reactionMessage: { text: '❤', key: {} } },
      { protocolMessage: { type: 0 } },
      { audioMessage: { ptt: true } },
      {},
    ];
    for (const message of shapes) {
      assert.deepEqual(readUpsert(upsert([msg({ message })])), [], JSON.stringify(message));
    }
    assert.deepEqual(readUpsert(upsert([msg({ message: null })])), []);
  });

  test('a caption is not a reply — only a message whose whole body is text', () => {
    const out = readUpsert(upsert([msg({
      message: { imageMessage: { mimetype: 'image/jpeg', caption: '4' } },
    })]));
    assert.deepEqual(out, []);
  });

  test('the device suffix on a jid is not part of the phone number', () => {
    const out = readUpsert(upsert([msg({
      key: { remoteJid: `${PHONE}:12@s.whatsapp.net` }, message: { conversation: '5' },
    })]));
    assert.deepEqual(out.map((m) => m.phone), [PHONE]);
  });

  test('a @lid sender is read from senderPn, which is the real number', () => {
    const out = readUpsert(upsert([msg({
      key: { remoteJid: '198765432101234@lid', senderPn: JID }, message: { conversation: '2' },
    })]));
    assert.deepEqual(out.map((m) => m.phone), [PHONE]);
  });

  test('a @lid sender with no senderPn is dropped — a lid is not a phone number', () => {
    const out = readUpsert(upsert([msg({
      key: { remoteJid: '198765432101234@lid' }, message: { conversation: '2' },
    })]));
    assert.deepEqual(out, []);
  });

  test('several messages in one upsert are all read, in order', () => {
    const out = readUpsert(upsert([
      msg({ key: { id: 'A' }, message: { conversation: '4' } }),
      msg({ key: { remoteJid: '120363000000000000@g.us' }, message: { conversation: 'x' } }),
      msg({ key: { id: 'B' }, message: { conversation: 'stop' } }),
    ]));
    assert.deepEqual(out.map((m) => [m.id, m.text]), [['A', '4'], ['B', 'stop']]);
  });

  test('a malformed payload returns nothing instead of throwing', () => {
    for (const bad of [undefined, null, {}, { messages: null }, { type: 'notify', messages: 'x' }, { type: 'notify', messages: [null, 7] }]) {
      assert.deepEqual(readUpsert(bad), []);
    }
  });

  test('text is returned exactly as it arrived — the parser does the normalising', () => {
    const out = readUpsert(upsert([msg({ message: { conversation: '  Band Karo!  ' } })]));
    assert.equal(out[0].text, '  Band Karo!  ');
  });
});
