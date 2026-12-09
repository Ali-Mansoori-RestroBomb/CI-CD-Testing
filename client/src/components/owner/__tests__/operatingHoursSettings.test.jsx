import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import OperatingHoursSettings from '../OperatingHoursSettings.jsx';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(),
    patch: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: vi.fn((selector) =>
    selector({ user: { restaurantId: 'rest-123', role: 'owner' } })
  ),
}));

import axios from '../../../api/axiosInstance.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------------------------------------------------------------------------
// OperatingHoursSettings
// ---------------------------------------------------------------------------
describe('OperatingHoursSettings', () => {
  it('renders 7 day rows (Sun..Sat) each with open + close time inputs and a Closed toggle', () => {
    render(
      <OperatingHoursSettings
        settings={{}}
        onSave={vi.fn()}
      />
    );

    DAY_LABELS.forEach((day) => {
      expect(screen.getByText(day)).toBeInTheDocument();
    });

    // 7 open-time inputs
    const openInputs = screen.getAllByLabelText(/opens at/i);
    expect(openInputs).toHaveLength(7);

    // 7 close-time inputs
    const closeInputs = screen.getAllByLabelText(/closes at/i);
    expect(closeInputs).toHaveLength(7);

    // 7 "Closed" toggles (checkboxes)
    const closedToggles = screen.getAllByLabelText(/closed/i);
    expect(closedToggles).toHaveLength(7);
  });

  it('renders a "Copy Monday to all days" button', () => {
    render(
      <OperatingHoursSettings
        settings={{}}
        onSave={vi.fn()}
      />
    );

    expect(
      screen.getByRole('button', { name: /copy monday to all days/i })
    ).toBeInTheDocument();
  });

  it('renders a "Business day starts at" time input', () => {
    render(
      <OperatingHoursSettings
        settings={{}}
        onSave={vi.fn()}
      />
    );

    expect(screen.getByLabelText(/business day starts at/i)).toBeInTheDocument();
  });

  it('seeds default 09:00–22:00 open rows when no settings provided', () => {
    render(
      <OperatingHoursSettings
        settings={{}}
        onSave={vi.fn()}
      />
    );

    const openInputs = screen.getAllByLabelText(/opens at/i);
    expect(openInputs[0].value).toBe('09:00');

    const closeInputs = screen.getAllByLabelText(/closes at/i);
    expect(closeInputs[0].value).toBe('22:00');
  });

  it('seeds from existing settings.operatingHours when provided', () => {
    const operatingHours = [
      { dayOfWeek: 0, opens: '10:00', closes: '23:00', closed: false },
      { dayOfWeek: 1, opens: '08:00', closes: '20:00', closed: true },
      { dayOfWeek: 2, opens: '09:00', closes: '22:00', closed: false },
      { dayOfWeek: 3, opens: '09:00', closes: '22:00', closed: false },
      { dayOfWeek: 4, opens: '09:00', closes: '22:00', closed: false },
      { dayOfWeek: 5, opens: '09:00', closes: '22:00', closed: false },
      { dayOfWeek: 6, opens: '09:00', closes: '22:00', closed: false },
    ];

    render(
      <OperatingHoursSettings
        settings={{ operatingHours, businessDayStart: '03:00' }}
        onSave={vi.fn()}
      />
    );

    const openInputs = screen.getAllByLabelText(/opens at/i);
    expect(openInputs[0].value).toBe('10:00'); // Sunday

    const closeInputs = screen.getAllByLabelText(/closes at/i);
    expect(closeInputs[0].value).toBe('23:00'); // Sunday

    // businessDayStart
    expect(screen.getByLabelText(/business day starts at/i).value).toBe('03:00');
  });

  it('toggling a Closed checkbox + clicking Save calls onSave with correct shape', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(
      <OperatingHoursSettings
        settings={{}}
        onSave={onSave}
      />
    );

    // Toggle Sunday (index 0) to Closed
    const closedToggles = screen.getAllByLabelText(/closed/i);
    await user.click(closedToggles[0]); // Sunday → closed: true

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    expect(onSave).toHaveBeenCalledTimes(1);
    const callArg = onSave.mock.calls[0][0];

    // Must have operatingHours array
    expect(callArg).toHaveProperty('operatingHours');
    expect(Array.isArray(callArg.operatingHours)).toBe(true);
    expect(callArg.operatingHours).toHaveLength(7);

    // Must have businessDayStart
    expect(callArg).toHaveProperty('businessDayStart');

    // Each entry has the right shape
    callArg.operatingHours.forEach((entry, i) => {
      expect(entry).toHaveProperty('dayOfWeek', i);
      expect(entry).toHaveProperty('opens');
      expect(entry).toHaveProperty('closes');
      expect(entry).toHaveProperty('closed');
    });

    // Sunday should now be closed: true
    expect(callArg.operatingHours[0].closed).toBe(true);
  });

  it('Copy Monday to all days propagates Monday hours to all other days', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(
      <OperatingHoursSettings
        settings={{}}
        onSave={onSave}
      />
    );

    // Change Monday (index 1) opens to 11:00
    const openInputs = screen.getAllByLabelText(/opens at/i);
    fireEvent.change(openInputs[1], { target: { value: '11:00' } });

    const copyBtn = screen.getByRole('button', { name: /copy monday to all days/i });
    await user.click(copyBtn);

    // Now save to get the current state
    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    const callArg = onSave.mock.calls[0][0];
    // All days should have Monday's opens value (11:00)
    callArg.operatingHours.forEach((entry) => {
      expect(entry.opens).toBe('11:00');
    });
  });
});
