import { useState } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import MarketingPage from './MarketingPage.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { lookupVoucher, redeemVoucher } from '../../../api/marketingKit.js';

const SOURCE_LABELS = { follow: 'Instagram follow', points: 'Loyalty points', winback: 'Win-back offer', referral: 'Referral' };

export default function RedeemPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [code, setCode] = useState('');
  const [voucher, setVoucher] = useState(null);
  const [state, setState] = useState('idle'); // idle | looking | found | redeeming | done
  const [error, setError] = useState('');

  async function handleLookup() {
    setError('');
    setState('looking');
    try {
      const data = await lookupVoucher(restaurantId, code.trim());
      setVoucher(data.voucher);
      setState('found');
    } catch (err) {
      setState('idle');
      setError(err?.response?.status === 404 ? 'No voucher with that code.' : 'Lookup failed, try again.');
    }
  }

  async function handleRedeem() {
    setState('redeeming');
    try {
      const data = await redeemVoucher(restaurantId, code.trim());
      setVoucher(data.voucher);
      setState('done');
    } catch (err) {
      if (err?.response?.status === 409) {
        setVoucher(err.response.data.voucher || voucher);
        setError(err.response.data.error);
        setState('found');
      } else {
        setError('Redeem failed, try again.');
        setState('found');
      }
    }
  }

  function reset() {
    setCode('');
    setVoucher(null);
    setError('');
    setState('idle');
  }

  const expired = voucher && new Date(voucher.expiresAt) < new Date();

  return (
    <MarketingPage>
      <div className="max-w-md">
      <PageHeader title="Redeem voucher" description="Type the code the customer shows you." />
      {error ? <Alert variant="error" className="mb-4">{error}</Alert> : null}

      <Card>
        {state !== 'done' ? (
          <>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. QPQ-PH4"
              maxLength={7}
              autoFocus
              className="mb-3 w-full rounded-xl border border-gray-300 px-4 py-4 text-center text-2xl font-bold tracking-[0.25em] uppercase"
            />
            <Button className="w-full" loading={state === 'looking'} disabled={code.replace(/[^A-Z2-9]/g, '').length < 6} onClick={handleLookup}>
              Look up
            </Button>
          </>
        ) : null}

        {voucher && state !== 'idle' && state !== 'looking' ? (
          <div className="mt-4 rounded-xl bg-gray-50 p-4 text-center">
            <p className="text-xs uppercase tracking-wide text-gray-500">{SOURCE_LABELS[voucher.source] || voucher.source}</p>
            <p className="my-1 text-lg font-semibold text-gray-900">{voucher.rewardText || 'Reward'}</p>
            <p className="text-xs text-gray-400">
              {voucher.phone ? `Phone ${voucher.phone} · ` : ''}
              {voucher.status === 'used'
                ? `Used ${voucher.redeemedAt ? new Date(voucher.redeemedAt).toLocaleString('en-IN') : ''}`
                : expired
                  ? 'Expired'
                  : `Valid till ${new Date(voucher.expiresAt).toLocaleDateString('en-IN')}`}
            </p>

            {state === 'found' && voucher.status === 'active' && !expired ? (
              <Button className="mt-3 w-full" onClick={handleRedeem}>Mark used</Button>
            ) : null}
            {state === 'redeeming' && <p className="mt-3 text-xs text-gray-400">Redeeming…</p>}
            {state === 'done' && (
              <div className="mt-3">
                <Alert variant="success">Redeemed — give them their {voucher.rewardText || 'reward'}.</Alert>
                <Button variant="secondary" className="mt-3 w-full" onClick={reset}>Redeem another</Button>
              </div>
            )}
          </div>
        ) : null}
      </Card>
      </div>
    </MarketingPage>
  );
}
