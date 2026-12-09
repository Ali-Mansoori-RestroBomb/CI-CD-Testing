import { useState } from 'react';

/**
 * Renders a page's content schema (server/src/cms/pure/schemas/, sent by the
 * API as JSON) as a form. The schema decides what is editable: copy is; a
 * free list can be added to, trimmed and reordered; a fixed list keeps its
 * length and order; a locked value is shown but never edited. The server
 * checks all of it again on save — this form only avoids offering what would
 * be refused.
 */

const INPUT = 'mt-1 w-full rounded border px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500';
const BUTTON = 'rounded border px-2 py-0.5 text-xs disabled:opacity-50';

/** "titleAccent" → "Title accent". */
export function labelFor(key) {
  const words = String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** ['faqs', 2, 'q'] → "faqs[2].q", the path format the server's violations use. */
export function pathString(parts) {
  return parts.reduce((s, p) => (typeof p === 'number' ? `${s}[${p}]` : s ? `${s}.${p}` : String(p)), '');
}

/** What a newly added item starts as. */
export function emptyValue(field) {
  if (field.type === 'group') {
    return Object.fromEntries(Object.entries(field.fields).map(([key, child]) => [key, emptyValue(child)]));
  }
  if (field.type === 'list') return [];
  if (field.type === 'locked') return undefined;
  if (field.type === 'cell') return false;
  return '';
}

function setAt(value, [head, ...rest], next) {
  if (head === undefined) return next;
  const base = Array.isArray(value) ? [...value] : { ...(value || {}) };
  base[head] = setAt(value?.[head], rest, next);
  return base;
}

/** Items that carry a locked field point at code: they can be trimmed, never added (the server refuses a new one). */
const keyedItems = (item) => item.type === 'locked'
  || (item.type === 'group' && Object.values(item.fields).some((f) => f.type === 'locked'));

const fieldId = (parts) => `content-${pathString(parts).replace(/[^\w-]/g, '-')}`;

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function Problems({ problems, path }) {
  const mine = problems.filter((p) => p.field === `content.${path}`);
  if (mine.length === 0) return null;
  return (
    <ul className="mt-1 text-xs text-red-600">
      {mine.map((p, i) => <li key={i}>{p.message}</li>)}
    </ul>
  );
}

function TextField({ field, label, value, parts, ctx }) {
  const v = typeof value === 'string' ? value : '';
  const id = fieldId(parts);
  const onChange = (e) => ctx.update(parts, e.target.value);
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm text-gray-600">
        <label htmlFor={id}>{label}{field.optional ? ' (optional)' : ''}</label>
        {field.max && (
          <span className={`text-xs ${v.length > field.max ? 'text-red-600' : 'text-gray-400'}`}>{v.length} / {field.max}</span>
        )}
      </div>
      {field.type === 'textarea' ? (
        <textarea id={id} className={`${INPUT} h-24`} value={v} onChange={onChange} disabled={ctx.disabled} />
      ) : (
        <input
          id={id}
          className={INPUT}
          value={v}
          onChange={onChange}
          disabled={ctx.disabled}
          placeholder={field.type === 'url' ? '/pricing or https://…' : undefined}
        />
      )}
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </div>
  );
}

function ImageField({ field, label, value, parts, ctx }) {
  const [uploading, setUploading] = useState(false);
  const [uploadFailed, setUploadFailed] = useState(false);
  const v = typeof value === 'string' ? value : '';
  const id = fieldId(parts);

  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadFailed(false);
    try {
      ctx.update(parts, await ctx.uploadImage(await readAsDataUrl(file)));
    } catch {
      setUploadFailed(true);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <label htmlFor={id} className="block text-sm text-gray-600">{label}{field.optional ? ' (optional)' : ''}</label>
      <input id={id} className={INPUT} value={v} onChange={(e) => ctx.update(parts, e.target.value)} disabled={ctx.disabled} placeholder="https://…" />
      {ctx.uploadImage && (
        <label className="mt-1 inline-block text-xs text-gray-600">
          {uploading ? 'Uploading…' : 'Upload an image'}
          <input type="file" accept="image/*" className="ml-2" onChange={upload} disabled={ctx.disabled || uploading} />
        </label>
      )}
      {uploadFailed && <p className="mt-1 text-xs text-red-600">The upload failed. The field is unchanged.</p>}
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </div>
  );
}

/** A comparison-table cell: included, not included, or a short amount. */
function CellField({ field, label, value, parts, ctx }) {
  const kind = value === true ? 'yes' : value === false ? 'no' : 'text';
  const id = fieldId(parts);
  const amount = typeof value === 'string' ? value : '';
  const choose = (e) => {
    const next = e.target.value;
    ctx.update(parts, next === 'yes' ? true : next === 'no' ? false : '');
  };
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-gray-600">{label}</label>
      <div className="mt-1 flex gap-2">
        <select id={id} className="rounded border px-2 py-2 disabled:bg-gray-100 disabled:text-gray-500" value={kind} onChange={choose} disabled={ctx.disabled}>
          <option value="yes">Included</option>
          <option value="no">Not included</option>
          <option value="text">Amount…</option>
        </select>
        {kind === 'text' && (
          <input
            aria-label={`${label} amount`}
            className={INPUT}
            value={amount}
            maxLength={field.max}
            placeholder="Up to 10"
            onChange={(e) => ctx.update(parts, e.target.value)}
            disabled={ctx.disabled}
          />
        )}
      </div>
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </div>
  );
}

function LockedField({ label, value }) {
  return (
    <div>
      <span className="block text-sm text-gray-600">{label}</span>
      <span className="mt-1 inline-block rounded bg-gray-100 px-2 py-1 font-mono text-xs text-gray-500" title="Set by the site code">
        {typeof value === 'string' ? value : JSON.stringify(value)}
      </span>
    </div>
  );
}

function GroupField({ field, label, value, parts, ctx }) {
  return (
    <fieldset className="space-y-3 rounded border p-3">
      <legend className="px-1 text-sm font-medium text-gray-700">{label}</legend>
      {Object.entries(field.fields).map(([key, child]) => (
        <Field key={key} field={child} label={labelFor(key)} value={value?.[key]} parts={[...parts, key]} ctx={ctx} />
      ))}
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </fieldset>
  );
}

function ListField({ field, label, value, parts, ctx }) {
  const items = Array.isArray(value) ? value : [];
  const free = !field.fixed;
  const canAdd = free && !keyedItems(field.item) && (field.max === null || items.length < field.max);
  const setItems = (next) => ctx.update(parts, next);
  const move = (from, to) => {
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setItems(next);
  };

  return (
    <fieldset className="space-y-2 rounded border p-3">
      <legend className="px-1 text-sm font-medium text-gray-700">
        {label}
        {field.fixed && <span className="ml-2 text-xs font-normal text-gray-500">Set by the site code — wording only</span>}
      </legend>
      {items.map((item, i) => {
        const itemLabel = `${label} ${i + 1}`;
        return (
          <div key={i} className="space-y-2 rounded border border-gray-200 bg-gray-50 p-2">
            <Field field={field.item} label={itemLabel} value={item} parts={[...parts, i]} ctx={ctx} />
            {free && (
              <div className="flex gap-2">
                <button type="button" className={BUTTON} disabled={ctx.disabled || i === 0} aria-label={`Move ${itemLabel} up`} onClick={() => move(i, i - 1)}>
                  Move up
                </button>
                <button type="button" className={BUTTON} disabled={ctx.disabled || i === items.length - 1} aria-label={`Move ${itemLabel} down`} onClick={() => move(i, i + 1)}>
                  Move down
                </button>
                <button type="button" className={BUTTON} disabled={ctx.disabled} aria-label={`Remove ${itemLabel}`} onClick={() => setItems(items.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
            )}
          </div>
        );
      })}
      {canAdd && (
        <button type="button" className={BUTTON} disabled={ctx.disabled} onClick={() => setItems([...items, emptyValue(field.item)])}>
          Add to {label}
        </button>
      )}
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </fieldset>
  );
}

function Field(props) {
  switch (props.field.type) {
    case 'text':
    case 'textarea':
    case 'url':
      return <TextField {...props} />;
    case 'image':
      return <ImageField {...props} />;
    case 'cell':
      return <CellField {...props} />;
    case 'locked':
      return <LockedField {...props} />;
    case 'group':
      return <GroupField {...props} />;
    case 'list':
      return <ListField {...props} />;
    default:
      return null;
  }
}

export default function SchemaForm({ schema, value, onChange, disabled = false, problems = [], uploadImage }) {
  const ctx = { disabled, problems, uploadImage, update: (parts, next) => onChange(setAt(value, parts, next)) };
  return (
    <div className="space-y-4">
      {schema.tokens?.length > 0 && (
        <p className="text-xs text-gray-500">
          You can write {schema.tokens.map((t) => `{${t}}`).join(', ')} — the site fills these in when it builds.
        </p>
      )}
      {Object.entries(schema.fields).map(([key, field]) => (
        <Field key={key} field={field} label={labelFor(key)} value={value?.[key]} parts={[key]} ctx={ctx} />
      ))}
    </div>
  );
}
