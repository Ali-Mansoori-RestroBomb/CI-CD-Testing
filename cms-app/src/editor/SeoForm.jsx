import { useState } from 'react';

/**
 * The SEO Settings tab, shared by the static-page and blog editors. Blank
 * fields fall back to the code default (shown as the placeholder); the
 * server (server/src/cms/pure/seoRules.js) owns the rules, this form only
 * shows what they said.
 */

export const EMPTY_SEO = {
  metaTitle: '', metaDescription: '', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false,
};

const INPUT = 'mt-1 w-full rounded border px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500';
const LIMITS = { metaTitle: 60, metaDescription: 160 };
const SITE = 'https://restrobomb.com';

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export default function SeoForm({ value, onChange, path, defaults = {}, disabled = false, problems = [], uploadImage }) {
  const [uploading, setUploading] = useState(false);
  const v = { ...EMPTY_SEO, ...value };
  const set = (key) => (e) => onChange({ ...v, [key]: key === 'noindex' ? e.target.checked : e.target.value });
  const effective = (key, fallback = '') => String(v[key] || '').trim() || defaults[key] || fallback;

  const title = effective('metaTitle');
  const description = effective('metaDescription');
  const ogTitle = effective('ogTitle', title);
  const ogDescription = effective('ogDescription', description);
  const selfUrl = `${SITE}${path}`;

  const problemsFor = (key) => problems.filter((p) => p.field === key);

  // A render helper, not a component: a component defined in render would
  // remount on every keystroke and drop the input's focus.
  const text = (key, label, { multiline = false, placeholder = defaults[key] || '', hint } = {}) => (
    <div key={key}>
      <label className="block">
        <span className="flex items-baseline justify-between text-sm text-gray-600">
          {label}
          {LIMITS[key] && (
            <span className={`text-xs ${effective(key).length > LIMITS[key] ? 'text-red-600' : 'text-gray-400'}`}>
              {effective(key).length} / {LIMITS[key]}
            </span>
          )}
        </span>
        {multiline ? (
          <textarea className={`${INPUT} h-20`} value={v[key]} placeholder={placeholder} onChange={set(key)} disabled={disabled} />
        ) : (
          <input className={INPUT} value={v[key]} placeholder={placeholder} onChange={set(key)} disabled={disabled} />
        )}
      </label>
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
      {problemsFor(key).map((p, i) => <p key={i} className="mt-1 text-xs text-red-700">{p.message}</p>)}
    </div>
  );

  async function upload(e) {
    const file = e.target.files?.[0];
    if (!file || !uploadImage) return;
    setUploading(true);
    try {
      onChange({ ...v, ogImage: await uploadImage(await readAsDataUrl(file)) });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-4">
        {text('metaTitle', 'Meta title', { hint: '"| RestroBomb" is added automatically — do not type it.' })}
        {text('metaDescription', 'Meta description', { multiline: true })}
        {text('canonical', 'Canonical URL', { placeholder: selfUrl, hint: 'Leave blank to use this page’s own address.' })}
        {text('ogTitle', 'Social title', { placeholder: defaults.ogTitle || title })}
        {text('ogDescription', 'Social description', { multiline: true, placeholder: defaults.ogDescription || description })}
        <div>
          {text('ogImage', 'Social image URL', { placeholder: `${SITE}/og.png` })}
          {uploadImage && !disabled && (
            <label className="mt-2 inline-block cursor-pointer rounded border px-3 py-1 text-sm">
              {uploading ? 'Uploading…' : 'Upload social image'}
              <input type="file" accept="image/*" className="sr-only" onChange={upload} disabled={uploading} />
            </label>
          )}
        </div>
        <div>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={v.noindex} onChange={set('noindex')} disabled={disabled} />
            Hide from search engines (noindex, and leave out of the sitemap)
          </label>
          {problemsFor('noindex').map((p, i) => <p key={i} className="mt-1 text-xs text-red-700">{p.message}</p>)}
        </div>
      </div>

      <div className="space-y-4">
        <section aria-label="Google result preview" className="rounded-lg border bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-gray-400">Google result preview</p>
          <p className="mt-2 text-sm text-gray-600">{`restrobomb.com${path === '/' ? '' : path}`}</p>
          <p className="text-lg text-blue-800">{`${title} | RestroBomb`}</p>
          <p className="text-sm text-gray-600">{description}</p>
        </section>
        <section aria-label="Social card preview" className="overflow-hidden rounded-lg border bg-white">
          {v.ogImage
            ? <img src={v.ogImage} alt="" className="h-40 w-full object-cover" />
            : <div className="flex h-40 items-center justify-center bg-gray-100 text-sm text-gray-400">Site default image</div>}
          <div className="p-3">
            <p className="font-semibold text-gray-900">{ogTitle}</p>
            <p className="text-sm text-gray-600">{ogDescription}</p>
          </div>
        </section>
        <p className="text-xs text-gray-500">
          Tokens: {'{priceFrom}'}, {'{pricePeriod}'}, {'{priceLine}'}, {'{outletsLive}'} — filled in when the site builds.
        </p>
      </div>
    </div>
  );
}
