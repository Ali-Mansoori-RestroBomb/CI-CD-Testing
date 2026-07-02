import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import MenuToolbar from '../MenuToolbar.jsx';

const baseProps = {
  filters: { category: '', availability: '', veg: '', search: '' },
  onFilterChange: () => {},
  categories: ['Starters', 'Mains'],
  onAdd: () => {}, onImport: () => {}, onDownloadTemplate: () => {}, onBulkVariants: () => {},
  canImportCsv: true, onExpandAll: () => {}, onCollapseAll: () => {},
};

describe('MenuToolbar', () => {
  it('fires onAdd', async () => {
    const onAdd = vi.fn();
    render(<MenuToolbar {...baseProps} onAdd={onAdd} />);
    await userEvent.click(screen.getByRole('button', { name: /add item/i }));
    expect(onAdd).toHaveBeenCalled();
  });

  it('emits search changes', async () => {
    const onFilterChange = vi.fn();
    render(<MenuToolbar {...baseProps} onFilterChange={onFilterChange} />);
    await userEvent.type(screen.getByPlaceholderText(/search/i), 'x');
    expect(onFilterChange).toHaveBeenCalledWith('search', 'x');
  });
});
