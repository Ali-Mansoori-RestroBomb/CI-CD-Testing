// client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { renderHook, act } from '@testing-library/react';
import useSlingPosVoice from '../useSlingPosVoice.js';

test('an utterance posts WAV and fires onAction with the action + transcript', async () => {
  let speechEnd;
  const actions = [];
  const createVad = async ({ onSpeechEnd }) => { speechEnd = onSpeechEnd; return { start() {}, pause() {}, destroy() {} }; };
  const postUtterance = async () => ({ transcript: 'do cutting', kind: 'command', action: { action: 'add_line', itemId: 'm3', qty: 2 } });
  renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, onAction: (a) => actions.push(a),
    createVad, postUtterance, autoStart: true,
  }));
  await act(async () => { await Promise.resolve(); });   // let autoStart create the VAD
  await act(async () => { await speechEnd(new Float32Array(1600)); });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action.action, 'add_line');
  assert.equal(actions[0].transcript, 'do cutting');
});
