// The two bill-layout editors (Fast POS -> Receipt designer, and Billing ->
// Charges & bill layout) both write settings.billLayout. Their client-side
// defaults must therefore agree with the Mongoose schema, or merely opening one
// and pressing Save rewrites fields the owner never touched.
//
// This bit real: ReceiptDesigner defaulted showUpiQr to false while the schema
// defaults it to true, so saving from that screen silently switched the UPI QR
// off for every store that had never set it explicitly.

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ReceiptDesigner from '../ReceiptDesigner.jsx';

describe('ReceiptDesigner defaults match the server schema', () => {
  it('does not turn the UPI QR off when saving an untouched layout', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    // A store that has never explicitly set billLayout — the common case.
    render(<ReceiptDesigner settings={{}} restaurantName="Sip & Kush" onSave={onSave} />);

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const sent = onSave.mock.calls[0][0];
    expect(sent.settings.billLayout.showUpiQr).toBe(true);
  });

  it('still respects an explicit false from the stored settings', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <ReceiptDesigner
        settings={{ billLayout: { showUpiQr: false } }}
        restaurantName="Sip & Kush"
        onSave={onSave}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0].settings.billLayout.showUpiQr).toBe(false);
  });
});
