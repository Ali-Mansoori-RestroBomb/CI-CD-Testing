import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import AvailabilityToggle from '../AvailabilityToggle.jsx';

const base = { _id: '1', name: 'Paneer Tikka', isAvailable: true, availabilityMode: 'auto' };

describe('AvailabilityToggle', () => {
  it('reflects availability via aria-checked', () => {
    render(<AvailabilityToggle item={base} onToggle={() => {}} onReset={() => {}} />);
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('calls onToggle when clicked', async () => {
    const onToggle = vi.fn();
    render(<AvailabilityToggle item={base} onToggle={onToggle} onReset={() => {}} />);
    await userEvent.click(screen.getByRole('switch'));
    expect(onToggle).toHaveBeenCalledWith(base);
  });

  it('shows Reset only in manual mode and calls onReset', async () => {
    const onReset = vi.fn();
    const manual = { ...base, availabilityMode: 'manual' };
    const { rerender } = render(<AvailabilityToggle item={base} onToggle={() => {}} onReset={onReset} />);
    expect(screen.queryByRole('button', { name: /reset/i })).toBeNull();
    rerender(<AvailabilityToggle item={manual} onToggle={() => {}} onReset={onReset} />);
    await userEvent.click(screen.getByRole('button', { name: /reset/i }));
    expect(onReset).toHaveBeenCalledWith(manual);
  });
});
