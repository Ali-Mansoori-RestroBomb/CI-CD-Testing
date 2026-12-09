// customer-pwa/src/__tests__/deliveryDraft.test.js
// #321 Bug 3 / #322 Bug 4 — the delivery details a customer types must survive a
// refresh and a tab change, and come back on the next visit.
//
// Before this, all six fields were plain `useState('')` in CustomerSessionLayout.
// Nothing persisted them. The ONLY write was `saveAddress` inside `finishOrder` —
// after a successful order, and only if the save box was ticked — and the only
// read was `selectSavedAddress`, which nothing called on mount. So a customer who
// typed an address and switched tabs lost it, every time.
import { describe, it, expect, beforeEach } from 'vitest';
import { getDeliveryDraft, saveDeliveryDraft, clearDeliveryDraft } from '../orderStorage.js';

const RID = 'r1';

beforeEach(() => localStorage.clear());

describe('delivery draft', () => {
  it('returns an empty draft when nothing is stored', () => {
    expect(getDeliveryDraft(RID)).toEqual({});
  });

  it('round-trips every field the form collects', () => {
    const draft = {
      address: '12 Hill Road, Bandra West',
      landmark: 'Opposite the bakery',
      pinCode: '400050',
      phone: '9820012345',
      coords: [19.06, 72.83],
      customerName: 'Asha',
      customerPhone: '9820099999',
    };
    saveDeliveryDraft(RID, draft);
    expect(getDeliveryDraft(RID)).toEqual(draft);
  });

  it('keeps drafts for different restaurants apart', () => {
    saveDeliveryDraft(RID, { address: 'A' });
    saveDeliveryDraft('r2', { address: 'B' });
    expect(getDeliveryDraft(RID).address).toBe('A');
    expect(getDeliveryDraft('r2').address).toBe('B');
  });

  it('drops blank fields rather than storing empty strings', () => {
    // A half-filled form must not overwrite a good saved value with ''.
    saveDeliveryDraft(RID, { address: '  ', landmark: '', pinCode: '400050' });
    expect(getDeliveryDraft(RID)).toEqual({ pinCode: '400050' });
  });

  it('a draft with nothing worth keeping removes the key entirely', () => {
    saveDeliveryDraft(RID, { address: 'A' });
    saveDeliveryDraft(RID, { address: '' });
    expect(getDeliveryDraft(RID)).toEqual({});
  });

  it('clearDeliveryDraft removes it', () => {
    saveDeliveryDraft(RID, { address: 'A' });
    clearDeliveryDraft(RID);
    expect(getDeliveryDraft(RID)).toEqual({});
  });

  it('survives corrupt JSON without throwing', () => {
    localStorage.setItem('tableos_delivery_draft_r1', '{not json');
    expect(getDeliveryDraft(RID)).toEqual({});
  });

  it('ignores a missing restaurantId instead of writing a junk key', () => {
    saveDeliveryDraft(undefined, { address: 'A' });
    expect(getDeliveryDraft(undefined)).toEqual({});
    expect(localStorage.length).toBe(0);
  });

  it('caps long values the same way saveAddress does', () => {
    saveDeliveryDraft(RID, { address: 'x'.repeat(500), pinCode: '1'.repeat(40) });
    const out = getDeliveryDraft(RID);
    expect(out.address.length).toBe(300);
    expect(out.pinCode.length).toBe(10);
  });

  it('only keeps coords that are a real pair of numbers', () => {
    saveDeliveryDraft(RID, { address: 'A', coords: ['nope'] });
    expect(getDeliveryDraft(RID).coords).toBeUndefined();
    saveDeliveryDraft(RID, { address: 'A', coords: [19.06, 72.83] });
    expect(getDeliveryDraft(RID).coords).toEqual([19.06, 72.83]);
  });
});
