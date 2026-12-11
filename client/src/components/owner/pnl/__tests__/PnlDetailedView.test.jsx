// client/src/components/owner/pnl/__tests__/PnlDetailedView.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import PnlDetailedView from '../PnlDetailedView.jsx';

const report = {
  current: { netSales: 1000, cogs: 300, grossProfit: 700, labour: 200, primeCost: 500, operating: 100, netProfit: 400,
    revenueByChannel: { dine_in: 1000, counter: 0, delivery: 0, aggregator: 0 },
    ratios: { foodCostPct: 30, labourPct: 20, primeCostPct: 50, grossPct: 70, netPct: 40 },
    recipeCogs: { theoretical: 320, variance: 20 } },
  previous: null, deltas: null,
};

describe('PnlDetailedView', () => {
  it('renders ratio strip with food cost %', () => {
    render(<PnlDetailedView report={report} />);
    // "Food cost" appears only in the ratio strip tile (the COGS row label is "COGS / Food Cost")
    const foodCostLabels = screen.getAllByText(/Food cost/i);
    expect(foodCostLabels.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('30%')).toBeInTheDocument();
  });
  it('renders the recipe variance panel when present', () => {
    render(<PnlDetailedView report={report} />);
    // "Theoretical" appears in both the variance line and the amber note
    const theoreticalMatches = screen.getAllByText(/Theoretical/i);
    expect(theoreticalMatches.length).toBeGreaterThanOrEqual(1);
  });
  it('shows Prime Cost line', () => {
    render(<PnlDetailedView report={report} />);
    expect(screen.getByText(/Prime Cost/i)).toBeInTheDocument();
  });
});
