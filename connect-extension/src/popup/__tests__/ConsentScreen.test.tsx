import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { test, expect } from 'vitest';
import ConsentScreen from '../ConsentScreen';

test('Continue disabled until both policy links clicked', async () => {
  render(<ConsentScreen onContinue={() => {}} onCancel={() => {}} />);
  expect(screen.getByRole('button', { name: /continue/i })).toBeDisabled();
  await userEvent.click(screen.getByRole('link', { name: /privacy policy/i }));
  await userEvent.click(screen.getByRole('link', { name: /terms of service/i }));
  expect(screen.getByRole('button', { name: /continue/i })).toBeEnabled();
});

test('uses generic POS phrasing, never a brand name', () => {
  render(<ConsentScreen onContinue={() => {}} onCancel={() => {}} />);
  expect(screen.getByText(/your existing POS/i)).toBeInTheDocument();
  expect(screen.queryByText(/Petpooja|TmBill|DotPe|Posist|Ristro365/i)).toBeNull();
});
