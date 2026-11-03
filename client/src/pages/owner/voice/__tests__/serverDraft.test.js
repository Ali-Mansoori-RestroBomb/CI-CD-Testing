import { describe, it, expect, vi, beforeEach } from 'vitest';

const { post, get, spoken, awake } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), spoken: [], awake: { v: false } }));
vi.mock('../../../../api/axiosInstance.js', () => ({ default: { post, get } }));
vi.mock('../../../../services/slingSpeaker.js', () => ({
  isAwake: () => awake.v,
  refreshAttention: vi.fn(),
  speakText: (rid, t) => { spoken.push(t); },
}));

import { postTurn, deviceId, serverDraftOn } from '../serverDraft.js';
import { useVoiceDraftStore } from '../../../../store/voiceDraftStore.js';

const wav = new Blob(['x']);
const headers = () => post.mock.calls[0][2].headers;

describe('postTurn', () => {
  beforeEach(() => {
    post.mockReset(); get.mockReset(); spoken.length = 0; awake.v = false;
    get.mockResolvedValue({ data: { draft: null } });
    useVoiceDraftStore.setState({ draft: null });
  });

  it('marks a turn asleep unless a conversation is open, so chatter is never applied', async () => {
    post.mockResolvedValue({ data: { transcript: 'x', speak: [] } });
    await postTurn('r1', wav);
    expect(headers()['x-chotu-listen']).toBe('asleep');
    post.mockClear(); awake.v = true;
    await postTurn('r1', wav);
    expect(headers()['x-chotu-listen']).toBeUndefined();
  });

  it('names the device and each turn, so a retry is not applied twice', async () => {
    post.mockResolvedValue({ data: { transcript: 'x', speak: [] } });
    await postTurn('r1', wav);
    const first = headers()['x-chotu-turn-id'];
    expect(headers()['x-chotu-device-id']).toBe(deviceId());
    post.mockClear();
    await postTurn('r1', wav);
    expect(headers()['x-chotu-turn-id']).not.toBe(first);
  });

  it('speaks the answer and publishes the draft', async () => {
    const draft = { tableNumber: 4, lines: [] };
    post.mockResolvedValue({ data: { transcript: 'x', speak: [{ text: 'Table 4 chalu, boliye.' }], draft } });
    const res = await postTurn('r1', wav);
    expect(spoken).toEqual(['Table 4 chalu, boliye.']);
    expect(useVoiceDraftStore.getState().draft).toEqual(draft);
    expect(res.kind).toBe('turn');
  });

  it('asks the server when an answer carries no draft, since it may or may not have closed', async () => {
    useVoiceDraftStore.setState({ draft: { tableNumber: 4, lines: [] } });
    post.mockResolvedValue({ data: { transcript: 'x', speak: [{ text: 'Yeh main nahi bata sakta.' }] } });
    get.mockResolvedValue({ data: { draft: { tableNumber: 4, lines: [{ lineId: 'l1' }] } } });
    await postTurn('r1', wav);
    await vi.waitFor(() => expect(useVoiceDraftStore.getState().draft.lines).toHaveLength(1));
  });

  it('a turn that said nothing changes nothing', async () => {
    const draft = { tableNumber: 4, lines: [] };
    useVoiceDraftStore.setState({ draft });
    post.mockResolvedValue({ data: { transcript: 'chatter', speak: [] } });
    await postTurn('r1', wav);
    expect(spoken).toEqual([]);
    expect(get).not.toHaveBeenCalled();
    expect(useVoiceDraftStore.getState().draft).toBe(draft);
  });
});

describe('serverDraftOn', () => {
  it('follows the flag', () => {
    expect(serverDraftOn({ flags: { posVoiceServerDraft: true } })).toBe(true);
    expect(serverDraftOn({ flags: {} })).toBe(false);
    expect(serverDraftOn(null)).toBe(false);
  });
  it('stays off with biometrics, whose check would run after the turn was applied', () => {
    expect(serverDraftOn({ flags: { posVoiceServerDraft: true, posVoiceBiometric: true } })).toBe(false);
  });
});
