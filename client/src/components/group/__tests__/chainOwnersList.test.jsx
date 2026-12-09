import { render, screen } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import ChainOwnersList from '../ChainOwnersList.jsx';

const owners = [
  { _id: 'o1', name: 'Asha', title: 'Owner', email: 'asha@x.com', phone: null, lastLoginAt: '2026-10-01T10:00:00Z', isActive: true },
  { _id: 'o2', name: 'Bala', title: 'Co-founder', email: null, phone: '9876500011', lastLoginAt: null, isActive: false },
];

describe('ChainOwnersList', () => {
  test('lists every owner read-only, with the support note', () => {
    render(<ChainOwnersList owners={owners} />);
    expect(screen.getByText('Asha')).toBeTruthy();
    expect(screen.getByText('asha@x.com')).toBeTruthy();
    expect(screen.getByText('9876500011')).toBeTruthy();
    expect(screen.getByText('Co-founder')).toBeTruthy();
    expect(screen.getByText('Inactive')).toBeTruthy();
    expect(screen.getByText('Never signed in')).toBeTruthy();
    expect(screen.getByText('Owners are added and removed by RestroBomb. Contact support to change who owns this chain.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
  test('renders nothing until owners arrive', () => {
    const { container } = render(<ChainOwnersList owners={null} />);
    expect(container.textContent).toBe('');
  });
});
