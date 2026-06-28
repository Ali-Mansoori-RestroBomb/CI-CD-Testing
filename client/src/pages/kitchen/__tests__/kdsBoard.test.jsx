import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import KdsBoard from '../KdsBoard.jsx';

const plan = {
  primaryKey: 'counter',
  generatedAt: Date.now(),
  lanes: [
    { key: 'counter', identifier: 'token', label: 'Counter', isPrimary: true, count: 1,
      tickets: [{ id: 'c1', orderNumber: 'ORD-1', tokenNumber: 7, tableNumber: null, status: 'received',
        orderType: 'counter', source: null, isTakeaway: false, items: [{ name: 'Idli', quantity: 1 }],
        createdAt: new Date().toISOString(), elapsedMin: 0, remainingMin: 14, sla: 'green' }] },
    { key: 'dine_in', identifier: 'table', label: 'Dine-in', isPrimary: false, count: 1,
      tickets: [{ id: 'd1', orderNumber: 'ORD-2', tokenNumber: null, tableNumber: 4, status: 'preparing',
        orderType: 'dine_in', source: null, isTakeaway: false, items: [{ name: 'Thali', quantity: 1 }],
        createdAt: new Date().toISOString(), elapsedMin: 2, remainingMin: 10, sla: 'green' }] },
  ],
};

describe('KdsBoard', () => {
  it('renders all lanes by default', () => {
    render(<KdsBoard plan={plan} loading={false} error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    expect(screen.getAllByText('Counter').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Dine-in').length).toBeGreaterThan(0);
    expect(screen.getByText('#7')).toBeInTheDocument();
    expect(screen.getByText('T4')).toBeInTheDocument();
  });

  it('focuses a single lane when its chip is clicked', () => {
    render(<KdsBoard plan={plan} loading={false} error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dine-in' }));
    expect(screen.queryByText('#7')).not.toBeInTheDocument();
    expect(screen.getByText('T4')).toBeInTheDocument();
  });

  it('renders bottleneck alert banners when present', () => {
    const withAlerts = { ...plan, alerts: [{ id: 'overload', type: 'overload', severity: 'warn', message: '7 orders in the queue — kitchen is deep' }] };
    render(<KdsBoard plan={withAlerts} loading={false} error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    expect(screen.getByText(/orders in the queue/i)).toBeInTheDocument();
  });

  it('renders no banner when there are no alerts', () => {
    render(<KdsBoard plan={plan} loading={false} error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows a loading state before the first plan', () => {
    render(<KdsBoard plan={null} loading error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });

  it('shows an empty state when there are no active orders', () => {
    render(<KdsBoard plan={{ ...plan, lanes: plan.lanes.map((l) => ({ ...l, count: 0, tickets: [] })) }}
      loading={false} error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    expect(screen.getByText(/all caught up/i)).toBeInTheDocument();
  });
});
