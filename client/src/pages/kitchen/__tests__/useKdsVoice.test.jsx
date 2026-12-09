import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import useKdsVoice from '../voice/useKdsVoice.js';

function fakeVadFactory() {
  let cb = null;
  const ctrl = { start: vi.fn(), pause: vi.fn(), destroy: vi.fn(), emit: (audio) => cb(audio) };
  return { create: async ({ onSpeechEnd }) => { cb = onSpeechEnd; return ctrl; }, ctrl };
}

describe('useKdsVoice', () => {
  it('start() wires VAD; an utterance posts audio and dispatches the command', async () => {
    const vad = fakeVadFactory();
    const postUtterance = vi.fn(async () => ({ transcript: 'ho gaya', kind: 'command', intent: 'done' }));
    const onCommand = vi.fn();
    const { result } = renderHook(() =>
      useKdsVoice({ restaurantId: 'r1', plan: null, enabled: true, onCommand,
        createVad: vad.create, postUtterance, fetchCallout: vi.fn(), playAudio: vi.fn() })
    );
    await act(async () => { await result.current.start(); });
    expect(result.current.voiceOn).toBe(true);
    await act(async () => { await vad.ctrl.emit(new Float32Array([0.1, -0.1])); });
    expect(postUtterance).toHaveBeenCalledWith('r1', expect.any(Blob));
    expect(onCommand).toHaveBeenCalledWith('done');
    expect(result.current.lastHeard).toBe('ho gaya');
  });

  it('mute suppresses dispatch', async () => {
    const vad = fakeVadFactory();
    const postUtterance = vi.fn(async () => ({ transcript: 'x', kind: 'unknown' }));
    const onCommand = vi.fn();
    const { result } = renderHook(() =>
      useKdsVoice({ restaurantId: 'r1', plan: null, enabled: true, onCommand,
        createVad: vad.create, postUtterance, fetchCallout: vi.fn(), playAudio: vi.fn() })
    );
    await act(async () => { await result.current.start(); });
    act(() => { result.current.toggleMute(); });
    await act(async () => { await vad.ctrl.emit(new Float32Array([0.1])); });
    expect(postUtterance).not.toHaveBeenCalled();
  });

  it('fires a callout when the cook-next order changes', async () => {
    const vad = fakeVadFactory();
    const fetchCallout = vi.fn(async () => ({ text: 'Next', audioBase64: 'AAA=' }));
    const playAudio = vi.fn();
    const plan = { lanes: [{ tickets: [{ id: 'o9', isNext: true }] }] };
    renderHook(() =>
      useKdsVoice({ restaurantId: 'r1', plan, enabled: true, onCommand: vi.fn(),
        createVad: vad.create, postUtterance: vi.fn(), fetchCallout, playAudio, autoStart: true })
    );
    await waitFor(() => expect(fetchCallout).toHaveBeenCalledWith('r1', 'o9'));
    expect(playAudio).toHaveBeenCalledWith('AAA=');
  });

    it('uses the latest command callback without restarting VAD', async () => {
    const vad = fakeVadFactory();
    const postUtterance = vi.fn(async () => ({
      transcript: 'ho gaya',
      kind: 'command',
      intent: 'done',
    }));
    const firstCommand = vi.fn();
    const latestCommand = vi.fn();

    const { result, rerender } = renderHook(
      ({ onCommand }) => useKdsVoice({
        restaurantId: 'r1',
        plan: null,
        enabled: true,
        onCommand,
        createVad: vad.create,
        postUtterance,
        fetchCallout: vi.fn(),
        playAudio: vi.fn(),
      }),
      { initialProps: { onCommand: firstCommand } }
    );

    await act(async () => { await result.current.start(); });

    rerender({ onCommand: latestCommand });

    await act(async () => {
      await vad.ctrl.emit(new Float32Array([0.1, -0.1]));
    });

    expect(firstCommand).not.toHaveBeenCalled();
    expect(latestCommand).toHaveBeenCalledWith('done');
  });
});
