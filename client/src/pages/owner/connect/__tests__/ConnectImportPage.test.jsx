import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/connect.js', () => ({
  uploadImport: vi.fn(),
  getImport: vi.fn(),
  subscribeProgress: vi.fn(() => () => {}),
  submitMapping: vi.fn(),
  confirmImport: vi.fn(),
  cancelImport: vi.fn(),
}));
import * as api from '../../../../api/connect.js';
import ConnectImportPage from '../ConnectImportPage.jsx';

beforeEach(() => {
  api.uploadImport.mockReset();
  api.getImport.mockReset();
  api.subscribeProgress.mockReset();
  api.subscribeProgress.mockReturnValue(() => {});
});

function renderPage() {
  return render(<MemoryRouter><ConnectImportPage /></MemoryRouter>);
}

test('"Start import" button disabled until files chosen', async () => {
  renderPage();
  expect(screen.getByRole('button', { name: /start import/i })).toBeDisabled();
});

test('"Start import" calls uploadImport with files and shows parsing state', async () => {
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  renderPage();
  const input = screen.getByTestId('file-input');
  const file = new File(['a,b\n1,2'], 'orders.csv', { type: 'text/csv' });
  await userEvent.upload(input, file);
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.uploadImport).toHaveBeenCalled());
  expect(screen.getByText(/Parsing your file/i)).toBeInTheDocument();
});

test('on upload 412 (DPA not accepted) redirects to consent', async () => {
  api.uploadImport.mockRejectedValue({ response: { status: 412, data: { code: 'DPA_NOT_ACCEPTED' } } });
  renderPage();
  const input = screen.getByTestId('file-input');
  await userEvent.upload(input, new File(['x'], 'orders.csv', { type: 'text/csv' }));
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(screen.getByRole('link', { name: /complete the agreement/i })).toBeInTheDocument());
});

test('on completed event, shows total rows', async () => {
  let progressCallback;
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  api.subscribeProgress.mockImplementation((id, cb) => { progressCallback = cb; return () => {}; });

  renderPage();
  const file = new File(['a,b\n1,2'], 'orders.csv', { type: 'text/csv' });
  await userEvent.upload(screen.getByTestId('file-input'), file);
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.subscribeProgress).toHaveBeenCalled());

  progressCallback({ event: 'completed', data: { importId: 'imp_1', totalRows: 1500, redirectTo: '/connect/first-pulse' } });
  await waitFor(() => expect(screen.getByText(/1,500/)).toBeInTheDocument());
});

test('shows running counter from progress events', async () => {
  let progressCallback;
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  api.subscribeProgress.mockImplementation((id, cb) => { progressCallback = cb; return () => {}; });

  renderPage();
  await userEvent.upload(screen.getByTestId('file-input'), new File(['x'], 'orders.csv'));
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.subscribeProgress).toHaveBeenCalled());

  progressCallback({ event: 'progress', data: { phase: 'ingesting', entity: 'orders', done: 18402, total: 47193 } });
  await waitFor(() => expect(screen.getByText(/18,402 of 47,193/)).toBeInTheDocument());
});

test('on mapping_required event, MappingPreview renders with column names from preview.files', async () => {
  let progressCallback;
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  api.subscribeProgress.mockImplementation((id, cb) => { progressCallback = cb; return () => {}; });

  renderPage();
  await userEvent.upload(screen.getByTestId('file-input'), new File(['x'], 'orders.csv'));
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.subscribeProgress).toHaveBeenCalled());

  progressCallback({
    event: 'progress',
    data: {
      phase: 'mapping_required',
      preview: {
        files: [{
          name: 'orders.csv',
          entityType: 'orders',
          rowCount: 2,
          columnMapping: [{ source: 'A', canonical: null }],
          samplePreview: [{ A: 'x' }],
        }],
      },
    },
  });

  await waitFor(() => expect(screen.getByText('A')).toBeInTheDocument());
  expect(screen.getByRole('button', { name: /confirm import/i })).toBeInTheDocument();
});

test('shows Cancel button during ingest, calls cancelImport on click', async () => {
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  let progressCallback;
  api.subscribeProgress.mockImplementation((id, cb) => { progressCallback = cb; return () => {}; });

  renderPage();
  await userEvent.upload(screen.getByTestId('file-input'), new File(['x'], 'orders.csv'));
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.subscribeProgress).toHaveBeenCalled());

  progressCallback({ event: 'progress', data: { phase: 'ingesting', done: 100, total: 1000 } });
  const cancelBtn = await screen.findByRole('button', { name: /Cancel import/i });
  await userEvent.click(cancelBtn);
  expect(api.cancelImport).toHaveBeenCalledWith('imp_1');
});

test('unsubscribes from SSE on unmount', async () => {
  const unsub = vi.fn();
  api.uploadImport.mockResolvedValue({ importId: 'imp_1', status: 'parsing' });
  api.subscribeProgress.mockImplementation(() => unsub);
  const { unmount } = renderPage();
  await userEvent.upload(screen.getByTestId('file-input'), new File(['x'], 'orders.csv'));
  await userEvent.click(screen.getByRole('button', { name: /start import/i }));
  await waitFor(() => expect(api.subscribeProgress).toHaveBeenCalled());
  unmount();
  expect(unsub).toHaveBeenCalled();
});
