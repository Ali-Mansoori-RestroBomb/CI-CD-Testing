// client/src/pages/superadmin/__tests__/RestaurantDetailFlags.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import FlagsCard from '../FlagsCard.jsx';

describe('FlagsCard', () => {
  it('renders the spot map ordering toggle reflecting current state', () => {
    render(<FlagsCard restaurant={{ _id: 'r1', flags: { spotMapOrdering: true } }} onToggle={() => {}} />);
    const cb = screen.getByLabelText(/spot map ordering/i);
    expect(cb).toBeChecked();
  });
});
