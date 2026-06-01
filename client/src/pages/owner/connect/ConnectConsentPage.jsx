import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import DpaModal from './DpaModal.jsx';
import MinorAttestationModal from './MinorAttestationModal.jsx';
import { acceptConsent, getDpaText } from '../../../api/connect.js';

export default function ConnectConsentPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [dpaText, setDpaText] = useState(null);
  const [dpaError, setDpaError] = useState(false);

  useEffect(() => {
    getDpaText('v0.1')
      .then((text) => setDpaText(text))
      .catch(() => setDpaError(true));
  }, []);

  async function handleDpaAccept() {
    setBusy(true);
    setError(null);
    try {
      await acceptConsent({ type: 'dpa', version: 'v0.1' });
      setStep(2);
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not accept agreement. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleMinorAccept() {
    setBusy(true);
    setError(null);
    try {
      const res = await acceptConsent({ type: 'minor_attestation', version: 'v0.1' });
      navigate(res?.next || '/connect/import');
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not save your confirmation. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <p className="text-sm text-slate-500">Step {step} of 2</p>
      <h1 className="text-3xl font-semibold mt-2">Connect your existing POS</h1>
      <p className="mt-3 text-slate-600">
        We help your restaurant by reading data from your existing POS — only when you say so, only what you ask for.
        Read and accept the terms below to continue.
      </p>

      {error && (
        <div role="alert" className="mt-6 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">
          {error}
        </div>
      )}

      {step === 1 && dpaError && (
        <div role="alert" className="mt-6 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">
          Could not load the agreement — please try again.
        </div>
      )}

      {step === 1 && !dpaError && !dpaText && (
        <div className="mt-6 text-sm text-slate-500" aria-live="polite">
          Loading agreement…
        </div>
      )}

      {step === 1 && !dpaError && dpaText && (
        <DpaModal
          text={dpaText}
          onAccept={busy ? () => {} : handleDpaAccept}
          onCancel={() => navigate('/dashboard')}
        />
      )}
      {step === 2 && (
        <MinorAttestationModal
          onAccept={busy ? () => {} : handleMinorAccept}
          onCancel={() => navigate('/dashboard')}
        />
      )}
    </div>
  );
}
