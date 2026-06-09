import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: {} })), post: vi.fn(() => Promise.resolve({ data: {} })), put: vi.fn(() => Promise.resolve({ data: {} })) },
}));
import axios from '../axiosInstance.js';
import * as api from '../expenses.js';

describe('expenses api client', () => {
  beforeEach(() => { axios.get.mockClear(); axios.post.mockClear(); axios.put.mockClear(); });

  it('listExpenses GETs with params', async () => {
    await api.listExpenses('r1', { type: 'expense', page: 2 });
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses', { params: { type: 'expense', page: 2 } });
  });
  it('expensesSummary GETs summary with params', async () => {
    await api.expensesSummary('r1', { from: '2026-06-01', to: '2026-06-08' });
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses/summary', { params: { from: '2026-06-01', to: '2026-06-08' } });
  });
  it('createExpense POSTs the body', async () => {
    await api.createExpense('r1', { type: 'expense', amount: 100 });
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses', { type: 'expense', amount: 100 });
  });
  it('voidExpense POSTs a reason', async () => {
    await api.voidExpense('r1', 'e9', 'dupe');
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses/e9/void', { reason: 'dupe' });
  });
  it('listExpenseCategories GETs categories', async () => {
    await api.listExpenseCategories('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses/categories');
  });
  it('createExpenseCategory POSTs name+kind', async () => {
    await api.createExpenseCategory('r1', { name: 'Gas', kind: 'expense' });
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses/categories', { name: 'Gas', kind: 'expense' });
  });
  it('uploadReceipt POSTs multipart FormData', async () => {
    const file = new File(['x'], 'r.jpg', { type: 'image/jpeg' });
    await api.uploadReceipt('r1', file);
    const [url, body, cfg] = axios.post.mock.calls[0];
    expect(url).toBe('/restaurants/r1/expenses/receipt');
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('file')).toBe(file);
    expect(cfg.headers['Content-Type']).toBe('multipart/form-data');
  });

  it('listPending GETs the pending queue', async () => {
    await api.listPending('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses/pending');
  });
  it('approveExpense POSTs approve with a note', async () => {
    await api.approveExpense('r1', 'e9', 'ok');
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses/e9/approve', { note: 'ok' });
  });
  it('rejectExpense POSTs reject with a note', async () => {
    await api.rejectExpense('r1', 'e9', 'no');
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/expenses/e9/reject', { note: 'no' });
  });
  it('getExpenseSettings GETs settings', async () => {
    await api.getExpenseSettings('r1');
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/expenses/settings');
  });
  it('updateExpenseSettings PUTs settings', async () => {
    await api.updateExpenseSettings('r1', { approvalThreshold: 3000 });
    expect(axios.put).toHaveBeenCalledWith('/restaurants/r1/expenses/settings', { approvalThreshold: 3000 });
  });
});
