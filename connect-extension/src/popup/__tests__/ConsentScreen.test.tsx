import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { test, expect } from 'vitest';
import ConsentScreen from '../ConsentScreen';

test('Continue disabled until the agree checkbox is ticked', async () => {
  render(<ConsentScreen onContinue={() => {}} onCancel={() => {}} />);
  expect(screen.getByRole('button', { name: /continue/i })).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByRole('button', { name: /continue/i })).toBeEnabled();
});

test('agree label links to Privacy Policy and Terms (open in new tab)', () => {
  render(<ConsentScreen onContinue={() => {}} onCancel={() => {}} />);
  const privacy = screen.getByRole('link', { name: /privacy policy/i });
  const terms = screen.getByRole('link', { name: /terms of service/i });
  expect(privacy).toHaveAttribute('target', '_blank');
  expect(terms).toHaveAttribute('target', '_blank');
});

test('uses generic POS phrasing, never a brand name', () => {
  render(<ConsentScreen onContinue={() => {}} onCancel={() => {}} />);
  expect(screen.getByText(/your existing POS/i)).toBeInTheDocument();
  expect(screen.queryByText(/Petpooja|TmBill|DotPe|Posist|Ristro365/i)).toBeNull();
});
