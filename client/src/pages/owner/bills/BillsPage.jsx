import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../store/authStore.js';
import { listBills, createBillTemplate, updateBillTemplate, archiveBillTemplate, billsApiFor } from '../../../api/bills.js';
import { listExpenseCategories } from '../../../api/expenses.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Button from '../../../components/ui/Button.jsx';
import Card from '../../../components/ui/Card.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { SkeletonCard } from '../../../components/ui/Skeleton.jsx';
import BillCalendar from './BillCalendar.jsx';
import OccurrenceSheet from './OccurrenceSheet.jsx';
import BillTemplateForm from './BillTemplateForm.jsx';
import EarlierUnpaid from './EarlierUnpaid.jsx';
import { KIND_LABEL, inr } from './billState.js';

const monthOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const nextMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return monthOf(new Date(y, m, 1)); };
const monthTitle = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
};

export default function BillsPage() {
  const user = useAuthStore((s) => s.user);
  const rid = user?.restaurantId;
  const role = user?.role;
  const owner = role === 'owner';

  // The outlet's "today" comes from the server (its timezone, not this device's);
  // the browser month is only the first guess before the first response.
  const [serverToday, setServerToday] = useState(null);
  const thisMonth = serverToday ? serverToday.slice(0, 7) : monthOf(new Date());
  const [ahead, setAhead] = useState(false);
  const month = ahead ? nextMonth(thisMonth) : thisMonth;
  // A reminder links to /bills?period=YYYY-MM. Honoured only for this month or
  // next (the two the switcher can show); anything else is ignored.
  const [params] = useSearchParams();
  const periodParam = params.get('period');
  useEffect(() => {
    if (periodParam === nextMonth(thisMonth)) setAhead(true);
    else if (periodParam === thisMonth) setAhead(false);
  }, [periodParam, thisMonth]);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState(null); // null | { initial? }
  const [categories, setCategories] = useState([]);

  const load = useCallback(async () => {
    if (!rid) return;
    try {
      const res = await listBills(rid, { from: month, to: month });
      setData(res);
      if (res?.todayYmd) setServerToday(res.todayYmd);
      setError('');
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not load bills.');
    }
  }, [rid, month]);

  useEffect(() => { setData(null); load(); }, [load]);

  useEffect(() => {
    if (!rid || !owner) return;
    listExpenseCategories(rid)
      .then((r) => { const d = r?.data; setCategories(Array.isArray(d) ? d : d?.categories || []); })
      .catch(() => {});
  }, [rid, owner]);

  const saveTemplate = async (body) => {
    if (form?.initial) await updateBillTemplate(rid, form.initial._id, body);
    else await createBillTemplate(rid, body);
    setForm(null);
    load();
  };
  const archive = async (b) => {
    if (!window.confirm(`Archive "${b.name}"? Past payments stay on record.`)) return;
    try { await archiveBillTemplate(rid, b._id); load(); } catch (e) { setError(e?.response?.data?.error || 'Could not archive.'); }
  };

  const occurrences = data?.occurrences || [];
  const bills = data?.bills || [];

  return (
    <div>
      <PageHeader
        title="Bills"
        description="Rent, electricity and other recurring bills. Marking one paid records the expense."
        actions={owner ? <Button onClick={() => setForm({})}>Add bill</Button> : null}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-4 flex items-center gap-2">
        <Button size="sm" variant="secondary" disabled={!ahead} onClick={() => setAhead(false)} aria-label="Previous month">
          <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M12.7 5.3a1 1 0 010 1.4L9.4 10l3.3 3.3a1 1 0 11-1.4 1.4l-4-4a1 1 0 010-1.4l4-4a1 1 0 011.4 0z" /></svg>
        </Button>
        <h2 className="min-w-[10rem] text-center text-base font-semibold text-gray-900">{monthTitle(month)}</h2>
        <Button size="sm" variant="secondary" disabled={ahead} onClick={() => setAhead(true)} aria-label="Next month">
          <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M7.3 14.7a1 1 0 010-1.4L10.6 10 7.3 6.7a1 1 0 011.4-1.4l4 4a1 1 0 010 1.4l-4 4a1 1 0 01-1.4 0z" /></svg>
        </Button>
      </div>

      {data && <EarlierUnpaid rows={data.earlierOpen || []} todayFor={() => data.todayYmd} onSelect={setSelected} />}

      {!data && !error ? <SkeletonCard /> : data && (
        <BillCalendar month={month} occurrences={occurrences} todayYmd={data.todayYmd} onSelect={setSelected} />
      )}

      {owner && bills.length > 0 && (
        <Card title="Your bills" className="mt-6">
          <ul className="divide-y divide-gray-100">
            {bills.map((b) => (
              <li key={b._id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-900">{b.name}</p>
                  <p className="text-xs text-gray-500">{KIND_LABEL[b.kind] || b.kind} · {b.cycle} · day {b.dueDay}{b.usualAmount ? ` · ${inr(b.usualAmount)}` : ''}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setForm({ initial: b })}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => archive(b)}>Archive</Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {selected && (
        <OccurrenceSheet
          occurrence={selected}
          role={role}
          api={billsApiFor(rid)}
          todayYmd={data?.todayYmd}
          onDone={(r) => { setSelected(null); if (!r?.closeOnly) load(); }}
        />
      )}
      {form && <BillTemplateForm initial={form.initial} categories={categories} todayYmd={data?.todayYmd} onSave={saveTemplate} onCancel={() => setForm(null)} />}
    </div>
  );
}
