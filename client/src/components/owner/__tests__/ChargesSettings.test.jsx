import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import ChargesSettings from '../ChargesSettings.jsx';

describe('ChargesSettings', () => {
  it('renders existing charges + bill toggles', () => {
    render(<ChargesSettings settings={{ charges: [{ name: 'Container', type: 'flat', value: 10, autoApplyTo: 'takeaway' }], billLayout: { showCharges: true } }} onSave={() => {}} />);
    expect(screen.getByDisplayValue('Container')).toBeInTheDocument();
    expect(screen.getByLabelText(/show charges/i)).toBeChecked();
  });
});
