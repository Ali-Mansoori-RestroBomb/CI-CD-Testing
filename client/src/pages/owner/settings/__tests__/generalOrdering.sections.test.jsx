/**
 * Task 3 — General + Ordering inline section components.
 *
 * Tests:
 *   BusinessTypeSection  — read-only segment display
 *   TableSessionsSection — idle-timeout input + save → calls save()
 *   PwaApprovalSection   — toggle + save → calls save({ settings: { pwaOrderApproval } })
 *   QsrCounterSection    — renders counter link, copy calls notify
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import BusinessTypeSection from '../sections/BusinessTypeSection.jsx';
import TableSessionsSection from '../sections/TableSessionsSection.jsx';
import PwaApprovalSection from '../sections/PwaApprovalSection.jsx';
import QsrCounterSection from '../sections/QsrCounterSection.jsx';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { patch: vi.fn().mockResolvedValue({}) },
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const baseRestaurant = {
  _id: 'r1',
  segment: 'restro',
  settings: {
    tableSessionIdleTimeoutMinutes: 0,
    pwaOrderApproval: false,
  },
};

const qsrRestaurant = {
  _id: 'r1',
  segment: 'qsr',
  settings: {
    orderingFlow: { mode: 'direct' },
    takeawayEnabled: true,
  },
};

// ---------------------------------------------------------------------------
// BusinessTypeSection
// ---------------------------------------------------------------------------

describe('BusinessTypeSection', () => {
  it('shows the segment label (read-only)', () => {
    render(<BusinessTypeSection restaurant={baseRestaurant} />);
    // 'Restaurant' is the label for segment 'restro'
    expect(screen.getByText(/restaurant/i)).toBeInTheDocument();
  });

  it('shows the description text', () => {
    render(<BusinessTypeSection restaurant={baseRestaurant} />);
    expect(screen.getByText(/Full table service/i)).toBeInTheDocument();
  });

  it('shows "Not set" when segment is missing', () => {
    render(<BusinessTypeSection restaurant={{ ...baseRestaurant, segment: undefined }} />);
    expect(screen.getByText(/not set/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// TableSessionsSection
// ---------------------------------------------------------------------------

describe('TableSessionsSection', () => {
  let save, notify;
  beforeEach(() => {
    save = vi.fn().mockResolvedValue(undefined);
    notify = vi.fn();
  });

  it('renders the idle-timeout number input', () => {
    render(
      <TableSessionsSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={() => {}}
      />,
    );
    expect(screen.getByRole('spinbutton')).toBeInTheDocument();
  });

  it('input initialises to restaurant value', () => {
    const r = { ...baseRestaurant, settings: { tableSessionIdleTimeoutMinutes: 12 } };
    render(
      <TableSessionsSection restaurant={r} save={save} notify={notify} refetch={() => {}} />,
    );
    expect(screen.getByRole('spinbutton')).toHaveValue(12);
  });

  it('clicking Save calls save with tableSessionIdleTimeoutMinutes', async () => {
    render(
      <TableSessionsSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={() => {}}
      />,
    );

    const input = screen.getByRole('spinbutton');
    fireEvent.change(input, { target: { value: '15' } });

    const btn = screen.getByRole('button', { name: /save/i });
    fireEvent.click(btn);

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({ tableSessionIdleTimeoutMinutes: 15 }),
      }),
    );
  });

  it('clamps to 0 when value is negative', async () => {
    render(
      <TableSessionsSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={() => {}}
      />,
    );
    const input = screen.getByRole('spinbutton');
    fireEvent.change(input, { target: { value: '-5' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({ tableSessionIdleTimeoutMinutes: 0 }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// PwaApprovalSection
// ---------------------------------------------------------------------------

describe('PwaApprovalSection', () => {
  let save, notify;
  beforeEach(() => {
    save = vi.fn().mockResolvedValue(undefined);
    notify = vi.fn();
  });

  it('renders the toggle checkbox', () => {
    render(
      <PwaApprovalSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={() => {}}
      />,
    );
    // The sr-only checkbox drives the toggle
    expect(screen.getByRole('checkbox', { hidden: true })).toBeInTheDocument();
  });

  it('toggle is unchecked when pwaOrderApproval is false', () => {
    render(
      <PwaApprovalSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={() => {}}
      />,
    );
    expect(screen.getByRole('checkbox', { hidden: true })).not.toBeChecked();
  });

  it('toggle is checked when pwaOrderApproval is true', () => {
    const r = { ...baseRestaurant, settings: { pwaOrderApproval: true } };
    render(
      <PwaApprovalSection restaurant={r} save={save} notify={notify} refetch={() => {}} />,
    );
    expect(screen.getByRole('checkbox', { hidden: true })).toBeChecked();
  });

  it('toggling ON calls save with pwaOrderApproval: true', async () => {
    render(
      <PwaApprovalSection
        restaurant={baseRestaurant}
        save={save}
        notify={notify}
        refetch={() => {}}
      />,
    );
    const checkbox = screen.getByRole('checkbox', { hidden: true });
    fireEvent.click(checkbox);

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({ pwaOrderApproval: true }),
      }),
    );
  });

  it('toggling OFF calls save with pwaOrderApproval: false', async () => {
    const r = { ...baseRestaurant, settings: { pwaOrderApproval: true } };
    render(
      <PwaApprovalSection restaurant={r} save={save} notify={notify} refetch={() => {}} />,
    );
    const checkbox = screen.getByRole('checkbox', { hidden: true });
    fireEvent.click(checkbox);

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({ pwaOrderApproval: false }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// QsrCounterSection
// ---------------------------------------------------------------------------

describe('QsrCounterSection', () => {
  it('renders the counter link section', () => {
    render(
      <QsrCounterSection
        restaurant={qsrRestaurant}
        refetch={() => {}}
        notify={() => {}}
      />,
    );
    expect(screen.getByText(/counter qr link/i)).toBeInTheDocument();
  });

  it('renders the kiosk section', () => {
    render(
      <QsrCounterSection
        restaurant={qsrRestaurant}
        refetch={() => {}}
        notify={() => {}}
      />,
    );
    expect(screen.getByText(/kiosk mode/i)).toBeInTheDocument();
  });

  it('Copy counter link button is present', () => {
    render(
      <QsrCounterSection
        restaurant={qsrRestaurant}
        refetch={() => {}}
        notify={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: /copy counter link/i })).toBeInTheDocument();
  });
});
