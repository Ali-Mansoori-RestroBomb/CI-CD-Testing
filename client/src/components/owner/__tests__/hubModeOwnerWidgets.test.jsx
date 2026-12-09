import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../../../services/hubOrigin.js', () => ({ isHubOrigin: vi.fn(() => true) }));
vi.mock('../../../api/todayReport.js', () => ({ getTodaySummary: vi.fn() }));
vi.mock('../../../api/printAgent.js', () => ({ getAgentStatus: vi.fn() }));
import { getTodaySummary } from '../../../api/todayReport.js';
import { getAgentStatus } from '../../../api/printAgent.js';
import TodayReportCard from '../TodayReportCard.jsx';
import AgentStatusPill from '../AgentStatusPill.jsx';

// On the shop hub two dashboard widgets used to paint a raw error: today's report (the hub
// answers a deliberate 503) and a red "No paired devices" (the status route is not served,
// so the pill fell back to an empty list even though printing was working).
describe('owner widgets on the offline hub', () => {
  beforeEach(() => { getTodaySummary.mockReset(); getAgentStatus.mockReset(); });

  it("today's report says it is unavailable instead of requesting it and printing a 503", async () => {
    render(<TodayReportCard restaurantId="r1" segment="restro" />);
    expect(await screen.findByText(/Reports are not available on the shop hub/)).toBeInTheDocument();
    expect(getTodaySummary).not.toHaveBeenCalled();
  });

  it('the print-agent pill renders nothing and asks nothing', () => {
    const { container } = render(<MemoryRouter><AgentStatusPill printerType="agent" /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
    expect(getAgentStatus).not.toHaveBeenCalled();
  });
});
