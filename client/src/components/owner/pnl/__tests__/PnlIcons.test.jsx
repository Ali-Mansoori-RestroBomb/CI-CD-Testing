import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { MoneyInIcon, StockIcon } from '../PnlIcons.jsx';

describe('PnlIcons', () => {
  it('renders an svg element, not emoji text', () => {
    const { container } = render(<MoneyInIcon className="w-6 h-6" />);
    expect(container.querySelector('svg')).toBeTruthy();
    expect(container.textContent).toBe(''); // no emoji/text glyphs
  });
  it('StockIcon renders an svg', () => {
    const { container } = render(<StockIcon />);
    expect(container.querySelector('svg')).toBeTruthy();
  });
});
