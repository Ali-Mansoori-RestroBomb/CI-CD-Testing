import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ModuleAccessPicker from '../ModuleAccessPicker.jsx';

/**
 * Four chain keys are declared but govern no route. Offering them would let an
 * owner believe they granted something they did not — the same lie the module
 * system exists to prevent, pointed the other way.
 */
/**
 * Segments only render when their area is at level "Choose" — with no grant
 * the area is collapsed to its level buttons. `marketing:view` is what the
 * picker itself writes for that level, so it is the honest fixture.
 */
const renderGroup = (extra = []) => {
  const onChange = vi.fn();
  render(
    <ModuleAccessPicker scope="group" value={['marketing:view', ...extra]} onChange={onChange} />,
  );
  return onChange;
};

describe('coming-soon keys in the chain picker', () => {
  it('disables a segment that governs nothing', () => {
    renderGroup();
    expect(screen.getByLabelText(/^Campaigns/)).toBeDisabled();
    expect(screen.getByLabelText(/^Content calendar/)).toBeDisabled();
    expect(screen.getByLabelText(/^Events/)).toBeDisabled();
  });

  it('disables an action whose feature does not exist', () => {
    renderGroup();
    expect(screen.getByLabelText(/^Send campaigns to customers/)).toBeDisabled();
  });

  it('leaves the backed keys in the same module alone', () => {
    // The guard must be specific to the unbacked keys, not to Marketing.
    renderGroup();
    expect(screen.getByLabelText(/^Reviews/)).toBeEnabled();
    expect(screen.getByLabelText(/^Catering leads/)).toBeEnabled();
  });

  it('says why it is disabled rather than just greying out', () => {
    renderGroup();
    expect(screen.getAllByText(/coming soon/i).length).toBe(4);
  });

  it('cannot be ticked', async () => {
    const onChange = renderGroup();
    await userEvent.click(screen.getByLabelText(/^Campaigns/));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows unticked even if a stale grant already holds the key', () => {
    // sanitizeGroupPermissions drops these server-side, but a row written
    // before that landed would still carry one. Rendering it ticked would
    // claim a power the member does not have.
    renderGroup(['marketing:campaigns']);
    expect(screen.getByLabelText(/^Campaigns/)).not.toBeChecked();
  });
});
