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

  it('variant rows show one price input per variant; an edited variant price is what commit sends', async () => {
    const variantRow = { rowId: '0:c', fileIndex: 0, include: true, category: 'Mains', name: 'Dal', price: 150, priceText: null,
      variants: [{ key: 'half', label: 'Half', price: 150 }, { key: 'full', label: 'Full', price: 280 }],
      isVeg: true, warnings: [], match: 'new', description: null };
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows: [{ ...rows[0] }, variantRow] });
    api.commitMenuExtraction.mockResolvedValue({ created: 1, updated: 1, skipped: 0, errors: [] });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    const full = await screen.findByLabelText('Full price for Dal');
    expect(screen.getByLabelText('Half price for Dal')).toBeTruthy();
    expect(screen.getAllByLabelText('Price')).toHaveLength(1); // only the plain row
    fireEvent.blur(full, { target: { value: '₹ 320' } });
    fireEvent.change(screen.getByLabelText('Description for Dal'), { target: { value: 'Slow cooked' } });
    fireEvent.click(screen.getByRole('button', { name: /commit/i }));
    await waitFor(() => expect(api.commitMenuExtraction).toHaveBeenCalled());
    const sent = api.commitMenuExtraction.mock.calls[0][2].find((r) => r.rowId === '0:c');
    expect(sent.variants.map((v) => v.price)).toEqual([150, 320]);
    expect(sent.description).toBe('Slow cooked');
  });

  it('shows the existing_variants_kept warning in plain words', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows: [{ ...rows[0], warnings: ['existing_variants_kept'] }] });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    expect(await screen.findByText(/existing item has size prices/i)).toBeTruthy();
  });

  it('duplicate rows block commit with a message', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows: [{ ...rows[0] }, { ...rows[0], rowId: '0:z', name: 'paneer tikka' }] });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    expect(await screen.findByText(/1 row\(s\) duplicate/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /commit/i }).disabled).toBe(true);
  });

  it('no Retry for a file that hit the budget cap', async () => {
    const files = [job().files[0], { ...job().files[1], error: 'budget' }];
    api.getMenuExtraction.mockResolvedValue({ job: job({ files }), rows });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    expect(await screen.findByText(/spending cap/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /retry p2\.jpg/i })).toBeNull();
  });

  it('HEIC pages get an Open link, not an <img>', async () => {
    const files = [{ ...job().files[0], name: 'IMG_1.HEIC', mime: 'image/heic', url: 'https://cdn/p1.heic' }, job().files[1]];
    api.getMenuExtraction.mockResolvedValue({ job: job({ files }), rows });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    const link = await screen.findByRole('link', { name: /open img_1\.heic/i });
    expect(link.getAttribute('href')).toBe('https://cdn/p1.heic');
    expect(screen.queryByAltText(/source img_1/i)).toBeNull();
  });
});
