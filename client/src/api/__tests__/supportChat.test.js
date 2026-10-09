import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));
import axios from '../axiosInstance.js';
import * as api from '../supportChat.js';

describe('supportChat api', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('newClientMsgId uses crypto.randomUUID when present', () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'uuid-1' });
    expect(api.newClientMsgId()).toBe('uuid-1');
  });

  it('newClientMsgId works when crypto.randomUUID is undefined (non-secure origin)', () => {
    vi.stubGlobal('crypto', { randomUUID: undefined });
    const a = api.newClientMsgId();
    const b = api.newClientMsgId();
    expect(typeof a).toBe('string');
    expect(a.length).toBeGreaterThan(8);
    expect(a).not.toBe(b);
  });

  it('newClientMsgId works when crypto itself is missing', () => {
    vi.stubGlobal('crypto', undefined);
    expect(api.newClientMsgId().length).toBeGreaterThan(8);
  });

  it('owner helpers hit the owner routes', async () => {
    await api.getOwnerChat('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/support/chat');
    await api.sendOwnerMessage('r1', { body: 'x', clientMsgId: 'c' });
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/support/chat/messages', { body: 'x', clientMsgId: 'c' });
    await api.getOwnerOlder('r1', 'm5');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/support/chat/messages', { params: { before: 'm5' } });
    await api.markOwnerRead('r1');
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/support/chat/read');
    await api.submitOwnerSatisfaction('r1', 't1', 5);
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/support/chat/satisfaction', { ticketId: 't1', rating: 5 });
  });

  it('owner upload sends multipart FormData with explicit content type', async () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    await api.uploadOwnerAttachment('r1', file);
    const [url, body, cfg] = axios.post.mock.calls[0];
    expect(url).toBe('/restaurants/r1/support/chat/attachments');
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('file')).toBe(file);
    expect(cfg.headers['Content-Type']).toBe('multipart/form-data');
  });

  it('admin helpers hit the exact superadmin routes', async () => {
    const b = '/superadmin/support-chat';
    await api.getPool(); expect(axios.get).toHaveBeenLastCalledWith(`${b}/pool`);
    await api.getMine(); expect(axios.get).toHaveBeenLastCalledWith(`${b}/mine`);
    await api.claimTicket('t'); expect(axios.post).toHaveBeenLastCalledWith(`${b}/t/claim`);
    await api.releaseTicket('t'); expect(axios.post).toHaveBeenLastCalledWith(`${b}/t/release`);
    await api.resolveTicket('t'); expect(axios.post).toHaveBeenLastCalledWith(`${b}/t/resolve`);
    await api.reassignTicket('t', 'a1'); expect(axios.post).toHaveBeenLastCalledWith(`${b}/t/reassign`, { adminId: 'a1' });
    await api.getThread('t', 'm1'); expect(axios.get).toHaveBeenLastCalledWith(`${b}/t/messages`, { params: { before: 'm1' } });
    await api.getThread('t'); expect(axios.get).toHaveBeenLastCalledWith(`${b}/t/messages`, { params: {} });
    await api.sendAdminMessage('t', { body: 'x' }); expect(axios.post).toHaveBeenLastCalledWith(`${b}/t/messages`, { body: 'x' });
    await api.markAdminRead('t'); expect(axios.post).toHaveBeenLastCalledWith(`${b}/t/read`);
    await api.revealContact('t'); expect(axios.get).toHaveBeenLastCalledWith(`${b}/t/contact`);
    await api.patchTicket('t', { priority: 'high' }); expect(axios.patch).toHaveBeenLastCalledWith(`${b}/t`, { priority: 'high' });
    await api.addNote('t', 'n'); expect(axios.post).toHaveBeenLastCalledWith(`${b}/t/notes`, { body: 'n' });
    await api.uploadAdminAttachment('t', new File(['x'], 'a.png', { type: 'image/png' }));
    expect(axios.post.mock.calls.at(-1)[0]).toBe(`${b}/t/attachments`);
  });
});
