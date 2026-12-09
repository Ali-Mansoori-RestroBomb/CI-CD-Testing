// client/src/components/owner/pnl/__tests__/PnlSimpleView.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import PnlSimpleView from '../PnlSimpleView.jsx';

const baseReport = {
  current: { netSales: 1000, cogs: 300, labour: 200, operating: 100, netProfit: 400,
    revenueByChannel: { dine_in: 1000, counter: 0, delivery: 0, aggregator: 0 } },
  previous: null, deltas: null,
};

describe('PnlSimpleView', () => {
  it('shows "You kept" for a profit', () => {
    render(<PnlSimpleView report={baseReport} />);
    expect(screen.getByText(/You kept/i)).toBeInTheDocument();
  });
  it('shows "Short by" for a loss', () => {
    const loss = { ...baseReport, current: { ...baseReport.current, netProfit: -50 } };
    render(<PnlSimpleView report={loss} />);
    expect(screen.getByText(/Short by/i)).toBeInTheDocument();
  });
  it('does not render any percent sign', () => {
    const { container } = render(<PnlSimpleView report={baseReport} />);
    expect(container.textContent).not.toContain('%');
  });
  it('labels costs in plain language (no jargon)', () => {
    render(<PnlSimpleView report={baseReport} />);
    expect(screen.getByText(/Stock \/ raw material/i)).toBeInTheDocument();
    expect(screen.getByText(/Staff pay/i)).toBeInTheDocument();
    expect(screen.queryByText(/COGS/)).toBeNull();
  });
});
