/**
 * CinematicWhoDiningView — mandatory mode (owner setting pwaCustomerCapture: 'mandatory').
 *   - No "Skip for now" control.
 *   - "Let's go" disabled until BOTH name + a valid (>=10 digit) mobile are present.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import CinematicWhoDiningView from '../CinematicWhoDiningView.jsx';

// getCustomerHistory is fired on phone change — stub it so the component mounts cleanly.
vi.mock('../../../api.js', () => ({
  getCustomerHistory: vi.fn(() => Promise.resolve({ items: [], total: 0 })),
}));

const baseProps = {
  restaurantName: 'Test Cafe',
  restaurantId: 'r1',
  setCustomerName: vi.fn(),
  setCustomerPhone: vi.fn(),
  onContinue: vi.fn(),
  onSkip: vi.fn(),
  loading: false,
};

describe('CinematicWhoDiningView — mandatory', () => {
  it('hides Skip when mandatory', () => {
    render(<CinematicWhoDiningView {...baseProps} customerName="" customerPhone="" mandatory />);
    expect(screen.queryByText(/skip for now/i)).toBeNull();
  });

  it('shows Skip when optional (default)', () => {
    render(<CinematicWhoDiningView {...baseProps} customerName="" customerPhone="" />);
    expect(screen.getByText(/skip for now/i)).toBeInTheDocument();
  });

  it('disables continue until name + valid mobile when mandatory', () => {
    const { rerender } = render(
      <CinematicWhoDiningView {...baseProps} customerName="" customerPhone="" mandatory />,
    );
    expect(screen.getByRole('button', { name: /let's go/i })).toBeDisabled();

    // Name only — still disabled (no valid mobile)
    rerender(<CinematicWhoDiningView {...baseProps} customerName="Asha" customerPhone="123" mandatory />);
    expect(screen.getByRole('button', { name: /let's go/i })).toBeDisabled();

    // Name + valid 10-digit mobile — enabled
    rerender(<CinematicWhoDiningView {...baseProps} customerName="Asha" customerPhone="9876543210" mandatory />);
    expect(screen.getByRole('button', { name: /let's go/i })).toBeEnabled();
  });
});
