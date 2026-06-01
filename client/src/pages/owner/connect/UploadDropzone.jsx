import { useRef, useState } from 'react';

export default function UploadDropzone({ files = [], onFiles }) {
  const inputRef = useRef(null);
  const [hover, setHover] = useState(false);

  function handleSelect(e) {
    const list = Array.from(e.target.files || []);
    if (list.length) onFiles(list);
    e.target.value = '';
  }

  function handleDrop(e) {
    e.preventDefault();
    setHover(false);
    const list = Array.from(e.dataTransfer.files || []);
    if (list.length) onFiles(list);
  }

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setHover(true); }}
      onDragLeave={() => setHover(false)}
      onDrop={handleDrop}
      className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
        hover ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 bg-slate-50'
      }`}
    >
      <p className="text-base font-medium text-slate-700">Drag your export file here</p>
      <p className="text-sm text-slate-500 mt-1">CSV, XLSX, or TSV. Up to 10 files, 100 MB total.</p>

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="mt-4 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm hover:bg-slate-800"
      >
        Choose files
      </button>
      <input
        ref={inputRef}
        type="file"
        data-testid="file-input"
        className="hidden"
        multiple
        accept=".csv,.xlsx,.xls,.tsv,.txt"
        onChange={handleSelect}
      />

      {files.length > 0 && (
        <ul className="mt-6 text-left space-y-1 text-sm text-slate-700">
          {files.map((f, i) => (
            <li key={i} className="flex justify-between border-b border-slate-200 py-1">
              <span>{f.name}</span>
              <span className="text-slate-500">{Math.round(f.size / 1024)} KB</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
