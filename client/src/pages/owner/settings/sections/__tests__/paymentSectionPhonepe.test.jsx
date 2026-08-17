import { describe, it, expect } from 'vitest';
import { buildPhonepeBody } from '../PaymentSection.jsx';

describe('buildPhonepeBody', () => {
  it('includes clientId + clientVersion, omits secret when blank', () => {
    expect(buildPhonepeBody({ clientId: 'CID', clientVersion: '2' }, '')).toEqual({ clientId: 'CID', clientVersion: '2' });
  });
  it('includes clientSecret when the input is filled', () => {
    expect(buildPhonepeBody({ clientId: 'CID', clientVersion: '1' }, 'shh')).toEqual({ clientId: 'CID', clientVersion: '1', clientSecret: 'shh' });
  });
  it('defaults clientVersion to 1 when missing', () => {
    expect(buildPhonepeBody({ clientId: 'CID' }, '')).toEqual({ clientId: 'CID', clientVersion: '1' });
  });
});
