import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import CategorySection from '../CategorySection.jsx';

const items = [
  { _id: 'a', name: 'Item A', category: 'Starters', price: 100, isVeg: true, isAvailable: true, priceVariants: [] },
  { _id: 'b', name: 'Item B', category: 'Starters', price: 150, isVeg: false, isAvailable: true, priceVariants: [] },
];
const cardProps = {
  labels: { todaysSpecial: 'TS', chefSpecial: 'CS' }, deleteConfirmId: null,
  onEdit: () => {}, onDuplicate: () => {}, onDelete: () => {}, onToggle: () => {}, onReset: () => {},
};

describe('CategorySection', () => {
  it('shows the category name and item count', () => {
    render(<CategorySection category="Starters" items={items} collapsed={false} onToggleCollapse={() => {}} cardProps={cardProps} />);
    expect(screen.getByText('Starters')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Item A')).toBeInTheDocument();
  });

  it('hides cards when collapsed', () => {
    render(<CategorySection category="Starters" items={items} collapsed={true} onToggleCollapse={() => {}} cardProps={cardProps} />);
    expect(screen.queryByText('Item A')).toBeNull();
  });

  it('calls onToggleCollapse with the category name', async () => {
    const onToggleCollapse = vi.fn();
    render(<CategorySection category="Starters" items={items} collapsed={false} onToggleCollapse={onToggleCollapse} cardProps={cardProps} />);
    await userEvent.click(screen.getByRole('button', { name: /starters/i }));
    expect(onToggleCollapse).toHaveBeenCalledWith('Starters');
  });
});
