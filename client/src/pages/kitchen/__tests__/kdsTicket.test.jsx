// client/src/pages/kitchen/__tests__/kdsTicket.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import KdsTicket from '../components/KdsTicket.jsx';

const base = {
  id: 'o1', orderNumber: 'ORD-1', tokenNumber: 7, tableNumber: null,
  status: 'received', orderType: 'counter', source: null, isTakeaway: false,
  items: [{ name: 'Masala Dosa', quantity: 2 }], createdAt: new Date().toISOString(),
  elapsedMin: 1, remainingMin: 12, sla: 'green',
};

describe('KdsTicket', () => {
  it('shows the token id for counter tickets and the item lines', () => {
    render(<KdsTicket ticket={base} identifier="token" onAdvance={() => {}} />);
    expect(screen.getByText('#7')).toBeInTheDocument();
    expect(screen.getByText(/Masala Dosa/)).toBeInTheDocument();
  });

  it('shows the table id for dine-in tickets', () => {
    render(<KdsTicket ticket={{ ...base, tableNumber: 4, orderType: 'dine_in' }} identifier="table" onAdvance={() => {}} />);
    expect(screen.getByText('T4')).toBeInTheDocument();
  });

  it('advances to the next status on action click', () => {
    const onAdvance = vi.fn();
    render(<KdsTicket ticket={base} identifier="token" onAdvance={onAdvance} />);
    fireEvent.click(screen.getByRole('button', { name: /start/i }));
    expect(onAdvance).toHaveBeenCalledWith('o1', 'preparing');
  });

  it('applies the red SLA class when overdue', () => {
    const { container } = render(<KdsTicket ticket={{ ...base, sla: 'red' }} identifier="token" onAdvance={() => {}} />);
    expect(container.querySelector('.border-red-500')).toBeTruthy();
  });

  it('shows the predicted ETA badge only when etaSource is predicted', () => {
    const { rerender } = render(<KdsTicket ticket={base} identifier="token" onAdvance={() => {}} />);
    expect(screen.queryByText(/left/)).not.toBeInTheDocument(); // static -> no predicted badge
    rerender(
      <KdsTicket
        ticket={{ ...base, etaSource: 'predicted', remainingMin: 12, sla: 'amber', etaConfidence: 'medium' }}
        identifier="token"
        onAdvance={() => {}}
      />
    );
    expect(screen.getByText(/~12m left/)).toBeInTheDocument();
  });

  it('shows MAKE NEXT and a batch tag when the ticket is flagged', () => {
    render(
      <KdsTicket
        ticket={{ ...base, isNext: true, batchLabel: '3× Americano' }}
        identifier="token"
        onAdvance={() => {}}
      />
    );
    expect(screen.getByText(/make next/i)).toBeInTheDocument();
    expect(screen.getByText('3× Americano')).toBeInTheDocument();
  });

  it('omits cook-next tags when not flagged', () => {
    render(<KdsTicket ticket={base} identifier="token" onAdvance={() => {}} />);
    expect(screen.queryByText(/make next/i)).not.toBeInTheDocument();
  });

  it('marks low-confidence predictions as estimates and overdue as due now', () => {
    render(
      <KdsTicket
        ticket={{ ...base, etaSource: 'predicted', remainingMin: 0, sla: 'red', etaConfidence: 'insufficient_data' }}
        identifier="token"
        onAdvance={() => {}}
      />
    );
    expect(screen.getByText(/due now/)).toBeInTheDocument();
    expect(screen.getByText(/est/)).toBeInTheDocument();
  });

  it('shows a queue position chip for rank >= 2 and not for the next card', () => {
    const { rerender } = render(<KdsTicket ticket={{ ...base, isNext: false, queueRank: 3 }} identifier="token" onAdvance={() => {}} />);
    expect(screen.getByText('#3')).toBeInTheDocument();
    rerender(<KdsTicket ticket={{ ...base, isNext: true, queueRank: 1 }} identifier="token" onAdvance={() => {}} />);
    expect(screen.queryByText('#1')).not.toBeInTheDocument(); // rank 1 shows MAKE NEXT, not #1
    expect(screen.getByText(/make next/i)).toBeInTheDocument();
  });
});
