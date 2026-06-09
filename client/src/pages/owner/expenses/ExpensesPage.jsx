import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { listExpenseCategories } from '../../../api/expenses.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import RecordExpenseForm from './RecordExpenseForm.jsx';
import ExpenseLedger from './ExpenseLedger.jsx';

export default function ExpensesPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [tab, setTab] = useState('record');
  const [categories, setCategories] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);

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

  const onCreated = () => {
    setRefreshKey((k) => k + 1);
    setTab('ledger');
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Expenses & Withdrawal" description="Record expenses, withdrawals and deposits, and review your money-out ledger." />

      <div className="mb-4 inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
        <TabBtn active={tab === 'record'} onClick={() => setTab('record')}>Record</TabBtn>
        <TabBtn active={tab === 'ledger'} onClick={() => setTab('ledger')}>Ledger</TabBtn>
      </div>

      {tab === 'record' ? (
        <RecordExpenseForm
          restaurantId={restaurantId}
          categories={categories}
          defaultSpentByName={user?.name || ''}
          onCreated={onCreated}
        />
      ) : (
        <ExpenseLedger restaurantId={restaurantId} refreshKey={refreshKey} canManage={['owner', 'manager'].includes(user?.role)} />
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
