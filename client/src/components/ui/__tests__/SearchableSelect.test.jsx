import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import SearchableSelect from '../SearchableSelect.jsx';

const fruits = ['Apple', 'Banana', 'Cherry', 'Date', 'Elderberry', 'Fig', 'Grape', 'Honeydew'];

function OptionSelect({ value = '', onChange = () => {} }) {
  return (
    <SearchableSelect value={value} onChange={onChange} aria-label="Fruit">
      <option value="">All fruit</option>
      {fruits.map((f) => <option key={f} value={f.toLowerCase()}>{f}</option>)}
    </SearchableSelect>
  );
}

describe('SearchableSelect', () => {
  it('shows the selected option label (drop-in <option> children)', () => {
    render(<OptionSelect value="cherry" />);
    expect(screen.getByRole('combobox', { name: /fruit/i })).toHaveTextContent('Cherry');
  });

  it('opens on click and calls onChange with { target: { value } } on select', () => {
    const onChange = vi.fn();
    render(<OptionSelect onChange={onChange} />);
    fireEvent.click(screen.getByRole('combobox', { name: /fruit/i }));
    const listbox = screen.getByRole('listbox');
    fireEvent.click(within(listbox).getByRole('option', { name: 'Banana' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ target: expect.objectContaining({ value: 'banana' }) }));
  });

  it('shows a search box for long lists and filters options', () => {
    render(<OptionSelect />);
    fireEvent.click(screen.getByRole('combobox', { name: /fruit/i }));
    const search = screen.getByLabelText(/search options/i);
    fireEvent.change(search, { target: { value: 'gra' } });
    const listbox = screen.getByRole('listbox');
    expect(within(listbox).getByRole('option', { name: 'Grape' })).toBeInTheDocument();
    expect(within(listbox).queryByRole('option', { name: 'Apple' })).not.toBeInTheDocument();
  });

  it('does NOT show a search box for short lists', () => {
    const onChange = vi.fn();
    render(
      <SearchableSelect value="a" onChange={onChange} aria-label="Size">
        <option value="a">Small</option>
        <option value="b">Large</option>
      </SearchableSelect>
    );
    fireEvent.click(screen.getByRole('combobox', { name: /size/i }));
    expect(screen.queryByLabelText(/search options/i)).not.toBeInTheDocument();
  });

  it('accepts an options array too', () => {
    render(<SearchableSelect value="b" onChange={() => {}} aria-label="Letter" options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Bravo' }]} />);
    expect(screen.getByRole('combobox', { name: /letter/i })).toHaveTextContent('Bravo');
  });
});
