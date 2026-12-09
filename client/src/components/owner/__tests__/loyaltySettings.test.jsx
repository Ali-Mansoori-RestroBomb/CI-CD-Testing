import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import LoyaltySettings from '../LoyaltySettings.jsx';

beforeEach(() => {
  vi.clearAllMocks();
});

/** Restaurant fixture with loyaltyProgram plan feature enabled. */
function makeRestaurant(loyaltyOverrides = {}) {
  return {
    plan: {
      tier: 'custom',
      isActive: true,
      featureOverrides: { loyaltyProgram: true },
    },
    settings: {
      loyalty: {
        enabled: false,
        earnPointsPer100: 10,
        redeemValuePerPoint: 0.1,
        minRedeemPoints: 100,
        ...loyaltyOverrides,
      },
    },
  };
}

describe('LoyaltySettings', () => {
  it('renders the Enable toggle defaulting to settings.loyalty.enabled', () => {
    render(
      <LoyaltySettings
        restaurant={makeRestaurant({ enabled: true })}
        onSave={vi.fn()}
      />
    );
    const toggle = screen.getByLabelText(/enable loyalty program/i);
    expect(toggle).toBeInTheDocument();
    expect(toggle).toBeChecked();
  });

  it('renders Enable toggle unchecked when enabled is false', () => {
    render(
      <LoyaltySettings
        restaurant={makeRestaurant({ enabled: false })}
        onSave={vi.fn()}
      />
    );
    const toggle = screen.getByLabelText(/enable loyalty program/i);
    expect(toggle).not.toBeChecked();
  });

  it('renders "Points earned per ₹100" input with current value', () => {
    render(
      <LoyaltySettings
        restaurant={makeRestaurant({ earnPointsPer100: 10 })}
        onSave={vi.fn()}
      />
    );
    const input = screen.getByLabelText(/points earned per/i);
    expect(input).toBeInTheDocument();
    expect(input.value).toBe('10');
  });

  it('renders "₹ value per point" input with current value', () => {
    render(
      <LoyaltySettings
        restaurant={makeRestaurant({ redeemValuePerPoint: 0.1 })}
        onSave={vi.fn()}
      />
    );
    const input = screen.getByLabelText(/value per point/i);
    expect(input).toBeInTheDocument();
    expect(input.value).toBe('0.1');
  });

  it('renders "Minimum points to redeem" input with current value', () => {
    render(
      <LoyaltySettings
        restaurant={makeRestaurant({ minRedeemPoints: 100 })}
        onSave={vi.fn()}
      />
    );
    const input = screen.getByLabelText(/minimum points to redeem/i);
    expect(input).toBeInTheDocument();
    expect(input.value).toBe('100');
  });

  it('Save calls onSave with loyalty object containing all 4 fields', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(
      <LoyaltySettings
        restaurant={makeRestaurant({ enabled: false, earnPointsPer100: 10, redeemValuePerPoint: 0.1, minRedeemPoints: 100 })}
        onSave={onSave}
      />
    );

    // Change earnPointsPer100 to 15
    const earnInput = screen.getByLabelText(/points earned per/i);
    await user.clear(earnInput);
    await user.type(earnInput, '15');

    const saveButton = screen.getByRole('button', { name: /save/i });
    await user.click(saveButton);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          loyalty: expect.objectContaining({
            enabled: false,
            earnPointsPer100: 15,
            redeemValuePerPoint: 0.1,
            minRedeemPoints: 100,
          }),
        })
      );
    });
  });

  it('toggling enabled and saving passes enabled:true in loyalty payload', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(
      <LoyaltySettings
        restaurant={makeRestaurant({ enabled: false })}
        onSave={onSave}
      />
    );

    const toggle = screen.getByLabelText(/enable loyalty program/i);
    await user.click(toggle);

    const saveButton = screen.getByRole('button', { name: /save/i });
    await user.click(saveButton);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          loyalty: expect.objectContaining({
            enabled: true,
            earnPointsPer100: expect.any(Number),
            redeemValuePerPoint: expect.any(Number),
            minRedeemPoints: expect.any(Number),
          }),
        })
      );
    });
  });

  it('shows upgrade hint instead of controls when loyaltyProgram feature is not on plan', () => {
    const restrictedRestaurant = {
      plan: { tier: 'starter', isActive: true, featureOverrides: {} },
      settings: { loyalty: {} },
    };
    render(
      <LoyaltySettings
        restaurant={restrictedRestaurant}
        onSave={vi.fn()}
      />
    );
    expect(screen.queryByLabelText(/enable loyalty program/i)).not.toBeInTheDocument();
    expect(screen.getByText(/upgrade/i)).toBeInTheDocument();
  });
});
