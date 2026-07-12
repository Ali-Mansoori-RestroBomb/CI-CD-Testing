import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { url: 'http://x/r/RID/counter/TOK', pngDataUrl: 'data:image/png;base64,AAAA' } }) },
}));

import SelfOrderQrCard from '../SelfOrderQrCard.jsx';

describe('SelfOrderQrCard', () => {
  it('renders the QR preview and a download button', async () => {
    render(<SelfOrderQrCard />);
    await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', 'data:image/png;base64,AAAA'));
    expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument();
  });
});
