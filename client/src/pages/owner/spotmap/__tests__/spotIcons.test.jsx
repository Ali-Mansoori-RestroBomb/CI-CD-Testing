import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { PlusIcon, CheckIcon } from '../spotIcons.jsx';

describe('spotIcons', () => {
  it('renders svg, no emoji/text', () => {
    const { container } = render(<PlusIcon className="w-5 h-5" />);
    expect(container.querySelector('svg')).toBeTruthy();
    expect(container.textContent).toBe('');
  });
  it('CheckIcon renders svg', () => {
    const { container } = render(<CheckIcon />);
    expect(container.querySelector('svg')).toBeTruthy();
  });
});
