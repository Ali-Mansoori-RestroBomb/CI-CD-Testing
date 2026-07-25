import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import UsualSheet from '../screens/UsualSheet.jsx';

describe('UsualSheet', () => {
  it('lists items and fires onAddAll', () => {
    const onAddAll = vi.fn();
    render(<UsualSheet items={[{ name: 'Masala Chai', quantity: 2 }, { name: 'Samosa', quantity: 1 }]} onAddAll={onAddAll} onClose={() => {}} />);
    expect(screen.getByText('Masala Chai')).toBeInTheDocument();
    expect(screen.getByText('Samosa')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('usual-add-all'));
    expect(onAddAll).toHaveBeenCalled();
  });
  it('shows an unavailable note when some items are gone', () => {
    render(<UsualSheet items={[{ name: 'Tea', quantity: 1 }]} unavailableCount={2} onAddAll={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/unavailable/i)).toBeInTheDocument();
  });
});
