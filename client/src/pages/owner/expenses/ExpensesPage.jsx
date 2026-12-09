import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { listExpenseCategories } from '../../../api/expenses.js';
import { listStaff } from '../../../api/staff.js';
import { getPurchases } from '../../../api/supplierCredit.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import RecordExpenseForm from './RecordExpenseForm.jsx';
import ExpenseLedger from './ExpenseLedger.jsx';
import ApprovalsPanel from './ApprovalsPanel.jsx';
import SuppliersTab from './suppliers/SuppliersTab.jsx';
import PurchasesView from './purchases/PurchasesView.jsx';

export default function ExpensesPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const isOwner = user?.role === 'owner';
  const creditOn = restaurant?.flags?.supplierCredit === true;
  const isManager = user?.role === 'manager';
  const [tab, setTab] = useState('record');
  const [categories, setCategories] = useState([]);
  const [staff, setStaff] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);
  // Lives here, not in the form: a save switches to the Ledger, which unmounts the
  // form and would take its own notice with it.
  const [savedNotice, setSavedNotice] = useState('');

  const loadCategories = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const res = await listExpenseCategories(restaurantId);
      setCategories(res.data?.categories || []);
    } catch {
      setCategories([]);
    }
  }, [restaurantId]);

  useEffect(() => { loadCategories(); }, [loadCategories]);

  const loadStaff = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const res = await listStaff(restaurantId);
      setStaff(Array.isArray(res.data) ? res.data : []);
    } catch {
      setStaff([]); // staff list is owner/manager-only; cashiers just get the "me" option
    }
  }, [restaurantId]);

  useEffect(() => { loadStaff(); }, [loadStaff]);

  const loadPurchases = useCallback((p) => getPurchases(restaurantId, p), [restaurantId]);

  const onCreated = (created) => {
    setSavedNotice(created?.approval?.status === 'pending' ? 'Saved — waiting for approval' : '');
    setRefreshKey((k) => k + 1);
    setTab('ledger');
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Expenses & Withdrawal" description="Record expenses, withdrawals and deposits, and review your money-out ledger." />

      {savedNotice && (
        <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <span>{savedNotice}</span>
          <button type="button" onClick={() => setSavedNotice('')} aria-label="Dismiss" className="rounded p-0.5 text-amber-700 hover:bg-amber-100">
            <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        </div>
      )}

      <div className="mb-4 inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
        <TabBtn active={tab === 'record'} onClick={() => setTab('record')}>Record</TabBtn>
        <TabBtn active={tab === 'ledger'} onClick={() => setTab('ledger')}>Ledger</TabBtn>
        {creditOn && <TabBtn active={tab === 'suppliers'} onClick={() => setTab('suppliers')}>Suppliers</TabBtn>}
        {creditOn && <TabBtn active={tab === 'purchases'} onClick={() => setTab('purchases')}>Purchases</TabBtn>}
        {(isOwner || (creditOn && isManager)) && <TabBtn active={tab === 'approvals'} onClick={() => setTab('approvals')}>Approvals</TabBtn>}
      </div>

      {tab === 'record' && (
        <RecordExpenseForm
          restaurantId={restaurantId}
          categories={categories}
          staff={staff}
          defaultSpentByName={user?.name || ''}
          onCreated={onCreated}
        />
      )}
      {tab === 'ledger' && (
        <ExpenseLedger restaurantId={restaurantId} refreshKey={refreshKey} canManage={['owner', 'manager'].includes(user?.role)} />
      )}
      {tab === 'suppliers' && creditOn && <SuppliersTab restaurantId={restaurantId} canVoid={['owner', 'manager'].includes(user?.role)} />}
      {tab === 'purchases' && creditOn && <PurchasesView load={loadPurchases} />}
      {tab === 'approvals' && (isOwner || (creditOn && isManager)) && (
        <ApprovalsPanel restaurantId={restaurantId} canEditThreshold={isOwner} />
      )}
    </div>
  );
}

function TabBtn({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg px-4 py-1.5 text-sm font-medium ${active ? 'bg-white text-orange-600 shadow-sm' : 'text-gray-600'}`}
    >
      {children}
    </button>
  );
}
