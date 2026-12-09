import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import KdsLane from '../components/KdsLane.jsx';

const lane = {
  key: 'counter', identifier: 'token', label: 'Counter', isPrimary: true, count: 1,
  tickets: [{
    id: 'o1', orderNumber: 'ORD-1', tokenNumber: 7, tableNumber: null, status: 'received',
    orderType: 'counter', source: null, isTakeaway: false,
    items: [{ name: 'Idli', quantity: 1 }], createdAt: new Date().toISOString(),
    elapsedMin: 0, remainingMin: 14, sla: 'green',
  }],
};

describe('KdsLane', () => {
  it('renders the lane label, count, and its tickets', () => {
    render(<KdsLane lane={lane} onAdvance={() => {}} />);
    expect(screen.getByText('Counter')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('#7')).toBeInTheDocument();
  });

  it('shows an empty hint when the lane has no tickets', () => {
    render(<KdsLane lane={{ ...lane, count: 0, tickets: [] }} onAdvance={() => {}} />);
    expect(screen.getByText(/no orders/i)).toBeInTheDocument();
  });
});
