/**
 * #20 — "the Spot button in Spot Map is not functioning".
 *
 * The Spots page renders `<Button as={Link} to="/onboarding">`, but Button always
 * rendered a native <button> and ignored `as`. The result was
 * `<button as="[object Object]" to="/onboarding">` with NO onClick — so clicking
 * it did precisely nothing. Four buttons on that page were dead this way,
 * including "View live spot map" sitting right next to it.
 *
 * Fixing Button itself rather than rewriting the call sites: the call sites were
 * already written the way the component was clearly meant to work, and any future
 * `as={Link}` would have been dead in the same silent way.
 */
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter, Link } from 'react-router-dom';

import Button from '../Button.jsx';

describe('Button', () => {
  it('renders a real <button> by default', () => {
    render(<Button onClick={vi.fn()}>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' }).tagName).toBe('BUTTON');
  });

  it('renders an anchor that actually navigates when given as={Link}', () => {
    render(
      <MemoryRouter>
        <Button as={Link} to="/onboarding">Add spots</Button>
      </MemoryRouter>
    );
    const el = screen.getByRole('link', { name: 'Add spots' });
    expect(el.tagName).toBe('A');
    expect(el.getAttribute('href')).toBe('/onboarding');
  });

  it('does not leak `as` or `to` onto the DOM as junk attributes', () => {
    render(
      <MemoryRouter>
        <Button as={Link} to="/table-map">Live map</Button>
      </MemoryRouter>
    );
    const el = screen.getByRole('link', { name: 'Live map' });
    expect(el.getAttribute('as')).toBeNull();
  });

  it('omits the type attribute on a link — type="button" is meaningless on an anchor', () => {
    render(
      <MemoryRouter>
        <Button as={Link} to="/x">Go</Button>
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Go' }).getAttribute('type')).toBeNull();
  });

  it('still applies variant and size styling when rendered as a link', () => {
    render(
      <MemoryRouter>
        <Button as={Link} to="/x" variant="secondary" size="lg">Go</Button>
      </MemoryRouter>
    );
    const el = screen.getByRole('link', { name: 'Go' });
    expect(el.className).toMatch(/border/);      // secondary
    expect(el.className).toMatch(/text-base/);   // lg
  });

  it('keeps working as a plain button with onClick', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Tap</Button>);
    screen.getByRole('button', { name: 'Tap' }).click();
    expect(onClick).toHaveBeenCalled();
  });
});
