/**
 * KitchenDisplaySection — the ONE place every kitchen-screen behaviour lives.
 * Spec: docs/superpowers/specs/2026-10-07-unified-kds-design.md §2.3
 *
 * Gated by Restaurant.flags.unifiedKds (see settingsCategories.jsx). Each row
 * saves immediately — same PATCH /restaurants/me the rest of Kitchen settings
 * uses — sending only the key that changed under settings.kitchen (or
 * settings.kitchen.kds for the new KDS-only fields), never the whole kitchen
 * object, so a save here can never clobber stations or any other stored
 * kitchen field it doesn't know about.
 *
 * Props: { restaurant, refetch, notify }
 *   notify(type, msg) — 'success' | 'error'
 */
import { useState, useEffect } from 'react';
import axios from '../../../../api/axiosInstance.js';
import Card from '../../../../components/ui/Card.jsx';
import Input from '../../../../components/ui/Input.jsx';
import { TICKET_BUCKETS, TICKET_PALETTE, DEFAULT_TICKET_COLORS } from '../../../kitchen/unified/ticketColors.js';

function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 ${checked ? 'bg-primary-600' : 'bg-gray-200'}`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${checked ? 'translate-x-5' : 'translate-x-0'}`}
      />
    </button>
  );
}

function Row({ title, explanation, children }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <h4 className="text-sm font-medium text-gray-900">{title}</h4>
        {explanation && <p className="mt-0.5 text-sm text-gray-500">{explanation}</p>}
      </div>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  );
}

function readFromRestaurant(restaurant) {
  const kitchen = restaurant?.settings?.kitchen || {};
  const kds = kitchen.kds || {};
  return {
    mode: kitchen.mode === 'kot_only' ? 'kot_only' : 'kds',
    readyClearMinutes: kds.readyClearMinutes ?? 3,
    batchSameItems: kds.batchSameItems === true,
    railEnabled: kitchen.railModeEnabled === true,
    autoFireBuffer: kitchen.autoFireBufferMinutes ?? 3,
    stationSplit: kds.stationSplit !== false,
    serveStep: kds.serveStep === true,
    ticketColors: kds.ticketColors || {},
    unpaidRing: kds.unpaidRing === true,
    stations: kitchen.stations || [],
  };
}

export default function KitchenDisplaySection({ restaurant, refetch, notify }) {
  const initial = readFromRestaurant(restaurant);
  const [mode, setMode] = useState(initial.mode);
  const [readyClearMinutes, setReadyClearMinutes] = useState(initial.readyClearMinutes);
  // Last value the server actually has — what a numeric input reverts to on a
  // failed save, same intent as the switches' own `prev` capture. Not the same
  // as the typed value: the input can hold an edit-in-progress the server has
  // never seen.
  const [savedReadyClearMinutes, setSavedReadyClearMinutes] = useState(initial.readyClearMinutes);
  const [readyMinutesError, setReadyMinutesError] = useState('');
  const [batchSameItems, setBatchSameItems] = useState(initial.batchSameItems);
  const [railEnabled, setRailEnabled] = useState(initial.railEnabled);
  const [autoFireBuffer, setAutoFireBuffer] = useState(initial.autoFireBuffer);
  const [savedAutoFireBuffer, setSavedAutoFireBuffer] = useState(initial.autoFireBuffer);
  const [stationSplit, setStationSplit] = useState(initial.stationSplit);
  const [serveStep, setServeStep] = useState(initial.serveStep);
  const [ticketColors, setTicketColors] = useState(initial.ticketColors);
  const [unpaidRing, setUnpaidRing] = useState(initial.unpaidRing);
  const [stations, setStations] = useState(initial.stations);

  useEffect(() => {
    if (!restaurant) return;
    const next = readFromRestaurant(restaurant);
    setMode(next.mode);
    setReadyClearMinutes(next.readyClearMinutes);
    setSavedReadyClearMinutes(next.readyClearMinutes);
    setBatchSameItems(next.batchSameItems);
    setRailEnabled(next.railEnabled);
    setAutoFireBuffer(next.autoFireBuffer);
    setSavedAutoFireBuffer(next.autoFireBuffer);
    setStationSplit(next.stationSplit);
    setServeStep(next.serveStep);
    setTicketColors(next.ticketColors);
    setUnpaidRing(next.unpaidRing);
    setStations(next.stations);
  }, [restaurant]);

  // Sends ONLY the kitchen key(s) that changed — see file header.
  const save = async (kitchenPatch, revert, onSuccess) => {
    try {
      await axios.patch('/restaurants/me', { settings: { kitchen: kitchenPatch } });
      onSuccess?.();
      refetch();
      notify('success', 'Saved');
    } catch (err) {
      revert?.();
      notify('error', err.response?.data?.error || 'Save failed');
    }
  };

  const handleModeToggle = (on) => {
    const prev = mode;
    const next = on ? 'kds' : 'kot_only';
    setMode(next);
    save({ mode: next }, () => setMode(prev));
  };

  const handleBatchToggle = (next) => {
    const prev = batchSameItems;
    setBatchSameItems(next);
    save({ kds: { batchSameItems: next } }, () => setBatchSameItems(prev));
  };

  const handleRailToggle = (next) => {
    const prev = railEnabled;
    setRailEnabled(next);
    save({ railModeEnabled: next }, () => setRailEnabled(prev));
  };

  const handleStationSplitToggle = (next) => {
    const prev = stationSplit;
    setStationSplit(next);
    save({ kds: { stationSplit: next } }, () => setStationSplit(prev));
  };

  const handleUnpaidRingToggle = (next) => {
    const prev = unpaidRing;
    setUnpaidRing(next);
    save({ kds: { unpaidRing: next } }, () => setUnpaidRing(prev));
  };

  const handleTicketColorsToggle = (next) => {
    const prev = ticketColors;
    setTicketColors({ ...prev, enabled: next });
    save({ kds: { ticketColors: { enabled: next } } }, () => setTicketColors(prev));
  };

  const handleTicketColorPick = (bucket, name) => {
    const prev = ticketColors;
    setTicketColors({ ...prev, [bucket]: name });
    save({ kds: { ticketColors: { [bucket]: name } } }, () => setTicketColors(prev));
  };

  const handleServeStepToggle = (next) => {
    const prev = serveStep;
    setServeStep(next);
    save({ kds: { serveStep: next } }, () => setServeStep(prev));
  };

  const commitReadyClearMinutes = () => {
    const n = Number(readyClearMinutes);
    if (!Number.isFinite(n) || n < 1 || n > 60) {
      setReadyMinutesError('Enter a number between 1 and 60.');
      return;
    }
    setReadyMinutesError('');
    save(
      { kds: { readyClearMinutes: n } },
      () => setReadyClearMinutes(savedReadyClearMinutes),
      () => setSavedReadyClearMinutes(n),
    );
  };

  const commitAutoFireBuffer = () => {
    const n = Number(autoFireBuffer) || 3;
    setAutoFireBuffer(n);
    save(
      { autoFireBufferMinutes: n },
      () => setAutoFireBuffer(savedAutoFireBuffer),
      () => setSavedAutoFireBuffer(n),
    );
  };

  return (
    <Card className="mb-0">
      <h3 className="text-base font-semibold text-gray-900">Kitchen display</h3>
      <div className="mt-2 divide-y divide-gray-100">
        <Row
          title="Kitchen display"
          explanation="Show orders on the kitchen screen. Off = print KOTs only."
        >
          <Toggle checked={mode === 'kds'} onChange={handleModeToggle} label="Kitchen display" />
        </Row>

        {!serveStep && (
          <Row
            title="Ready disappears after"
            explanation="Finished orders leave the Ready strip after this long, or as soon as they're collected."
          >
            <div>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min="1"
                  max="60"
                  value={readyClearMinutes}
                  onChange={(e) => setReadyClearMinutes(e.target.value)}
                  onBlur={commitReadyClearMinutes}
                  aria-label="Ready disappears after"
                  className="w-20"
                />
                <span className="text-sm text-gray-600">min</span>
              </div>
              {readyMinutesError && (
                <p className="mt-1 text-sm text-red-600">{readyMinutesError}</p>
              )}
            </div>
          </Row>
        )}

        <Row
          title="Batch same items"
          explanation="Show a 'Make together' strip when several orders have the same item. Each order keeps its own card."
        >
          <Toggle checked={batchSameItems} onChange={handleBatchToggle} label="Batch same items" />
        </Row>

        <Row
          title="Course rail"
          explanation="Send courses to the kitchen one after another (starters, then mains)."
        >
          <Toggle checked={railEnabled} onChange={handleRailToggle} label="Course rail" />
        </Row>

        {railEnabled && (
          <Row title="Gap between courses" explanation="">
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min="1"
                max="15"
                value={autoFireBuffer}
                onChange={(e) => setAutoFireBuffer(e.target.value)}
                onBlur={commitAutoFireBuffer}
                aria-label="Gap between courses"
                className="w-20"
              />
              <span className="text-sm text-gray-600">min</span>
            </div>
          </Row>
        )}

        {stations.length > 0 && (
          <Row
            title="Split by station"
            explanation="A tab per kitchen station; each station ticks its own items."
          >
            <Toggle
              checked={stationSplit}
              onChange={handleStationSplitToggle}
              label="Split by station"
            />
          </Row>
        )}

        <Row
          title="Serve step"
          explanation="Kitchen taps Served on each ready order instead of it clearing by itself."
        >
          <Toggle checked={serveStep} onChange={handleServeStepToggle} label="Serve step" />
        </Row>

        <Row
          title="Ring around unpaid tickets"
          explanation="A solid red ring around every ticket not paid yet, for every order type. It goes when the order is marked paid."
        >
          <Toggle checked={unpaidRing} onChange={handleUnpaidRingToggle} label="Ring around unpaid tickets" />
        </Row>

        <Row
          title="Ticket colours"
          explanation="Colours each ticket by order type and shows PAID or NOT PAID, so the kitchen can sort tickets at a glance."
        >
          <Toggle checked={ticketColors.enabled === true} onChange={handleTicketColorsToggle} label="Ticket colours" />
        </Row>
        {ticketColors.enabled === true && (
          <div className="space-y-2 pb-1">
            {TICKET_BUCKETS.map(({ key, label }) => {
              const picked = ticketColors[key] || DEFAULT_TICKET_COLORS[key];
              return (
                <div key={key} className="flex flex-wrap items-center gap-2">
                  <span className="w-32 text-sm text-gray-700">{label}</span>
                  {Object.entries(TICKET_PALETTE).map(([name, hex]) => (
                    <button
                      key={name}
                      type="button"
                      aria-label={`${label}: ${name}`}
                      aria-pressed={picked === name}
                      onClick={() => handleTicketColorPick(key, name)}
                      style={{ backgroundColor: hex }}
                      className={`h-8 w-8 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 ${picked === name ? 'ring-2 ring-gray-900 ring-offset-2' : ''}`}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
