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
import OnlineDrawer from './OnlineDrawer.jsx';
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
      <PageHeader
        title="Cash Register"
        description="Open the drawer, run the day, count & close"
        actions={<Button variant="secondary" onClick={() => setShowReport(true)}>Daily report</Button>}
      />
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}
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
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-500">Drawer open since {new Date(current.openedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} · {current.openedByName}</p>
            {canOperate && <Button variant="secondary" onClick={() => setClosing(true)}>Count &amp; close</Button>}
          </div>

          {/* Cash drawer · Online drawer · Quick add */}
          <div className="grid gap-4 lg:grid-cols-3">
            <DrawerSummary current={current} />
            <OnlineDrawer digital={current.digital} />
            <QuickAdd rid={rid} onAdded={refresh} />
          </div>

          {/* Cash + Online = in-all total */}
          <div className="flex items-center justify-between rounded-2xl bg-gray-900 px-5 py-4">
            <div>
              <p className="text-sm font-semibold text-gray-300">Cash + Online — in all</p>
              <p className="text-xs text-gray-500">Expected in drawer {money(current.cash?.expected)} + Online {money(current.digital?.total)}</p>
            </div>
            <span className="tabular-nums text-2xl font-black text-white">{money(current.inAllTotal)}</span>
          </div>

          <EntriesList entries={current.entries} creditPOs={current.creditPOs} onChanged={refresh} rid={rid} canOperate={canOperate} />
        </div>
      )}

      {closing && current?.open && (
        <CloseDrawerSheet rid={rid} current={current} onClose={() => setClosing(false)} onClosed={() => { setClosing(false); refresh(); }} />
      )}
    </div>
  );
}
