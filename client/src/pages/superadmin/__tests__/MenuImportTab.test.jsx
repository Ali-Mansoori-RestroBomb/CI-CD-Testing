import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import MenuImportTab from '../menuExtraction/MenuImportTab.jsx';
import * as api from '../../../api/superadminMenuExtraction.js';

vi.mock('../../../api/superadminMenuExtraction.js');

describe('MenuImportTab', () => {
  it('says the feature is off when the list route 404s', async () => {
    api.listMenuExtractions.mockRejectedValue({ response: { status: 404 } });
    render(<MenuImportTab restaurantId="r1" />);
    expect(await screen.findByText(/not enabled on this server/i)).toBeTruthy();
  });

  it('shows the upload panel and past jobs when enabled', async () => {
    api.listMenuExtractions.mockResolvedValue({ jobs: [{ id: 'j1', status: 'committed', createdAt: '2026-09-29T10:00:00Z', fileCount: 3, costUsd: 0.02, created: 41 }] });
    render(<MenuImportTab restaurantId="r1" />);
    expect(await screen.findByText(/Import from photos/i)).toBeTruthy();
    expect(screen.getByText(/41 created/i)).toBeTruthy();
  });
});
