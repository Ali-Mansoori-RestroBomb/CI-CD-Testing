/**
 * PwaCustomerCaptureSection — Optional / Mandatory control for the PWA name+mobile prompt.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PwaCustomerCaptureSection from '../sections/PwaCustomerCaptureSection.jsx';

const base = (capture) => ({ _id: 'r1', settings: capture ? { pwaCustomerCapture: capture } : {} });

describe('PwaCustomerCaptureSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('defaults to Optional active when unset', () => {
    render(<PwaCustomerCaptureSection restaurant={base()} save={vi.fn()} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.getByRole('radio', { name: /optional/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /mandatory/i })).toHaveAttribute('aria-checked', 'false');
  });

  it('reflects a mandatory setting', () => {
    render(<PwaCustomerCaptureSection restaurant={base('mandatory')} save={vi.fn()} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.getByRole('radio', { name: /mandatory/i })).toHaveAttribute('aria-checked', 'true');
  });

  it('choosing Mandatory saves settings.pwaCustomerCapture: mandatory', async () => {
    const save = vi.fn().mockResolvedValue({});
    const refetch = vi.fn();
    render(<PwaCustomerCaptureSection restaurant={base()} save={save} refetch={refetch} notify={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /mandatory/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ settings: { pwaCustomerCapture: 'mandatory' } }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
  });
});
