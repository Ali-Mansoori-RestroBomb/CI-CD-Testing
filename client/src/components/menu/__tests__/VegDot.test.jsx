import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import VegDot from '../VegDot.jsx';

describe('VegDot', () => {
  it('labels veg', () => {
    render(<VegDot veg={true} />);
    expect(screen.getByLabelText('Vegetarian')).toBeInTheDocument();
  });
  it('labels non-veg', () => {
    render(<VegDot veg={false} />);
    expect(screen.getByLabelText('Non-vegetarian')).toBeInTheDocument();
  });
});
