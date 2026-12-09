import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('Restaurant settings.whatsapp ebill message templates', () => {
  let Restaurant;
  before(async () => { ({ default: Restaurant } = await import('./Restaurant.js')); });

  it('defaults both templates to empty string (unset = use the hardcoded default wording)', () => {
    const r = new Restaurant({});
    assert.equal(r.settings.whatsapp.ebillMessageTemplate, '');
    assert.equal(r.settings.whatsapp.ebillSafeModeTemplate, '');
  });

  it('accepts a custom template for each', () => {
    const r = new Restaurant({
      settings: {
        whatsapp: {
          ebillMessageTemplate: 'Thanks {name}! Your bill {invoiceNumber} — ₹{total}. View it: {link}',
          ebillSafeModeTemplate: 'Hi from {name}, bill {invoiceNumber} coming up.',
        },
      },
    });
    assert.equal(r.settings.whatsapp.ebillMessageTemplate, 'Thanks {name}! Your bill {invoiceNumber} — ₹{total}. View it: {link}');
    assert.equal(r.settings.whatsapp.ebillSafeModeTemplate, 'Hi from {name}, bill {invoiceNumber} coming up.');
  });

  it('leaves sibling whatsapp fields at their own defaults', () => {
    const r = new Restaurant({ settings: { whatsapp: { ebillMessageTemplate: 'x' } } });
    assert.equal(r.settings.whatsapp.ebillEnabled, false);
    assert.equal(r.settings.whatsapp.pulseEnabled, false);
  });
});
