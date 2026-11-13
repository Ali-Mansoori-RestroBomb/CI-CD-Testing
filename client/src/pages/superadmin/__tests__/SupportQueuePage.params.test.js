import { describe, it, expect } from 'vitest';
import { buildQueueParams } from '../SupportQueuePage.jsx';

describe('buildQueueParams', () => {
  it('Escalated asks for complaints only: tickets have no escalated state, the server maps it to claimed tickets', () => {
    expect(buildQueueParams({ status: 'escalated_or_awaiting', priority: '', type: '' })).toEqual({ status: 'escalated_or_awaiting', type: 'complaint' });
  });
  it('an explicit Tickets type with Escalated yields nothing for tickets', () => {
    expect(buildQueueParams({ status: 'escalated_or_awaiting', priority: '', type: 'ticket' }).type).toBe('complaint');
  });
  it('other statuses pass through untouched', () => {
    expect(buildQueueParams({ status: 'in_progress', priority: 'urgent', type: 'ticket' })).toEqual({ status: 'in_progress', priority: 'urgent', type: 'ticket' });
  });
});
