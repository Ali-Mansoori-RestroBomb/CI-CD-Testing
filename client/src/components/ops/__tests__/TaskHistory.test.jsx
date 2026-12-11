import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import TaskHistory from '../TaskHistory.jsx';

const at = (iso) => new Date(iso).toISOString();

describe('TaskHistory', () => {
  it('renders every event in order, oldest first', () => {
    render(<TaskHistory history={[
      { at: at('2026-08-16T09:00:00Z'), actor: { kind: 'system', name: 'Schedule' }, action: 'created' },
      { at: at('2026-08-16T18:30:00Z'), actor: { kind: 'staff', name: 'Ramesh' }, action: 'submitted', detail: '2 photo(s)' },
      { at: at('2026-08-17T10:00:00Z'), actor: { kind: 'group', name: 'Asha' }, action: 'flagged', detail: 'Missed the back panel' },
    ]} />);
    const items = screen.getAllByRole('listitem');
    // Three events, two people, one system actor — three different numbers.
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/schedule/i);
    expect(items[1]).toHaveTextContent(/ramesh/i);
    expect(items[2]).toHaveTextContent(/missed the back panel/i);
  });

  it('says the schedule created it, not a blank name', () => {
    render(<TaskHistory history={[
      { at: at('2026-08-16T09:00:00Z'), actor: { kind: 'system', name: 'Schedule' }, action: 'created' },
    ]} />);
    expect(screen.getByText(/schedule/i)).toBeInTheDocument();
  });

  it('falls back to "Someone" rather than rendering an empty actor', () => {
    // A blank name in a timeline is the one thing it must never say — the
    // record is the point of the feature.
    render(<TaskHistory history={[
      { at: at('2026-08-16T09:00:00Z'), actor: { kind: 'staff', name: '' }, action: 'submitted' },
    ]} />);
    expect(screen.getByText(/someone/i)).toBeInTheDocument();
  });

  it('renders nothing rather than an empty box when there is no history', () => {
    const { container } = render(<TaskHistory history={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
