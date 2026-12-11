import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RecipeLineRow from '../RecipeLineRow.jsx';

const line = { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } };
const setup = (over = {}) => {
  const onChange = vi.fn();
  render(<RecipeLineRow
    line={{ ...line, ...(over.line || {}) }}
    ingredients={[{ _id: 'i1', name: 'Milk', unit: 'litre' }, { _id: 'i2', name: 'Box', unit: 'piece' }]}
    variantOptions={over.variantOptions ?? [{ key: 'small', label: 'Small' }, { key: 'large', label: 'Large' }]}
    onChange={onChange}
    onRemove={over.onRemove || vi.fn()}
    allowVariants
    allowConditions
  />);
  return { onChange };
};

describe('RecipeLineRow', () => {
  it('asks for nothing but an ingredient and a quantity', () => {
    setup();
    expect(screen.getByDisplayValue('0.2')).toBeInTheDocument();
    // Neither the variant column nor the condition row is present until asked for.
    expect(screen.queryByTestId('variant-qty-small')).not.toBeInTheDocument();
    expect(screen.queryByTestId('condition-order-type')).not.toBeInTheDocument();
  });

  it('adds the variant column only when asked, seeded from the base quantity', async () => {
    const { onChange } = setup();
    await userEvent.click(screen.getByRole('button', { name: /differs by size/i }));
    expect(onChange).toHaveBeenCalled();
    const next = onChange.mock.calls.at(-1)[0];
    expect(next.variants.map((v) => v.key)).toEqual(['small', 'large']);
    // Seeded from the quantity already typed, so opening the control never
    // silently changes what the dish consumes.
    expect(next.variants.every((v) => v.qty === 0.2)).toBe(true);
  });

  it('adds the condition row only when asked', async () => {
    const { onChange } = setup();
    await userEvent.click(screen.getByRole('button', { name: /only sometimes/i }));
    const next = onChange.mock.calls.at(-1)[0];
    expect(next.when).toEqual({ orderType: null, variantKey: null, _open: true });
  });

  it('renders an existing per-variant line already open', () => {
    setup({ line: { variants: [{ key: 'small', label: 'Small', qty: 0.15 }, { key: 'large', label: 'Large', qty: 0.3 }] } });
    expect(screen.getByTestId('variant-qty-small')).toHaveValue(0.15);
    expect(screen.getByTestId('variant-qty-large')).toHaveValue(0.3);
    // A line that already has the variant column open has no reason to still
    // offer the control that opens it — two ways to reach the same state is
    // exactly the ambiguity "ask for nothing by default" exists to avoid.
    expect(screen.queryByRole('button', { name: /differs by size/i })).not.toBeInTheDocument();
  });

  it('renders an existing condition already open', () => {
    setup({ line: { when: { orderType: 'delivery', variantKey: null } } });
    expect(screen.getByTestId('condition-order-type')).toHaveValue('delivery');
    // Same reasoning as above, for the condition row.
    expect(screen.queryByRole('button', { name: /only sometimes/i })).not.toBeInTheDocument();
  });

  it('offers no size control at all for a dish that sells no sizes', () => {
    setup({ variantOptions: [] });
    expect(screen.queryByRole('button', { name: /differs by size/i })).not.toBeInTheDocument();
  });

  it('shows a size the menu no longer sells, so choosing "Any size" is a real change', async () => {
    const { onChange } = setup({ line: { when: { orderType: null, variantKey: 'jumbo' } } });
    const select = screen.getByTestId('condition-variant');
    expect(select).toHaveValue('jumbo');
    expect(screen.getByRole('option', { name: 'jumbo (no longer sold)' })).toBeInTheDocument();
    await userEvent.selectOptions(select, '');
    expect(onChange.mock.calls.at(-1)[0].when.variantKey).toBeNull();
  });

  it('shows the size select for a stale key even when the menu now sells no sizes', () => {
    setup({ variantOptions: [], line: { when: { orderType: null, variantKey: 'large' } } });
    expect(screen.getByTestId('condition-variant')).toHaveValue('large');
    expect(screen.getByRole('option', { name: 'large (no longer sold)' })).toBeInTheDocument();
  });

  it('does not add a "no longer sold" option for a size still on the menu', () => {
    setup({ line: { when: { orderType: null, variantKey: 'large' } } });
    expect(screen.getByTestId('condition-variant')).toHaveValue('large');
    expect(screen.queryByText(/no longer sold/i)).not.toBeInTheDocument();
  });

  it('marks a per-size quantity whose size is no longer sold', () => {
    setup({ line: { variants: [
      { key: 'small', label: 'Small', qty: 0.15 },
      { key: 'jumbo', label: 'Jumbo', qty: 0.5 },
    ] } });
    expect(screen.getByText(/jumbo \(no longer sold\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/small \(no longer sold\)/i)).not.toBeInTheDocument();
  });

  it('does not mark a per-size quantity whose key changed but whose label still sells', () => {
    // resolveLineQuantity falls back to the label, so this one still deducts.
    setup({ line: { variants: [{ key: 'lg', label: 'large', qty: 0.3 }] } });
    expect(screen.queryByText(/no longer sold/i)).not.toBeInTheDocument();
  });

  it('removes itself', async () => {
    const onRemove = vi.fn();
    setup({ onRemove });
    await userEvent.click(screen.getByRole('button', { name: /remove milk/i }));
    expect(onRemove).toHaveBeenCalled();
  });

  // RecipeLineRow holds no state of its own — `hasCondition` is recomputed from
  // the `line` prop on every render. `setup()` above never re-renders after
  // onChange fires, so it cannot catch a regression here: this wrapper stands
  // in for the real editor, feeding onChange's output back in as the next
  // `line`, the way a stateful parent actually would.
  it('stays open across a re-render after "only sometimes" is clicked', async () => {
    function Wrapper() {
      const [l, setL] = useState(line);
      return (
        <RecipeLineRow
          line={l}
          ingredients={[{ _id: 'i1', name: 'Milk', unit: 'litre' }, { _id: 'i2', name: 'Box', unit: 'piece' }]}
          variantOptions={[{ key: 'small', label: 'Small' }, { key: 'large', label: 'Large' }]}
          onChange={setL}
          onRemove={vi.fn()}
          allowVariants
          allowConditions
        />
      );
    }
    render(<Wrapper />);
    await userEvent.click(screen.getByRole('button', { name: /only sometimes/i }));
    // Both fields are still null at this point — only `when._open` says the
    // row was just asked for. If the row's visibility ignored that flag, the
    // click would appear to do nothing: the owner would have no way to
    // actually fill in a condition.
    expect(screen.getByTestId('condition-order-type')).toBeInTheDocument();
  });
});

describe('RecipeLineRow — units', () => {
  const renderRow = (lineOver, ingredients) => {
    const onChange = vi.fn();
    render(<RecipeLineRow
      line={{ ...line, ...lineOver }}
      ingredients={ingredients}
      variantOptions={[]}
      onChange={onChange}
      onRemove={vi.fn()}
    />);
    return { onChange };
  };
  const options = () => Array.from(screen.getByTestId('line-unit').querySelectorAll('option')).map((o) => o.value);

  it('offers only units that convert to the ingredient\'s stock unit', () => {
    renderRow({ unit: 'litre' }, [{ _id: 'i1', name: 'Milk', unit: 'litre' }]);
    expect(options()).toEqual(['ml', 'litre']);
    expect(screen.getByTestId('line-unit')).toHaveValue('litre');
    expect(screen.queryByTestId('line-unit-warning')).not.toBeInTheDocument();
  });

  it('a piece ingredient offers piece alone — no g, no free text', () => {
    renderRow({ ingredientId: 'i2', unit: 'piece' }, [{ _id: 'i2', name: 'Bun', unit: 'piece' }]);
    expect(options()).toEqual(['piece']);
  });

  it('a g ingredient offers g alone — kg would be counted as grams', () => {
    renderRow({ ingredientId: 'i3', unit: 'g' }, [{ _id: 'i3', name: 'Sugar', unit: 'g' }]);
    expect(options()).toEqual(['g']);
  });

  it('a saved line in a unit that miscounts is shown, marked, and explained', () => {
    renderRow({ ingredientId: 'i2', name: 'Bun', unit: 'g' }, [{ _id: 'i2', name: 'Bun', unit: 'piece' }]);
    expect(options()).toEqual(['piece', 'g']);
    expect(screen.getByTestId('line-unit')).toHaveValue('g');
    expect(screen.getByTestId('line-unit-warning')).toHaveTextContent(/Bun is counted in piece/);
  });

  it('picking a working unit sends it', async () => {
    const { onChange } = renderRow({ ingredientId: 'i2', name: 'Bun', unit: 'g' }, [{ _id: 'i2', name: 'Bun', unit: 'piece' }]);
    await userEvent.selectOptions(screen.getByTestId('line-unit'), 'piece');
    expect(onChange.mock.calls.at(-1)[0].unit).toBe('piece');
  });

  it('a blank unit shows the stock unit, not the first option', () => {
    renderRow({ unit: '' }, [{ _id: 'i1', name: 'Rice', unit: 'kg' }]);
    expect(screen.getByTestId('line-unit')).toHaveValue('kg');
  });
});
