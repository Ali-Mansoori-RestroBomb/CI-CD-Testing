import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';

export default function IntegrationsDynoPage() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [status, setStatus] = useState(null);
  const [swiggy, setSwiggy] = useState('');
  const [zomato, setZomato] = useState('');
  const [test, setTest] = useState({});
  const [saveState, setSaveState] = useState({ saving: false, err: '', ok: false });

  const load = useCallback(async () => {
    if (!rid) return;
    const { data } = await axios.get(`/restaurants/${rid}/aggregator/status`);
    setStatus(data);
    setSwiggy(data.swiggy?.resId || '');
    setZomato(data.zomato?.resId || '');
  }, [rid]);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setSaveState({ saving: true, err: '', ok: false });
    try {
      await axios.post(`/restaurants/${rid}/aggregator/connect`, {
        swiggyResId: swiggy.trim() || null,
        zomatoResId: zomato.trim() || null,
      });
      await load();
      setSaveState({ saving: false, err: '', ok: true });
    } catch (err) {
      setSaveState({ saving: false, err: err.response?.data?.error || 'Failed to save', ok: false });
    }
  };

  const runTest = async (vendor) => {
    setTest((t) => ({ ...t, [vendor]: { loading: true } }));
    try {
      const { data } = await axios.post(`/restaurants/${rid}/aggregator/test/${vendor}`);
      setTest((t) => ({ ...t, [vendor]: { ok: true, itemCount: data.itemCount } }));
    } catch (err) {
      setTest((t) => ({ ...t, [vendor]: { ok: false, error: err.response?.data?.error || 'Request failed' } }));
    }
  };

  if (!rid) return <div className="p-6">Loading…</div>;
  if (!status) return <div className="p-6">Loading…</div>;

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <h1 className="text-2xl font-bold">Swiggy / Zomato (via Dyno)</h1>

      <div className="rounded-lg border p-4 space-y-4 bg-white">
        {['swiggy', 'zomato'].map((v) => {
          const val = v === 'swiggy' ? swiggy : zomato;
          const setter = v === 'swiggy' ? setSwiggy : setZomato;
          const vStatus = status[v];
          return (
            <div key={v} className="space-y-2">
              <label className="font-medium capitalize">{v} Restaurant ID</label>
              <div className="flex gap-2">
                <input
                  value={val}
                  onChange={(e) => setter(e.target.value)}
                  className="flex-1 border rounded px-3 py-2"
                  placeholder={`Enter ${v} resId`}
                />
                <button
                  type="button"
                  onClick={() => runTest(v)}
                  disabled={test[v]?.loading || !val}
                  className="px-3 py-2 border rounded disabled:opacity-60"
                >
                  {test[v]?.loading ? 'Testing…' : 'Test'}
                </button>
              </div>
              {test[v]?.ok && <p className="text-green-600 text-sm">✓ {test[v].itemCount ?? 0} items reachable</p>}
              {test[v]?.ok === false && <p className="text-red-600 text-sm">✗ {test[v].error}</p>}
              {vStatus?.lastWebhookAt && (
                <p className="text-xs text-gray-500">
                  Last webhook: {new Date(vStatus.lastWebhookAt).toLocaleString()}
                </p>
              )}
              {vStatus?.pausedUntil && new Date(vStatus.pausedUntil) > new Date() && (
                <p className="text-xs text-yellow-700">
                  Paused until {new Date(vStatus.pausedUntil).toLocaleString()}
                </p>
              )}
            </div>
          );
        })}
        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            onClick={save}
            disabled={saveState.saving}
            className="px-4 py-2 bg-primary-600 text-white rounded disabled:opacity-60"
          >
            {saveState.saving ? 'Saving…' : 'Save'}
          </button>
          {saveState.ok && <span className="text-sm text-green-600">Saved.</span>}
          {saveState.err && <span className="text-sm text-red-600">{saveState.err}</span>}
        </div>
      </div>

      <div className="text-sm text-gray-600">
        <p className="font-medium">How this works</p>
        <ol className="list-decimal ml-5 mt-1 space-y-1">
          <li>Dyno's Windows software runs on your shop PC.</li>
          <li>Firefox stays signed into Swiggy + Zomato partner dashboards.</li>
          <li>Orders then flow to this dashboard automatically.</li>
        </ol>
      </div>
    </div>
  );
}
