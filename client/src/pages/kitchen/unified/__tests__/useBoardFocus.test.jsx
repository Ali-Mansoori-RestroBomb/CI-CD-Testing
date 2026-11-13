import { describe, it, expect } from 'vitest';
import { useRef } from 'react';
import { render, fireEvent } from '@testing-library/react';
import TicketCard from '../TicketCard.jsx';
import { createPressTracker } from '../pressTracker.js';
import useBoardFocus from '../useBoardFocus.js';

function Board({ cards, extra = false, top = [], isScreen = true, onEdge }) {
  const ref = useRef(null);
  useBoardFocus(ref, cards.map((c) => c.id), { isScreen, onEdge });
  return (
    <div ref={ref}>
      {top.map((t) => <button key={t} data-kds-nav={t}>{t}</button>)}
      {extra && <button data-kds-nav="x:served">strip</button>}
      {cards.map((c) => (
        <div key={c.id} data-kds-card={c.id}>
          {c.rows.map((r) => <button key={r} data-kds-nav={`${c.id}:${r}`}>{`${c.id}:${r}`}</button>)}
        </div>
      ))}
    </div>
  );
}
const two = [{ id: 'a', rows: ['0', '1', 'all'] }, { id: 'b', rows: ['0', 'all'] }];

describe('useBoardFocus', () => {
  it('ArrowDown moves to the next control in the same card', () => {
    const { getByText } = render(<Board cards={two} />);
    getByText('a:0').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement.textContent).toBe('a:1');
  });
  it('ArrowUp at the top of a card stays', () => {
    const { getByText } = render(<Board cards={two} />);
    getByText('a:0').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement.textContent).toBe('a:0');
  });
  it('focus survives a re-render', () => {
    const { getByText, rerender } = render(<Board cards={two} />);
    getByText('b:0').focus();
    rerender(<Board cards={[...two, { id: 'c', rows: ['0'] }]} />);
    expect(document.activeElement.textContent).toBe('b:0');
  });
  it('focus survives the focused card leaving', () => {
    const { getByText, rerender } = render(<Board cards={two} />);
    getByText('b:0').focus();
    rerender(<Board cards={[two[0]]} />);
    expect(document.activeElement.getAttribute('data-kds-nav')).toBe('a:0');
  });
  it('off a paired screen, focus falling to body is NOT restored', () => {
    const { getByText, rerender } = render(<Board cards={two} isScreen={false} />);
    getByText('b:0').focus();
    rerender(<Board cards={[two[0]]} isScreen={false} />);
    expect(document.activeElement).toBe(document.body);
  });
  it('off a paired screen, arrows still move focus', () => {
    const { getByText } = render(<Board cards={two} isScreen={false} />);
    getByText('a:0').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement.textContent).toBe('a:1');
  });
  it('arrows on a control outside any card do not throw', () => {
    const { getByText } = render(<Board cards={two} extra />);
    getByText('strip').focus();
    expect(() => fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' })).not.toThrow();
    expect(document.activeElement.textContent).toBe('strip');
  });
  it('Up from the first control of the first card reaches a strip control', () => {
    const { getByText } = render(<Board cards={two} top={['o1:served', 'o2:served']} />);
    getByText('a:0').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement.textContent).toBe('o1:served');
  });
  it('Down from a strip control returns to the first card', () => {
    const { getByText } = render(<Board cards={two} top={['o1:served']} />);
    getByText('o1:served').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement.textContent).toBe('a:0');
  });
  it('Left/Right move between top-bar controls', () => {
    const { getByText } = render(<Board cards={two} top={['tab:All', 'tab:Grill']} />);
    getByText('tab:All').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    expect(document.activeElement.textContent).toBe('tab:Grill');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' });
    expect(document.activeElement.textContent).toBe('tab:All');
  });
  it('an arrow with no possible move is not prevented', () => {
    const { getByText } = render(<Board cards={two} />);
    getByText('a:0').focus();
    expect(fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' })).toBe(true);
  });
});

describe('useBoardFocus page edges', () => {
  // jsdom has no layout: every card sits at 0,0, so there is never a card to the
  // left or right — exactly the edge-of-page case.
  it('Right with no card to the right asks onEdge and prevents when it flips', () => {
    const calls = [];
    const { getByText } = render(<Board cards={two} onEdge={(dir, id) => { calls.push([dir, id]); return true; }} />);
    getByText('b:0').focus();
    expect(fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' })).toBe(false);
    expect(calls).toEqual([['right', 'b']]);
  });
  it('Left at the edge asks onEdge too', () => {
    const calls = [];
    const { getByText } = render(<Board cards={two} onEdge={(dir, id) => { calls.push([dir, id]); return true; }} />);
    getByText('a:1').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' });
    expect(calls).toEqual([['left', 'a']]);
  });
  it('no page that way (onEdge false) → not prevented, focus stays', () => {
    const { getByText } = render(<Board cards={two} onEdge={() => false} />);
    getByText('a:0').focus();
    expect(fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' })).toBe(true);
    expect(document.activeElement.textContent).toBe('a:0');
  });
  it('Up/Down never flip pages', () => {
    const calls = [];
    const { getByText } = render(<Board cards={two} onEdge={(...a) => { calls.push(a); return true; }} />);
    getByText('b:all').focus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(calls).toEqual([]);
  });
});

describe('pointer tap focus', () => {
  it('a pointer tap focuses the tapped row', () => {
    const card = {
      order: { _id: 'o1', orderNumber: 'ORD-1', createdAt: new Date().toISOString(), orderType: 'counter' },
      rows: [{ index: 0, quantity: 1, name: 'Set Dose', tappable: true, done: false }], canFinish: true,
    };
    const { getByText } = render(<TicketCard card={card} tracker={createPressTracker()} onTapRow={() => {}} onAllDone={() => {}} onUndo={() => {}} />);
    const btn = getByText('Set Dose').closest('button');
    fireEvent.pointerDown(btn, { clientX: 5, clientY: 5, pointerType: 'touch' });
    fireEvent.pointerUp(btn, { clientX: 5, clientY: 5, pointerType: 'touch' });
    expect(document.activeElement).toBe(btn);
  });
});
