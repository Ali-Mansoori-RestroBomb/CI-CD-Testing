import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import SmartFeaturesSettings, { FEATURE_GROUPS } from '../SmartFeaturesSettings.jsx';
import { PLAN_FEATURES } from '../../../config/plans.js';

vi.mock('../../../api/axiosInstance.js', () => ({ default: { patch: vi.fn(() => Promise.resolve({})) } }));
import axios from '../../../api/axiosInstance.js';

const store = (overrides = {}) => ({
  plan: { tier: 'pro', isActive: true },
  settings: {},
  ...overrides,
});

async function flush() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

beforeEach(() => { vi.clearAllMocks(); });

describe('the switchboard only ever subtracts', () => {
  it('shows an included feature as on by default', () => {
    render(<SmartFeaturesSettings restaurant={store()} />);
    expect(screen.getByLabelText('Weekly digest').checked).toBe(true);
  });

  it('unticking writes a false opt-out, not a true', async () => {
    render(<SmartFeaturesSettings restaurant={store()} />);
    fireEvent.click(screen.getByLabelText('Weekly digest'));
    await flush();
    expect(axios.patch).toHaveBeenCalledWith('/restaurants/me', {
      settings: { smartFeatures: { digest: false } },
    });
  });

  it('re-ticking clears the opt-out', async () => {
    render(<SmartFeaturesSettings restaurant={store({ settings: { smartFeatures: { digest: false } } })} />);
    expect(screen.getByLabelText('Weekly digest').checked).toBe(false);
    fireEvent.click(screen.getByLabelText('Weekly digest'));
    await flush();
    expect(axios.patch).toHaveBeenCalledWith('/restaurants/me', {
      settings: { smartFeatures: { digest: true } },
    });
  });

  it('keeps a switched-off feature on screen', () => {
    // If it vanished when unticked there would be no way to switch it back on.
    render(<SmartFeaturesSettings restaurant={store({ settings: { smartFeatures: { digest: false } } })} />);
    expect(screen.getByLabelText('Weekly digest')).toBeTruthy();
  });

  it('never lists a feature the plan does not include', () => {
    render(<SmartFeaturesSettings restaurant={store({ plan: { tier: 'starter', isActive: true } })} />);
    // brainAsk is a Growth+ feature; a starter store must not be offered it at all.
    expect(screen.queryByLabelText(/menu matrix/i)).toBeNull();
  });

  it('says so plainly when the plan includes nothing here', () => {
    render(<SmartFeaturesSettings restaurant={store({ plan: { tier: 'marketing', isActive: true } })} />);
    expect(screen.getByText(/does not include any of the smart features/i)).toBeTruthy();
  });
});

describe('item batching', () => {
  it('is on by default — what every counter does today', () => {
    render(<SmartFeaturesSettings restaurant={store()} />);
    expect(screen.getByLabelText(/group identical items/i).checked).toBe(true);
  });

  it('reflects an explicit false', () => {
    render(<SmartFeaturesSettings restaurant={store({ settings: { kitchen: { batchItems: false } } })} />);
    expect(screen.getByLabelText(/group identical items/i).checked).toBe(false);
  });

  it('saves to settings.kitchen, not to the feature map', async () => {
    // It is a kitchen behaviour, not a plan entitlement — writing it into
    // smartFeatures would put a non-feature key through the opt-out layer.
    render(<SmartFeaturesSettings restaurant={store()} />);
    fireEvent.click(screen.getByLabelText(/group identical items/i));
    await flush();
    expect(axios.patch).toHaveBeenCalledWith('/restaurants/me', {
      settings: { kitchen: { batchItems: false } },
    });
  });

  it('is offered regardless of plan tier', () => {
    render(<SmartFeaturesSettings restaurant={store({ plan: { tier: 'starter', isActive: true } })} />);
    expect(screen.getByLabelText(/group identical items/i)).toBeTruthy();
  });
});

describe('the catalogue is honest', () => {
  it('every listed key is a real plan feature', () => {
    // A typo'd key would render a checkbox that silently controls nothing.
    const real = Object.keys(PLAN_FEATURES.starter);
    for (const group of FEATURE_GROUPS) {
      for (const f of group.features) {
        expect(real, `${f.key} is not a plan feature`).toContain(f.key);
      }
    }
  });

  it('lists no structural feature', () => {
    // Hiding inventory or Fast POS behind a checkbox is a support ticket.
    const banned = ['inventory', 'fastPos', 'splitBill', 'onlinePayments', 'delivery', 'loyaltyProgram', 'offlineMode'];
    const listed = FEATURE_GROUPS.flatMap((g) => g.features.map((f) => f.key));
    for (const key of banned) expect(listed).not.toContain(key);
  });

  it('never lists the same feature twice', () => {
    const listed = FEATURE_GROUPS.flatMap((g) => g.features.map((f) => f.key));
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('surfaces an error instead of failing silently', async () => {
    axios.patch.mockRejectedValueOnce({ response: { data: { error: 'nope' } } });
    render(<SmartFeaturesSettings restaurant={store()} />);
    fireEvent.click(screen.getByLabelText('Weekly digest'));
    await flush();
    expect(screen.getByText('nope')).toBeTruthy();
  });
});
