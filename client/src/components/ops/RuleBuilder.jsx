import { useCallback, useEffect, useState } from 'react';
import { listOpsRules, createOpsRule, updateOpsRule } from '../../api/opsIncentives.js';
import { listOpsProcesses, listOpsTaskTemplates } from '../../api/ops.js';

/**
 * Incentive / penalty RULES: a list of one-line sentences and the builder that
 * writes them. Shared by the chain console (`scope = {}` + `branches`) and an
 * outlet's Ops page (`scope = { restaurantId }`).
 *
 * The server owns validation and `activeFrom`; this form only stops a save it
 * knows will be refused and shows the server's message if one comes back.
 * PATCH replaces `condition` and `items` whole, so an edit always sends both.
 *
 * No `dark:` variants: the client Tailwind config has no `darkMode` key.
 */

const MAX_DAYS = 60;
const STAFF_ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom'];
/** The keys every outlet's categories start with; renaming keeps the key. */
const DEFAULT_CATEGORY_KEYS = ['opening', 'during', 'closing'];

const CONDITIONS = [
  { kind: 'missed_streak', label: 'Not done N days in a row' },
  { kind: 'late_streak', label: 'Done late N days in a row' },
  { kind: 'done_streak', label: 'Done N days in a row' },
  { kind: 'missed_count', label: 'Not done N times within D days' },
  { kind: 'rate_below', label: 'Completion rate below X% over D days' },
  { kind: 'rate_at_least', label: 'Completion rate at least X% over D days' },
];

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const plural = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;

/** "Not done 3 days in a row → ₹50 penalty · goes to manager and COO". Pure; the list and the tests share it. */
export function ruleSummary(rule) {
  const c = rule?.condition || {};
  let when;
  switch (c.kind) {
    case 'missed_streak': when = `Not done ${plural(c.n, 'day', 'days')} in a row`; break;
    case 'late_streak': when = `Done late ${plural(c.n, 'day', 'days')} in a row`; break;
    case 'done_streak': when = `Done ${plural(c.n, 'day', 'days')} in a row`; break;
    case 'missed_count': when = `Not done ${plural(c.n, 'time', 'times')} in ${plural(c.days, 'day', 'days')}`; break;
    case 'rate_below': when = `Completion below ${c.rate}% over ${plural(c.days, 'day', 'days')}`; break;
    case 'rate_at_least': when = `Completion at least ${c.rate}% over ${plural(c.days, 'day', 'days')}`; break;
    default: when = 'Rule';
  }
  const it = rule?.items || {};
  if (it.kind === 'checklist_line') when += ' on one checklist line';
  else if (it.kind === 'task_standard') when += ' on one repeating task';
  else if (it.kind === 'category') when += ` on category "${it.category}"`;
  const what = `${inr(rule?.amount)} ${rule?.effect === 'incentive' ? 'incentive' : 'penalty'}`;
  const how = rule?.mode === 'auto' ? 'applied automatically' : 'goes to manager and COO';
  const roles = (rule?.roles || []).length ? ` · ${rule.roles.join(', ')} only` : '';
  return `${when} → ${what} · ${how}${roles}`;
}

const inputClass = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';

const idOf = (v) => (v == null ? '' : String(v));

function blankForm() {
  return {
    name: '', kind: 'missed_streak', n: '', days: '', rate: '', effect: 'penalty', amount: '', mode: 'escalate',
    itemKind: 'any', processId: '', lineKey: '', templateId: '', category: '', roles: [], branchMode: 'all', branchIds: [],
  };
}

function formFromRule(rule) {
  const c = rule.condition || {};
  const it = rule.items || { kind: 'any' };
  const ids = (rule.restaurantIds || []).map(idOf);
  return {
    name: rule.name || '', kind: c.kind || 'missed_streak',
    n: c.n ? String(c.n) : '', days: c.days ? String(c.days) : '', rate: c.rate || c.rate === 0 ? String(c.rate) : '',
    effect: rule.effect || 'penalty', amount: rule.amount != null ? String(rule.amount) : '', mode: rule.mode || 'escalate',
    itemKind: it.kind || 'any', processId: idOf(it.processId), lineKey: it.lineKey || '', templateId: idOf(it.templateId), category: it.category || '',
    roles: rule.roles || [], branchMode: ids.length ? 'chosen' : 'all', branchIds: ids,
  };
}

const isWhole = (s) => /^\d+$/.test(String(s).trim());

/** Build the request body from the form, or `{ error }`. Mirrors the server's validateRuleBody. */
function buildBody(f, { chain }) {
  const condition = { kind: f.kind };
  if (['missed_streak', 'late_streak', 'done_streak', 'missed_count'].includes(f.kind)) {
    if (!isWhole(f.n) || Number(f.n) < 1) return { error: 'The count must be a whole number, 1 or more.' };
    condition.n = Number(f.n);
  }
  if (f.kind === 'missed_count' || f.kind.startsWith('rate_')) {
    if (!isWhole(f.days) || Number(f.days) < 1 || Number(f.days) > MAX_DAYS) return { error: `Days must be a whole number from 1 to ${MAX_DAYS}.` };
    condition.days = Number(f.days);
  }
  if (f.kind.startsWith('rate_')) {
    const r = String(f.rate).trim();
    if (r === '' || !Number.isFinite(Number(r)) || Number(r) < 0 || Number(r) > 100) return { error: 'The percent must be a number from 0 to 100.' };
    condition.rate = Number(r);
  }
  const amount = String(f.amount).trim() === '' ? NaN : Number(f.amount);
  if (!Number.isFinite(amount) || !(amount > 0)) return { error: 'Amount must be greater than 0.' };

  let items = { kind: 'any' };
  if (f.itemKind === 'checklist_line') {
    if (!f.processId || !f.lineKey) return { error: 'Pick the checklist and the line.' };
    items = { kind: 'checklist_line', processId: f.processId, lineKey: f.lineKey };
  } else if (f.itemKind === 'task_standard') {
    if (!f.templateId) return { error: 'Pick the task standard.' };
    items = { kind: 'task_standard', templateId: f.templateId };
  } else if (f.itemKind === 'category') {
    if (!f.category.trim()) return { error: 'Name the category.' };
    items = { kind: 'category', category: f.category.trim() };
  }

  const rule = { effect: f.effect, amount, mode: f.mode, condition, items };
  const name = f.name.trim() || ruleSummary({ ...rule, roles: f.roles }).slice(0, 120);
  const body = { name, ...rule, roles: f.roles };
  if (chain) {
    if (f.branchMode === 'chosen' && f.branchIds.length === 0) return { error: 'Choose at least one branch, or pick all branches.' };
    body.restaurantIds = f.branchMode === 'chosen' ? f.branchIds : [];
  }
  return { body };
}

function Field({ id, label, children, hint }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

function RuleForm({ initial, scope, branches, onSaved, onCancel, editingId }) {
  const chain = !scope?.restaurantId;
  const [f, setF] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [processes, setProcesses] = useState([]);
  const [templates, setTemplates] = useState([]);
  const set = (patch) => setF((p) => ({ ...p, ...patch }));

  useEffect(() => {
    if (chain) return undefined;
    let alive = true;
    listOpsProcesses(scope.restaurantId).then((d) => alive && setProcesses(d?.processes || [])).catch(() => {});
    listOpsTaskTemplates(scope.restaurantId).then((d) => alive && setTemplates(d?.templates || [])).catch(() => {});
    return () => { alive = false; };
  }, [chain, scope?.restaurantId]);

  const writable = (branches || []).filter((b) => b.access !== 'view');
  const lines = processes.find((p) => idOf(p._id) === f.processId)?.tasks || [];
  const categories = [...new Map(processes.flatMap((p) => p.categories || []).map((c) => [c.key, c])).values()];
  const streakLike = ['missed_streak', 'late_streak', 'done_streak', 'missed_count'].includes(f.kind);
  const windowed = f.kind === 'missed_count' || f.kind.startsWith('rate_');

  const submit = async (e) => {
    e.preventDefault();
    const { body, error: problem } = buildBody(f, { chain });
    if (problem) { setError(problem); return; }
    setError('');
    setBusy(true);
    try {
      if (editingId) await updateOpsRule(scope, editingId, body);
      else await createOpsRule(scope, body);
      onSaved();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save the rule.');
    } finally {
      setBusy(false);
    }
  };

  const toggleIn = (key, value) => set({ [key]: f[key].includes(value) ? f[key].filter((x) => x !== value) : [...f[key], value] });

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-gray-200 bg-white p-4" noValidate>
      <Field id="rb-name" label="Rule name" hint="Optional. Left blank, the rule is named after what it says.">
        <input id="rb-name" className={inputClass} value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="rb-when" label="When">
          <select id="rb-when" className={inputClass} value={f.kind} onChange={(e) => set({ kind: e.target.value })}>
            {CONDITIONS.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
          </select>
        </Field>
        {streakLike && (
          <Field id="rb-n" label={f.kind === 'missed_count' ? 'Times' : 'Days in a row'}>
            <input id="rb-n" type="number" inputMode="numeric" min="1" step="1" className={inputClass} value={f.n} onChange={(e) => set({ n: e.target.value })} />
          </Field>
        )}
        {f.kind.startsWith('rate_') && (
          <Field id="rb-rate" label="Percent">
            <input id="rb-rate" type="number" inputMode="decimal" min="0" max="100" className={inputClass} value={f.rate} onChange={(e) => set({ rate: e.target.value })} />
          </Field>
        )}
        {windowed && (
          <Field id="rb-days" label={f.kind === 'missed_count' ? 'Within how many days' : 'Over how many days'} hint={`1 to ${MAX_DAYS}`}>
            <input id="rb-days" type="number" inputMode="numeric" min="1" max={MAX_DAYS} step="1" className={inputClass} value={f.days} onChange={(e) => set({ days: e.target.value })} />
          </Field>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="rb-effect" label="Effect">
          <select id="rb-effect" className={inputClass} value={f.effect} onChange={(e) => set({ effect: e.target.value })}>
            <option value="penalty">Penalty</option>
            <option value="incentive">Incentive</option>
          </select>
        </Field>
        <Field id="rb-amount" label="Amount (₹)">
          <input id="rb-amount" type="number" inputMode="decimal" min="0" step="any" className={inputClass} value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
        </Field>
        <Field id="rb-mode" label="What happens">
          <select id="rb-mode" className={inputClass} value={f.mode} onChange={(e) => set({ mode: e.target.value })}>
            <option value="escalate">Send to manager and COO to decide</option>
            <option value="auto">Apply automatically</option>
          </select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="rb-items" label="Applies to">
          <select id="rb-items" className={inputClass} value={f.itemKind} onChange={(e) => set({ itemKind: e.target.value })}>
            <option value="any">Everything</option>
            {!chain && <option value="checklist_line">One checklist line</option>}
            {!chain && <option value="task_standard">One repeating task</option>}
            <option value="category">A category</option>
          </select>
        </Field>
        {f.itemKind === 'checklist_line' && (
          <>
            <Field id="rb-process" label="Checklist">
              <select id="rb-process" className={inputClass} value={f.processId} onChange={(e) => set({ processId: e.target.value, lineKey: '' })}>
                <option value="">Choose a checklist</option>
                {processes.map((p) => <option key={idOf(p._id)} value={idOf(p._id)}>{p.name}</option>)}
              </select>
            </Field>
            <Field id="rb-line" label="Line">
              <select id="rb-line" className={inputClass} value={f.lineKey} onChange={(e) => set({ lineKey: e.target.value })}>
                <option value="">Choose a line</option>
                {lines.map((t) => <option key={idOf(t._id)} value={idOf(t._id)}>{t.label}</option>)}
              </select>
            </Field>
          </>
        )}
        {f.itemKind === 'task_standard' && (
          <Field id="rb-template" label="Repeating task">
            <select id="rb-template" className={inputClass} value={f.templateId} onChange={(e) => set({ templateId: e.target.value })}>
              <option value="">Choose a repeating task</option>
              {templates.map((t) => <option key={idOf(t._id)} value={idOf(t._id)}>{t.title || t.name}</option>)}
            </select>
          </Field>
        )}
        {f.itemKind === 'category' && (
          <Field id="rb-category" label="Category">
            {!chain && categories.length > 0 ? (
              <select id="rb-category" className={inputClass} value={f.category} onChange={(e) => set({ category: e.target.value })}>
                <option value="">Choose a category</option>
                {categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            ) : (
              <>
                <input id="rb-category" list="rb-category-keys" className={inputClass} value={f.category} onChange={(e) => set({ category: e.target.value })} />
                {/* Outcomes carry the category KEY. A chain has no one outlet's
                    processes to list, so suggest the default keys every outlet
                    starts with (opsCategory.service.js DEFAULT_CATEGORIES). */}
                <datalist id="rb-category-keys">
                  {DEFAULT_CATEGORY_KEYS.map((k) => <option key={k} value={k} />)}
                </datalist>
              </>
            )}
          </Field>
        )}
      </div>

      <fieldset>
        <legend className="text-sm font-medium text-gray-700">Staff roles</legend>
        <p className="text-xs text-gray-500">None ticked means everyone.</p>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {STAFF_ROLES.map((r) => (
            <label key={r} className="inline-flex items-center gap-1.5 text-sm text-gray-700">
              <input type="checkbox" checked={f.roles.includes(r)} onChange={() => toggleIn('roles', r)} />
              {cap(r)}
            </label>
          ))}
        </div>
      </fieldset>

      {chain && (
        <fieldset>
          <legend className="text-sm font-medium text-gray-700">Branches</legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            <label className="inline-flex items-center gap-1.5 text-sm text-gray-700">
              <input type="radio" name="rb-branch-mode" checked={f.branchMode === 'all'} onChange={() => set({ branchMode: 'all' })} />
              All branches
            </label>
            <label className="inline-flex items-center gap-1.5 text-sm text-gray-700">
              <input type="radio" name="rb-branch-mode" checked={f.branchMode === 'chosen'} onChange={() => set({ branchMode: 'chosen' })} />
              Chosen branches
            </label>
          </div>
          {f.branchMode === 'chosen' && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {writable.map((b) => (
                <label key={b.restaurantId} className="inline-flex items-center gap-1.5 text-sm text-gray-700">
                  <input type="checkbox" checked={f.branchIds.includes(b.restaurantId)} onChange={() => toggleIn('branchIds', b.restaurantId)} />
                  {b.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      )}

      {error && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
          {busy ? 'Saving…' : 'Save rule'}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-semibold text-gray-600 hover:bg-gray-200">Cancel</button>
      </div>
      <p className="text-xs text-gray-500">Applies from tomorrow's judging. Past days are not re-judged.</p>
    </form>
  );
}

export default function RuleBuilder({ scope = {}, canWrite = false, branches = [] }) {
  const [rules, setRules] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState(null); // null | { initial, editingId }
  const [rowError, setRowError] = useState('');
  const rid = scope?.restaurantId;

  const load = useCallback(() => {
    listOpsRules(rid ? { restaurantId: rid } : {})
      .then((d) => { setRules(d?.rules || []); setLoadError(''); })
      .catch((err) => { setRules([]); setLoadError(err?.response?.data?.error || 'Could not load the rules.'); });
  }, [rid]);

  useEffect(() => { load(); }, [load]);

  const toggle = async (rule) => {
    setRowError('');
    try {
      await updateOpsRule(scope, rule._id, { isActive: !rule.isActive });
      load();
    } catch (err) {
      setRowError(err?.response?.data?.error || 'Could not change the rule.');
    }
  };

  const branchLabel = (rule) => {
    const ids = (rule.restaurantIds || []).map(idOf);
    if (!ids.length) return 'All branches';
    return ids.map((id) => branches.find((b) => b.restaurantId === id)?.name || 'A branch').join(', ');
  };

  return (
    <div className="space-y-4">
      {canWrite && !form && (
        <button type="button" onClick={() => setForm({ initial: blankForm(), editingId: null })}
          className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">
          New rule
        </button>
      )}
      {!canWrite && <p className="text-sm text-gray-500">You can see these rules but not change them.</p>}

      {form && (
        <RuleForm
          key={form.editingId || 'new'}
          initial={form.initial}
          editingId={form.editingId}
          scope={rid ? { restaurantId: rid } : {}}
          branches={branches}
          onCancel={() => setForm(null)}
          onSaved={() => { setForm(null); load(); }}
        />
      )}

      {loadError && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{loadError}</p>}
      {rowError && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{rowError}</p>}

      {rules && rules.length === 0 && !loadError && (
        <p className="rounded-xl border border-dashed border-gray-300 px-4 py-8 text-center text-sm text-gray-500">No rules yet.</p>
      )}

      <ul className="space-y-2">
        {(rules || []).map((rule) => (
          <li key={rule._id} className={`rounded-xl border border-gray-200 bg-white p-4 ${rule.isActive === false ? 'opacity-60' : ''}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">
                  {rule.name}
                  {rule.isActive === false && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">Off</span>}
                </p>
                <p className="mt-0.5 text-sm text-gray-700">{ruleSummary(rule)}</p>
                {!rid && <p className="mt-0.5 text-xs text-gray-500">{branchLabel(rule)}</p>}
              </div>
              {canWrite && (
                <div className="flex shrink-0 gap-2">
                  <button type="button" aria-label={`Edit ${rule.name}`}
                    onClick={() => setForm({ initial: formFromRule(rule), editingId: rule._id })}
                    className="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-200">Edit</button>
                  <button type="button" aria-label={`${rule.isActive === false ? 'Switch on' : 'Switch off'} ${rule.name}`}
                    onClick={() => toggle(rule)}
                    className="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-200">
                    {rule.isActive === false ? 'Switch on' : 'Switch off'}
                  </button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
