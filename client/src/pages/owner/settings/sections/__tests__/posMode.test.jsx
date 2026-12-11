import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import FastPosTogglesSection from '../FastPosTogglesSection.jsx';

const restaurant = (fastOrderMode = 'both') => ({
  settings: { fastPos: {}, fastOrderMode },
});

describe('POS mode radio', () => {
  it('offers Fast POS, Flash POS and Both', () => {
    render(<FastPosTogglesSection restaurant={restaurant()} save={vi.fn()} refetch={vi.fn()} />);
    expect(screen.getByLabelText(/Fast POS \(tables\)/i)).toBeTruthy();
    expect(screen.getByLabelText(/Flash POS \(tokens\)/i)).toBeTruthy();
    expect(screen.getByLabelText(/^Both$/i)).toBeTruthy();
  });

  it('reflects the saved mode', () => {
    render(<FastPosTogglesSection restaurant={restaurant('takeaway')} save={vi.fn()} refetch={vi.fn()} />);
    expect(screen.getByLabelText(/Flash POS \(tokens\)/i).checked).toBe(true);
    expect(screen.getByLabelText(/Fast POS \(tables\)/i).checked).toBe(false);
  });

  it('writes fastOrderMode as its own patch, NOT nested inside fastPos', () => {
    const save = vi.fn().mockResolvedValue({});
    render(<FastPosTogglesSection restaurant={restaurant()} save={save} refetch={vi.fn()} />);

    fireEvent.click(screen.getByLabelText(/Flash POS \(tokens\)/i));

    expect(save).toHaveBeenCalledWith({ settings: { fastOrderMode: 'takeaway' } });
  });

  it('switching back to tables writes dine_in', () => {
    const save = vi.fn().mockResolvedValue({});
    render(<FastPosTogglesSection restaurant={restaurant('takeaway')} save={save} refetch={vi.fn()} />);

    fireEvent.click(screen.getByLabelText(/Fast POS \(tables\)/i));

    expect(save).toHaveBeenCalledWith({ settings: { fastOrderMode: 'dine_in' } });
  });

  it('still saves the fastPos toggles separately', () => {
    const save = vi.fn().mockResolvedValue({});
    render(<FastPosTogglesSection restaurant={restaurant()} save={save} refetch={vi.fn()} />);

    fireEvent.click(screen.getByLabelText('Show item images on tiles'));

    const body = save.mock.calls[0][0];
    expect(body.settings.fastPos.showImages).toBe(true);
    expect(body.settings.fastOrderMode).toBeUndefined();
  });
});
