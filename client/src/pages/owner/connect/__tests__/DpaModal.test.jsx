import { render, screen, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import DpaModal from '../DpaModal.jsx';

const DPA_TEXT = 'AAA. '.repeat(200) + ' END_OF_DPA';

test('Accept button is disabled before scrolling to bottom', async () => {
  render(<DpaModal text={DPA_TEXT} onAccept={() => {}} onCancel={() => {}} />);
  const button = screen.getByRole('button', { name: /accept/i });
  expect(button).toBeDisabled();
  expect(screen.getByText(/scroll to read all of the agreement/i)).toBeVisible();
});

test('Accept button enables after scrolling to bottom', async () => {
  render(<DpaModal text={DPA_TEXT} onAccept={() => {}} onCancel={() => {}} />);
  const scroller = screen.getByTestId('dpa-scroller');
  act(() => {
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 900 });
    fireEvent.scroll(scroller);
  });
  expect(screen.getByRole('button', { name: /accept/i })).toBeEnabled();
});

test('onAccept fires when button clicked', async () => {
  const onAccept = vi.fn();
  render(<DpaModal text={DPA_TEXT} onAccept={onAccept} onCancel={() => {}} />);
  const scroller = screen.getByTestId('dpa-scroller');
  act(() => {
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 900 });
    fireEvent.scroll(scroller);
  });
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  expect(onAccept).toHaveBeenCalled();
});

test('onCancel fires when cancel clicked', async () => {
  const onCancel = vi.fn();
  render(<DpaModal text={DPA_TEXT} onAccept={() => {}} onCancel={onCancel} />);
  await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
  expect(onCancel).toHaveBeenCalled();
});
