import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import HomeScreen from '../HomeScreen';

test('shows connected state + last synced', () => {
  render(<HomeScreen status={{ lastSyncedAt: Date.now() - 3600_000, lastResult: { ok: true, count: 47 } }} onSyncNow={() => {}} onDisconnect={() => {}} />);
  expect(screen.getByText(/connected/i)).toBeInTheDocument();
  expect(screen.getByText(/last synced/i)).toBeInTheDocument();
});

test('Sync now button fires onSyncNow', async () => {
  const onSyncNow = vi.fn();
  render(<HomeScreen status={{ lastSyncedAt: null, lastResult: null }} onSyncNow={onSyncNow} onDisconnect={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: /sync now/i }));
  expect(onSyncNow).toHaveBeenCalled();
});

test('Disconnect button fires onDisconnect', async () => {
  const onDisconnect = vi.fn();
  render(<HomeScreen status={{ lastSyncedAt: null, lastResult: null }} onSyncNow={() => {}} onDisconnect={onDisconnect} />);
  await userEvent.click(screen.getByRole('button', { name: /disconnect/i }));
  expect(onDisconnect).toHaveBeenCalled();
});

test('shows last error when present', () => {
  render(<HomeScreen status={{ lastSyncedAt: Date.now(), lastResult: { ok: false, errorCode: 'fallback_to_csv' } }} onSyncNow={() => {}} onDisconnect={() => {}} />);
  expect(screen.getByText(/couldn.t sync automatically/i)).toBeInTheDocument();
});
