import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeSocket } from './fakeSocket.js';

vi.mock('../../../../api/supportChat.js', () => ({
  newClientMsgId: vi.fn(), getThread: vi.fn(), markAdminRead: vi.fn(), sendAdminMessage: vi.fn(), patchTicket: vi.fn(),
  resolveTicket: vi.fn(), releaseTicket: vi.fn(), addNote: vi.fn(), uploadAdminAttachment: vi.fn(), revealContact: vi.fn(),
}));
import * as api from '../../../../api/supportChat.js';
import ThreadPanel from '../ThreadPanel.jsx';

const me = { id: 'me1', role: 'support' };
const ticket = (o = {}) => ({ _id: 't1', status: 'claimed', claimedBy: 'me1', claimedByName: 'Me', category: 'billing', priority: 'normal', subject: 'Printer down',
  restaurant: { _id: 'r9', name: 'Spice Hub', plan: { tier: 'growth' }, segment: 'restro' }, internalNotes: [{ body: 'Called them', addedByName: 'Zed', timestamp: '2026-10-02T10:00:00Z' }], ...o });
const msg = (o = {}) => ({ _id: 'm1', sender: 'owner', body: 'Help please', createdAt: '2026-10-02T10:00:00Z', ...o });
let socket; let onClosed; let onChanged;
const ui = (p = {}) => render(<MemoryRouter><ThreadPanel ticketId="t1" socket={socket} me={me} onClosed={onClosed} onChanged={onChanged} {...p} /></MemoryRouter>);
const ready = async () => { await screen.findByText('Help please'); };

describe('ThreadPanel', () => {
  let n;
  beforeEach(() => {
    vi.clearAllMocks(); n = 0; socket = makeSocket(); onClosed = vi.fn(); onChanged = vi.fn();
    api.newClientMsgId.mockImplementation(() => `cid-${++n}`);
    api.getThread.mockResolvedValue({ ticket: ticket(), messages: [msg()] });
    api.markAdminRead.mockResolvedValue({});
  });

  it('on open: watches, loads the thread and marks it read', async () => {
    ui(); await ready();
    expect(socket.emitWithAck).toHaveBeenCalledWith('support:watch', { ticketId: 't1' });
    expect(api.getThread).toHaveBeenCalledWith('t1');
    await waitFor(() => expect(api.markAdminRead).toHaveBeenCalledWith('t1'));
  });

  it('unwatches on unmount', async () => {
    const a = ui(); await ready(); a.unmount();
    expect(socket.emit).toHaveBeenCalledWith('support:unwatch', { ticketId: 't1' });
  });

  it('watch ack {ok:false} says "no longer yours", disables the composer and closes the panel', async () => {
    socket.emitWithAck.mockResolvedValue({ ok: false, error: 'claim first' });
    ui();
    expect(await screen.findByText(/no longer yours/i)).toBeTruthy();
    expect(onClosed).toHaveBeenCalledWith('lost', null);
    expect(screen.queryByPlaceholderText(/reply/i)).toBeNull();
    expect(screen.queryByText('Help please')).toBeNull(); // nothing of the conversation stays on screen
  });

  it('send posts with clientMsgId, reconciles the optimistic copy, and a socket echo is not doubled', async () => {
    ui(); await ready();
    const saved = { _id: 'm2', sender: 'admin', body: 'On it', clientMsgId: 'cid-1', createdAt: '2026-10-02T10:01:00Z' };
    let resolve; api.sendAdminMessage.mockReturnValue(new Promise((r) => { resolve = r; }));
    fireEvent.change(screen.getByPlaceholderText(/reply/i), { target: { value: 'On it' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    expect(api.sendAdminMessage).toHaveBeenCalledWith('t1', { body: 'On it', clientMsgId: 'cid-1' });
    expect(screen.getAllByText('On it').length).toBe(1);
    expect(screen.getByText('Sending…')).toBeTruthy();
    act(() => socket.fire('support:message', { ticketId: 't1', message: saved }));
    await act(async () => { resolve({ message: saved }); });
    expect(screen.getAllByText('On it').length).toBe(1);
    act(() => socket.fire('support:message', { ticketId: 't1', message: saved }));
    expect(screen.getAllByText('On it').length).toBe(1);
    expect(screen.queryByText(/sending/i)).toBeNull();
  });

  it('a failed send shows Not sent and Retry resends the SAME clientMsgId', async () => {
    ui(); await ready();
    api.sendAdminMessage.mockRejectedValueOnce({ response: { status: 500 } });
    fireEvent.change(screen.getByPlaceholderText(/reply/i), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /retry/i }));
    await waitFor(() => expect(api.sendAdminMessage).toHaveBeenCalledTimes(2));
    expect(api.sendAdminMessage.mock.calls[1]).toEqual(['t1', { body: 'Hi', clientMsgId: 'cid-1' }]);
  });

  it('send 403 shows the server error and disables the composer', async () => {
    ui(); await ready();
    api.sendAdminMessage.mockRejectedValue({ response: { status: 403, data: { error: 'Claim this chat first' } } });
    fireEvent.change(screen.getByPlaceholderText(/reply/i), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/claim this chat first/i);
    expect(screen.getByPlaceholderText(/reply/i).disabled).toBe(true);
  });

  it('owner messages arriving while open are merged and marked read (limited)', async () => {
    ui(); await ready();
    await waitFor(() => expect(api.markAdminRead).toHaveBeenCalledTimes(1));
    act(() => socket.fire('support:message', { ticketId: 't1', message: msg({ _id: 'm9', body: 'Still there?' }) }));
    expect(screen.getByText('Still there?')).toBeTruthy();
    act(() => socket.fire('support:message', { ticketId: 't1', message: msg({ _id: 'm10', body: 'Hello?' }) }));
    act(() => socket.fire('support:message', { ticketId: 't1', message: msg({ _id: 'm11', body: 'Hello??' }) }));
    // burst of three inside the window: at most one extra call, not one per message
    await waitFor(() => expect(api.markAdminRead.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 3000 });
    expect(api.markAdminRead.mock.calls.length).toBeLessThanOrEqual(2);
    // another conversation's message is ignored
    act(() => socket.fire('support:message', { ticketId: 'other', message: msg({ _id: 'x', body: 'Not mine' }) }));
    expect(screen.queryByText('Not mine')).toBeNull();
  });

  it('ticket_updated with another claimant disables the composer, shows "moved to" and closes', async () => {
    ui(); await ready();
    act(() => socket.fire('support:ticket_updated', { ticketId: 't1', status: 'claimed', claimedBy: 'other', claimedByName: 'Ravi' }));
    expect(screen.getByText(/This chat was moved to Ravi/)).toBeTruthy();
    expect(screen.queryByPlaceholderText(/reply/i)).toBeNull();
    expect(onClosed).toHaveBeenCalledWith('moved', 'Ravi');
  });

  it('ticket_updated to released (no claimant) closes for a non-root admin', async () => {
    ui(); await ready();
    act(() => socket.fire('support:ticket_updated', { ticketId: 't1', status: 'open', claimedBy: null, claimedByName: null }));
    expect(onClosed).toHaveBeenCalledWith('released', null);
  });

  it('root stays open on a reassign', async () => {
    ui({ me: { id: 'root1', role: 'root' } }); await ready();
    act(() => socket.fire('support:ticket_updated', { ticketId: 't1', status: 'claimed', claimedBy: 'other', claimedByName: 'Ravi' }));
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('Resolve calls its endpoint and disables the composer', async () => {
    api.resolveTicket.mockResolvedValue({ ticket: ticket({ status: 'resolved' }) });
    ui(); await ready();
    fireEvent.click(screen.getByRole('button', { name: /resolve/i }));
    await waitFor(() => expect(api.resolveTicket).toHaveBeenCalledWith('t1'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(screen.getByPlaceholderText(/reply/i).disabled).toBe(true);
  });

  it('Release calls its endpoint and closes the panel', async () => {
    api.releaseTicket.mockResolvedValue({ ticket: ticket({ status: 'open', claimedBy: null }) });
    ui(); await ready();
    fireEvent.click(screen.getByRole('button', { name: /release/i }));
    await waitFor(() => expect(api.releaseTicket).toHaveBeenCalledWith('t1'));
    await waitFor(() => expect(onClosed).toHaveBeenCalledWith('released'));
  });

  it('internal notes come from ticket.internalNotes in an admin-only panel; Add uses addNote', async () => {
    api.addNote.mockResolvedValue({ body: 'Refund sent', addedByName: 'Me', timestamp: '2026-10-02T11:00:00Z' });
    ui(); await ready();
    fireEvent.click(screen.getByRole('tab', { name: /internal notes/i }));
    expect(screen.getByText('Called them')).toBeTruthy();
    expect(screen.getByText(/admin only/i)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/add a note/i), { target: { value: 'Refund sent' } });
    fireEvent.click(screen.getByRole('button', { name: /add note/i }));
    await waitFor(() => expect(api.addNote).toHaveBeenCalledWith('t1', 'Refund sent'));
    expect(await screen.findByText('Refund sent')).toBeTruthy();
  });

  it('403 on load shows a summary-only notice and never the body', async () => {
    api.getThread.mockRejectedValue({ response: { status: 403, data: { error: 'Claimed by someone else' } } });
    ui({ summary: { restaurantName: 'Zaika', claimedByName: 'Ravi', category: 'billing', priority: 'normal', status: 'claimed' } });
    expect(await screen.findByText(/only a summary/i)).toBeTruthy();
    expect(screen.getByText(/Ravi/)).toBeTruthy();
    expect(screen.queryByPlaceholderText(/reply/i)).toBeNull();
  });

  it('category/priority edits go through patchTicket', async () => {
    api.patchTicket.mockResolvedValue({ ticket: { _id: 't1', category: 'technical', priority: 'normal' } });
    ui(); await ready();
    fireEvent.change(screen.getByLabelText(/category/i), { target: { value: 'technical' } });
    await waitFor(() => expect(api.patchTicket).toHaveBeenCalledWith('t1', { category: 'technical' }));
  });

  it('deep link to a ticket that is not yours: 403 + refused watch keeps the summary, never "no longer yours"', async () => {
    socket = makeSocket({ ack: { ok: false, error: 'claim first' } });
    api.getThread.mockRejectedValue({ response: { status: 403, data: { error: 'nope' } } });
    ui({ summary: { restaurantName: 'Zaika', claimedByName: 'Ravi', category: 'billing', priority: 'normal', status: 'claimed' } });
    expect(await screen.findByText(/only a summary/i)).toBeTruthy();
    await act(async () => {});
    expect(screen.queryByText(/no longer yours/i)).toBeNull();
    expect(onClosed).not.toHaveBeenCalled();
    expect(screen.getByText(/only a summary/i)).toBeTruthy();
  });

  it('does not watch once the load came back 403', async () => {
    api.getThread.mockRejectedValue({ response: { status: 403, data: { error: 'nope' } } });
    ui();
    await screen.findByText(/only a summary/i);
    socket.emitWithAck.mockClear();
    act(() => socket.fire('connect'));
    expect(socket.emitWithAck).not.toHaveBeenCalled();
  });

  it('reconnect re-fetches the thread: the missed message appears once and pending bubbles survive', async () => {
    ui(); await ready();
    api.sendAdminMessage.mockReturnValue(new Promise(() => {})); // never settles: stays pending
    fireEvent.change(screen.getByPlaceholderText(/reply/i), { target: { value: 'Still sending' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    expect(screen.getByText('Still sending')).toBeTruthy();
    api.getThread.mockResolvedValue({ ticket: ticket(), messages: [msg(), msg({ _id: 'm7', body: 'Sent while offline' })] });
    api.getThread.mockClear();
    act(() => socket.fire('connect'));
    expect(await screen.findByText('Sent while offline')).toBeTruthy();
    expect(api.getThread).toHaveBeenCalledWith('t1');
    expect(screen.getAllByText('Sent while offline').length).toBe(1);
    expect(screen.getAllByText('Help please').length).toBe(1);
    expect(screen.getByText('Still sending')).toBeTruthy();
    expect(screen.getByText('Sending…')).toBeTruthy();
    expect(socket.emitWithAck).toHaveBeenCalledTimes(2); // re-watched too
  });

  it('watch uses a 5s timeout; a dropped ack does not close the thread and the next connect retries', async () => {
    socket.emitWithAck.mockRejectedValueOnce(new Error('operation has timed out'));
    ui(); await ready();
    expect(socket.lastTimeout).toBe(5000);
    await act(async () => {});
    expect(onClosed).not.toHaveBeenCalled();
    expect(screen.queryByText(/no longer yours/i)).toBeNull();
    act(() => socket.fire('connect'));
    await waitFor(() => expect(socket.emitWithAck).toHaveBeenCalledTimes(2));
  });
});

describe('ThreadPanel restaurant link', () => {
  beforeEach(() => {
    vi.clearAllMocks(); socket = makeSocket(); onClosed = vi.fn(); onChanged = vi.fn();
    api.getThread.mockResolvedValue({ ticket: ticket(), messages: [msg()] });
    api.markAdminRead.mockResolvedValue({});
  });

  it('links to restaurant detail for an admin holding restaurants', async () => {
    ui({ me: { id: 'me1', role: 'support', permissions: ['support_chat', 'restaurants'] } }); await ready();
    expect(screen.getByRole('link', { name: 'Spice Hub' })).toHaveAttribute('href', '/superadmin/restaurants/r9');
  });

  it('links for root', async () => {
    ui({ me: { id: 'me1', role: 'root', permissions: [] } }); await ready();
    expect(screen.getByRole('link', { name: 'Spice Hub' })).toBeInTheDocument();
  });

  it('shows the name as plain text, not a link, without restaurants (the guard would bounce them)', async () => {
    ui({ me: { id: 'me1', role: 'sales', permissions: ['support_chat', 'onboarding'] } }); await ready();
    expect(screen.queryByRole('link', { name: 'Spice Hub' })).toBeNull();
    expect(screen.getByText('Spice Hub')).toBeInTheDocument();
  });
});
