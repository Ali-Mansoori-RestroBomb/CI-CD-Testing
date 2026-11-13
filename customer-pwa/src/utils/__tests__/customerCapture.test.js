import { describe, it, expect } from 'vitest';
import { customerCaptureRequired, missingCustomerDetails } from '../customerCapture.js';

const tenDigits = (p) => /^[6-9]\d{9}$/.test(String(p).replace(/\D/g, ''));

describe('customerCaptureRequired', () => {
  it('is off unless the outlet set it — no store changes by upgrading', () => {
    expect(customerCaptureRequired(undefined)).toBe(false);
    expect(customerCaptureRequired({})).toBe(false);
    expect(customerCaptureRequired({ pwaCustomerCapture: 'optional' })).toBe(false);
  });

  it('is on for mandatory', () => {
    expect(customerCaptureRequired({ pwaCustomerCapture: 'mandatory' })).toBe(true);
  });
});

describe('missingCustomerDetails', () => {
  it('lets an order through untouched when capture is optional', () => {
    expect(missingCustomerDetails({ required: false, name: '', phone: '' })).toBeNull();
  });

  it('asks for the name first when both are missing', () => {
    const r = missingCustomerDetails({ required: true, name: '', phone: '' });
    expect(r.field).toBe('name');
  });

  it('treats whitespace as no name', () => {
    expect(missingCustomerDetails({ required: true, name: '   ', phone: '9876543210' }).field).toBe('name');
  });

  it('asks for the number once the name is there', () => {
    const r = missingCustomerDetails({ required: true, name: 'Asha', phone: '' });
    expect(r.field).toBe('phone');
    expect(r.message).toMatch(/mobile number/i);
  });

  it('refuses a number that could not be dialled', () => {
    const r = missingCustomerDetails({ required: true, name: 'Asha', phone: '12345', isValidPhone: tenDigits });
    expect(r.field).toBe('phone');
    expect(r.message).toMatch(/10-digit/);
  });

  it('allows the order once both are present and the number is real', () => {
    expect(
      missingCustomerDetails({ required: true, name: 'Asha', phone: '9876543210', isValidPhone: tenDigits })
    ).toBeNull();
  });

  it('accepts the details without a validator rather than blocking the order', () => {
    expect(missingCustomerDetails({ required: true, name: 'Asha', phone: '12345' })).toBeNull();
  });

  it('handles being called with nothing at all', () => {
    expect(missingCustomerDetails()).toBeNull();
  });
});
