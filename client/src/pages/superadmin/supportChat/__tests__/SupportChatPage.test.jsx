import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { makeSocket } from './fakeSocket.js';

let socket;
vi.mock('../../../../hooks/useAdminSocket.js', () => ({ useAdminSocket: () => socket }));
vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { id: 'me1', role: 'support' } }) }));
vi.mock('../../../../api/supportChat.js', () => ({
  getPool: vi.fn(), getMine: vi.fn(), claimTicket: vi.fn(), getThread: vi.fn(), markAdminRead: vi.fn(),
  newClientMsgId: vi.fn(() => 'cid'), sendAdminMessage: vi.fn(), revealContact: vi.fn(), patchTicket: vi.fn(),
  resolveTicket: vi.fn(), releaseTicket: vi.fn(), addNote: vi.fn(), uploadAdminAttachment: vi.fn(),
}));
import * as api from '../../../../api/supportChat.js';
import SupportChatPage from '../../SupportChatPage.jsx';

const row = (o = {}) => ({ _id: 't1', restaurantName: 'Spice Hub', category: 'billing', priority: 'normal', status: 'open', subject: 'Printer down', lastMessagePreview: 'KOT stuck', createdAt: '2026-10-02T10:00:00Z', ...o });
function Loc() { const l = useLocation(); return <span data-testid="loc">{l.search}</span>; }
const ui = (path = '/superadmin/support-chat') => render(
  <MemoryRouter initialEntries={[path]}><Routes><Route path="/superadmin/support-chat" element={<><SupportChatPage /><Loc /></>} /></Routes></MemoryRouter>,
);

describe('SupportChatPage', () => {
  beforeEach(() => {
    vi.clearAllMocks(); socket = makeSocket();
    api.getPool.mockResolvedValue({ open: [row()], claimedByOthers: [], online: [] });
    api.getMine.mockResolvedValue({ tickets: [] });
    api.markAdminRead.mockResolvedValue({});
    window.Notification = undefined;
  });
  afterEach(() => { delete window.Notification; Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });

  it('pool:ticket_created prepends and pool:ticket_claimed moves the row to claimedByOthers (summary only)', async () => {
    ui();
    await screen.findByText('Spice Hub');
    act(() => socket.fire('pool:ticket_created', { row: row({ _id: 't2', restaurantName: 'Newbie' }) }));
    expect(screen.getByText('Newbie')).toBeTruthy();
    api.getPool.mockResolvedValue({ open: [], claimedByOthers: [row({ _id: 't1', status: 'claimed', claimedByName: 'Ravi' })], online: [] });
    act(() => socket.fire('pool:ticket_claimed', { row: row({ _id: 't1', status: 'claimed', claimedByName: 'Ravi', subject: undefined, lastMessagePreview: undefined }) }));
    expect(await screen.findByText(/claimed by ravi/i)).toBeTruthy();
    expect(screen.queryByText('KOT stuck')).toBeNull();
  });

  it('pool:ticket_stale marks the row red', async () => {
    const { container } = ui();
    await screen.findByText('Spice Hub');
    act(() => socket.fire('pool:ticket_stale', { row: row() }));
    expect(container.querySelector('[data-row="t1"]').className).toMatch(/border-red-400/);
  });

  it('browser notification on pool:ticket_created when the tab is hidden', async () => {
    const Ctor = vi.fn(); Ctor.permission = 'granted'; Ctor.requestPermission = vi.fn();
    window.Notification = Ctor;
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    ui(); await screen.findByText('Spice Hub');
    act(() => socket.fire('pool:ticket_created', { row: row({ _id: 't3', restaurantName: 'Zaika' }) }));
    expect(Ctor).toHaveBeenCalledWith('New support chat', expect.objectContaining({ body: 'Zaika' }));
  });

  it('no notification while the tab is visible', async () => {
    const Ctor = vi.fn(); Ctor.permission = 'granted';
    window.Notification = Ctor;
    ui(); await screen.findByText('Spice Hub');
    act(() => socket.fire('pool:ticket_created', { row: row({ _id: 't3' }) }));
    expect(Ctor).not.toHaveBeenCalled();
  });

  it('support:assigned_to_you refetches /mine (the row has no restaurant name)', async () => {
    ui(); await screen.findByText('Spice Hub');
    const calls = api.getMine.mock.calls.length;
    act(() => socket.fire('support:assigned_to_you', { row: { _id: 't9', status: 'claimed' } }));
    await waitFor(() => expect(api.getMine.mock.calls.length).toBe(calls + 1));
  });

  it('claiming selects the thread (?ticket=)', async () => {
    api.claimTicket.mockResolvedValue({ ticket: row({ status: 'claimed', claimedBy: 'me1' }) });
    api.getThread.mockResolvedValue({ ticket: { ...row({ status: 'claimed', claimedBy: 'me1' }), restaurant: { _id: 'r', name: 'Spice Hub' }, internalNotes: [] }, messages: [] });
    ui(); await screen.findByText('Spice Hub');
    fireEvent.click(screen.getByRole('button', { name: /^claim$/i }));
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('?ticket=t1'));
  });

  it('deep link ?ticket= opens the thread when yours', async () => {
    api.getMine.mockResolvedValue({ tickets: [row({ status: 'claimed', claimedBy: 'me1' })] });
    api.getThread.mockResolvedValue({ ticket: { ...row({ status: 'claimed', claimedBy: 'me1' }), restaurant: { _id: 'r', name: 'Spice Hub' }, internalNotes: [] }, messages: [{ _id: 'm1', sender: 'owner', body: 'Hello there' }] });
    ui('/superadmin/support-chat?ticket=t1');
    expect(await screen.findByText('Hello there')).toBeTruthy();
  });

  it('deep link to someone else\'s ticket shows a summary notice, never the body', async () => {
    api.getPool.mockResolvedValue({ open: [], claimedByOthers: [row({ status: 'claimed', claimedByName: 'Ravi' })], online: [] });
    api.getThread.mockRejectedValue({ response: { status: 403, data: { error: 'nope' } } });
    ui('/superadmin/support-chat?ticket=t1');
    expect(await screen.findByText(/only a summary/i)).toBeTruthy();
    expect(screen.queryByText('KOT stuck')).toBeNull();
  });

  it('closing a thread because it moved clears the selection and keeps a notice', async () => {
    api.getMine.mockResolvedValue({ tickets: [row({ status: 'claimed', claimedBy: 'me1' })] });
    api.getThread.mockResolvedValue({ ticket: { ...row({ status: 'claimed', claimedBy: 'me1' }), restaurant: { _id: 'r', name: 'Spice Hub' }, internalNotes: [] }, messages: [{ _id: 'm1', sender: 'owner', body: 'Hello there' }] });
    ui('/superadmin/support-chat?ticket=t1');
    await screen.findByText('Hello there');
    act(() => socket.fire('support:ticket_updated', { ticketId: 't1', status: 'claimed', claimedBy: 'other', claimedByName: 'Ravi' }));
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe(''));
    expect(screen.getByText(/moved to Ravi/)).toBeTruthy();
    expect(screen.queryByText('Hello there')).toBeNull();
  });

  it('pool:ticket_claimed for a claim that is mine does not land in claimedByOthers; /mine is refreshed', async () => {
    const { container } = ui(); await screen.findByText('Spice Hub');
    const calls = api.getMine.mock.calls.length;
    api.getPool.mockResolvedValue({ open: [], claimedByOthers: [], online: [] });
    act(() => socket.fire('pool:ticket_claimed', { row: row({ status: 'claimed', claimedBy: 'me1', claimedByName: 'Me' }) }));
    // Synchronously, before the refetch lands: the optimistic update itself must not misfile it.
    expect(screen.queryByText(/claimed by me/i)).toBeNull();
    expect(container.textContent).not.toMatch(/With other admins/);
    await waitFor(() => expect(api.getMine.mock.calls.length).toBe(calls + 1));
  });

  it('a deep link opens the Thread tab on mobile', async () => {
    api.getMine.mockResolvedValue({ tickets: [row({ status: 'claimed', claimedBy: 'me1' })] });
    api.getThread.mockResolvedValue({ ticket: { ...row({ status: 'claimed', claimedBy: 'me1' }), restaurant: { _id: 'r', name: 'Spice Hub' }, internalNotes: [] }, messages: [] });
    ui('/superadmin/support-chat?ticket=t1');
    expect(screen.getByRole('tab', { name: 'Thread' }).getAttribute('aria-selected')).toBe('true');
    await screen.findByLabelText('Thread');
  });
});
