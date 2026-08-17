import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import ChargesSettings from '../ChargesSettings.jsx';

describe('ChargesSettings', () => {
  it('renders existing charges', () => {
    render(
      <ChargesSettings
        settings={{ charges: [{ name: 'Container', type: 'flat', value: 10, autoApplyTo: 'takeaway' }] }}
        onSave={() => {}}
      />
    );
    expect(screen.getByDisplayValue('Container')).toBeInTheDocument();
  });

  it('does NOT render bill-layout controls — those live only in Receipt designer', () => {
    // Two screens used to edit settings.billLayout. Their client defaults drifted,
    // and saving from this one silently switched the UPI QR off, so bill design was
    // consolidated into Receipt designer. This test stops it creeping back.
    render(<ChargesSettings settings={{ charges: [], billLayout: { showCharges: true } }} onSave={() => {}} />);
    expect(screen.queryByLabelText(/show charges/i)).toBeNull();
    expect(screen.queryByLabelText(/show logo/i)).toBeNull();
    expect(screen.queryByLabelText(/show gstin/i)).toBeNull();
  });

  it('does not send billLayout on save, so it cannot overwrite Receipt designer', async () => {
    let sent = null;
    render(
      <ChargesSettings
        settings={{ charges: [], billLayout: { showUpiQr: true }, gstRatePercent: 5 }}
        onSave={(payload) => { sent = payload; }}
      />
    );
    screen.getByRole('button', { name: /^save$/i }).click();
    await Promise.resolve();
    expect(sent).not.toBeNull();
    expect(sent).not.toHaveProperty('billLayout');
    expect(sent).toHaveProperty('charges');
  });
});
