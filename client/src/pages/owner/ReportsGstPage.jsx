import { useState, useEffect } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { fetchGstReport, downloadGstReport } from '../../api/reports.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';

function ymd(d) {
  return d.toISOString().slice(0, 10);
}

function presetRange(preset) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (preset === 'thisMonth') {
    return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) };
  }
  if (preset === 'lastMonth') {
    return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
  }
  if (preset === 'thisFy') {
    // Indian FY: Apr 1 → Mar 31
    const fyStart = m >= 3 ? y : y - 1;
    return { from: `${fyStart}-04-01`, to: `${fyStart + 1}-03-31` };
  }
  if (preset === 'lastFy') {
    const fyStart = (m >= 3 ? y : y - 1) - 1;
    return { from: `${fyStart}-04-01`, to: `${fyStart + 1}-03-31` };
  }
  return { from: ymd(now), to: ymd(now) };
}

const PRESETS = [
  { id: 'lastMonth', label: 'Last month' },
  { id: 'thisMonth', label: 'This month' },
  { id: 'thisFy', label: 'This FY' },
  { id: 'lastFy', label: 'Last FY' },
  { id: 'custom', label: 'Custom' },
];

export default function ReportsGstPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;

  const [preset, setPreset] = useState('lastMonth');
  const initialRange = presetRange('lastMonth');
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [downloading, setDownloading] = useState(null); // 'csv' | 'pdf' | null

  function applyPreset(p) {
    setPreset(p);
    if (p !== 'custom') {
      const { from: f, to: t } = presetRange(p);
      setFrom(f);
      setTo(t);
    }
  }

  useEffect(() => {
    if (!restaurantId || !from || !to) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchGstReport(restaurantId, from, to)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e?.response?.data?.error || e.message || 'Failed to load report');
        setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [restaurantId, from, to]);

  async function handleDownload(format) {
    if (downloading) return;
    setDownloading(format);
    try {
      await downloadGstReport(restaurantId, from, to, format);
    } catch (e) {
      setError(e?.response?.data?.error || e.message || 'Download failed');
    } finally {
      setDownloading(null);
    }
  }

  const noGstin = !!data && !data.restaurant?.gstin;
  const empty =
    !!data &&
    data.directSales?.total?.bills === 0 &&
    (data.aggregator?.length || 0) === 0;
  const downloadDisabled = loading || empty || noGstin || !!error;

  return (
    <div>
      <PageHeader title="GST Report" description="Period-bounded GST summary for filing." />

      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className={`rounded border px-3 py-1.5 text-sm transition ${
                preset === p.id
                  ? 'border-primary-600 bg-primary-50 text-primary-700'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-50'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="mb-3 flex flex-wrap gap-2">
            <input
              type="date"
              value={from}
              max={ymd(new Date())}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded border border-gray-300 px-3 py-2 text-sm"
            />
            <input
              type="date"
              value={to}
              min={from || undefined}
              max={ymd(new Date())}
              onChange={(e) => setTo(e.target.value)}
              className="rounded border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        )}

        <div className="mb-3 text-sm text-gray-600">
          Showing: {from} to {to}
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          <Button
            disabled={downloadDisabled}
            loading={downloading === 'pdf'}
            onClick={() => handleDownload('pdf')}
          >
            Download PDF
          </Button>
          <Button
            variant="secondary"
            disabled={downloadDisabled}
            loading={downloading === 'csv'}
            onClick={() => handleDownload('csv')}
          >
            Download CSV
          </Button>
        </div>

        {error && (
          <div className="mb-3">
            <Alert variant="error">{error}</Alert>
          </div>
        )}
        {loading && <div className="text-sm text-gray-500">Loading…</div>}
        {noGstin && (
          <div className="mb-3">
            <Alert variant="warning">
              Set your GSTIN in Settings → Business to generate this report.
            </Alert>
          </div>
        )}
        {empty && !noGstin && !loading && (
          <div className="text-sm text-gray-500">No bills in this period.</div>
        )}

        {data && !empty && !noGstin && (
          <div className="mt-4 space-y-6">
            <SummaryBlock
              title="Direct Sales"
              sections={[
                { label: 'B2C', ...data.directSales.b2c },
                { label: 'B2B', ...data.directSales.b2b },
                { label: 'Total', ...data.directSales.total, bold: true },
              ]}
            />
            <SummaryBlock
              title="Aggregator (informational)"
              note="GST on aggregator orders is collected and remitted by the aggregator. Not included in filing totals."
              sections={(data.aggregator || []).map((a) => ({
                label: a.vendor,
                bills: a.bills,
                taxable: '—',
                cgst: '—',
                sgst: '—',
                totalTax: '—',
                grandTotal: a.grossValue,
              }))}
              emptyText="No aggregator orders in this period."
            />
            <div>
              <h3 className="mb-1 font-semibold text-gray-900">Cancelled / Voided (informational)</h3>
              <div className="text-sm text-gray-700">
                {data.cancelledVoided?.cancelledOrders?.count ?? 0} cancelled orders
                (₹{data.cancelledVoided?.cancelledOrders?.value ?? 0})
                <br />
                {data.cancelledVoided?.voidedLines?.count ?? 0} voided line items
                (₹{data.cancelledVoided?.voidedLines?.valueReduction ?? 0} reduction)
              </div>
            </div>
            <p className="text-xs text-gray-500">Download PDF for full bill-level detail.</p>
          </div>
        )}
      </Card>
    </div>
  );
}

function SummaryBlock({ title, sections, note, emptyText }) {
  return (
    <div>
      <h3 className="mb-1 font-semibold text-gray-900">{title}</h3>
      {note && <p className="mb-2 text-xs italic text-gray-500">{note}</p>}
      {sections.length === 0 ? (
        <p className="text-sm text-gray-500">{emptyText || 'No data.'}</p>
      ) : (
        <div className="overflow-x-auto max-md:-mx-1">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="py-1">Section</th>
                <th className="text-right">Bills</th>
                <th className="text-right">Taxable</th>
                <th className="text-right">CGST</th>
                <th className="text-right">SGST</th>
                <th className="text-right">Total Tax</th>
                <th className="text-right">Grand Total</th>
              </tr>
            </thead>
            <tbody>
              {sections.map((s) => (
                <tr key={s.label} className={s.bold ? 'font-semibold' : ''}>
                  <td className="py-1">{s.label}</td>
                  <td className="text-right">{s.bills}</td>
                  <td className="text-right">{s.taxable}</td>
                  <td className="text-right">{s.cgst}</td>
                  <td className="text-right">{s.sgst}</td>
                  <td className="text-right">{s.totalTax}</td>
                  <td className="text-right">{s.grandTotal}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
