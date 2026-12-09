import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TokenScreen from '../screens/TokenScreen.jsx';

describe('TokenScreen engagement card', () => {
  it('shows loyalty preview (banked) + whatsapp line + opt-in and fires onOptIn', () => {
    const onOptIn = vi.fn();
    render(
      <TokenScreen token={42} paid amount={250} autoResetSeconds={0}
        pointsPreview={12} hasContact whatsappPhone="9812345678" optInAvailable onOptIn={onOptIn} onReset={() => {}} onOrderMore={() => {}} />,
    );
    expect(screen.getByText(/12 points/)).toBeInTheDocument();
    expect(screen.getByText(/WhatsApp you/i)).toBeInTheDocument();
    expect(screen.getByText(/5678/)).toBeInTheDocument(); // masked last-4
    expect(screen.queryByTestId('kiosk-token-magnet')).toBeNull(); // banked → no magnet
    fireEvent.click(screen.getByText(/Join WhatsApp/i));
    expect(onOptIn).toHaveBeenCalled();
  });

  it('shows the points magnet when no contact and fires onClaimPoints with the phone', () => {
    const onClaimPoints = vi.fn();
    render(
      <TokenScreen token={7} autoResetSeconds={0} pointsPreview={173} onClaimPoints={onClaimPoints} onReset={() => {}} onOrderMore={() => {}} />,
    );
    expect(screen.getByTestId('kiosk-token-magnet')).toBeInTheDocument();
    expect(screen.getByText(/173/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/mobile/i), { target: { value: '9812345678' } });
    fireEvent.click(screen.getByTestId('kiosk-token-claim'));
    expect(onClaimPoints).toHaveBeenCalledWith('9812345678');
  });

  it('claimed points show as saved, no magnet', () => {
    render(<TokenScreen token={7} autoResetSeconds={0} pointsPreview={173} pointsClaimed onReset={() => {}} onOrderMore={() => {}} />);
    expect(screen.queryByTestId('kiosk-token-magnet')).toBeNull();
    expect(screen.getByText(/saved to your wallet/i)).toBeInTheDocument();
  });
  it('shows the opted-in done state', () => {
    render(<TokenScreen token={1} autoResetSeconds={0} optInAvailable optInDone whatsappPhone="9812345678" onReset={() => {}} onOrderMore={() => {}} />);
    expect(screen.getByText(/You're in/i)).toBeInTheDocument();
    expect(screen.queryByText(/Join WhatsApp/i)).toBeNull();
  });
  it('renders no engagement card when nothing applies', () => {
    render(<TokenScreen token={1} autoResetSeconds={0} onReset={() => {}} onOrderMore={() => {}} />);
    expect(screen.queryByText(/points/i)).toBeNull();
    expect(screen.queryByText(/WhatsApp/i)).toBeNull();
  });
});
