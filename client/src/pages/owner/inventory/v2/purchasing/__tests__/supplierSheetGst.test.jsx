import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
const mockDelete = vi.fn();
vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a), patch: (...a) => mockPatch(...a), delete: (...a) => mockDelete(...a) },
}));

import { SupplierSheet } from '../OrderSuppliesV2.jsx';

describe('SupplierSheet GST fields', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  test('creates a supplier through the v2 API with GSTIN, address and opening balance', async () => {
    mockPost.mockResolvedValue({ data: { _id: 's1' } });
    const onSaved = vi.fn();
    render(<SupplierSheet rid="r1" supplier={null} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Hyperpure' } });
    fireEvent.change(screen.getByLabelText('GSTIN'), { target: { value: '27aaacz1234a1z5' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'Pune' } });
    fireEvent.change(screen.getByLabelText('Opening balance (₹ owed)'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/r1/inventory/v2/suppliers');
    expect(body).toMatchObject({ name: 'Hyperpure', gstin: '27AAACZ1234A1Z5', address: 'Pune', openingBalance: 1200 });
    expect(onSaved).toHaveBeenCalled();
  });

  test('shows the state derived from the GSTIN and refuses an invalid one before saving', async () => {
    render(<SupplierSheet rid="r1" supplier={null} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText('GSTIN'), { target: { value: '27AAACZ1234A1Z5' } });
    expect(screen.getByText(/State code 27/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('GSTIN'), { target: { value: 'ABC' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText('That GSTIN is not valid')).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();
  });

  test('edits through PATCH on the v2 path', async () => {
    mockPatch.mockResolvedValue({ data: {} });
    render(<SupplierSheet rid="r1" supplier={{ _id: 's9', name: 'Old', gstin: '27AAACZ1234A1Z5' }} onClose={() => {}} onSaved={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(mockPatch.mock.calls[0][0]).toBe('/restaurants/r1/inventory/v2/suppliers/s9');
  });

  test('Delete goes to the v2 soft-delete path, not the legacy one', async () => {
    mockDelete.mockResolvedValue({ data: {} });
    const onSaved = vi.fn();
    render(<SupplierSheet rid="r1" supplier={{ _id: 's9', name: 'Old' }} onClose={() => {}} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    await waitFor(() => expect(mockDelete).toHaveBeenCalledTimes(1));
    expect(mockDelete.mock.calls[0][0]).toBe('/restaurants/r1/inventory/v2/suppliers/s9');
    expect(onSaved).toHaveBeenCalled();
  });

  test('sends payment terms in days, blank as null', async () => {
    mockPatch.mockResolvedValue({ data: {} });
    render(<SupplierSheet rid="r1" supplier={{ _id: 's1', name: 'A', paymentTermsDays: 7 }} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByLabelText('Payment terms (days)').value).toBe('7');
    fireEvent.change(screen.getByLabelText('Payment terms (days)'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(mockPatch.mock.calls[0][1].paymentTermsDays).toBeNull();
  });
});
