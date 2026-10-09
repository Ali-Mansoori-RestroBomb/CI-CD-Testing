import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const handlers = {};
const fakeSocket = { on: (ev, fn) => { handlers[ev] = fn; }, off: vi.fn() };
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => fakeSocket }));
let role = 'owner';
let rid = 'r1';
let perms;
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { role, restaurantId: rid, permissions: perms } }) }));
let cidN = 0;
vi.mock('../../../api/supportChat.js', () => ({
  newClientMsgId: vi.fn(),
  getOwnerChat: vi.fn(),
  sendOwnerMessage: vi.fn(),
  markOwnerRead: vi.fn(),
  getOwnerOlder: vi.fn(),
  uploadOwnerAttachment: vi.fn(),
  submitOwnerSatisfaction: vi.fn(),
}));
import * as api from '../../../api/supportChat.js';
import SupportChatWidget from '../SupportChatWidget.jsx';

function Nav() { const go = useNavigate(); return <><button type="button" onClick={() => go('/kitchen')}>to-kitchen</button><button type="button" onClick={() => go('/dashboard')}>to-dash</button></>; }
const ui = (path = '/dashboard') => render(<MemoryRouter initialEntries={[path]}><SupportChatWidget /></MemoryRouter>);
const now = () => new Date().toISOString();
const hours = { open: true, label: '09:00–21:00' };
const openIt = async () => {
  fireEvent.click(screen.getByRole('button', { name: /help/i }));
  await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledWith('r1'));
};
const type = (v) => fireEvent.change(screen.getByPlaceholderText(/type your question/i), { target: { value: v } });
const send = () => fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

describe('SupportChatWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks(); role = 'owner'; rid = 'r1'; cidN = 0; perms = undefined;
    for (const k of Object.keys(handlers)) delete handlers[k];
    api.newClientMsgId.mockImplementation(() => `cid-${++cidN}`);
    api.markOwnerRead.mockResolvedValue({});
  });

  it.each(['cashier', 'kitchen', 'supervisor', 'superadmin', 'root', 'support'])('hidden for %s', (r) => {
    role = r;
    const a = ui();
    expect(a.queryByRole('button', { name: /help/i })).toBeNull();
    expect(api.getOwnerChat).not.toHaveBeenCalled();
  });

  it.each(['/qsr-pos', '/kitchen', '/kitchen/settings', '/captain', '/kds'])('hidden on %s', (p) => {
    ui(p);
    expect(screen.queryByRole('button', { name: /help/i })).toBeNull();
  });

  it('shown for owner and manager, with no plan gating', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: hours });
    const a = ui();
    await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(a.getByRole('button', { name: /help/i })).toBeTruthy(); a.unmount();
    role = 'manager';
    const b = ui();
    await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(b.getByRole('button', { name: /help/i })).toBeTruthy();
  });

  describe('manager narrowed by module ticks', () => {
    it.each([[['orders']], [['orders', 'settings:view']], [['settings:payments']]])('without Settings → Support tickets (%j): fallback, no load, no listeners, no composer', async (p) => {
      role = 'manager'; perms = p;
      ui();
      fireEvent.click(screen.getByRole('button', { name: /help/i }));
      expect(screen.getByText(/support chat isn't turned on for your account/i)).toBeTruthy();
      expect(screen.queryByPlaceholderText(/type your question/i)).toBeNull();
      await act(async () => {});
      expect(api.getOwnerChat).not.toHaveBeenCalled();
      expect(handlers['support:message']).toBeUndefined();
    });

    it.each([[['settings']], [['orders', 'settings:support']]])('with %j: the normal chat', async (p) => {
      role = 'manager'; perms = p;
      api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: hours });
      ui();
      await openIt();
      expect(screen.getByPlaceholderText(/type your question/i)).toBeTruthy();
    });

    it('owner ticks never block the owner', async () => {
      perms = ['orders'];
      api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: hours });
      ui();
      await openIt();
      expect(screen.getByPlaceholderText(/type your question/i)).toBeTruthy();
    });

    it('a MODULE_FORBIDDEN from the server switches to the fallback', async () => {
      role = 'manager';
      api.getOwnerChat.mockRejectedValue({ response: { status: 403, data: { code: 'MODULE_FORBIDDEN' } } });
      ui();
      await openIt();
      await waitFor(() => expect(screen.getByText(/support chat isn't turned on for your account/i)).toBeTruthy());
      expect(screen.queryByPlaceholderText(/type your question/i)).toBeNull();
    });
  });

  it('idle → send creates ticket, waiting banner, context attached on first send only', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: hours });
    api.sendOwnerMessage
      .mockResolvedValueOnce({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'help', clientMsgId: 'cid-1', createdAt: now() }, created: true })
      .mockResolvedValueOnce({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm2', sender: 'owner', body: 'more', clientMsgId: 'cid-2', createdAt: now() }, created: false });
    ui(); await openIt();
    type('help'); send();
    await waitFor(() => expect(screen.getByText(/someone from the team will join/i)).toBeTruthy());
    const first = api.sendOwnerMessage.mock.calls[0];
    expect(first[0]).toBe('r1');
    expect(first[1]).toMatchObject({ body: 'help', clientMsgId: 'cid-1' });
    expect(first[1].context.route).toBe('/dashboard');
    type('more'); send();
    await waitFor(() => expect(api.sendOwnerMessage).toHaveBeenCalledTimes(2));
    expect(api.sendOwnerMessage.mock.calls[1][1].context).toBeUndefined();
  });

  it('send is optimistic: bubble shows before the server answers, then exactly once after', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
    let resolve;
    api.sendOwnerMessage.mockReturnValue(new Promise((r) => { resolve = r; }));
    ui(); await openIt();
    type('hello'); send();
    expect(screen.getAllByText('hello').length).toBe(1);
    expect(screen.getByText(/sending/i)).toBeTruthy();
    await act(async () => { resolve({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'hello', clientMsgId: 'cid-1', createdAt: now() }, created: false }); });
    expect(screen.getAllByText('hello').length).toBe(1);
    expect(screen.queryByText(/sending/i)).toBeNull();
  });

  it('own socket echo after the POST response does not duplicate', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
    const m = { _id: 'm1', sender: 'owner', body: 'hello', clientMsgId: 'cid-1', createdAt: now() };
    api.sendOwnerMessage.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, message: m, created: false });
    ui(); await openIt();
    type('hello'); send();
    await waitFor(() => expect(screen.queryByText(/sending/i)).toBeNull());
    act(() => handlers['support:message']({ channel: 'chat', ticketId: 't1', message: m }));
    expect(screen.getAllByText('hello').length).toBe(1);
  });

  it('own socket echo BEFORE the POST response replaces the optimistic copy, no duplicate', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
    const m = { _id: 'm1', sender: 'owner', body: 'hello', clientMsgId: 'cid-1', createdAt: now() };
    let resolve;
    api.sendOwnerMessage.mockReturnValue(new Promise((r) => { resolve = r; }));
    ui(); await openIt();
    type('hello'); send();
    act(() => handlers['support:message']({ channel: 'chat', ticketId: 't1', message: m }));
    expect(screen.getAllByText('hello').length).toBe(1);
    await act(async () => { resolve({ ticket: { _id: 't1', status: 'open' }, message: m, created: false }); });
    expect(screen.getAllByText('hello').length).toBe(1);
  });

  it('a message sent from another device arrives via socket once', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
    ui(); await openIt();
    const m = { _id: 'm7', sender: 'owner', senderName: 'Ravi', body: 'from phone', clientMsgId: 'other-device', createdAt: now() };
    act(() => { handlers['support:message']({ channel: 'chat', ticketId: 't1', message: m }); handlers['support:message']({ channel: 'chat', ticketId: 't1', message: m }); });
    expect(screen.getAllByText('from phone').length).toBe(1);
  });

  it('failed send keeps the bubble and Retry reuses the same clientMsgId', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
    api.sendOwnerMessage
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'hello', clientMsgId: 'cid-1', createdAt: now() }, created: false });
    ui(); await openIt();
    type('hello'); send();
    await waitFor(() => expect(screen.getByText(/not sent/i)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    await waitFor(() => expect(api.sendOwnerMessage).toHaveBeenCalledTimes(2));
    expect(api.sendOwnerMessage.mock.calls[1][1].clientMsgId).toBe('cid-1');
    await waitFor(() => expect(screen.queryByText(/not sent/i)).toBeNull());
    expect(screen.getAllByText('hello').length).toBe(1);
  });

  it('live admin message appends; ticket_updated to claimed shows who joined', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: { open: true } });
    ui(); await openIt();
    await waitFor(() => expect(handlers['support:message']).toBeTruthy());
    const m = { _id: 'm9', sender: 'admin', senderName: 'Asha', body: 'Hi, Asha here', createdAt: now() };
    act(() => { handlers['support:message']({ channel: 'chat', ticketId: 't1', message: m }); handlers['support:message']({ channel: 'chat', ticketId: 't1', message: m }); });
    expect(screen.getAllByText('Hi, Asha here').length).toBe(1);
    act(() => handlers['support:ticket_updated']({ ticket: { channel: 'chat', _id: 't1', status: 'claimed', claimedByName: 'Asha' } }));
    expect(screen.getByText(/asha from restrobomb joined/i)).toBeTruthy();
  });

  it('unread badge counts admin messages while closed', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'claimed', claimedByName: 'A', ownerUnread: 0 }, messages: [], supportHours: hours });
    ui();
    await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalled());
    await waitFor(() => expect(handlers['support:message']).toBeTruthy());
    act(() => handlers['support:message']({ channel: 'chat', ticketId: 't1', message: { _id: 'm1', sender: 'admin', body: 'hey', createdAt: now() } }));
    expect(screen.getByRole('button', { name: /help/i }).textContent).toContain('1');
  });

  it('outside support hours says so up front but still allows sending', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: { open: false, label: '09:00–21:00' } });
    ui(); await openIt();
    await waitFor(() => expect(screen.getByText(/09:00–21:00/)).toBeTruthy());
    type('x');
    expect(screen.getByRole('button', { name: /^send$/i }).disabled).toBe(false);
  });

  it('resolved shows still-need-help and rating; 5th star posts rating 5', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'resolved' }, messages: [], supportHours: hours });
    api.submitOwnerSatisfaction.mockResolvedValue({});
    ui(); await openIt();
    await waitFor(() => expect(screen.getByText(/still need help/i)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /rate 5 stars/i }));
    await waitFor(() => expect(api.submitOwnerSatisfaction).toHaveBeenCalledWith('r1', 't1', 5));
    expect(await screen.findByText(/thanks/i)).toBeTruthy();
  });

  it('body is capped at 2000 characters in the UI', async () => {
    api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: hours });
    ui(); await openIt();
    expect(screen.getByPlaceholderText(/type your question/i).getAttribute('maxlength')).toBe('2000');
    type('x'.repeat(2500));
    expect(screen.getByPlaceholderText(/type your question/i).value.length).toBe(2000);
  });

  describe('outlet switch and ticket scoping', () => {
    it('late response for the previous outlet is ignored; new outlet state wins, no stale messages', async () => {
      let resolveA;
      api.getOwnerChat.mockImplementation((r) => (r === 'r1'
        ? new Promise((res) => { resolveA = res; })
        : Promise.resolve({ ticket: { _id: 'tB', status: 'open' }, messages: [{ _id: 'b1', sender: 'admin', body: 'B hello', createdAt: now() }], supportHours: hours })));
      const { rerender } = ui();
      rid = 'r2';
      rerender(<MemoryRouter initialEntries={['/dashboard']}><SupportChatWidget /></MemoryRouter>);
      await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledWith('r2'));
      fireEvent.click(screen.getByRole('button', { name: /help/i }));
      await screen.findByText('B hello');
      await act(async () => { resolveA({ ticket: { _id: 'tA', status: 'claimed', claimedByName: 'Zed' }, messages: [{ _id: 'a1', sender: 'admin', body: 'A secret', createdAt: now() }], supportHours: hours }); });
      expect(screen.queryByText('A secret')).toBeNull();
      expect(screen.queryByText(/zed from restrobomb/i)).toBeNull();
      expect(screen.getByText('B hello')).toBeTruthy();
    });

    it('switching outlet clears the draft and closes the pop-up', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: null, messages: [], supportHours: hours });
      const { rerender } = ui(); await openIt();
      type('draft for A');
      rid = 'r2';
      rerender(<MemoryRouter initialEntries={['/dashboard']}><SupportChatWidget /></MemoryRouter>);
      await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledWith('r2'));
      await act(async () => {});
      expect(screen.queryByPlaceholderText(/type your question/i)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /help/i }));
      expect(screen.getByPlaceholderText(/type your question/i).value).toBe('');
    });

    it('a send in flight for outlet A never lands in outlet B', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 'tA', status: 'open' }, messages: [], supportHours: hours });
      let resolveSend;
      api.sendOwnerMessage.mockReturnValue(new Promise((r) => { resolveSend = r; }));
      const { rerender } = ui(); await openIt();
      type('for A'); send();
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 'tB', status: 'open' }, messages: [], supportHours: hours });
      rid = 'r2';
      rerender(<MemoryRouter initialEntries={['/dashboard']}><SupportChatWidget /></MemoryRouter>);
      await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledWith('r2'));
      await act(async () => { resolveSend({ ticket: { _id: 'tA', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'for A', clientMsgId: 'cid-1', createdAt: now() }, created: false }); });
      fireEvent.click(screen.getByRole('button', { name: /help/i }));
      expect(screen.queryByText('for A')).toBeNull();
    });

    it('flipping to a hidden path and back keeps draft, pop-up and the in-flight send (no reset)', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
      let resolveSend;
      api.sendOwnerMessage.mockReturnValue(new Promise((r) => { resolveSend = r; }));
      render(<MemoryRouter initialEntries={['/dashboard']}><Nav /><SupportChatWidget /></MemoryRouter>);
      await openIt();
      type('first'); send();
      type('second draft');
      fireEvent.click(screen.getByText('to-kitchen'));
      expect(screen.queryByRole('button', { name: /help/i })).toBeNull();
      fireEvent.click(screen.getByText('to-dash'));
      await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledTimes(2));
      await act(async () => {});
      expect(screen.getByPlaceholderText(/type your question/i).value).toBe('second draft');
      expect(screen.getAllByText('first').length).toBe(1);
      await act(async () => { resolveSend({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'first', clientMsgId: 'cid-1', createdAt: now() }, created: false }); });
      expect(screen.getAllByText('first').length).toBe(1);
      expect(screen.queryByText(/sending/i)).toBeNull();
    });

    it('a message for another ticket is ignored', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
      ui(); await openIt();
      act(() => handlers['support:message']({ channel: 'chat', ticketId: 'other', message: { _id: 'x1', sender: 'admin', body: 'wrong ticket', createdAt: now() } }));
      expect(screen.queryByText('wrong ticket')).toBeNull();
    });

    it('form-ticket events never touch the chat thread (message, update, close)', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'claimed', claimedByName: 'Asha' }, messages: [{ _id: 'o1', sender: 'admin', body: 'chat thread', createdAt: now() }], supportHours: hours });
      ui(); await openIt();
      await screen.findByText('chat thread');
      act(() => {
        handlers['support:ticket_updated']({ ticket: { _id: 'f1', channel: 'form', status: 'claimed', claimedByName: 'Ravi' } });
        handlers['support:ticket_updated']({ ticket: { _id: 'f1', channel: 'form', status: 'closed' } });
        handlers['support:message']({ ticketId: 'f1', channel: 'form', message: { _id: 'fx', sender: 'admin', body: 'form reply', createdAt: now() } });
        handlers['support:ticket_updated']({ ticket: { _id: 'f1', status: 'closed' } }); // no channel: not trusted either
      });
      expect(screen.getByText('chat thread')).toBeTruthy();
      expect(screen.queryByText('form reply')).toBeNull();
      // later chat traffic still lands
      act(() => handlers['support:message']({ ticketId: 't1', channel: 'chat', message: { _id: 'm5', sender: 'admin', body: 'still here', createdAt: now() } }));
      expect(screen.getByText('still here')).toBeTruthy();
    });

    it('a close for a different chat ticket does not null the current one', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'claimed' }, messages: [{ _id: 'o1', sender: 'admin', body: 'chat thread', createdAt: now() }], supportHours: hours });
      ui(); await openIt();
      await screen.findByText('chat thread');
      act(() => handlers['support:ticket_updated']({ ticket: { _id: 'old', channel: 'chat', status: 'closed' } }));
      expect(screen.getByText('chat thread')).toBeTruthy();
    });

    it('first message with no ticket yet is accepted (adopts its ticketId)', async () => {
      api.getOwnerChat
        .mockResolvedValueOnce({ ticket: null, messages: [], supportHours: hours })
        .mockResolvedValue({ ticket: { _id: 't9', status: 'open' }, messages: [{ _id: 'x1', sender: 'owner', body: 'from phone', createdAt: now() }], supportHours: hours });
      ui(); await openIt();
      act(() => handlers['support:message']({ channel: 'chat', ticketId: 't9', message: { _id: 'x1', sender: 'owner', body: 'from phone', createdAt: now() } }));
      expect(screen.getAllByText('from phone').length).toBe(1);
      await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledTimes(2));
      expect(screen.getAllByText('from phone').length).toBe(1);
    });

    it('closed then a new ticket: old messages gone, first send carries context again', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'resolved' }, messages: [{ _id: 'o1', sender: 'admin', body: 'old thread', createdAt: now() }], supportHours: hours });
      api.sendOwnerMessage.mockResolvedValue({ ticket: { _id: 't2', status: 'open' }, message: { _id: 'n1', sender: 'owner', body: 'new q', clientMsgId: 'cid-1', createdAt: now() }, created: true });
      ui(); await openIt();
      await screen.findByText('old thread');
      act(() => handlers['support:ticket_updated']({ ticket: { channel: 'chat', _id: 't1', status: 'closed' } }));
      expect(screen.queryByText('old thread')).toBeNull();
      type('new q'); send();
      await waitFor(() => expect(api.sendOwnerMessage).toHaveBeenCalled());
      expect(api.sendOwnerMessage.mock.calls[0][1].context.route).toBe('/dashboard');
      await screen.findByText('new q');
      // follow-up on the new ticket: no context
      api.sendOwnerMessage.mockResolvedValue({ ticket: { _id: 't2', status: 'open' }, message: { _id: 'n2', sender: 'owner', body: 'again', clientMsgId: 'cid-2', createdAt: now() }, created: false });
      type('again'); send();
      await waitFor(() => expect(api.sendOwnerMessage).toHaveBeenCalledTimes(2));
      expect(api.sendOwnerMessage.mock.calls[1][1].context).toBeUndefined();
    });

    it('ticket_updated carrying a different ticket id replaces the thread', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [{ _id: 'o1', sender: 'admin', body: 'old thread', createdAt: now() }], supportHours: hours });
      ui(); await openIt();
      await screen.findByText('old thread');
      act(() => handlers['support:ticket_updated']({ ticket: { channel: 'chat', _id: 't2', status: 'open' } }));
      expect(screen.queryByText('old thread')).toBeNull();
    });

    it('reconnect reload keeps pending/failed optimistic bubbles and their retry payload', async () => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
      api.sendOwnerMessage.mockRejectedValueOnce(new Error('Network Error'))
        .mockResolvedValueOnce({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'hello', clientMsgId: 'cid-1', createdAt: now() }, created: false });
      ui(); await openIt();
      type('hello'); send();
      await screen.findByText(/not sent/i);
      await act(async () => { handlers.connect(); });
      await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledTimes(2));
      await act(async () => {});
      expect(screen.getAllByText('hello').length).toBe(1);
      fireEvent.click(screen.getByRole('button', { name: /retry/i }));
      await waitFor(() => expect(api.sendOwnerMessage).toHaveBeenCalledTimes(2));
      expect(api.sendOwnerMessage.mock.calls[1][1].clientMsgId).toBe('cid-1');
    });

    it('reconnect reload does not duplicate a message the server already has', async () => {
      api.getOwnerChat.mockResolvedValueOnce({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
      let resolveSend;
      api.sendOwnerMessage.mockReturnValue(new Promise((r) => { resolveSend = r; }));
      ui(); await openIt();
      type('hello'); send();
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [{ _id: 'm1', sender: 'owner', body: 'hello', clientMsgId: 'cid-1', createdAt: now() }], supportHours: hours });
      await act(async () => { handlers.connect(); });
      await waitFor(() => expect(api.getOwnerChat).toHaveBeenCalledTimes(2));
      await act(async () => {});
      expect(screen.getAllByText('hello').length).toBe(1);
      await act(async () => { resolveSend({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'hello', clientMsgId: 'cid-1', createdAt: now() }, created: false }); });
      expect(screen.getAllByText('hello').length).toBe(1);
    });
  });

  describe('attachments', () => {
    const png = (n = 'a.png') => new File(['x'], n, { type: 'image/png' });
    const pick = (files) => fireEvent.change(document.querySelector('input[type="file"]'), { target: { files } });

    beforeEach(() => {
      api.getOwnerChat.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, messages: [], supportHours: hours });
    });

    it('uploads, shows a chip, and sends the urls with the message', async () => {
      api.uploadOwnerAttachment.mockResolvedValue({ url: 'https://cdn/a.png' });
      api.sendOwnerMessage.mockResolvedValue({ ticket: { _id: 't1', status: 'open' }, message: { _id: 'm1', sender: 'owner', body: 'see', clientMsgId: 'cid-1', attachments: [{ url: 'https://cdn/a.png', kind: 'image' }], createdAt: now() }, created: false });
      ui(); await openIt();
      pick([png()]);
      await waitFor(() => expect(screen.getByAltText(/pending attachment/i)).toBeTruthy());
      type('see'); send();
      await waitFor(() => expect(api.sendOwnerMessage).toHaveBeenCalled());
      expect(api.sendOwnerMessage.mock.calls[0][1].attachments).toEqual(['https://cdn/a.png']);
    });

    it('503 shows an attachments-unavailable message and does not crash', async () => {
      api.uploadOwnerAttachment.mockRejectedValue({ response: { status: 503, data: { error: 'Attachment storage is not configured' } } });
      ui(); await openIt();
      pick([png()]);
      expect(await screen.findByText(/attachments are unavailable/i)).toBeTruthy();
      expect(screen.getByPlaceholderText(/type your question/i)).toBeTruthy();
    });

    it('413 shows a size message', async () => {
      api.uploadOwnerAttachment.mockRejectedValue({ response: { status: 413 } });
      ui(); await openIt();
      pick([png()]);
      expect(await screen.findByText(/5 MB/i)).toBeTruthy();
    });

    it('non-image is refused client-side without calling upload', async () => {
      ui(); await openIt();
      pick([new File(['x'], 'a.pdf', { type: 'application/pdf' })]);
      expect(await screen.findByText(/png, jpg, webp or gif/i)).toBeTruthy();
      expect(api.uploadOwnerAttachment).not.toHaveBeenCalled();
    });

    it('allows at most 3 attachments per message', async () => {
      let n = 0;
      api.uploadOwnerAttachment.mockImplementation(async () => ({ url: `https://cdn/${++n}.png` }));
      ui(); await openIt();
      pick([png('1.png'), png('2.png'), png('3.png'), png('4.png')]);
      await waitFor(() => expect(screen.getAllByAltText(/pending attachment/i).length).toBe(3));
      expect(api.uploadOwnerAttachment).toHaveBeenCalledTimes(3);
      expect(screen.getByText(/up to 3/i)).toBeTruthy();
    });
  });
});
