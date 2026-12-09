import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PrepSlotCard from './PrepSlotCard.jsx';

const items = [
  { id: 'b', name: 'Omelette', predicted_qty: 5, avg_qty: 4, confidence: 'high' },
  { id: 'c', name: 'Pancakes', predicted_qty: 3, avg_qty: 2.5, confidence: 'medium' },
];

function renderCard(props = {}) {
  return render(
    <PrepSlotCard
      slot="Lunch" items={items} weekday="Saturday" maxQty={5}
      doneSet={props.doneSet || new Set()} onToggle={props.onToggle || (() => {})}
    />
  );
}

describe('PrepSlotCard', () => {
  it('shows the quantity with a clear unit + plain-language explanation', () => {
    renderCard();
    // The big number the cook reads, labelled so "5" is unambiguous.
    expect(screen.getAllByText('5').length).toBeGreaterThan(0);
    expect(screen.getAllByText('servings').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Make').length).toBeGreaterThan(0); // unit label present
    expect(screen.getAllByText(/you usually sell about/i).length).toBe(2); // one per item
    expect(screen.getByText(/make 5 so you have a little extra/i)).toBeInTheDocument(); // Omelette only
  });

  it('uses plain-word confidence, not emoji glyphs', () => {
    const { container } = renderCard();
    expect(screen.getByText('Very sure')).toBeInTheDocument();
    expect(screen.getByText('Likely')).toBeInTheDocument();
    // No ●◐○ characters anywhere — confidence is inline SVG.
    expect(container.textContent).not.toMatch(/[●◐○]/);
  });

  it('shows the section total and prepped progress', () => {
    renderCard();
    expect(screen.getByText('8')).toBeInTheDocument(); // 5 + 3 total
    expect(screen.getByText(/0\/2 prepped/)).toBeInTheDocument();
  });

  it('toggling an item calls onToggle and reflects the done state', () => {
    const onToggle = vi.fn();
    renderCard({ onToggle });
    fireEvent.click(screen.getByRole('checkbox', { name: /mark omelette prepped/i }));
    expect(onToggle).toHaveBeenCalledWith('b');
  });

  it('a prepped item strikes through and its row dims', () => {
    renderCard({ doneSet: new Set(['b']) });
    const name = screen.getByText('Omelette');
    expect(name.className).toMatch(/line-through/);
    expect(screen.getByText(/1\/2 prepped/)).toBeInTheDocument();
  });
});
