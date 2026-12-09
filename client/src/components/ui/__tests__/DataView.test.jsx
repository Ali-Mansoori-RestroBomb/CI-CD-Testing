import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import DataView from '../DataView.jsx';

const rows = [
  { id: 'a', name: 'Masala Chai', qty: 12, note: 'hot' },
  { id: 'b', name: 'Cold Coffee', qty: 4, note: 'iced' },
];
const columns = [
  { key: 'name', header: 'Item', priority: 'primary', cell: (r) => r.name },
  { key: 'qty', header: 'Qty', priority: 'secondary', cell: (r) => r.qty, align: 'right' },
  { key: 'note', header: 'Note', priority: 'meta', mobileHidden: true, cell: (r) => r.note },
];

describe('DataView', () => {
  it('renders a table (desktop markup) with headers and every row', () => {
    render(<DataView rows={rows} columns={columns} />);
    const table = screen.getByRole('table');
    expect(table).toBeInTheDocument();
    expect(within(table).getByText('Item')).toBeInTheDocument();
    // Names also appear in the mobile card list (both views render), so scope to the table.
    expect(within(table).getByText('Masala Chai')).toBeInTheDocument();
    expect(within(table).getByText('Cold Coffee')).toBeInTheDocument();
  });

  it('also renders a mobile card list (one card per row, primary as title)', () => {
    render(<DataView rows={rows} columns={columns} />);
    const cards = screen.getByTestId('dataview-cards');
    expect(within(cards).getByText('Masala Chai')).toBeInTheDocument();
    // meta+mobileHidden column value is not shown in the card body
    expect(within(cards).queryByText('hot')).not.toBeInTheDocument();
  });

  it('fires onRowClick from a card tap', () => {
    const onRowClick = vi.fn();
    render(<DataView rows={rows} columns={columns} onRowClick={onRowClick} />);
    const cards = screen.getByTestId('dataview-cards');
    fireEvent.click(within(cards).getByText('Masala Chai').closest('[data-testid="dataview-card"]'));
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });

  it('opens a row-actions sheet on mobile', () => {
    const onSelect = vi.fn();
    render(<DataView rows={rows} columns={columns} rowActions={() => [{ label: 'Delete', onSelect, destructive: true }]} />);
    const cards = screen.getByTestId('dataview-cards');
    fireEvent.click(within(cards).getAllByRole('button', { name: /actions/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onSelect).toHaveBeenCalledWith(rows[0]);
  });

  it('shows emptyState when there are no rows', () => {
    render(<DataView rows={[]} columns={columns} emptyState={<div>Nothing here</div>} />);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
