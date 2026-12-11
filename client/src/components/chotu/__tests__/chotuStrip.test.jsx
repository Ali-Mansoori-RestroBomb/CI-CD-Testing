/**
 * B8.1 (#217) — the strip, and the rule that keeps it worth reading.
 */
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { api, restaurant } = vi.hoisted(() => ({
  api: { fetchStrip: vi.fn(), markNoteRead: vi.fn() },
  restaurant: { current: { _id: 'r1', flags: { chotuNotes: true } } },
}));
vi.mock('../../../api/chotu.js', () => api);
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => restaurant.current }));

import ChotuStrip from '../ChotuStrip.jsx';

const note = (over = {}) => ({
  id: 'n1', kind: 'alert', topic: 'stock', severity: 'attention', title: '', body: 'Paneer 600 g bacha.',
  status: 'unread', createdAt: new Date().toISOString(), deepLink: null, ...over,
});
const draw = (screenKey = 'inventory') =>
  render(<MemoryRouter><ChotuStrip screen={screenKey} /></MemoryRouter>);

beforeEach(() => {
  api.fetchStrip.mockReset();
  api.markNoteRead.mockReset().mockResolvedValue({ note: note({ status: 'read' }) });
  restaurant.current = { _id: 'r1', flags: { chotuNotes: true } };
});

describe('ChotuStrip', () => {
  it('shows the note for its screen', async () => {
    api.fetchStrip.mockResolvedValue({ screen: 'inventory', note: note(), more: 0, marks: [] });
    draw();
    expect(await screen.findByText('Paneer 600 g bacha.')).toBeInTheDocument();
    expect(api.fetchStrip).toHaveBeenCalledWith('r1', 'inventory');
  });

  it('renders NOTHING when there is nothing to say — no bar, no reserved space', async () => {
    api.fetchStrip.mockResolvedValue({ screen: 'inventory', note: null, more: 0, marks: [] });
    const { container } = draw();
    await waitFor(() => expect(api.fetchStrip).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('renders nothing while it is still asking, too', () => {
    api.fetchStrip.mockReturnValue(new Promise(() => {}));
    const { container } = draw();
    expect(container).toBeEmptyDOMElement();
  });

  it('a store without the flag never even asks', async () => {
    restaurant.current = { _id: 'r1', flags: { chotuNotes: false } };
    const { container } = draw();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(api.fetchStrip).not.toHaveBeenCalled();
  });

  it('a failed call looks exactly like nothing to say', async () => {
    api.fetchStrip.mockRejectedValue(new Error('503'));
    const { container } = draw();
    await waitFor(() => expect(api.fetchStrip).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('offers the deep link when the note has one, and not when it does not', async () => {
    api.fetchStrip.mockResolvedValue({ note: note({ deepLink: '/inventory?x=1' }), more: 0, marks: [] });
    const { unmount } = draw();
    expect(await screen.findByRole('link', { name: 'Dekho' })).toHaveAttribute('href', '/inventory?x=1');
    unmount();

    api.fetchStrip.mockResolvedValue({ note: note(), more: 0, marks: [] });
    draw();
    await screen.findByText('Paneer 600 g bacha.');
    expect(screen.queryByRole('link', { name: 'Dekho' })).not.toBeInTheDocument();
  });

  it('admits to the queue behind it instead of hiding it', async () => {
    api.fetchStrip.mockResolvedValue({ note: note(), more: 2, marks: [] });
    draw();
    expect(await screen.findByRole('link', { name: '+2 aur' })).toHaveAttribute('href', '/chotu');
  });

  it('with nothing behind it, says nothing about a queue', async () => {
    api.fetchStrip.mockResolvedValue({ note: note(), more: 0, marks: [] });
    draw();
    await screen.findByText('Paneer 600 g bacha.');
    expect(screen.queryByText(/aur$/)).not.toBeInTheDocument();
  });

  it('dismissing marks the note read and takes the strip away', async () => {
    api.fetchStrip
      .mockResolvedValueOnce({ note: note(), more: 0, marks: [] })
      .mockResolvedValue({ note: null, more: 0, marks: [] });
    draw();
    const close = await screen.findByRole('button', { name: 'Dekh liya' });
    await act(async () => { close.click(); });
    await waitFor(() => expect(api.markNoteRead).toHaveBeenCalledWith('r1', 'n1'));
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  });

  it('opening the screen does NOT read the note — only the person can', async () => {
    api.fetchStrip.mockResolvedValue({ note: note(), more: 0, marks: [] });
    draw();
    await screen.findByText('Paneer 600 g bacha.');
    expect(api.markNoteRead).not.toHaveBeenCalled();
  });

  it('asks again when the screen changes, and only for the new one', async () => {
    api.fetchStrip.mockResolvedValue({ note: null, more: 0, marks: [] });
    const { rerender } = render(<MemoryRouter><ChotuStrip screen="inventory" /></MemoryRouter>);
    await waitFor(() => expect(api.fetchStrip).toHaveBeenCalledWith('r1', 'inventory'));
    rerender(<MemoryRouter><ChotuStrip screen="menu" /></MemoryRouter>);
    await waitFor(() => expect(api.fetchStrip).toHaveBeenCalledWith('r1', 'menu'));
    expect(api.fetchStrip).toHaveBeenCalledTimes(2);
  });

  it('carries no emoji (C7) — the face is the SVG character', async () => {
    api.fetchStrip.mockResolvedValue({ note: note({ severity: 'urgent' }), more: 1, marks: [] });
    const { container } = draw();
    await screen.findByText('Paneer 600 g bacha.');
    const chrome = container.textContent.replace('Paneer 600 g bacha.', '');
    expect(chrome).not.toMatch(/[\p{Extended_Pictographic}]/u);
    expect(container.querySelector('svg')).toBeTruthy();
  });
});
