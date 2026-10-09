import { describe, it, expect } from 'vitest';
import { useRef } from 'react';
import { render, fireEvent } from '@testing-library/react';
import useBoardFocus from '../useBoardFocus.js';

function Board({ cards, extra = false }) {
  const ref = useRef(null);
  useBoardFocus(ref, cards.map((c) => c.id));
  return (
    <div ref={ref}>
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
  it('arrows on a control outside any card do not throw', () => {
    const { getByText } = render(<Board cards={two} extra />);
    getByText('strip').focus();
    expect(() => fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' })).not.toThrow();
    expect(document.activeElement.textContent).toBe('strip');
  });
});
