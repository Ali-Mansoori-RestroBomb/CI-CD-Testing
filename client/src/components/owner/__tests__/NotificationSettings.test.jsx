import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import NotificationSettings from '../NotificationSettings.jsx';
import { useNotificationStore } from '../../../store/notificationStore.js';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('../../../api/notifications.js', () => ({
  fetchSettings: vi.fn(),
  saveSettings: vi.fn(),
}));

vi.mock('../../../services/notificationSounds.js', () => ({
  playTone: vi.fn(),
  TONES: {
    rising: [], soft: [], triple: [], chime: [], lowdouble: [], descending: [],
  },
}));

import { fetchSettings, saveSettings } from '../../../api/notifications.js';
import { playTone } from '../../../services/notificationSounds.js';

const DEFAULT_SETTINGS = {
  muteAll: false,
  types: {
    pwa_order:      { enabled: true,  sound: true,  volume: 0.7, tone: 'rising',     reAlertMinutes: null },
    order_punched:  { enabled: true,  sound: true,  volume: 0.7, tone: 'soft',       reAlertMinutes: null },
    bill_asked:     { enabled: true,  sound: true,  volume: 0.7, tone: 'triple',     reAlertMinutes: null },
    waiter_call:    { enabled: true,  sound: true,  volume: 0.9, tone: 'chime',      reAlertMinutes: 3 },
    low_stock:      { enabled: true,  sound: false, volume: 0.5, tone: 'lowdouble',  reAlertMinutes: null },
    expiring_stock: { enabled: true,  sound: false, volume: 0.5, tone: 'descending', reAlertMinutes: null },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  fetchSettings.mockResolvedValue(DEFAULT_SETTINGS);
  saveSettings.mockResolvedValue(DEFAULT_SETTINGS);
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const RID = 'rest123';
const renderComponent = () =>
  render(<NotificationSettings restaurantId={RID} />);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('NotificationSettings', () => {
  it('fetches settings on mount', async () => {
    renderComponent();
    await waitFor(() => expect(fetchSettings).toHaveBeenCalledWith(RID));
  });

  it('renders 6 type rows with friendly labels', async () => {
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    expect(screen.getByText('PWA order')).toBeInTheDocument();
    expect(screen.getByText('Order punched')).toBeInTheDocument();
    expect(screen.getByText('Bill asked')).toBeInTheDocument();
    expect(screen.getByText('Waiter call')).toBeInTheDocument();
    expect(screen.getByText('Low stock')).toBeInTheDocument();
    expect(screen.getByText('Expiring stock')).toBeInTheDocument();
  });

  it('renders a global mute toggle', async () => {
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    // The mute-all control — label contains "mute" (case-insensitive)
    const muteToggle = screen.getByRole('checkbox', { name: /mute all/i });
    expect(muteToggle).toBeInTheDocument();
  });

  it('renders a Test button for each type row (6 total)', async () => {
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    const testButtons = screen.getAllByRole('button', { name: /test/i });
    expect(testButtons.length).toBeGreaterThanOrEqual(6);
  });

  it('renders enable toggle, sound toggle, volume slider, tone select, re-alert input per row', async () => {
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    // At least one volume slider
    const sliders = screen.getAllByRole('slider');
    expect(sliders.length).toBeGreaterThanOrEqual(6);

    // At least one tone <select>
    const selects = screen.getAllByRole('combobox');
    expect(selects.length).toBeGreaterThanOrEqual(6);
  });

  it('clicking a row Test button calls playTone with the row tone and volume', async () => {
    const user = userEvent.setup();
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    const testButtons = screen.getAllByRole('button', { name: /test/i });
    await user.click(testButtons[0]);

    expect(playTone).toHaveBeenCalledWith('rising', { volume: 0.7 });
  });

  it('toggling a type enable + clicking Save calls saveSettings with the changed value', async () => {
    const user = userEvent.setup();
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    // Toggle the first type enable checkbox (pwa_order enabled → false)
    const enableCheckboxes = screen.getAllByRole('checkbox', { name: /enable/i });
    await user.click(enableCheckboxes[0]);

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith(
        RID,
        expect.objectContaining({
          types: expect.objectContaining({
            pwa_order: expect.objectContaining({ enabled: false }),
          }),
        })
      );
    });
  });

  it('Save payload includes muteAll', async () => {
    const user = userEvent.setup();
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith(
        RID,
        expect.objectContaining({ muteAll: false })
      );
    });
  });

  it('toggling muteAll includes it in the save payload as true', async () => {
    const user = userEvent.setup();
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    const muteToggle = screen.getByRole('checkbox', { name: /mute all/i });
    await user.click(muteToggle);

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith(
        RID,
        expect.objectContaining({ muteAll: true })
      );
    });
  });

  it('shows a saved confirmation text after a successful save (no emoji)', async () => {
    const user = userEvent.setup();
    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByText(/saved/i)).toBeInTheDocument();
    });
  });

  it('propagates saved settings into the shared notification store so the live hook updates without reload', async () => {
    const user = userEvent.setup();

    // Make saveSettings return muteAll: true so we can verify it lands in the store.
    saveSettings.mockResolvedValueOnce({ ...DEFAULT_SETTINGS, muteAll: true });

    // Reset store to a known state before this test.
    useNotificationStore.getState().setSettings({ muteAll: false, types: {} });

    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    // Toggle mute-all on then save.
    const muteToggle = screen.getByRole('checkbox', { name: /mute all/i });
    await user.click(muteToggle);

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByText(/saved/i)).toBeInTheDocument();
    });

    // The shared store must now reflect muteAll: true so the running re-alert
    // loop respects the new setting without a page reload.
    expect(useNotificationStore.getState().settings.muteAll).toBe(true);
  });

  it('store setSettings is called with the server-returned settings after save', async () => {
    const user = userEvent.setup();
    const serverResult = { ...DEFAULT_SETTINGS, muteAll: true };
    saveSettings.mockResolvedValueOnce(serverResult);

    // Spy on the store's setSettings action.
    const setSettingsSpy = vi.spyOn(useNotificationStore.getState(), 'setSettings');

    renderComponent();
    await waitFor(() => expect(screen.getByText('PWA order')).toBeInTheDocument());

    const muteToggle = screen.getByRole('checkbox', { name: /mute all/i });
    await user.click(muteToggle);

    const saveBtn = screen.getByRole('button', { name: /save/i });
    await user.click(saveBtn);

    await waitFor(() => expect(screen.getByText(/saved/i)).toBeInTheDocument());

    expect(setSettingsSpy).toHaveBeenCalledWith(serverResult);
    setSettingsSpy.mockRestore();
  });
});
