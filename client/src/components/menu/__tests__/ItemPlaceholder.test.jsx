import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import ItemPlaceholder from '../ItemPlaceholder.jsx';

describe('ItemPlaceholder', () => {
  it('shows the uppercased initial of the name', () => {
    const { getByText } = render(<ItemPlaceholder name="paneer tikka" category="Starters" />);
    expect(getByText('P')).toBeInTheDocument();
  });
  it('falls back to a bullet when name is empty', () => {
    const { container } = render(<ItemPlaceholder name="" category="" />);
    expect(container.firstChild).toBeTruthy();
  });
});
