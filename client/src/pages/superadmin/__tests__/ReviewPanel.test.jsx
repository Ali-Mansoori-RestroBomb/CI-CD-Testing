import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import ReviewPanel from '../menuExtraction/ReviewPanel.jsx';
import * as api from '../../../api/superadminMenuExtraction.js';

vi.mock('../../../api/superadminMenuExtraction.js');

const job = (over = {}) => ({ id: 'j1', status: 'review', totals: { costUsd: 0.025 }, commit: null,
  files: [{ name: 'p1.jpg', mime: 'image/jpeg', status: 'done', error: null, issues: ['multi_column'], url: 'https://cdn/p1.jpg', attempts: 1 },
          { name: 'p2.jpg', mime: 'image/jpeg', status: 'failed', error: 'unreadable', issues: ['blur'], url: 'https://cdn/p2.jpg', attempts: 1 }],
  ...over });
const rows = [
  { rowId: '0:a', fileIndex: 0, include: true, category: 'Starters', name: 'Paneer Tikka', price: 280, priceText: '280/-', variants: [], isVeg: true, warnings: [], match: 'update', currentPrice: 250 },
  { rowId: '0:b', fileIndex: 0, include: true, category: 'Starters', name: 'Soup', price: 120, priceText: '120', variants: [], isVeg: null, warnings: ['low_confidence'], match: 'new' },
];

beforeEach(() => {
  vi.resetAllMocks();
  api.saveMenuDraft.mockResolvedValue({ savedAt: 't' });
});

describe('ReviewPanel', () => {
  it('shows file status text, match labels and blocks commit on unknown veg', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    expect(await screen.findByText(/could not be read from this photo/i)).toBeTruthy();
    expect(screen.getByText(/multi-column/i)).toBeTruthy();
    expect(screen.getByText(/250 → 280/)).toBeTruthy();
    expect(screen.getByText(/1 row.*veg\/non-veg unknown/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /commit/i }).disabled).toBe(true);
  });

  it('bulk-setting unknown veg unblocks commit, and commit sends rows', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    api.commitMenuExtraction.mockResolvedValue({ created: 1, updated: 1, skipped: 0, errors: [] });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /mark unknown as veg/i }));
    const commit = screen.getByRole('button', { name: /commit/i });
    expect(commit.disabled).toBe(false);
    api.getMenuExtraction.mockResolvedValue({ job: job({ status: 'committed', commit: { created: 1, updated: 1, skipped: 0 } }), rows });
    fireEvent.click(commit);
    await waitFor(() => expect(api.commitMenuExtraction).toHaveBeenCalled());
    const sent = api.commitMenuExtraction.mock.calls[0][2];
    expect(sent.every((r) => typeof r.isVeg === 'boolean')).toBe(true);
    expect(await screen.findByRole('button', { name: /undo/i })).toBeTruthy();
  });

  it('retry calls the API for the failed file', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    api.retryMenuFile.mockResolvedValue({ ok: true });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /retry p2\.jpg/i }));
    await waitFor(() => expect(api.retryMenuFile).toHaveBeenCalledWith('r1', 'j1', 1));
  });

  it('polls while extracting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getMenuExtraction
      .mockResolvedValueOnce({ job: job({ status: 'extracting' }), rows: [] })
      .mockResolvedValue({ job: job(), rows });
    await act(async () => {
      render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    await waitFor(() => expect(api.getMenuExtraction).toHaveBeenCalledTimes(2));
    vi.useRealTimers();
  });

  it('restarts polling after a retry flips the job back to extracting', async () => {
    api.getMenuExtraction.mockResolvedValueOnce({ job: job(), rows });
    api.retryMenuFile.mockResolvedValue({ ok: true });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    const retry = await screen.findByRole('button', { name: /retry p2\.jpg/i });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.getMenuExtraction
        .mockResolvedValueOnce({ job: job({ status: 'extracting' }), rows })
        .mockResolvedValue({ job: job(), rows });
      await act(async () => { fireEvent.click(retry); });
      await waitFor(() => expect(api.getMenuExtraction).toHaveBeenCalledTimes(2));
      await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
      await waitFor(() => expect(api.getMenuExtraction).toHaveBeenCalledTimes(3));
      expect(await screen.findByRole('button', { name: /commit/i })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders rows under StrictMode', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    render(<StrictMode><ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} /></StrictMode>);
    expect(await screen.findByDisplayValue('Paneer Tikka')).toBeTruthy();
  });

  it('flushes unsaved edits on unmount', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    const { unmount } = render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    fireEvent.change(await screen.findByDisplayValue('Paneer Tikka'), { target: { value: 'Paneer Tikka Masala' } });
    unmount();
    expect(api.saveMenuDraft).toHaveBeenCalledTimes(1);
    expect(api.saveMenuDraft.mock.calls[0][2][0].name).toBe('Paneer Tikka Masala');
  });

  it('flushes on Back before calling onBack', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    const onBack = vi.fn();
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={onBack} />);
    fireEvent.change(await screen.findByDisplayValue('Soup'), { target: { value: 'Tomato Soup' } });
    fireEvent.click(screen.getByRole('button', { name: /all imports/i }));
    expect(api.saveMenuDraft).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalled();
  });

  it('saves the draft before retrying a file', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    api.retryMenuFile.mockResolvedValue({ ok: true });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    fireEvent.change(await screen.findByDisplayValue('Soup'), { target: { value: 'Tomato Soup' } });
    fireEvent.click(screen.getByRole('button', { name: /retry p2\.jpg/i }));
    await waitFor(() => expect(api.retryMenuFile).toHaveBeenCalled());
    expect(api.saveMenuDraft).toHaveBeenCalledTimes(1);
    expect(api.saveMenuDraft.mock.invocationCallOrder[0]).toBeLessThan(api.retryMenuFile.mock.invocationCallOrder[0]);
  });
});
