import { useState } from 'react';

export default function ConnectConsentPage() {
  const [step] = useState(1);

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <p className="text-sm text-slate-500">Step {step} of 2</p>
      <h1 className="text-3xl font-semibold mt-2">Connect your existing POS</h1>
      <p className="mt-3 text-slate-600">
        We help your restaurant by reading data from your existing POS — only when you say so, only what you ask for.
        Read and accept the terms below to continue.
      </p>
      <div data-testid="consent-body" className="mt-8" />
    </div>
  );
}
