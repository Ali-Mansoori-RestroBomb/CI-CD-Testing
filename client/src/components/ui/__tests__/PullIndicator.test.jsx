import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import PullIndicator from '../PullIndicator.jsx';

describe('PullIndicator', () => {
  it('renders nothing when idle, so it never sits over the UI', () => {
    const { container } = render(<PullIndicator state="idle" distance={0} />);
    expect(container.firstChild).toBeNull();
  });

  it('follows the finger while pulling', () => {
    const { container } = render(<PullIndicator state="pulling" distance={30} />);
    expect(container.firstChild.style.transform).toContain('30px');
  });

  it('marks itself armed once past the threshold', () => {
    const { container } = render(<PullIndicator state="armed" distance={64} />);
    expect(container.firstChild.getAttribute('data-state')).toBe('armed');
  });

  it('announces refreshing to assistive tech', () => {
    const { getByRole } = render(<PullIndicator state="refreshing" distance={64} />);
    expect(getByRole('status')).toBeInTheDocument();
  });

  it('uses an inline svg, never an emoji', () => {
    const { container } = render(<PullIndicator state="pulling" distance={30} />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.textContent).toBe('');
  });
});
