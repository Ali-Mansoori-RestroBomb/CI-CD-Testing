import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => navigate }));
vi.mock('../../../api/axiosInstance.js', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }));
vi.mock('../../../components/superadmin/SlaIndicator.jsx', () => ({ default: () => null }));
vi.mock('../../../components/superadmin/HealthBadge.jsx', () => ({ default: () => null }));
import api from '../../../api/axiosInstance.js';
import SupportDetailDrawer from '../SupportDetailDrawer.jsx';

const ticket = (o = {}) => ({ _id: 't1', type: 'ticket', channel: 'ticket', status: 'open', subject: 'S', description: 'D', restaurantId: { name: 'R' }, messages: [], internalNotes: [], ...o });
const ui = (item = { _id: 't1', type: 'ticket', restaurantName: 'R' }) => render(<MemoryRouter><SupportDetailDrawer item={item} onClose={vi.fn()} /></MemoryRouter>);

describe('SupportDetailDrawer', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('a 409 with supportChatUrl on a status change navigates there', async () => {
    api.get.mockResolvedValue({ data: ticket() });
    api.patch.mockRejectedValue({ response: { status: 409, data: { error: 'managed in Support Chat', supportChatUrl: '/superadmin/support-chat?ticket=t1' } } });
    ui();
    fireEvent.click(await screen.findByRole('button', { name: /resolve/i }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/superadmin/support-chat?ticket=t1'));
  });

  it('chat tickets hide reply/status controls and link to Support Chat', async () => {
    api.get.mockResolvedValue({ data: ticket({ channel: 'chat', status: 'claimed' }) });
    ui();
    const link = await screen.findByRole('link', { name: /open in support chat/i });
    expect(link.getAttribute('href')).toBe('/superadmin/support-chat?ticket=t1');
    expect(screen.queryByPlaceholderText(/type reply/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /resolve/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /start working/i })).toBeNull();
  });

  it('complaints keep their own controls', async () => {
    api.get.mockResolvedValue({ data: { _id: 'c1', status: 'open', category: 'food', description: 'x', restaurantId: { name: 'R' } } });
    ui({ _id: 'c1', type: 'complaint', restaurantName: 'R' });
    expect(await screen.findByRole('button', { name: /investigate/i })).toBeTruthy();
  });
});
