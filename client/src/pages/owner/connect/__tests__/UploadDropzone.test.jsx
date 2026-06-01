import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import UploadDropzone from '../UploadDropzone.jsx';

test('shows hint text when empty', () => {
  render(<UploadDropzone onFiles={() => {}} />);
  expect(screen.getByText(/Drag your export file/i)).toBeInTheDocument();
});

test('clicking input + selecting files calls onFiles', async () => {
  const onFiles = vi.fn();
  render(<UploadDropzone onFiles={onFiles} />);
  const input = screen.getByTestId('file-input');
  const file = new File(['a,b\n1,2'], 'orders.csv', { type: 'text/csv' });
  await userEvent.upload(input, file);
  expect(onFiles).toHaveBeenCalledWith([file]);
});

test('renders selected file names', () => {
  const f1 = new File(['x'], 'orders.csv', { type: 'text/csv' });
  const f2 = new File(['y'], 'menu.csv', { type: 'text/csv' });
  render(<UploadDropzone files={[f1, f2]} onFiles={() => {}} />);
  expect(screen.getByText('orders.csv')).toBeInTheDocument();
  expect(screen.getByText('menu.csv')).toBeInTheDocument();
});
