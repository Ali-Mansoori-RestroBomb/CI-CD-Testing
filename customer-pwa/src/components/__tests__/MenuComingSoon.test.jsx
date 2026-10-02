import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import MenuComingSoon from '../MenuComingSoon.jsx';

describe('MenuComingSoon', () => {
  it('names the restaurant and tells the diner to order with staff', () => {
    render(<MenuComingSoon restaurantName="Sharma Dhaba" />);
    expect(screen.getByText('Sharma Dhaba')).toBeTruthy();
    expect(screen.getByText(/menu coming soon/i)).toBeTruthy();
    expect(screen.getByText(/order with staff/i)).toBeTruthy();
  });
});
