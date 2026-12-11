import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import BatchStrip from '../BatchStrip.jsx';
import { createPressTracker } from '../pressTracker.js';

const rows = [{ key: 'dose|', name: 'Set Dose', total: 3, entries: [{ label: '#541' }, { label: '#542' }] }];

describe('BatchStrip presses', () => {
  it('a pointer press fires onMake once, trailing click and all', () => {
    const onMake = vi.fn();
    render(<BatchStrip rows={rows} onMake={onMake} tracker={createPressTracker()} isScreen />);
    const btn = screen.getByRole('button', { name: /Make together Set Dose/ });
    expect(btn.getAttribute('data-kds-nav')).toBe('batch:dose|');
    expect(btn.style.touchAction).toBe('none');
    fireEvent.pointerDown(btn, { clientX: 10, clientY: 10, pointerType: 'touch' });
    fireEvent.pointerUp(btn, { clientX: 12, clientY: 11, pointerType: 'touch' });
    fireEvent.click(btn, { detail: 1 });
    expect(onMake).toHaveBeenCalledTimes(1);
    expect(onMake).toHaveBeenCalledWith(rows[0].entries, 'dose|');
  });

  it('a busy batch ignores the press but stays focusable', () => {
    const onMake = vi.fn();
    render(<BatchStrip rows={rows} onMake={onMake} pending={() => true} tracker={createPressTracker()} />);
    const btn = screen.getByRole('button', { name: /Make together Set Dose/ });
    expect(btn.disabled).toBe(false);
    fireEvent.pointerDown(btn, { clientX: 0, clientY: 0, pointerType: 'touch' });
    fireEvent.pointerUp(btn, { clientX: 0, clientY: 0, pointerType: 'touch' });
    fireEvent.click(btn, { detail: 0 });
    expect(onMake).not.toHaveBeenCalled();
  });

  it('an auto-repeated Enter/Space keydown is swallowed; the first is not', () => {
    render(<BatchStrip rows={rows} onMake={() => {}} tracker={createPressTracker()} />);
    const btn = screen.getByRole('button', { name: /Make together Set Dose/ });
    expect(fireEvent.keyDown(btn, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(btn, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(btn, { key: ' ', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(btn, { key: 'ArrowDown', repeat: true })).toBe(true);
  });
});

describe('BatchStrip size', () => {
  it('is one 48px row (top-row style) with 44px buttons, so it does not halve a TV grid', () => {
    render(<BatchStrip rows={rows} onMake={() => {}} tracker={createPressTracker()} />);
    expect(screen.getByTestId('kds-batch-strip').className).toMatch(/\bh-12\b/);
    expect(screen.getByRole('button', { name: /Make together Set Dose/ }).className).toMatch(/min-h-\[44px\]/);
    expect(screen.getByTestId('kds-batch-strip')).toHaveTextContent('#541, #542');
  });
});
