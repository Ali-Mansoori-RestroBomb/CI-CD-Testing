import { describe, it, expect, afterEach } from 'vitest';
import { useRef } from 'react';
import { render } from '@testing-library/react';
import { useFillHeight } from '../useBoardViewport.js';

// jsdom has no layout, so the document's scrollHeight is mocked as a function of
// the board's own height: that is the only way to tell "the board makes the page
// scroll" from "something else does".
function Probe({ onHeight }) {
  const ref = useRef(null);
  const h = useFillHeight(ref, { min: 100 });
  onHeight(h);
  return <div ref={ref} data-testid="fit" style={h ? { height: `${h}px` } : undefined} />;
}

const doc = document.documentElement;
function mockScrollHeight(fn) {
  Object.defineProperty(doc, 'scrollHeight', { configurable: true, get: () => fn(parseFloat(document.querySelector('[data-testid=fit]')?.style.height) || 0) });
}
afterEach(() => { delete doc.scrollHeight; });

describe('useFillHeight', () => {
  it('fills from its top to the bottom of the window', () => {
    mockScrollHeight((h) => h);
    let got; render(<Probe onHeight={(h) => { got = h; }} />);
    expect(got).toBe(window.innerHeight);
  });

  it('content below the board (40px) would scroll the page: the board gives up exactly that', () => {
    mockScrollHeight((h) => h + 40);
    let got; render(<Probe onHeight={(h) => { got = h; }} />);
    expect(got).toBe(window.innerHeight - 40);
    expect(doc.scrollHeight).toBe(window.innerHeight);
  });

  it('an overflow the board does not cause (a fixed-height shell) is not chased: the board keeps its size', () => {
    mockScrollHeight(() => window.innerHeight + 32);
    let got; render(<Probe onHeight={(h) => { got = h; }} />);
    expect(got).toBe(window.innerHeight);
  });
});
