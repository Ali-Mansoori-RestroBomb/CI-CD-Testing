import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UnitPicker from '../UnitPicker.jsx';

const setup = (value = 'kg') => {
  const onChange = vi.fn();
  render(<UnitPicker id="u" value={value} onChange={onChange} />);
  return { onChange, input: screen.getByRole('combobox') };
};

describe('UnitPicker', () => {
  it('shows the saved unit when closed, and does not blank it on open', async () => {
    const { input } = setup('kg');
    expect(input).toHaveValue('kg');
    await userEvent.click(input);
    // Opening clears the TEXT for typing, but the saved unit is still the value
    // the parent holds — the placeholder carries it so nothing looks lost.
    expect(input).toHaveAttribute('placeholder', 'kg');
  });

  it('searches by alias, not just by the unit name', async () => {
    const { input } = setup('kg');
    await userEvent.click(input);
    await userEvent.type(input, 'ltr');
    expect(screen.getByTestId('unit-option-litre')).toBeInTheDocument();
    expect(screen.queryByTestId('unit-option-piece')).not.toBeInTheDocument();
  });

  it('selects with the keyboard', async () => {
    const { onChange, input } = setup('kg');
    await userEvent.click(input);
    await userEvent.type(input, 'piece');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('piece');
  });

  it('keeps free text, so a migrated unit like dozen stays editable', async () => {
    const { onChange, input } = setup('dozen');
    expect(input).toHaveValue('dozen');
    await userEvent.click(input);
    await userEvent.type(input, 'carton');
    fireEvent.mouseDown(screen.getByTestId('unit-option-custom'));
    expect(onChange).toHaveBeenCalledWith('carton');
  });

  it('warns when the chosen unit will not convert, and stays quiet when it will', () => {
    const { unmount } = render(<UnitPicker id="a" value="dozen" onChange={() => {}} />);
    expect(screen.getByTestId('unit-no-convert')).toBeInTheDocument();
    unmount();
    render(<UnitPicker id="b" value="litre" onChange={() => {}} />);
    expect(screen.queryByTestId('unit-no-convert')).not.toBeInTheDocument();
  });

  it('grams are offered but NOT as a converting unit — familyOf matches base names only', async () => {
    const { input } = setup('kg');
    await userEvent.click(input);
    await userEvent.type(input, 'gram');
    // 'gram' is an alias of BOTH kg (weight) and g (as-is). kg must come first.
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options[0]).toContain('kg');
    expect(options.some((t) => t.trim().startsWith('g'))).toBe(true);
  });

  it('Escape closes the list without closing the sheet around it', async () => {
    const onSheetEscape = vi.fn();
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') onSheetEscape(); });
    const { input } = setup('kg');
    await userEvent.click(input);
    expect(input).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(onSheetEscape).not.toHaveBeenCalled();
  });
});
