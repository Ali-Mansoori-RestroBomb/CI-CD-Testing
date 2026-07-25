import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TokenScreen from '../screens/TokenScreen.jsx';

describe('TokenScreen engagement card', () => {
  it('shows loyalty preview + whatsapp line + opt-in and fires onOptIn', () => {
    const onOptIn = vi.fn();
    render(
      <TokenScreen token={42} paid amount={250} autoResetSeconds={0}
        pointsPreview={12} whatsappPhone="9812345678" optInAvailable onOptIn={onOptIn} onReset={() => {}} onOrderMore={() => {}} />,
    );
    expect(screen.getByText(/12 points/)).toBeInTheDocument();
    expect(screen.getByText(/WhatsApp you/i)).toBeInTheDocument();
    expect(screen.getByText(/5678/)).toBeInTheDocument(); // masked last-4
    fireEvent.click(screen.getByText(/Join WhatsApp/i));
    expect(onOptIn).toHaveBeenCalled();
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
