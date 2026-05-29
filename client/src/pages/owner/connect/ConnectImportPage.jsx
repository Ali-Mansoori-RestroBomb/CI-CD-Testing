import { useState } from 'react';
import UploadDropzone from './UploadDropzone.jsx';

export default function ConnectImportPage() {
  const [files, setFiles] = useState([]);

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <h1 className="text-3xl font-semibold">Bring your data in</h1>
      <p className="mt-2 text-slate-600">
        Export your data from your existing POS, then drop the file(s) here.
        We'll detect the format, show you a preview, and ingest in a few minutes.
      </p>

      <div className="mt-8">
        <UploadDropzone files={files} onFiles={(newFiles) => setFiles([...files, ...newFiles])} />
      </div>
    </div>
  );
}
