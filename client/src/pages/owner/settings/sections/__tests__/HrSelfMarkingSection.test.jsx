/**
 * The master switch deciding whether staff can self-mark at all, and the
 * geofence radius.
 *
 * Two things are pinned here. `SettingsContent.save` never rejects, so an
 * optimistic toggle that does not check its result reads ON while the store
 * is OFF until a remount — `refetch()` runs only on success, and re-syncing
 * from a document whose value never changed does not move a local draft. And
 * the radius is owner-only on the server (patchMe), so a manager must not be
 * offered a control that always errors.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Owns its own fetch/poll/revoke state; irrelevant here and would issue HTTP.
vi.mock('../../../../../components/hr/PairedKiosksList.jsx', () => ({
  default: () => <div>paired kiosks</div>,
}));

const { getRole, setRole } = vi.hoisted(() => {
  let role = 'owner';
  return { getRole: () => role, setRole: (r) => { role = r; } };
});
vi.mock('../../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: getRole(), restaurantId: 'rest1' } }),
}));

import HrSelfMarkingSection from '../HrSelfMarkingSection.jsx';

const restaurant = (hrSelfMarking) => ({ _id: 'rest1', settings: { hrSelfMarking } });

beforeEach(() => { setRole('owner'); });

describe('HrSelfMarkingSection', () => {
  test('a FAILED save puts the switch back — it must not read ON while the store is OFF', async () => {
    const save = vi.fn().mockResolvedValue(false);
    render(
      <HrSelfMarkingSection
        restaurant={restaurant({ enabled: false, fenceMeters: 10 })}
        save={save}
        notify={vi.fn()}
      />,
    );

    const toggle = screen.getByRole('switch', { name: /Tablet self-marking/i });
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    await userEvent.click(toggle);
    await waitFor(() => expect(save).toHaveBeenCalled());
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
  });

  // The other side of the boundary: a save that WORKED must leave the switch
  // on, or "revert on failure" would just be "never turns on".
  test('a successful save leaves the switch on', async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(
      <HrSelfMarkingSection
        restaurant={restaurant({ enabled: false, fenceMeters: 10 })}
        save={save}
        notify={vi.fn()}
      />,
    );

    const toggle = screen.getByRole('switch', { name: /Tablet self-marking/i });
    await userEvent.click(toggle);
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  test('the owner can edit the geofence radius', () => {
    render(
      <HrSelfMarkingSection
        restaurant={restaurant({ enabled: true, fenceMeters: 10 })}
        save={vi.fn()}
        notify={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(/Geofence radius/i)).toBeEnabled();
  });

  test('a manager is not offered the radius — the server would refuse it', () => {
    setRole('manager');
    render(
      <HrSelfMarkingSection
        restaurant={restaurant({ enabled: true, fenceMeters: 10 })}
        save={vi.fn()}
        notify={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(/Geofence radius/i)).toBeDisabled();
    expect(screen.getByText(/Only the owner can change the radius/i)).toBeInTheDocument();
  });

  test('the radius is clamped to the cap the server enforces', async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(
      <HrSelfMarkingSection
        restaurant={restaurant({ enabled: true, fenceMeters: 10 })}
        save={save}
        notify={vi.fn()}
      />,
    );

    const input = screen.getByLabelText(/Geofence radius/i);
    await userEvent.clear(input);
    await userEvent.type(input, '5000');
    await userEvent.tab();

    await waitFor(() => expect(save).toHaveBeenCalledWith({
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 200, graceMinutes: 10 } },
    }));
  });

  describe('grace minutes', () => {
    test('shows the stored value, defaulting to 10', () => {
      const { unmount } = render(
        <HrSelfMarkingSection restaurant={restaurant({ enabled: true, fenceMeters: 40, graceMinutes: 20 })} save={vi.fn()} notify={vi.fn()} />,
      );
      expect(screen.getByLabelText(/Grace minutes/i)).toHaveValue(20);
      unmount();
      render(<HrSelfMarkingSection restaurant={restaurant({ enabled: true, fenceMeters: 40 })} save={vi.fn()} notify={vi.fn()} />);
      expect(screen.getByLabelText(/Grace minutes/i)).toHaveValue(10);
    });

    test('the owner saves a new value alongside the other two fields', async () => {
      const save = vi.fn().mockResolvedValue(true);
      render(<HrSelfMarkingSection restaurant={restaurant({ enabled: true, fenceMeters: 40, graceMinutes: 10 })} save={save} notify={vi.fn()} />);
      const input = screen.getByLabelText(/Grace minutes/i);
      await userEvent.clear(input);
      await userEvent.type(input, '15');
      await userEvent.tab();
      await waitFor(() => expect(save).toHaveBeenCalledWith({
        settings: { hrSelfMarking: { enabled: true, fenceMeters: 40, graceMinutes: 15 } },
      }));
    });

    test('is clamped to 0-60 before it is sent', async () => {
      const save = vi.fn().mockResolvedValue(true);
      render(<HrSelfMarkingSection restaurant={restaurant({ enabled: true, fenceMeters: 40, graceMinutes: 10 })} save={save} notify={vi.fn()} />);
      const input = screen.getByLabelText(/Grace minutes/i);
      await userEvent.clear(input);
      await userEvent.type(input, '99');
      await userEvent.tab();
      await waitFor(() => expect(save).toHaveBeenCalledWith({
        settings: { hrSelfMarking: { enabled: true, fenceMeters: 40, graceMinutes: 60 } },
      }));
    });

    test('0 is a real value (no grace), not "unset"', async () => {
      const save = vi.fn().mockResolvedValue(true);
      render(<HrSelfMarkingSection restaurant={restaurant({ enabled: true, fenceMeters: 40, graceMinutes: 10 })} save={save} notify={vi.fn()} />);
      const input = screen.getByLabelText(/Grace minutes/i);
      await userEvent.clear(input);
      await userEvent.type(input, '0');
      await userEvent.tab();
      await waitFor(() => expect(save).toHaveBeenCalledWith({
        settings: { hrSelfMarking: { enabled: true, fenceMeters: 40, graceMinutes: 0 } },
      }));
    });

    test('a failed save puts the stored value back', async () => {
      const save = vi.fn().mockResolvedValue(false);
      render(<HrSelfMarkingSection restaurant={restaurant({ enabled: true, fenceMeters: 40, graceMinutes: 10 })} save={save} notify={vi.fn()} />);
      const input = screen.getByLabelText(/Grace minutes/i);
      await userEvent.clear(input);
      await userEvent.type(input, '30');
      await userEvent.tab();
      await waitFor(() => expect(input).toHaveValue(10));
    });

    test('a manager sees it disabled', () => {
      setRole('manager');
      render(<HrSelfMarkingSection restaurant={restaurant({ enabled: true, fenceMeters: 40, graceMinutes: 10 })} save={vi.fn()} notify={vi.fn()} />);
      expect(screen.getByLabelText(/Grace minutes/i)).toBeDisabled();
    });
  });
});
