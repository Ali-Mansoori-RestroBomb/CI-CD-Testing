import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MenuScreen from '../screens/MenuScreen.jsx';

const base = {
  restaurant: { name: 'Cafe' },
  categories: ['All'],
  itemsByCategory: { All: [] },
  cart: { items: [], count: 0, setQty: () => {} },
  onCustomize: () => {}, onQuickAdd: () => {}, onViewCart: () => {},
};

describe('MenuScreen decide-for-me chips', () => {
  it('shows both chips and fires callbacks', () => {
    const onSuggestMe = vi.fn();
    const onYourUsual = vi.fn();
    render(<MenuScreen {...base} showSuggestMe showYourUsual onSuggestMe={onSuggestMe} onYourUsual={onYourUsual} />);
    fireEvent.click(screen.getByText(/Suggest me/i));
    fireEvent.click(screen.getByText(/Your usual/i));
    expect(onSuggestMe).toHaveBeenCalled();
    expect(onYourUsual).toHaveBeenCalled();
  });
  it('renders no chip row when both are off', () => {
    render(<MenuScreen {...base} />);
    expect(screen.queryByTestId('kiosk-decide-chips')).toBeNull();
  });
  it('shows only Suggest me when usual is off', () => {
    render(<MenuScreen {...base} showSuggestMe onSuggestMe={() => {}} />);
    expect(screen.getByText(/Suggest me/i)).toBeInTheDocument();
    expect(screen.queryByText(/Your usual/i)).toBeNull();
  });
});
