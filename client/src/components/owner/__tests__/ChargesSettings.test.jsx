import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

  it('a slab preset keeps its slabs through an untouched save (they must never be stripped)', async () => {
    let sent = null;
    const slabs = [{ upTo: 100, amount: 10 }, { upTo: 2000, amount: 100 }];
    render(
      <ChargesSettings
        settings={{ charges: [{ name: 'Packaging', type: 'slab', value: 0, slabs, autoApplyTo: 'takeaway' }] }}
        onSave={(payload) => { sent = payload; }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent.charges[0].slabs).toEqual(slabs);
  });

  it('shows the slab rows and lets the owner add and edit one', async () => {
    let sent = null;
    render(
      <ChargesSettings
        settings={{ charges: [{ name: 'Packaging', type: 'slab', value: 0, slabs: [{ upTo: 100, amount: 10 }], autoApplyTo: 'takeaway' }] }}
        onSave={(payload) => { sent = payload; }}
      />
    );
    expect(screen.getByLabelText('Slab 1 up to')).toHaveValue(100);
    fireEvent.click(screen.getByRole('button', { name: /add slab/i }));
    fireEvent.change(screen.getByLabelText('Slab 2 up to'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Slab 2 amount'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent.charges[0].slabs).toEqual([{ upTo: 100, amount: 10 }, { upTo: 150, amount: 15 }]);
  });

  it('choosing "By bill amount" turns a charge into a slab charge with an empty slab list', () => {
    render(<ChargesSettings settings={{ charges: [{ name: 'Packaging', type: 'flat', value: 10, autoApplyTo: 'takeaway' }] }} onSave={() => {}} />);
    fireEvent.change(screen.getByDisplayValue('Flat'), { target: { value: 'slab' } });
    expect(screen.getByRole('button', { name: /add slab/i })).toBeInTheDocument();
  });
});
