import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import MoreSheet from '../MoreSheet.jsx';

describe('MoreSheet', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<MoreSheet open={false} onClose={() => {}}><a href="/x">Link</a></MoreSheet>);
    expect(container).toBeEmptyDOMElement();
  });
  it('renders its nav children when open under a "Menu" title', () => {
    render(<MoreSheet open onClose={() => {}}><a href="/x">Reviews</a></MoreSheet>);
    expect(screen.getByText('Reviews')).toBeInTheDocument();
    expect(screen.getByText('Menu')).toBeInTheDocument();
  });
});
