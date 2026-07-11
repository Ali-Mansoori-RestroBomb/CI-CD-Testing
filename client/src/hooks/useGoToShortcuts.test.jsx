import { render } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const navigate = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

import useGoToShortcuts from './useGoToShortcuts.js';

function Harness({ routes, onHelp }) {
  useGoToShortcuts({ routes, userId: 'u', onHelp });
  return null;
}
const press = (key, opts = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, ...opts }));

describe('useGoToShortcuts', () => {
  beforeEach(() => { navigate.mockClear(); localStorage.clear(); });

  it('g then a letter navigates to the mapped route', () => {
    render(<Harness routes={['/dashboard', '/orders', '/qsr-pos']} />);
    press('g'); press('p');
    expect(navigate).toHaveBeenCalledWith('/qsr-pos');
  });

  it('ignores the chord while typing in an input', () => {
    const input = document.createElement('input');
    document.body.appendChild(input); input.focus();
    render(<Harness routes={['/dashboard']} />);
    press('g'); press('d');
    expect(navigate).not.toHaveBeenCalled();
    input.remove();
  });

  it('ignores when a modifier is held', () => {
    render(<Harness routes={['/dashboard']} />);
    press('g', { metaKey: true }); press('d');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('? calls onHelp', () => {
    const onHelp = vi.fn();
    render(<Harness routes={['/dashboard']} onHelp={onHelp} />);
    press('?');
    expect(onHelp).toHaveBeenCalled();
  });

  it('an unmapped second key does nothing', () => {
    render(<Harness routes={['/dashboard']} />);
    press('g'); press('z');
    expect(navigate).not.toHaveBeenCalled();
  });
});
