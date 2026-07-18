import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';

const INPUT_CLS = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm';

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-gray-800">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function CheckRow({ ok, label }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      <span className={`flex h-5 w-5 items-center justify-center rounded-full ${ok ? 'bg-green-100 text-green-600' : 'bg-gray-100 text-gray-400'}`}>
        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
          {ok ? <path d="M5 13l4 4 10-10" strokeLinecap="round" strokeLinejoin="round" /> : <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />}
        </svg>
      </span>
      <span className={ok ? 'text-gray-800' : 'text-gray-400'}>{label}</span>
    </li>
  );
}

const EMPTY = {
  ownerName: '', ownerEmail: '', ownerPhone: '',
  name: '', city: '', area: '',
  googleReviewUrl: '', googlePlaceId: '', instagramHandle: '', followRewardText: '',
};

export default function CreateMarketingKitPage() {
  const [form, setForm] = useState(EMPTY);
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState(null);
  const [readiness, setReadiness] = useState(null);
  const [error, setError] = useState('');

  function set(key, value) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    setCreating(true);
    try {
      const { data } = await axios.post('/superadmin/marketing-kits', {
        owner: { name: form.ownerName, email: form.ownerEmail, phone: form.ownerPhone },
        restaurant: {
          name: form.name,
          city: form.city,
          area: form.area,
          googleReviewUrl: form.googleReviewUrl,
          googlePlaceId: form.googlePlaceId,
          instagramHandle: form.instagramHandle,
          followRewardText: form.followRewardText,
        },
      });
      setResult(data);
      const r = await axios.get(`/superadmin/marketing-kits/${data.restaurant._id}/readiness`);
      setReadiness(r.data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not create the kit.');
    } finally {
      setCreating(false);
    }
  }

  function handleDownloadQrs() {
    axios
      .get(`/superadmin/marketing-kits/${result.restaurant._id}/qr-pdfs`, { responseType: 'blob' })
      .then(({ data }) => {
        const url = URL.createObjectURL(data);
        const a = document.createElement('a');
        a.href = url;
        a.download = `marketing-kit-qrs-${result.restaurant.slug || result.restaurant._id}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => setError('Could not download the QR PDF.'));
  }

  if (result) {
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader title="Marketing Kit created" description={result.message} />
        {error ? <Alert variant="error" className="mb-4">{error}</Alert> : null}

        <Card title={result.restaurant.name} className="mb-4">
          <div className="space-y-1 text-sm text-gray-700">
            <p>Login: <span className="font-mono">{result.restaurant.owner?.email}</span></p>
            {result.temporaryPassword ? (
              <p>Temporary password: <span className="font-mono font-semibold">{result.temporaryPassword}</span> (email not configured — share manually)</p>
            ) : (
              <p>Credentials emailed to the owner.</p>
            )}
            <p className="pt-2 text-xs text-gray-500">Review QR link: <span className="font-mono">{result.reviewUrl}</span></p>
            <p className="text-xs text-gray-500">Menu QR link: <span className="font-mono">{result.menuUrl}</span></p>
          </div>
          <div className="mt-4 flex gap-2">
            <Button onClick={handleDownloadQrs}>Download print QRs (PDF)</Button>
            <Button variant="secondary" onClick={() => { setResult(null); setReadiness(null); setForm(EMPTY); }}>
              Create another
            </Button>
          </div>
        </Card>

        {readiness ? (
          <Card title="Readiness checklist">
            <ul className="space-y-2">
              <CheckRow ok={readiness.menuSeeded} label={`Menu seeded (${readiness.menuItemCount} items) — needed for the dish picker + menu page`} />
              <CheckRow ok={readiness.googleLinked} label="Google review link set" />
              <CheckRow ok={readiness.placeIdSet} label="Google Place ID set (rating + reviews pull)" />
              <CheckRow ok={readiness.instagramSet} label="Instagram handle set" />
              <CheckRow ok={readiness.followRewardSet} label="Follow reward text set" />
              <CheckRow ok={readiness.ownerPhoneSet} label="Owner phone set (weekly WhatsApp report)" />
            </ul>
          </Card>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Create Marketing Kit" description="₹1200–1500/yr entry pack — review engine, QR menu, follow rewards." />
      {error ? <Alert variant="error" className="mb-4">{error}</Alert> : null}

      <form onSubmit={handleCreate}>
        <Card title="Owner" className="mb-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Name"><input required className={INPUT_CLS} value={form.ownerName} onChange={(e) => set('ownerName', e.target.value)} /></Field>
            <Field label="Email"><input required type="email" className={INPUT_CLS} value={form.ownerEmail} onChange={(e) => set('ownerEmail', e.target.value)} /></Field>
            <Field label="Phone"><input required className={INPUT_CLS} value={form.ownerPhone} onChange={(e) => set('ownerPhone', e.target.value)} /></Field>
          </div>
        </Card>

        <Card title="Restaurant" className="mb-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Name"><input required className={INPUT_CLS} value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
            <Field label="City"><input className={INPUT_CLS} value={form.city} onChange={(e) => set('city', e.target.value)} /></Field>
            <Field label="Area / address"><input className={INPUT_CLS} value={form.area} onChange={(e) => set('area', e.target.value)} /></Field>
          </div>
        </Card>

        <Card title="Marketing config (can be completed later in the owner panel)" className="mb-4">
          <div className="space-y-4">
            <Field label="Google review link"><input className={INPUT_CLS} value={form.googleReviewUrl} onChange={(e) => set('googleReviewUrl', e.target.value)} placeholder="https://search.google.com/local/writereview?placeid=…" /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Google Place ID"><input className={INPUT_CLS} value={form.googlePlaceId} onChange={(e) => set('googlePlaceId', e.target.value)} placeholder="ChIJ…" /></Field>
              <Field label="Instagram handle"><input className={INPUT_CLS} value={form.instagramHandle} onChange={(e) => set('instagramHandle', e.target.value)} placeholder="yourcafe" /></Field>
            </div>
            <Field label="Follow reward"><input className={INPUT_CLS} value={form.followRewardText} onChange={(e) => set('followRewardText', e.target.value)} placeholder="Free cookie with your next chai" /></Field>
          </div>
        </Card>

        <Button type="submit" loading={creating}>Create Marketing Kit</Button>
      </form>
    </div>
  );
}
