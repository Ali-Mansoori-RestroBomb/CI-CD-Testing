import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/supportChat.js', () => ({ revealContact: vi.fn() }));
import * as api from '../../../../api/supportChat.js';
import ContactReveal from '../ContactReveal.jsx';

describe('ContactReveal', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('fetches nothing until clicked, then shows tel:, mailto: and WhatsApp links with an audit note', async () => {
    api.revealContact.mockResolvedValue({ ownerName: 'Rakesh', ownerPhone: '9876543210', ownerEmail: 'r@x.com', raiserName: 'Meena', raiserPhone: '9000000001' });
    render(<ContactReveal ticketId="t1" />);
    expect(api.revealContact).not.toHaveBeenCalled();
    expect(screen.queryByText(/9876543210/)).toBeNull();
    expect(screen.getByText(/audited/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /show contact/i }));
    await waitFor(() => expect(api.revealContact).toHaveBeenCalledWith('t1'));
    expect((await screen.findByRole('link', { name: /9876543210/ })).getAttribute('href')).toBe('tel:+919876543210');
    expect(screen.getByRole('link', { name: /r@x.com/ }).getAttribute('href')).toBe('mailto:r@x.com');
    expect(screen.getByRole('link', { name: /whatsapp/i }).getAttribute('href')).toBe('https://wa.me/919876543210');
    expect(screen.getByText(/Meena/)).toBeTruthy();
  });

  it('omits missing email', async () => {
    api.revealContact.mockResolvedValue({ ownerName: 'R', ownerPhone: '9876543210', ownerEmail: null });
    render(<ContactReveal ticketId="t1" />);
    fireEvent.click(screen.getByRole('button', { name: /show contact/i }));
    await screen.findByRole('link', { name: /9876543210/ });
    expect(screen.queryByRole('link', { name: /mailto/i })).toBeNull();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  it('403 shows the server text and does not crash', async () => {
    api.revealContact.mockRejectedValue({ response: { status: 403, data: { error: 'This conversation is closed' } } });
    render(<ContactReveal ticketId="t1" />);
    fireEvent.click(screen.getByRole('button', { name: /show contact/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/closed/);
    expect(screen.getByRole('button', { name: /show contact/i })).toBeTruthy();
  });

  it('clears the revealed contact when the ticket changes', async () => {
    api.revealContact.mockResolvedValue({ ownerPhone: '9876543210' });
    const { rerender } = render(<ContactReveal ticketId="t1" />);
    fireEvent.click(screen.getByRole('button', { name: /show contact/i }));
    await screen.findByRole('link', { name: /9876543210/ });
    rerender(<ContactReveal ticketId="t2" />);
    expect(screen.queryByText(/9876543210/)).toBeNull();
    expect(api.revealContact).toHaveBeenCalledTimes(1);
  });
});
