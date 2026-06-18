import { useState, useEffect, useRef } from 'react';
import Input from '../ui/Input.jsx';

// Mirrors the server's GSTIN_REGEX in server/src/utils/gstin.js.
// 2-digit state code + 10-char PAN + entity code + literal 'Z' + checksum.
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

/**
 * Controlled component for capturing B2B invoice fields (customer GSTIN +
 * legal name) at checkout. Reports state up via `onChange` whenever any
 * field changes.
 *
 * @param {object} props
 * @param {{ gstin: string|null, legalName: string|null, isB2B: boolean, valid: boolean } | null} [props.value]
 *   Optional initial / hydrated value.
 * @param {(value: { gstin: string|null, legalName: string|null, isB2B: boolean, valid: boolean }) => void} props.onChange
 *   Called whenever the checkbox or fields change. Consumers should disable
 *   their submit button on `!value.valid`.
 */
export default function B2BInvoiceFields({ value, onChange }) {
  const [enabled, setEnabled] = useState(!!value?.isB2B);
  const [gstin, setGstin] = useState(value?.gstin || '');
  const [legalName, setLegalName] = useState(value?.legalName || '');

  const gstinValid = !enabled || GSTIN_REGEX.test(gstin);
  const legalNameValid = !enabled || legalName.trim().length > 0;
  const valid = gstinValid && legalNameValid;

  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; });

  useEffect(() => {
    if (!enabled) {
      onChangeRef.current({ gstin: null, legalName: null, isB2B: false, valid: true });
      return;
    }
    onChangeRef.current({
      gstin: gstin.toUpperCase(),
      legalName: legalName.trim(),
      isB2B: true,
      valid,
    });
  }, [enabled, gstin, legalName, valid]);

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3">
      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-gray-800">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
        />
        Tax invoice for business (B2B)
      </label>
      {enabled && (
        <div className="mt-3 space-y-3">
          <Input
            label="Customer GSTIN"
            name="b2bGstin"
            placeholder="15-character GSTIN (e.g. 27AAAPL1234C1Z9)"
            value={gstin}
            maxLength={15}
            onChange={(e) => setGstin(e.target.value.toUpperCase())}
            className="uppercase tracking-wider"
            error={gstin && !gstinValid ? 'Invalid GSTIN format.' : ''}
            autoComplete="off"
            spellCheck={false}
          />
          <Input
            label="Legal name"
            name="b2bLegalName"
            placeholder="Legal name (as on GST registration)"
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            error={!legalNameValid ? 'Legal name is required.' : ''}
            autoComplete="off"
          />
        </div>
      )}
    </div>
  );
}
