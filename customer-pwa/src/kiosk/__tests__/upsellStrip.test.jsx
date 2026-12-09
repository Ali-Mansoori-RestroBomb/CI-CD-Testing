import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import UpsellStrip from '../screens/UpsellStrip.jsx';

describe('UpsellStrip', () => {
  it('renders suggestions and fires onAdd', () => {
    const onAdd = vi.fn();
    render(<UpsellStrip suggestions={[{ menuItemId: 'm1', name: 'Fries', price: 60 }]} onAdd={onAdd} />);
    expect(screen.getByText('Fries')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Fries'));
    expect(onAdd).toHaveBeenCalledWith('m1');
  });
  it('renders nothing when empty', () => {
    const { container } = render(<UpsellStrip suggestions={[]} onAdd={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
