import { describe, it, expect } from 'vitest';
import { tokenPaidState } from '../TokenDisplay.jsx';

describe('tokenPaidState', () => {
  it('paid → paid', () => expect(tokenPaidState({ payment: { status: 'paid' } })).toBe('paid'));
  it('unpaid → collect', () => expect(tokenPaidState({ payment: { status: 'pending' } })).toBe('collect'));
  it('missing payment → collect', () => expect(tokenPaidState({})).toBe('collect'));
});
