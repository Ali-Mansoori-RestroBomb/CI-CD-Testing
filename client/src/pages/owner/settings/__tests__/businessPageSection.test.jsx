import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn().mockResolvedValue({});
vi.mock('../../../../api/axiosInstance.js', () => ({ default: { patch: (...a) => patch(...a) } }));

import BusinessPageSection from '../sections/BusinessPageSection.jsx';

beforeEach(() => patch.mockClear());

describe('BusinessPageSection', () => {
  it('shows the public link, flags what a gateway will miss, and saves contact + own policy text', async () => {
    const user = userEvent.setup();
    const notify = vi.fn();
    render(<BusinessPageSection restaurant={{ slug: 'bennepodi', address: '12 MG Road', owner: { phone: '98989' }, settings: {} }} refetch={vi.fn()} notify={notify} />);

    expect(screen.getByRole('link', { name: /bennepodi/ })).toBeInTheDocument();
    expect(screen.getByText(/GSTIN, contact email/)).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('hello@yourrestaurant.com'), 'hi@benne.in');
    await user.type(screen.getByLabelText('Refund & Cancellation Policy'), 'No refunds once cooked.');
    await user.click(screen.getByRole('button', { name: /save business page/i }));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    const bp = patch.mock.calls[0][1].settings.businessPage;
    expect(bp.contactEmail).toBe('hi@benne.in');
    expect(bp.refund).toBe('No refunds once cooked.');
    expect(bp.terms).toBe('');
    expect(notify).toHaveBeenCalledWith('success', expect.any(String));
  });
});
