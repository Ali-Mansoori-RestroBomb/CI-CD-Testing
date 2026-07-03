import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../../config/plans.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import DailyReport from './DailyReport.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import Skeleton from '../../../components/ui/Skeleton.jsx';
import { getCurrentShift, openShift } from '../../../api/cashRegister.js';
import DrawerSummary from './DrawerSummary.jsx';
import EntriesList from './EntriesList.jsx';
import QuickAdd from './QuickAdd.jsx';
import CloseDrawerSheet from './CloseDrawerSheet.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function CashRegisterPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const rid = user?.restaurantId;
  const canOperate = ['owner', 'manager'].includes(user?.role);

  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState(null);
  const [error, setError] = useState('');
  const [openingFloat, setOpeningFloat] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false); // toggles State C (Task 11)
  const [showReport, setShowReport] = useState(false);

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

  if (restaurant && !hasPlanFeature(restaurant, 'shiftReports')) {
    return (<div><PageHeader title="Cash Register" /><Alert variant="info">Available on Growth plans and above.</Alert></div>);
  }
  if (loading) return <div className="p-6"><Skeleton className="h-40" /></div>;

  const handleOpen = () => {
    setBusy(true); setError('');
    openShift(rid, { openingFloat: openingFloat !== '' ? Number(openingFloat) : 0 })
      .then(refresh)
      .catch((e) => setError(e.response?.data?.error || 'Could not open the drawer'))
      .finally(() => setBusy(false));
  };

  return (
    <div>
      <PageHeader title="Cash Register" subtitle="Open the drawer, run the day, count & close" />
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}

      <div className="mb-4 flex justify-end">
        <Button variant="secondary" onClick={() => setShowReport(true)}>Daily report</Button>
      </div>
      {showReport && <DailyReport rid={rid} onClose={() => setShowReport(false)} />}

      {!current?.open ? (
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
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-500">Drawer open since {new Date(current.openedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} · {current.openedByName}</p>
              {canOperate && <Button variant="secondary" onClick={() => setClosing(true)}>Count &amp; close</Button>}
            </div>
            <DrawerSummary current={current} />
            <EntriesList entries={current.entries} creditPOs={current.creditPOs} onChanged={refresh} rid={rid} canOperate={canOperate} />
          </div>
          <div className="space-y-4">
            <Card title="Digital payments">
              <p className="mb-1 text-xs text-gray-400">Not in drawer</p>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between"><span>UPI</span><span className="tabular-nums">{money(current.digital.upi)}</span></div>
                <div className="flex justify-between"><span>Card</span><span className="tabular-nums">{money(current.digital.card)}</span></div>
                <div className="flex justify-between"><span>Online</span><span className="tabular-nums">{money(current.digital.online)}</span></div>
              </div>
            </Card>
            <QuickAdd rid={rid} onAdded={refresh} />
          </div>
        </div>
      )}

      {closing && current?.open && (
        <CloseDrawerSheet rid={rid} current={current} onClose={() => setClosing(false)} onClosed={() => { setClosing(false); refresh(); }} />
      )}
    </div>
  );
}
