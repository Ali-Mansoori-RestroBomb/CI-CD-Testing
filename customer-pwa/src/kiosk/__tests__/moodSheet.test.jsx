import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MoodSheet from '../screens/MoodSheet.jsx';

const base = {
  presets: [], suggestions: [], loading: false,
  onPick: () => {}, onCraving: () => {}, onAddItem: () => {}, onClose: () => {},
};

describe('MoodSheet', () => {
  it('renders presets and fires onPick', () => {
    const onPick = vi.fn();
    render(<MoodSheet {...base} presets={[{ mood: 'comfort_food', label: 'Comfort' }]} onPick={onPick} />);
    fireEvent.click(screen.getByText('Comfort'));
    expect(onPick).toHaveBeenCalledWith('comfort_food');
  });
  it('renders suggestions with reason and adds', () => {
    const onAddItem = vi.fn();
    render(<MoodSheet {...base} suggestions={[{ menuItemId: 'm1', name: 'Pad Thai', price: 180, reason: 'warm & filling' }]} onAddItem={onAddItem} />);
    expect(screen.getByText('Pad Thai')).toBeInTheDocument();
    expect(screen.getByText(/warm & filling/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Pad Thai'));
    expect(onAddItem).toHaveBeenCalledWith('m1');
  });
  it('craving submit fires onCraving', () => {
    const onCraving = vi.fn();
    render(<MoodSheet {...base} onCraving={onCraving} />);
    fireEvent.change(screen.getByPlaceholderText(/craving/i), { target: { value: 'something cheesy' } });
    fireEvent.click(screen.getByTestId('mood-craving-submit'));
    expect(onCraving).toHaveBeenCalledWith('something cheesy');
  });
});
