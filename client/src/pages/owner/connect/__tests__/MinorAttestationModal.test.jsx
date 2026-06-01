import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import MinorAttestationModal from '../MinorAttestationModal.jsx';

test('Accept disabled until checkbox checked', async () => {
  render(<MinorAttestationModal onAccept={() => {}} onCancel={() => {}} />);
  expect(screen.getByRole('button', { name: /accept/i })).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByRole('button', { name: /accept/i })).toBeEnabled();
});

test('onAccept fires after check + click', async () => {
  const onAccept = vi.fn();
  render(<MinorAttestationModal onAccept={onAccept} onCancel={() => {}} />);
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  expect(onAccept).toHaveBeenCalled();
});

test('onCancel fires from cancel button', async () => {
  const onCancel = vi.fn();
  render(<MinorAttestationModal onAccept={() => {}} onCancel={onCancel} />);
  await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
  expect(onCancel).toHaveBeenCalled();
});
