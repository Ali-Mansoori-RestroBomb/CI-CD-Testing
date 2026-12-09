import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { useSocket } from '../../../hooks/useSocket.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../../config/plans.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import ChotuStrip from '../../../components/chotu/ChotuStrip.jsx';
import DailyReport from './DailyReport.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import Skeleton from '../../../components/ui/Skeleton.jsx';
import { getCurrentShift, openShift, editCurrentShift } from '../../../api/cashRegister.js';
import DrawerSummary from './DrawerSummary.jsx';
import OnlineDrawer from './OnlineDrawer.jsx';
import EntriesList from './EntriesList.jsx';
import QuickAdd from './QuickAdd.jsx';
import CloseDrawerSheet from './CloseDrawerSheet.jsx';
import EnvelopeCard from './EnvelopeCard.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function CashRegisterPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const showQuickAdd = restaurant?.settings?.cashRegister?.quickAdd?.enabled !== false;
  const rid = user?.restaurantId;
  const canOperate = ['owner', 'manager'].includes(user?.role);
  const isOwner = user?.role === 'owner';

  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState(null);
  const [error, setError] = useState('');
  const [autoClosedNotice, setAutoClosedNotice] = useState(false);
  const [openingFloat, setOpeningFloat] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false); // toggles State C (Task 11)
  const [showReport, setShowReport] = useState(false);
  // Editing the open drawer's opening float (fix a mistake made at open time).
  const [editingFloat, setEditingFloat] = useState(false);
  const [floatDraft, setFloatDraft] = useState('');
  const [savingFloat, setSavingFloat] = useState(false);
  const [floatErr, setFloatErr] = useState('');

  const refresh = useCallback(() => {
    if (!rid) return;
    return getCurrentShift(rid)
      .then(({ data }) => {
        setCurrent(data);
        if (!data.open) setOpeningFloat(String(data.lastClose?.paymentSummary?.cash?.actual ?? ''));
      })
      .catch(() => setError('Could not load the cash register'))
      .finally(() => setLoading(false));
  }, [rid]);

  useEffect(() => { refresh(); }, [refresh]);

  // Live refresh: cancels/voids/settles made elsewhere (Orders page, POS) must
  // reflect on the drawer immediately. Trailing-debounced so a burst of socket
  // events (e.g. settle + KOT + status) costs one refetch.
  const socket = useSocket();
  const debounceRef = useRef(null);
  useEffect(() => {
    if (!socket) return;
    const onOrderEvent = () => {
      clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => refresh(), 400);
    };
    socket.on('order:updated', onOrderEvent);
    socket.on('order:new', onOrderEvent);
    return () => {
      clearTimeout(debounceRef.current);
      socket.off('order:updated', onOrderEvent);
      socket.off('order:new', onOrderEvent);
    };
  }, [socket, refresh]);

  if (restaurant && !hasPlanFeature(restaurant, 'shiftReports')) {
    return (<div><PageHeader title="Cash Register" /><Alert variant="info">Available on Growth plans and above.</Alert></div>);
  }
  if (loading) return <div className="p-6"><Skeleton className="h-40" /></div>;

  const handleOpen = () => {
    setBusy(true); setError(''); setAutoClosedNotice(false);
    openShift(rid, { openingFloat: openingFloat !== '' ? Number(openingFloat) : 0 })
      .then(({ data }) => { if (data?.autoClosedPrevious) setAutoClosedNotice(true); })
      .then(refresh)
      .catch((e) => setError(e.response?.data?.error || 'Could not open the drawer'))
      .finally(() => setBusy(false));
  };

  const startEditFloat = () => {
    setFloatDraft(String(current?.openingFloat ?? ''));
    setFloatErr('');
    setEditingFloat(true);
  };
  const handleSaveFloat = () => {
    const v = Number(floatDraft);
    if (!Number.isFinite(v) || v < 0) { setFloatErr('Enter a valid amount (0 or more).'); return; }
    setSavingFloat(true); setFloatErr('');
    editCurrentShift(rid, { openingFloat: v })
      .then(refresh)
      .then(() => setEditingFloat(false))
      .catch((e) => setFloatErr(e.response?.data?.error || 'Could not update opening float'))
      .finally(() => setSavingFloat(false));
  };

  // Whole days the drawer has been open — a drawer left running across days is why
  // the register's total can dwarf a one-day sales report.
  const daysOpen = current?.open && current?.openedAt
    ? Math.floor((Date.now() - new Date(current.openedAt).getTime()) / 86400000)
    : 0;

  // Same gating as the server (envelope.service isEnabled): both flags.
  const envelopeCard = restaurant?.flags?.cashEnvelope && restaurant?.flags?.dailyReportBankOut
    ? <EnvelopeCard rid={rid} canStart={isOwner} canVoid={canOperate} />
    : null;

  return (
    <div>
      <PageHeader
        title="Cash Register"
        description="Open the drawer, run the day, count & close"
        actions={<Button variant="secondary" onClick={() => setShowReport(true)}>Daily report</Button>}
      />
      <ChotuStrip screen="cash" />
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}
      {autoClosedNotice && (
        <Alert variant="info" className="mb-4">
          Yesterday's drawer was left open — it was closed automatically at the end of its business day, uncounted.
        </Alert>
      )}
      {showReport && <DailyReport rid={rid} onClose={() => setShowReport(false)} />}

      {!current?.open ? (
        <>
        <Card title="Drawer is closed" className="mx-auto max-w-md text-center">
          <label className="mb-1 block text-sm font-medium text-gray-700">Opening float (₹)</label>
          <Input type="number" min={0} inputMode="decimal" value={openingFloat}
            onChange={(e) => setOpeningFloat(e.target.value)} placeholder="Cash in the drawer at open" />
          <p className="mt-1 text-xs text-gray-400">Carried from last close.</p>
          {canOperate ? (
            <Button className="mt-4 w-full" onClick={handleOpen} loading={busy}>Open drawer</Button>
          ) : <p className="mt-4 text-sm text-gray-500">Ask an owner/manager to open the drawer.</p>}
          {current?.lastClose && (
            <p className="mt-3 text-xs text-gray-400">
              Yesterday: sales {money(current.lastClose.totalRevenue)} · variance {money(current.lastClose.paymentSummary?.cash?.variance)}
            </p>
          )}
          {current?.lastClose?.autoClosed && (
            <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-left">
              <p className="text-xs font-medium text-amber-800">Last drawer was auto-closed at day end — nobody counted the cash, so no short cash is recorded.</p>
            </div>
          )}
        </Card>
        {/* The envelope outlives the drawer — staff deposit the cash to the bank
            the morning after a close, often before the drawer is opened again. */}
        {envelopeCard && <div className="mx-auto mt-4 max-w-md">{envelopeCard}</div>}
        </>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            {/* Date, not just a clock time. A drawer left open for days showed only
                "open since 10:42 pm", which reads as tonight — so the register's
                running total (every day since it opened) looked like it disagreed
                with a one-day sales report. The span is the whole explanation. */}
            <p className="text-sm text-gray-500">
              Drawer open since {new Date(current.openedAt).toLocaleString('en-IN', {
                day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
              })} · {current.openedByName}
              {daysOpen >= 1 && (
                <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  open {daysOpen} {daysOpen === 1 ? 'day' : 'days'} — totals cover the whole span
                </span>
              )}
            </p>
            {canOperate && <Button variant="secondary" onClick={() => setClosing(true)}>Count &amp; close</Button>}
          </div>

          {/* Fix a mistake in the opening float (entered wrong at open time) */}
          {canOperate && (
            editingFloat ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2">
                <label className="text-sm font-medium text-gray-700" htmlFor="edit-opening-float">Opening float (₹)</label>
                <div className="w-32">
                  <Input id="edit-opening-float" type="number" min={0} inputMode="decimal" value={floatDraft}
                    onChange={(e) => setFloatDraft(e.target.value)} autoFocus />
                </div>
                <Button onClick={handleSaveFloat} loading={savingFloat}>Save</Button>
                <Button variant="secondary" onClick={() => setEditingFloat(false)} disabled={savingFloat}>Cancel</Button>
                {floatErr && <span className="w-full text-xs font-semibold text-red-600">{floatErr}</span>}
              </div>
            ) : (
              <button
                onClick={startEditFloat}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:text-blue-700 hover:underline"
              >
                {/* pencil icon (inline SVG, no emoji) */}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
                </svg>
                Edit opening float ({money(current.openingFloat)})
              </button>
            )
          )}

          {/* Cash drawer · Online drawer · Quick add (a store can hide Quick add:
              settings.cashRegister.quickAdd.enabled = false — 9 Teas, 2026-10-22) */}
          <div className={`grid gap-4 ${showQuickAdd ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
            <DrawerSummary current={current} />
            <OnlineDrawer digital={current.digital} digitalOut={current.digitalOut} byMethod={current.byMethod} />
            {showQuickAdd && (
              <QuickAdd rid={rid} onAdded={refresh} pettyBalance={current?.pettyCash?.balance ?? null} drawerExpected={current?.open ? (current.cash?.expected ?? null) : null} />
            )}
          </div>

          {/* Cash kept out of the drawer at close, waiting for a bank deposit */}
          {envelopeCard}

          {/* Cash + Online = in-all total */}
          <div className="flex items-center justify-between rounded-2xl bg-gray-900 px-5 py-4">
            <div>
              <p className="text-sm font-semibold text-gray-300">Cash + Online — in all</p>
              <p className="text-xs text-gray-500">Expected in drawer {money(current.cash?.expected)} + Online {money(current.digital?.total)}</p>
            </div>
            <span className="tabular-nums text-2xl font-black text-white">{money(current.inAllTotal)}</span>
          </div>

          {/* GST collected — part of the take above, not on top of it. Shown so the
              drawer can be read against what is owed rather than kept. Hidden when
              the outlet runs without GST. */}
          {current.gstCollected > 0 && (
            <div className="flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3">
              <div>
                <p className="text-sm font-semibold text-amber-900">GST collected</p>
                <p className="text-xs text-amber-700">Included in the total above — set aside for filing, not profit.</p>
              </div>
              <span className="tabular-nums text-xl font-black text-amber-900">{money(current.gstCollected)}</span>
            </div>
          )}

          <EntriesList entries={current.entries} creditPOs={current.creditPOs} onChanged={refresh} rid={rid} canOperate={canOperate} />
        </div>
      )}

      {closing && current?.open && (
        <CloseDrawerSheet rid={rid} current={current} bankOut={!!restaurant?.flags?.dailyReportBankOut}
          onClose={() => setClosing(false)} onClosed={() => { setClosing(false); refresh(); }}
          onStale={(msg) => { setClosing(false); setError(msg); refresh(); }} />
      )}
    </div>
  );
}
