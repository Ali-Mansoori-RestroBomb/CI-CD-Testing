/**
 * The "No GST on this item" tick-box.
 *
 * `MenuItem.taxExempt` was a finished feature nobody could reach: honoured by the
 * billing math, snapshotted onto the order line, carried to the offline hub — and
 * absent from both the create/update API and every screen. Across 416 items at Jalaram
 * exactly one was exempt, and someone had written it into the database by hand.
 *
 * So the thing worth testing is the whole path from the tick-box to the request body,
 * and that an existing item's setting is actually shown when you reopen it — a toggle
 * that silently forgets is worse than no toggle, because it looks done.
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../../../api/axiosInstance.js';
import MenuItemDrawer from '../MenuItemDrawer.jsx';

const flags = { isCafe: false, isCafeOrQsr: false, isRestroLike: true, isCloudKitchen: false, canInventory: false, canFixedCombo: false };
const baseProps = {
  open: true,
  restaurant: { _id: 'r1', segment: 'restro', settings: { gstRatePercent: 5 } },
  categories: ['Coldrinks'], items: [], preparations: [],
  labels: {
    todaysSpecial: 'TS', chefSpecial: 'CS', prepTime: 'Prep', course: 'Course', station: 'Station',
    starters: 'Starters', mainCourse: 'Mains', riceBread: 'Rice/Bread', desserts: 'Desserts', beverages: 'Beverages',
  },
  flags,
};

const noGst = () => screen.getByRole('checkbox', { name: /No GST on this item/i });

beforeEach(() => { axios.post.mockClear(); axios.patch.mockClear(); });

describe('marking an item "no GST"', () => {
  it('sends taxExempt: true when the box is ticked on a new item', async () => {
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={() => {}} onSaved={vi.fn()} />);

    await userEvent.type(screen.getByLabelText(/category/i), 'Coldrinks');
    await userEvent.type(screen.getByLabelText(/^name$/i), '750Ml Coldrinks');
    await userEvent.type(screen.getByLabelText('Price (₹)'), '35');
    await userEvent.click(noGst());
    fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1]).toMatchObject({ name: '750Ml Coldrinks', taxExempt: true });
  });

  it('defaults to OFF — an untouched item stays taxed', async () => {
    // The safe direction. Silently exempting something would under-charge tax the
    // restaurant still owes.
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={() => {}} onSaved={vi.fn()} />);
    expect(noGst()).not.toBeChecked();

    await userEvent.type(screen.getByLabelText(/category/i), 'Punjabi Paneer');
    await userEvent.type(screen.getByLabelText(/^name$/i), 'Paneer Tikka');
    await userEvent.type(screen.getByLabelText('Price (₹)'), '240');
    fireEvent.submit(screen.getByRole('button', { name: /^add$/i }).closest('form'));

    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].taxExempt).toBe(false);
  });

  it('shows the existing setting when an exempt item is reopened', async () => {
    // A toggle that forgets looks done and is not. Someone would tick it, reopen the
    // item, see it blank and tick it again — with no idea which state is real.
    const item = { _id: 'm1', name: 'Red Bull', category: 'Coldrinks', price: 125, isVeg: true, priceVariants: [], taxExempt: true };
    render(<MenuItemDrawer {...baseProps} mode="edit" item={item} onClose={() => {}} onSaved={vi.fn()} />);

    await waitFor(() => expect(noGst()).toBeChecked());
  });

  it('can be turned back OFF on an existing item', async () => {
    // Not a one-way switch: an item wrongly marked exempt has to be correctable.
    const item = { _id: 'm1', name: 'Wrongly exempt', category: 'Coldrinks', price: 50, isVeg: true, priceVariants: [], taxExempt: true };
    render(<MenuItemDrawer {...baseProps} mode="edit" item={item} onClose={() => {}} onSaved={vi.fn()} />);

    await waitFor(() => expect(noGst()).toBeChecked());
    await userEvent.click(noGst());
    fireEvent.submit(screen.getByRole('button', { name: /save|update/i }).closest('form'));

    await waitFor(() => expect(axios.patch).toHaveBeenCalled());
    expect(axios.patch.mock.calls[0][1].taxExempt).toBe(false);
  });

  it('warns against using it for anything made in the kitchen', async () => {
    // The judgement call that decides whether this is legal. A bottle at MRP is
    // exempt; a fresh lime soda made at the counter is a restaurant supply and is
    // not. The label has to say so, because the person ticking it is not a tax
    // accountant.
    render(<MenuItemDrawer {...baseProps} mode="create" item={null} onClose={() => {}} onSaved={vi.fn()} />);
    expect(screen.getByText(/Leave this off for anything you make in the kitchen/i)).toBeInTheDocument();
  });
});
