import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getGroupMe, listGroupBills, createGroupBillTemplate, updateGroupBillTemplate,
  archiveGroupBillTemplate, groupBillsApiFor, subscribeGroupPush,
} from '../../api/group.js';
import { navMemberFrom } from '../../layouts/GroupLayout.jsx';
import { billsPowersFor } from './groupBillsAccess.js';
import { createPushSubscriptionJson, isPushSupported } from '../../utils/ownerPush.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import BillCalendar from '../owner/bills/BillCalendar.jsx';
import OccurrenceSheet from '../owner/bills/OccurrenceSheet.jsx';
import BillTemplateForm from '../owner/bills/BillTemplateForm.jsx';
import EarlierUnpaid from '../owner/bills/EarlierUnpaid.jsx';
import { KIND_LABEL, inr } from '../owner/bills/billState.js';

const PUSH_OK_KEY = 'rb-group-push-ok';
const readPushOk = () => { try { return localStorage.getItem(PUSH_OK_KEY) === '1'; } catch { return false; } };
const writePushOk = () => { try { localStorage.setItem(PUSH_OK_KEY, '1'); } catch { /* device convenience only */ } };

const monthOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const nextMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return monthOf(new Date(y, m, 1)); };
const monthTitle = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
};
const errMsg = (e, fallback) => e?.response?.data?.error || e?.message || fallback;
const sel = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm';

/** Chain console: every branch's bills on one calendar. */
export default function GroupBills() {
  const [powers, setPowers] = useState(billsPowersFor(undefined));
  const [rid, setRid] = useState(''); // '' = all branches
  const [ahead, setAhead] = useState(false);
  const [data, setData] = useState(null);
  // The unfiltered branch list: a filtered response only names the one branch.
  const [allBranches, setAllBranches] = useState([]);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState(null); // null | { rid?, initial? }
  const [picking, setPicking] = useState(false);
  const [pushOk, setPushOk] = useState(readPushOk);
  const [pushErr, setPushErr] = useState('');

  useEffect(() => {
    let live = true;
    getGroupMe().then((me) => { if (live) setPowers(billsPowersFor(navMemberFrom(me))); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const branches = allBranches;
  // Each branch has its own today (timezone); the month is anchored on the first
  // branch's, never the browser's, once the server has answered.
  const anchorToday = (rid && branches.find((b) => b.restaurantId === rid)?.todayYmd) || branches[0]?.todayYmd || null;
  const thisMonth = anchorToday ? anchorToday.slice(0, 7) : monthOf(new Date());
  const month = ahead ? nextMonth(thisMonth) : thisMonth;
  const todayByRid = useMemo(() => Object.fromEntries(branches.map((b) => [b.restaurantId, b.todayYmd])), [branches]);
  const accessByRid = useMemo(() => Object.fromEntries(branches.map((b) => [b.restaurantId, b.access])), [branches]);

  const load = useCallback(async () => {
    try {
      const params = { from: month, to: month };
      if (rid) params.rid = rid;
      const res = await listGroupBills(params);
      setData(res);
      if (!rid) setAllBranches(res?.branches || []);
      setError('');
    } catch (e) {
      setError(errMsg(e, 'Could not load bills.'));
    }
  }, [month, rid]);

  useEffect(() => { load(); }, [load]);

  const saveTemplate = async (body) => {
    if (form?.initial) await updateGroupBillTemplate(form.rid, form.initial._id, body);
    else await createGroupBillTemplate(form.rid, body);
    setForm(null);
    load();
  };
  const archive = async (b) => {
    if (!window.confirm(`Archive "${b.name}" at ${b.branchName}? Past payments stay on record.`)) return;
    try { await archiveGroupBillTemplate(String(b.restaurantId), b._id); load(); } catch (e) { setError(errMsg(e, 'Could not archive.')); }
  };
  const addBill = () => {
    if (rid) setForm({ rid });
    else setPicking(true);
  };

  const turnOnPush = async () => {
    setPushErr('');
    try {
      const created = await createPushSubscriptionJson();
      if (!created.ok) { setPushErr(created.error || 'Could not turn on phone alerts.'); return; }
      await subscribeGroupPush(created.subscription);
      writePushOk();
      setPushOk(true);
    } catch (e) {
      setPushErr(errMsg(e, 'Could not turn on phone alerts.'));
    }
  };

  const occurrences = data?.occurrences || [];
  const bills = data?.bills || [];
  const writable = branches.filter((b) => b.access === 'full');
  const selRid = selected ? String(selected.restaurantId) : null;
  const selFull = selected ? accessByRid[selRid] === 'full' : false;

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="Bills"
        description="Every branch's rent, electricity and other recurring bills. Marking one paid records the expense at that branch."
        actions={(
          <div className="flex flex-wrap gap-2">
            {isPushSupported() && !pushOk && <Button variant="secondary" onClick={turnOnPush}>Turn on phone alerts</Button>}
            {powers.manage && writable.length > 0 && <Button onClick={addBill}>Add bill</Button>}
          </div>
        )}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {pushErr && <div className="mb-4"><Alert>{pushErr}</Alert></div>}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="text-sm text-gray-700">
          <span className="sr-only">Branch</span>
          <select className={sel} aria-label="Branch" value={rid} onChange={(e) => { setRid(e.target.value); }}>
            <option value="">All branches</option>
            {branches.map((b) => <option key={b.restaurantId} value={b.restaurantId}>{b.name}</option>)}
          </select>
        </label>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" disabled={!ahead} onClick={() => setAhead(false)} aria-label="Previous month">
            <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M12.7 5.3a1 1 0 010 1.4L9.4 10l3.3 3.3a1 1 0 11-1.4 1.4l-4-4a1 1 0 010-1.4l4-4a1 1 0 011.4 0z" /></svg>
          </Button>
          <h2 className="min-w-[10rem] text-center text-base font-semibold text-gray-900">{monthTitle(month)}</h2>
          <Button size="sm" variant="secondary" disabled={ahead} onClick={() => setAhead(true)} aria-label="Next month">
            <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M7.3 14.7a1 1 0 010-1.4L10.6 10 7.3 6.7a1 1 0 011.4-1.4l4 4a1 1 0 010 1.4l-4 4a1 1 0 01-1.4 0z" /></svg>
          </Button>
        </div>
      </div>

      {data && (
        <EarlierUnpaid rows={data.earlierOpen || []} todayFor={(o) => todayByRid[String(o.restaurantId)]} onSelect={setSelected} />
      )}

      {!data && !error ? <SkeletonCard /> : data && (
        <BillCalendar month={month} occurrences={occurrences} todayYmd={rid ? todayByRid[rid] : anchorToday} onSelect={setSelected} />
      )}

      {powers.manage && bills.length > 0 && (
        <Card title="Your bills" className="mt-6">
          <ul className="divide-y divide-gray-100">
            {bills.map((b) => (
              <li key={b._id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-900">{b.name}</p>
                  <p className="text-xs text-gray-500">{b.branchName} · {KIND_LABEL[b.kind] || b.kind} · {b.cycle} · day {b.dueDay}{b.usualAmount ? ` · ${inr(b.usualAmount)}` : ''}</p>
                </div>
                {accessByRid[String(b.restaurantId)] === 'full' && (
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setForm({ rid: String(b.restaurantId), initial: b })}>Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => archive(b)}>Archive</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {selected && (
        <OccurrenceSheet
          occurrence={selected}
          mode="chain"
          api={groupBillsApiFor(selRid)}
          canPay={powers.pay && selFull}
          canManage={powers.manage && selFull}
          todayYmd={todayByRid[selRid]}
          onDone={(r) => { setSelected(null); if (!r?.closeOnly) load(); }}
        />
      )}

      {picking && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label="Choose branch">
          <div className="w-full space-y-3 rounded-t-2xl bg-white p-5 shadow-xl sm:max-w-sm sm:rounded-2xl">
            <h2 className="text-lg font-semibold text-gray-900">Which branch is this bill for?</h2>
            <select className={`${sel} w-full`} aria-label="Bill branch" defaultValue="" onChange={(e) => { if (e.target.value) { setForm({ rid: e.target.value }); setPicking(false); } }}>
              <option value="" disabled>Choose a branch</option>
              {writable.map((b) => <option key={b.restaurantId} value={b.restaurantId}>{b.name}</option>)}
            </select>
            <div className="flex justify-end"><Button variant="ghost" onClick={() => setPicking(false)}>Cancel</Button></div>
          </div>
        </div>
      )}
      {form && <BillTemplateForm initial={form.initial} todayYmd={todayByRid[form.rid]} onSave={saveTemplate} onCancel={() => setForm(null)} />}
    </div>
  );
}
