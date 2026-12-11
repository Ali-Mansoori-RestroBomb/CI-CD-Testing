import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import SelfPayQr from '../screens/SelfPayQr.jsx';

describe('SelfPayQr real QR image', () => {
  it('renders an <img> from qrDataUrl when provided', () => {
    render(
      <SelfPayQr qrDataUrl="data:image/png;base64,AAA" qrValue="order:1" amount={200} timeoutSeconds={180} isPaid={false} onPaid={() => {}} onFallback={() => {}} />,
    );
    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('src', 'data:image/png;base64,AAA');
  });

  it('falls back to the placeholder text when no qrDataUrl', () => {
    render(
      <SelfPayQr qrValue="order:1" amount={200} timeoutSeconds={180} isPaid={false} onPaid={() => {}} onFallback={() => {}} />,
    );
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('order:1')).toBeInTheDocument();
  });

  it('calls onPaid when isPaid flips true', () => {
    const onPaid = vi.fn();
    const { rerender } = render(
      <SelfPayQr qrDataUrl="data:image/png;base64,AAA" amount={200} timeoutSeconds={180} isPaid={false} onPaid={onPaid} onFallback={() => {}} />,
    );
    rerender(
      <SelfPayQr qrDataUrl="data:image/png;base64,AAA" amount={200} timeoutSeconds={180} isPaid onPaid={onPaid} onFallback={() => {}} />,
    );
    expect(onPaid).toHaveBeenCalled();
  });
});
