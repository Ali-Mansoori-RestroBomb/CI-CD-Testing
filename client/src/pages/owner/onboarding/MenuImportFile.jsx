import { useState, useRef, useCallback } from 'react';
import { read, utils } from 'xlsx';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import {
  autoMapColumns,
  normalizePrice,
  normalizeVeg,
  normalizeCategory,
  rowsToCsvString,
} from './columnMapper.js';

export default function MenuImportFile({ onDone, onBack }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const fileInputRef = useRef(null);

  const [step, setStep] = useState('upload');
  const [rawHeaders, setRawHeaders] = useState([]);
  const [rawRows, setRawRows] = useState([]);
  const [mapResult, setMapResult] = useState(null);
  const [mapping, setMapping] = useState({});
  const [parsedItems, setParsedItems] = useState([]);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [error, setError] = useState('');

  const handleFileSelect = useCallback((file) => {
    if (!file) return;
    setError('');
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = read(data, { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const json = utils.sheet_to_json(sheet, { header: 1, defval: '' });

        if (json.length < 2) {
          setError('File appears empty or has only headers');
          return;
        }

        const headers = json[0].map((h) => String(h).trim());
        const rows = json.slice(1).filter((r) => r.some((c) => c !== ''));

        setRawHeaders(headers);
        setRawRows(rows);

        const result = autoMapColumns(headers, rows.slice(0, 10));
        setMapResult(result);
        setMapping(result.mapping);

        if (result.confidence === 'high') {
          buildPreviewInternal(result.mapping, headers, rows);
          setStep('preview');
        } else {
          setStep('mapping');
        }
      } catch {
        setError("Could not read file. Please check it's a valid CSV or Excel file.");
      }
    };
    reader.readAsArrayBuffer(file);
  }, []);

  const buildPreviewInternal = useCallback((currentMapping, headers, rows) => {
    const nameIdx = headers.indexOf(currentMapping.name);
    const priceIdx = headers.indexOf(currentMapping.price);
    const catIdx = currentMapping.category ? headers.indexOf(currentMapping.category) : -1;
    const vegIdx = currentMapping.veg ? headers.indexOf(currentMapping.veg) : -1;

    const items = rows.map((row, i) => {
      const name = nameIdx >= 0 ? String(row[nameIdx] || '').trim() : '';
      const price = priceIdx >= 0 ? normalizePrice(row[priceIdx]) : null;
      const category = catIdx >= 0 ? normalizeCategory(row[catIdx]) : 'Uncategorized';
      const isVeg = vegIdx >= 0 ? normalizeVeg(row[vegIdx]) : null;
      const errors = [];
      if (!name) errors.push('Missing name');
      if (price === null) errors.push('Invalid price');
      return { idx: i, name, price, category, isVeg, errors, included: errors.length === 0 };
    });

    setParsedItems(items);
  }, []);

  const handleMappingChange = (field, headerName) => {
    setMapping((prev) => ({ ...prev, [field]: headerName || undefined }));
  };

  const handleMappingConfirm = () => {
    if (!mapping.name || !mapping.price) {
      setError('Name and Price columns are required');
      return;
    }
    buildPreviewInternal(mapping, rawHeaders, rawRows);
    setStep('preview');
  };

  const handleImport = async () => {
    const validItems = parsedItems.filter((i) => i.included);
    if (validItems.length === 0) {
      setError('No valid items to import');
      return;
    }
    setImporting(true);
    setError('');
    try {
      const csv = rowsToCsvString(validItems);
      const { data } = await axios.post(`/restaurants/${restaurantId}/menu/onboarding-import-csv`, {
        csv,
        mode: 'merge',
      });
      setImportResult(data);
      setStep('done');
    } catch (err) {
      setError(err.response?.data?.error || 'Import failed. Please try again.');
    } finally {
      setImporting(false);
    }
  };

  const backFromPreview = () => {
    if (mapResult?.confidence === 'high') {
      setStep('upload');
      setRawHeaders([]);
      setRawRows([]);
    } else {
      setStep('mapping');
    }
  };

  if (step === 'done') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
        <div className="w-full max-w-md text-center">
          <div className="text-5xl">🎉</div>
          <h2 className="mt-4 text-2xl font-bold text-gray-900">Menu imported!</h2>
          <p className="mt-2 text-gray-600">
            {importResult?.created || 0} items added
            {importResult?.updated ? `, ${importResult.updated} updated` : ''}
          </p>
          <button
            type="button"
            onClick={onDone}
            className="mt-6 rounded-lg bg-primary-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-primary-700"
          >
            Continue to setup →
          </button>
        </div>
      </div>
    );
  }

  if (step === 'preview') {
    const validCount = parsedItems.filter((i) => i.included).length;
    const errorCount = parsedItems.filter((i) => !i.included).length;
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-2xl">
          <button
            type="button"
            onClick={backFromPreview}
            className="mb-4 text-sm text-gray-500 hover:text-gray-700"
          >
            ← Back
          </button>
          <h2 className="text-xl font-bold text-gray-900">
            {validCount} items ready{errorCount > 0 ? ` · ${errorCount} need fixes` : ''}
          </h2>
          {mapResult?.posFormat && (
            <p className="mt-1 text-sm text-green-600">Recognized as {mapResult.posFormat} export</p>
          )}
          {error && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}
          <div className="mt-4 space-y-2">
            {parsedItems.map((item) => (
              <div
                key={item.idx}
                className={`flex items-center justify-between rounded-xl border p-3 ${
                  item.included ? 'border-gray-200 bg-white' : 'border-amber-200 bg-amber-50'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {item.isVeg !== null && (
                      <span
                        className={`inline-block h-2.5 w-2.5 rounded-sm ${item.isVeg ? 'bg-green-600' : 'bg-red-500'}`}
                      />
                    )}
                    <span className="truncate text-sm font-medium text-gray-900">
                      {item.name || '(no name)'}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-gray-500">
                    <span>{item.category}</span>
                    {item.price !== null && <span>· ₹{item.price}</span>}
                  </div>
                  {item.errors.length > 0 && (
                    <p className="mt-1 text-xs text-amber-700">{item.errors.join(', ')}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-6 flex gap-3">
            <button
              type="button"
              onClick={handleImport}
              disabled={importing || validCount === 0}
              className="flex-1 rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
            >
              {importing ? 'Importing...' : `Import ${validCount} items →`}
            </button>
          </div>
          {errorCount > 0 && (
            <p className="mt-2 text-center text-xs text-gray-400">{errorCount} items with errors will be skipped</p>
          )}
        </div>
      </div>
    );
  }

  if (step === 'mapping') {
    const fields = [
      { key: 'name', label: 'Item name', required: true },
      { key: 'price', label: 'Price', required: true },
      { key: 'category', label: 'Category', required: false },
      { key: 'veg', label: 'Veg / Non-veg', required: false },
    ];
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-lg">
          <button
            type="button"
            onClick={() => {
              setStep('upload');
              setRawHeaders([]);
              setRawRows([]);
            }}
            className="mb-4 text-sm text-gray-500 hover:text-gray-700"
          >
            ← Upload a different file
          </button>
          <h2 className="text-xl font-bold text-gray-900">Match your columns to ours</h2>
          <p className="mt-1 text-sm text-gray-500">We found {rawRows.length} rows in your file</p>
          {error && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}
          <div className="mt-6 space-y-4">
            {fields.map((f) => (
              <div key={f.key} className="flex items-center gap-3">
                <label className="w-28 shrink-0 text-sm font-medium text-gray-700">
                  {f.label} {f.required && <span className="text-red-500">*</span>}
                </label>
                <span className="text-gray-400">→</span>
                <select
                  value={mapping[f.key] || ''}
                  onChange={(e) => handleMappingChange(f.key, e.target.value)}
                  className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                >
                  <option value="">{f.required ? 'Select column...' : '(skip)'}</option>
                  {rawHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
                {mapping[f.key] && <span className="text-green-600">✓</span>}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleMappingConfirm}
            className="mt-6 w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700"
          >
            Preview items →
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md">
        <button type="button" onClick={onBack} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
          ← Back
        </button>
        <h2 className="text-xl font-bold text-gray-900">Upload your menu file</h2>
        <p className="mt-1 text-sm text-gray-500">CSV or Excel — we&apos;ll figure out the rest</p>
        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}
        <div
          className="mt-6 flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-gray-300 bg-white p-8 text-center transition hover:border-primary-400"
          onDragOver={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          }}
          onDrop={(ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            handleFileSelect(ev.dataTransfer.files[0]);
          }}
        >
          <span className="text-4xl">📄</span>
          <p className="text-sm text-gray-600">Drag and drop your file here</p>
          <p className="text-xs text-gray-400">or</p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
          >
            Browse files
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls,.txt"
            className="hidden"
            onChange={(ev) => handleFileSelect(ev.target.files?.[0])}
          />
          <p className="text-xs text-gray-400">Supports CSV, XLSX, XLS</p>
        </div>
      </div>
    </div>
  );
}
