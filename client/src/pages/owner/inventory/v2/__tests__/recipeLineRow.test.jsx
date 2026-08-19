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
