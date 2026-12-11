import { render, screen, act, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import KotStationRouting from '../KotStationRouting.jsx';

vi.mock('../../../api/printAgent.js', () => ({ getAgentStatus: vi.fn() }));
vi.mock('../../../api/axiosInstance.js', () => ({ default: { patch: vi.fn() } }));

import { getAgentStatus } from '../../../api/printAgent.js';

const STATIONS = [
  { name: 'Tandoor', courseOrders: [1], chefCount: 2 },
  { name: 'Main Course', courseOrders: [2, 3], chefCount: 3 },
  { name: 'Desserts', courseOrders: [4], chefCount: 1 },
];
const restaurantWith = (stations) => ({ settings: { kitchen: { stations } } });

async function flush() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

/** The option labels offered for one station's printer, in order. */
const optionsFor = (stationName) =>
  within(screen.getByLabelText(`Printer for ${stationName}`))
    .getAllByRole('option').map((o) => o.textContent);

beforeEach(() => { vi.clearAllMocks(); });

describe('KotStationRouting — one machine driving many printers', () => {
  it('names each printer by its station, not by the device holding it', async () => {
    // The counter PC is wired to every station printer over LAN, so labelling the
    // options by device name produced N identical rows all reading "Counter PC" —
    // the owner could not tell the tandoor from the dessert counter.
    getAgentStatus.mockResolvedValue({
      agents: [{
        deviceLabel: 'Counter PC',
        printerKeys: ['bill', 'kot', 'kot-tandoor', 'kot-main-course', 'kot-desserts'],
      }],
    });
    render(<KotStationRouting restaurant={restaurantWith(STATIONS)} />);
    await flush();

    const labels = optionsFor('Tandoor');
    expect(labels.filter((l) => l.includes('Tandoor'))).toHaveLength(1);
    expect(labels.filter((l) => l.includes('Desserts'))).toHaveLength(1);
    // Every option distinct — the actual regression.
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('still says which device answers a printer', async () => {
    getAgentStatus.mockResolvedValue({
      agents: [{ deviceLabel: 'Counter PC', printerKeys: ['kot-tandoor'] }],
    });
    render(<KotStationRouting restaurant={restaurantWith(STATIONS)} />);
    await flush();

    expect(optionsFor('Tandoor').some((l) => /Tandoor.*Counter PC/.test(l))).toBe(true);
  });

  it('offers a station its own printer before any device reports it', async () => {
    // Chicken and egg: the key only exists on the device once the owner has typed
    // it into the agent on the PC, but they can only learn the key from here. The
    // dropdown used to be empty and disabled until the PC was already right.
    getAgentStatus.mockResolvedValue({ agents: [] });
    render(<KotStationRouting restaurant={restaurantWith(STATIONS)} />);
    await flush();

    const select = screen.getByLabelText('Printer for Tandoor');
    expect(select.disabled).toBe(false);
    expect(optionsFor('Tandoor').some((l) => l.includes('Tandoor'))).toBe(true);
  });

  it('flags a printer no paired device claims', async () => {
    getAgentStatus.mockResolvedValue({ agents: [] });
    render(<KotStationRouting restaurant={restaurantWith(STATIONS)} />);
    await flush();

    expect(optionsFor('Tandoor').some((l) => /no device yet/i.test(l))).toBe(true);
  });

  it('keeps the main kitchen as the default choice', async () => {
    getAgentStatus.mockResolvedValue({ agents: [] });
    render(<KotStationRouting restaurant={restaurantWith(STATIONS)} />);
    await flush();

    expect(optionsFor('Tandoor')[0]).toMatch(/main kitchen/i);
  });

  it('shows a hand-typed key a device reports but no station derives', async () => {
    // Hiding it would make ticking a box silently drop a printer that works today.
    getAgentStatus.mockResolvedValue({
      agents: [{ deviceLabel: 'Old PC', printerKeys: ['kot-legacy-grill'] }],
    });
    render(<KotStationRouting restaurant={restaurantWith(STATIONS)} />);
    await flush();

    expect(optionsFor('Tandoor').some((l) => l.includes('kot-legacy-grill'))).toBe(true);
  });

  it('tells the owner to define stations first when there are none', async () => {
    getAgentStatus.mockResolvedValue({ agents: [] });
    render(<KotStationRouting restaurant={restaurantWith([])} />);
    await flush();

    expect(screen.getByText(/no kitchen stations defined yet/i)).toBeTruthy();
  });
});
