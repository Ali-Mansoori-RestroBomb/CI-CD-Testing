import { useState } from 'react';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import { businessToday } from '../../../../../utils/businessDay.js';
import { PRESETS, PRESET_LABEL, presetRange } from './range.js';
import StockReportTab from './StockReportTab.jsx';
import VarianceTab from './VarianceTab.jsx';
import WasteTab from './WasteTab.jsx';

const TABS = [
  { key: 'stock', label: 'Stock report' },
  { key: 'variance', label: 'Variance' },
  { key: 'waste', label: 'Waste' },
];

/**
 * Reports screen (spec §2) — tab bar + shared date-range bar + the active
 * report.
 */
export default function ReportsV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const today = businessToday(restaurant);

  const [tab, setTab] = useState('stock');
  const [preset, setPreset] = useState('this_month');
  const [range, setRange] = useState(() => presetRange('this_month', today));
  const [rangeError, setRangeError] = useState('');

  const choosePreset = (key) => {
    setPreset(key);
    setRangeError('');
    setRange(presetRange(key, businessToday(restaurant)));
  };

  const changeCustom = (field, value) => {
    setPreset('');
    const next = { ...range, [field]: value };
    if (next.from > next.to) {
      setRangeError('The start date is after the end date');
      return;
    }
    setRangeError('');
    setRange(next);
  };

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-24 pt-4 lg:max-w-6xl lg:px-6">
      <h1 className="text-lg font-semibold text-slate-900">Reports</h1>

      <div role="tablist" className="mt-3 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`min-h-[40px] rounded-lg border px-3 text-sm font-medium ${
              tab === t.key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        {PRESETS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => choosePreset(key)}
            className={`min-h-[36px] rounded-lg border px-3 text-xs font-medium ${
              preset === key ? 'border-slate-900 bg-slate-100 text-slate-900' : 'border-slate-200 text-slate-600'
            }`}
          >
            {PRESET_LABEL[key]}
          </button>
        ))}
        <label className="flex flex-col text-xs text-slate-500">
          From
          <input
            type="date"
            value={range.from}
            onChange={(e) => changeCustom('from', e.target.value)}
            className="mt-1 min-h-[36px] rounded-lg border border-slate-200 px-2 text-sm text-slate-900"
          />
        </label>
        <label className="flex flex-col text-xs text-slate-500">
          To
          <input
            type="date"
            value={range.to}
            onChange={(e) => changeCustom('to', e.target.value)}
            className="mt-1 min-h-[36px] rounded-lg border border-slate-200 px-2 text-sm text-slate-900"
          />
        </label>
      </div>

      {rangeError && <p className="mt-2 text-sm text-red-700">{rangeError}</p>}

      <div className="mt-4">
        {tab === 'stock' && <StockReportTab rid={rid} from={range.from} to={range.to} />}
        {tab === 'variance' && <VarianceTab rid={rid} from={range.from} to={range.to} />}
        {tab === 'waste' && <WasteTab rid={rid} from={range.from} to={range.to} />}
      </div>
    </div>
  );
}
