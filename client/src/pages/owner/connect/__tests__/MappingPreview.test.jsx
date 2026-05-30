import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import MappingPreview from '../MappingPreview.jsx';

const SAMPLE = {
  detectionResult: { source: 'detected', confidence: 'medium' },
  files: [{
    name: 'orders.csv',
    entityType: 'orders',
    rowCount: 100,
    columnMapping: [
      { source: 'Bill No', canonical: 'order_id', confidence: 'high' },
      { source: 'Date', canonical: 'placed_at', confidence: 'high' },
      { source: 'Unknown', canonical: null, confidence: null },
    ],
    samplePreview: [{ order_id: 'X-1', placed_at: '2026-05-01' }],
  }],
};

test('renders null (no crash) when preview has no files', () => {
  const { container } = render(<MappingPreview preview={{}} onConfirm={() => {}} onChange={() => {}} />);
  expect(container.firstChild).toBeNull();
});

test('renders null (no crash) when preview is undefined', () => {
  const { container } = render(<MappingPreview preview={undefined} onConfirm={() => {}} onChange={() => {}} />);
  expect(container.firstChild).toBeNull();
});

test('renders the detected POS as generic — never a brand name', () => {
  render(<MappingPreview preview={SAMPLE} onConfirm={() => {}} onChange={() => {}} />);
  expect(screen.getByText(/your existing POS/i)).toBeInTheDocument();
  expect(screen.queryByText(/Petpooja|TmBill|DotPe|Posist|Ristro365/i)).toBeNull();
});

test('owner can override a column mapping via the dropdown', async () => {
  const onChange = vi.fn();
  render(<MappingPreview preview={SAMPLE} onConfirm={() => {}} onChange={onChange} />);
  const selects = screen.getAllByRole('combobox');
  await userEvent.selectOptions(selects[2], 'total');
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ Unknown: 'total' }));
});

test('Confirm button calls onConfirm', async () => {
  const onConfirm = vi.fn();
  render(<MappingPreview preview={SAMPLE} onConfirm={onConfirm} onChange={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: /confirm import/i }));
  expect(onConfirm).toHaveBeenCalled();
});
