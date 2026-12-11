/**
 * <Chotu> — the SVG character, six states (B6.1, #212).
 *
 * Contract C7, ONE face: inline <svg> only. Never an emoji, never an icon font,
 * never an <img>. The same component renders inside the Android WebView, so it
 * may not depend on anything the WebView does not have.
 *
 * The load-bearing assertion here is the reduced-motion one. Chotu's whole job is
 * to look alive, so every state is tempted to put its meaning in the movement —
 * and then a reader who has asked their phone to stop animating things sees a
 * blank blob and cannot tell "listening" from "asleep". So each state must carry
 * its meaning in the RESTING pose, and the test proves it twice: once that the
 * animation disappears, once that the six poses are still all different without it.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render } from '@testing-library/react';

import Chotu, { CHOTU_STATES } from '../Chotu.jsx';

// Emoji + pictographic + dingbat ranges — the same sweep slingSpeaker's `speakable`
// uses, so "no emoji" means the same thing on both sides of the app.
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const realMatchMedia = window.matchMedia;

const setReducedMotion = (reduce) => {
  window.matchMedia = vi.fn((query) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
};

// A fixed id prefix keeps gradient/clip ids deterministic so the snapshots below
// pin the DRAWING, not React's useId counter.
const draw = (props = {}) => {
  const { container } = render(<Chotu idPrefix="t" {...props} />);
  return container;
};

beforeEach(() => setReducedMotion(false));
afterEach(() => { window.matchMedia = realMatchMedia; });

describe('CHOTU_STATES', () => {
  it('is exactly the six states the ticket names, in order', () => {
    expect(CHOTU_STATES).toEqual(['idle', 'alert', 'happy', 'think', 'listen', 'sleep']);
  });
});

describe('<Chotu> — every state', () => {
  it.each(CHOTU_STATES)('%s draws one inline <svg> and nothing else', (state) => {
    const container = draw({ state });
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
    expect(container.querySelector('img')).toBeNull();
    expect(container.firstChild).toBe(svgs[0]);
  });

  it.each(CHOTU_STATES)('%s contains no emoji anywhere', (state) => {
    expect(draw({ state }).innerHTML).not.toMatch(EMOJI_RE);
  });

  it.each(CHOTU_STATES)('%s is announced to a screen reader as an image with a name', (state) => {
    const svg = draw({ state }).querySelector('svg');
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBeTruthy();
  });

  it('names each state differently — six faces, six labels', () => {
    const labels = CHOTU_STATES.map((state) => draw({ state }).querySelector('svg').getAttribute('aria-label'));
    expect(new Set(labels).size).toBe(CHOTU_STATES.length);
  });

  it.each(CHOTU_STATES)('%s looks the way it looks', (state) => {
    expect(draw({ state }).innerHTML).toMatchSnapshot();
  });
});

describe('<Chotu> — the state prop', () => {
  it('rests as idle when no state is given', () => {
    expect(draw().innerHTML).toBe(draw({ state: 'idle' }).innerHTML);
  });

  it('rests as idle rather than breaking on a state it does not know', () => {
    expect(draw({ state: 'dancing' }).innerHTML).toBe(draw({ state: 'idle' }).innerHTML);
  });

  it('takes its size in pixels', () => {
    const svg = draw({ size: 112 }).querySelector('svg');
    expect(svg.getAttribute('width')).toBe('112');
    expect(svg.getAttribute('height')).toBe('112');
  });

  it('takes a caller label — the surface knows better than the face does', () => {
    const svg = draw({ state: 'alert', label: 'Chotu ke paas ek baat hai' }).querySelector('svg');
    expect(svg.getAttribute('aria-label')).toBe('Chotu ke paas ek baat hai');
  });

  it('steps out of the reading order when the surface already says it', () => {
    const svg = draw({ state: 'idle', decorative: true }).querySelector('svg');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('role')).toBeNull();
    expect(svg.getAttribute('aria-label')).toBeNull();
  });
});

describe('<Chotu> — reduced motion', () => {
  it.each(CHOTU_STATES)('%s moves when motion is welcome', (state) => {
    expect(draw({ state }).innerHTML).toMatch(/animation/);
  });

  it.each(CHOTU_STATES)('%s holds still when the reader asked for no motion', (state) => {
    setReducedMotion(true);
    const html = draw({ state }).innerHTML;
    expect(html).not.toMatch(/animation/i);
    expect(html).not.toMatch(/@keyframes/i);
  });

  it('still tells the six states apart with every animation stripped', () => {
    setReducedMotion(true);
    const poses = CHOTU_STATES.map((state) => draw({ state }).innerHTML);
    expect(new Set(poses).size).toBe(CHOTU_STATES.length);
  });

  it('asks the browser the standard question', () => {
    draw();
    expect(window.matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
  });

  it('renders on a browser with no matchMedia at all (old WebView)', () => {
    window.matchMedia = undefined;
    expect(() => draw()).not.toThrow();
  });
});
