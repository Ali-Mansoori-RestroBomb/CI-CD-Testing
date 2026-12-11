import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import OrderTypeScreen from '../screens/OrderTypeScreen.jsx';

describe('OrderTypeScreen label', () => {
  it('uses dineInLabel for the dine-in tile when provided', () => {
    render(<OrderTypeScreen orderTypes={{ dineIn: true, takeaway: true }} onPick={vi.fn()} dineInLabel="Eat-in" />);
    expect(screen.getByText('Eat-in')).toBeInTheDocument();
    expect(screen.queryByText('Dine-in')).not.toBeInTheDocument();
  });

  it('falls back to Dine-in when no label is given', () => {
    render(<OrderTypeScreen orderTypes={{ dineIn: true, takeaway: true }} onPick={vi.fn()} />);
    expect(screen.getByText('Dine-in')).toBeInTheDocument();
  });
});
