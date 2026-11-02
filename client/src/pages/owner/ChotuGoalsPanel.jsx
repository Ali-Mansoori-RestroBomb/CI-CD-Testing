import { useCallback, useEffect, useState } from 'react';
import api from '../../api/axiosInstance.js';

const TYPES = [
  { value: 'revenue', label: 'Revenue' },
  { value: 'weak_period', label: 'Weak period' },
  { value: 'regulars', label: 'Regular customers' },
  { value: 'custom', label: 'Custom' },
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** What the nightly job actually measures for each type. */
const progressText = (goal) => {
  const value = goal.progress?.value ?? 0;
  if (goal.type === 'revenue') return `${value} ${goal.unit || ''}`.trim();
  if (goal.type === 'weak_period') return `${value} ${value === 1 ? 'week' : 'weeks'} beat the target`;
  if (goal.type === 'regulars') return `${value} regulars came back`;
  return 'Not tracked automatically';
};

const today = () => new Date().toLocaleDateString('en-CA');

const emptyForm = () => ({
  type: 'revenue',
  title: '',
  target: '',
  unit: 'INR',
  startDay: today(),
  endDay: today(),
  params: {},
});

export default function ChotuGoalsPanel({ restaurantId }) {
  const [goals, setGoals] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const endpoint = `/restaurants/${restaurantId}/chotu/goals`;

  const loadGoals = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await api.get(endpoint);
      setGoals(response.data.goals || []);
    } catch (err) {
      setError(
        err.response?.status === 404
          ? 'Goals are unavailable for this outlet or plan.'
          : err.response?.data?.error || 'Could not load goals.'
      );
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    loadGoals();
  }, [loadGoals]);

  const change = (event) => {
    const { name, value } = event.target;
    setForm((current) => ({
      ...current,
      [name]: name === 'target' && value !== '' ? Number(value) : value,
    }));
  };

  const reset = () => {
    setForm(emptyForm());
    setEditingId(null);
    setError('');
    setNotice('');
  };

  const edit = (goal) => {
    setEditingId(goal.id);
    setForm({
      type: goal.type,
      title: goal.title,
      target: goal.target ?? '',
      unit: goal.unit ?? '',
      startDay: goal.startDay,
      endDay: goal.endDay,
      params: goal.params || {},
    });
    setError('');
    setNotice('');
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');

    try {
      const payload = {
        ...form,
        target: form.target === '' ? null : Number(form.target),
      };

      if (editingId) {
        await api.patch(`${endpoint}/${editingId}`, payload);
        setNotice('Goal updated.');
      } else {
        await api.post(endpoint, payload);
        setNotice('Goal created.');
      }

      reset();
      await loadGoals();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save goal.');
    } finally {
      setSaving(false);
    }
  };

  const archive = async (id) => {
    if (!window.confirm('Archive this goal?')) return;
    setError('');
    setNotice('');
    try {
      await api.post(`${endpoint}/${id}/archive`);
      if (editingId === id) reset();
      setNotice('Goal archived.');
      await loadGoals();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not archive goal.');
    }
  };

  if (loading) return <p className="p-4 text-gray-500">Loading goals...</p>;

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <header>
        <h2 className="text-xl font-bold text-gray-900">Your goals</h2>
        <p className="mt-1 text-sm text-gray-500">
          Chotu ki notebook: up to three active goals
        </p>
      </header>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">
          {notice}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {goals.map((goal) => (
          <article key={goal.id} className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
                  {TYPES.find((type) => type.value === goal.type)?.label || goal.type}
                </p>
                <h3 className="mt-1 font-semibold text-gray-900">{goal.title}</h3>
              </div>
              <span className="rounded-full bg-gray-100 px-2 py-1 text-xs">
                {goal.status}
              </span>
            </div>
            <p className="mt-3 text-sm text-gray-600">
              Target: {goal.target ?? 'Not set'} {goal.unit || ''}
            </p>
            <p className="mt-1 text-sm text-gray-600">
              Progress: {progressText(goal)}
            </p>
            {goal.type === 'revenue' && (
              <p className="mt-1 text-sm text-gray-600">
                {/* progress.pace is the amount still needed per remaining day, not a percentage. */}
                Needed per day: {goal.progress?.pace == null
                  ? 'Not calculated yet'
                  : `${Math.ceil(goal.progress.pace)} ${goal.unit || ''}`.trim()}
              </p>
            )}
            <p className="mt-1 text-xs text-gray-400">
              {goal.startDay} to {goal.endDay}
            </p>
            <div className="mt-4 flex gap-3">
              {/* The server edits active goals only; a done or archived one would answer 404. */}
              {goal.status === 'active' && (
                <>
                  <button type="button" onClick={() => edit(goal)}
                    className="text-sm font-medium text-indigo-600 hover:underline">
                    Edit
                  </button>
                  <button type="button" onClick={() => archive(goal.id)}
                    className="text-sm font-medium text-red-600 hover:underline">
                    Archive
                  </button>
                </>
              )}
            </div>
          </article>
        ))}
      </div>

      {goals.filter((goal) => goal.status === 'active').length >= 3 && !editingId ? (
        <p className="text-sm text-gray-600">
          You have three active goals. Archive one before creating another.
        </p>
      ) : (
        <form onSubmit={save} className="space-y-4 rounded-xl border border-gray-200 bg-white p-5">
          <h3 className="font-semibold text-gray-900">
            {editingId ? 'Edit goal' : 'Create a goal'}
          </h3>

          <label className="block text-sm font-medium text-gray-700">
            Goal type
            <select name="type" value={form.type} onChange={change}
              className="mt-1 block w-full rounded-lg border border-gray-300 p-2.5">
              {TYPES.map((type) => (
                <option key={type.value} value={type.value}>{type.label}</option>
              ))}
            </select>
          </label>

          <label className="block text-sm font-medium text-gray-700">
            Goal title
            <input name="title" required maxLength={80} value={form.title}
              onChange={change} placeholder="e.g. Increase weekend revenue"
              className="mt-1 block w-full rounded-lg border border-gray-300 p-2.5" />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-gray-700">
              Target
              <input name="target" type="number" min="0" step="any"
                required={form.type === 'revenue' || form.type === 'weak_period'}
                value={form.target} onChange={change}
                className="mt-1 block w-full rounded-lg border border-gray-300 p-2.5" />
            </label>
            <label className="block text-sm font-medium text-gray-700">
              Unit
              <input name="unit" maxLength={30} value={form.unit}
                onChange={change} placeholder="INR, customers, etc."
                className="mt-1 block w-full rounded-lg border border-gray-300 p-2.5" />
            </label>
            <label className="block text-sm font-medium text-gray-700">
              Start day
              <input name="startDay" type="date" required value={form.startDay}
                onChange={change}
                className="mt-1 block w-full rounded-lg border border-gray-300 p-2.5" />
            </label>
            <label className="block text-sm font-medium text-gray-700">
              End day
              <input name="endDay" type="date" required min={form.startDay}
                value={form.endDay} onChange={change}
                className="mt-1 block w-full rounded-lg border border-gray-300 p-2.5" />
            </label>
          </div>

          {form.type === 'weak_period' && (
            <label className="block text-sm font-medium text-gray-700">
              Weak day
              <select required value={form.params?.weekday ?? ''}
                onChange={(event) => setForm((current) => ({
                  ...current,
                  params: { ...current.params, weekday: Number(event.target.value) },
                }))}
                className="mt-1 block w-full rounded-lg border border-gray-300 p-2.5">
                <option value="" disabled>Choose a day</option>
                {WEEKDAYS.map((name, index) => (
                  <option key={name} value={index}>{name}</option>
                ))}
              </select>
              <span className="mt-1 block text-xs font-normal text-gray-500">
                Target is the sales that day has to beat. Progress counts the weeks it did.
              </span>
            </label>
          )}
          {form.type === 'custom' && (
            <p className="text-xs text-gray-500">
              Describe the goal clearly in its title. Automatic custom-goal progress
              requires a defined measurement.
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <button disabled={saving} type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
              {saving ? 'Saving...' : editingId ? 'Save changes' : 'Create goal'}
            </button>
            {editingId && (
              <button type="button" onClick={reset}
                className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm">
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
