import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => ({ on() {}, off() {}, emit() {} }) }));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { role: 'owner', restaurantId: 'r1', permissions: [] } }) }));
vi.mock('../../../api/supportChat.js', () => ({
  getActiveChat: vi.fn().mockResolvedValue({ ticket: null, messages: [] }),
  getMyChat: vi.fn().mockResolvedValue({ ticket: null, messages: [] }),
}));

import { useUiStore } from '../../../store/uiStore.js';
import SupportChatWidget from '../SupportChatWidget.jsx';

const help = () => screen.getByRole('button', { name: 'Help' });

afterEach(() => useUiStore.setState({ bottomNavHidden: false }));

describe('Help button position (owner report 2026-10-11: it sat on top of the phone bottom bar\'s More tab)', () => {
  it('on phones it sits above the bottom bar, not on it; desktop keeps the corner', () => {
    render(<MemoryRouter><SupportChatWidget /></MemoryRouter>);
    const cls = help().className;
    expect(cls).toMatch(/bottom-\[calc\(4\.75rem\+env\(safe-area-inset-bottom\)\)\]/);
    expect(cls).toMatch(/md:bottom-5/);
    expect(cls).not.toMatch(/(^|\s)bottom-5(\s|$)/);
  });

  it('when a full-screen flow hides the bottom bar, it drops back to the corner', () => {
    useUiStore.setState({ bottomNavHidden: true });
    render(<MemoryRouter><SupportChatWidget /></MemoryRouter>);
    expect(help().className).toMatch(/(^|\s)bottom-5(\s|$)/);
  });
});
