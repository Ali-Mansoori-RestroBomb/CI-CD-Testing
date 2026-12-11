import { render, screen } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';
import MappingPreview from '../MappingPreview.jsx';

// Wrapper that mirrors ConnectImportPage: holds overrideMap in state, passes setter as onChange.
// Each onChange call triggers a re-render, which is exactly when the bug manifests.
function ControlledWrapper({ preview }) {
  const [overrideMap, setOverrideMap] = useState({});
  return (
    <>
      <MappingPreview preview={preview} onConfirm={() => {}} onChange={setOverrideMap} />
      <div data-testid="map-snapshot">{JSON.stringify(overrideMap)}</div>
    </>
  );
}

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
  // onChange receives a functional updater; accumulate it to verify the resulting object
  let map = {};
  const onChange = (updater) => { map = typeof updater === 'function' ? updater(map) : updater; };
  render(<MappingPreview preview={SAMPLE} onConfirm={() => {}} onChange={onChange} />);
  const selects = screen.getAllByRole('combobox');
  await userEvent.selectOptions(selects[2], 'total');
  expect(map).toMatchObject({ Unknown: 'total' });
});

test('accumulates multiple column overrides (does not lose prior selections)', async () => {
  // Use ControlledWrapper so each selection triggers a re-render via setOverrideMap —
  // that is exactly when the render-scoped `overrides = {}` bug manifests.
  render(<ControlledWrapper preview={SAMPLE} />);
  const selects = screen.getAllByRole('combobox');
  // selects[0] = 'Bill No' (maps to order_id), selects[1] = 'Date' (maps to placed_at), selects[2] = 'Unknown'
  await userEvent.selectOptions(selects[0], 'phone');
  await userEvent.selectOptions(selects[1], 'total');
  // After two re-renders the snapshot must contain both mappings
  const snapshot = JSON.parse(screen.getByTestId('map-snapshot').textContent);
  expect(snapshot).toMatchObject({ 'Bill No': 'phone', Date: 'total' });
});

test('Confirm button calls onConfirm', async () => {
  const onConfirm = vi.fn();
  render(<MappingPreview preview={SAMPLE} onConfirm={onConfirm} onChange={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: /confirm import/i }));
  expect(onConfirm).toHaveBeenCalled();
});
