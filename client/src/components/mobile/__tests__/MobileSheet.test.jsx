import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MobileSheet from '../MobileSheet.jsx';

describe('MobileSheet', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<MobileSheet open={false} onClose={() => {}}>hi</MobileSheet>);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders children when open', () => {
    render(<MobileSheet open onClose={() => {}}><p>sheet body</p></MobileSheet>);
    expect(screen.getByText('sheet body')).toBeInTheDocument();
  });

  it('calls onClose on backdrop click', () => {
    const onClose = vi.fn();
    render(<MobileSheet open onClose={onClose} ariaLabel="Nav">x</MobileSheet>);
    fireEvent.click(screen.getByTestId('mobile-sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose on Escape', () => {
    const onClose = vi.fn();
    render(<MobileSheet open onClose={onClose}>x</MobileSheet>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
