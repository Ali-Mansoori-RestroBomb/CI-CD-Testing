import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { closeGuestWindow } from '../guestWindowClose.js';

const fakeIo = () => {
  const sent = [];
  return { sent, to: (room) => ({ emit: (ev, p) => sent.push([room, ev, p]) }) };
};
const model = (flags) => ({ findById: () => ({ select: () => ({ lean: async () => (flags ? { flags } : null) }) }) });

describe('F6 — the punch closes the guest window', () => {
  it('tells the captain who punched, for that table', async () => {
    const io = fakeIo();
    assert.equal(await closeGuestWindow(io, 'r1', { punchedBy: 'cap1', tableNumber: 4 }, model({ posVoiceGuestAssist: true })), true);
    assert.deepEqual(io.sent, [['staff:cap1', 'voice:guest_window_close', { table: 4 }]]);
  });

  it('no table on the order → table null (closes any window on that phone)', async () => {
    const io = fakeIo();
    await closeGuestWindow(io, 'r1', { punchedBy: 'cap1' }, model({ posVoiceGuestAssist: true }));
    assert.deepEqual(io.sent[0][2], { table: null });
  });

  it('flag off, no punchedBy, or no io → nothing sent', async () => {
    const io = fakeIo();
    assert.equal(await closeGuestWindow(io, 'r1', { punchedBy: 'cap1', tableNumber: 4 }, model({})), false);
    assert.equal(await closeGuestWindow(io, 'r1', { tableNumber: 4 }, model({ posVoiceGuestAssist: true })), false);
    assert.equal(await closeGuestWindow(null, 'r1', { punchedBy: 'cap1' }, model({ posVoiceGuestAssist: true })), false);
    assert.equal(io.sent.length, 0);
  });
});
