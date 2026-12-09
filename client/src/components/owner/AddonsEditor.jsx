import { useId } from 'react';
import OptionSizeLinks from './OptionSizeLinks.jsx';

// ---------------------------------------------------------------------------
// ID generation — crypto.randomUUID when available, index-based fallback
// ---------------------------------------------------------------------------
let _seq = 0;
function genId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${++_seq}-${Date.now()}`;
}

// ---------------------------------------------------------------------------
// canonical mapping helper
// ---------------------------------------------------------------------------
function canonicalize(group) {
  const isSingle = group.max === 1;
  const max = isSingle ? 1 : Math.max(2, group.options.length);
  const min = group.required ? 1 : 0;
  return { ...group, min, max };
}

// ---------------------------------------------------------------------------
// Inline SVG — plus icon
// ---------------------------------------------------------------------------
function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Inline SVG — trash/remove icon (used for group remove)
// ---------------------------------------------------------------------------
function TrashIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// OptionRow — single add-on option with label + price + optional prep link
// Fix 4: use option.id (stable) instead of index in DOM id suffix
// Fix 3: removed dead _empty reference; just render option.priceAdjust
// ---------------------------------------------------------------------------
function OptionRow({ option, groupIndex, optionIndex, onUpdate, onRemove, labelId, priceId, preparations }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
      <input
        id={labelId}
        aria-label="option label"
        type="text"
        value={option.label}
        placeholder="Option name"
        onChange={(e) => onUpdate(groupIndex, optionIndex, 'label', e.target.value)}
        style={{
          flex: 1,
          minWidth: '100px',
          padding: '7px 9px',
          border: '1px solid #e2e8f0',
          borderRadius: '7px',
          fontSize: '13px',
          color: '#0f172a',
          backgroundColor: '#fff',
          minHeight: '36px',
          outline: 'none',
        }}
        onFocus={(e) => { e.target.style.borderColor = '#2563eb'; e.target.style.boxShadow = '0 0 0 3px rgba(37,99,235,0.12)'; }}
        onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; e.target.style.boxShadow = 'none'; }}
      />
      <span style={{ fontSize: '13px', color: '#64748b', whiteSpace: 'nowrap' }}>+₹</span>
      <input
        id={priceId}
        aria-label="option price"
        type="number"
        value={option.priceAdjust}
        placeholder="0"
        min="0"
        onChange={(e) => onUpdate(groupIndex, optionIndex, 'priceAdjust', e.target.value === '' ? 0 : Number(e.target.value))}
        style={{
          width: '64px',
          padding: '7px 9px',
          border: '1px solid #e2e8f0',
          borderRadius: '7px',
          fontSize: '13px',
          color: '#0f172a',
          backgroundColor: '#fff',
          minHeight: '36px',
          outline: 'none',
        }}
        onFocus={(e) => { e.target.style.borderColor = '#2563eb'; e.target.style.boxShadow = '0 0 0 3px rgba(37,99,235,0.12)'; }}
        onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; e.target.style.boxShadow = 'none'; }}
      />
      <span style={{ fontSize: '12px', color: '#64748b', whiteSpace: 'nowrap' }} title="Price when the spot is in the AC zone — blank follows the item's zone rule">AC ₹</span>
      <input
        aria-label="option AC price"
        type="number"
        value={option.zonePriceAc ?? ''}
        placeholder="auto"
        min="0"
        onChange={(e) => onUpdate(groupIndex, optionIndex, 'zonePriceAc', e.target.value)}
        style={{
          width: '64px',
          padding: '7px 9px',
          border: '1px solid #e2e8f0',
          borderRadius: '7px',
          fontSize: '13px',
          color: '#0f172a',
          backgroundColor: '#fff',
          minHeight: '36px',
          outline: 'none',
        }}
        onFocus={(e) => { e.target.style.borderColor = '#2563eb'; e.target.style.boxShadow = '0 0 0 3px rgba(37,99,235,0.12)'; }}
        onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; e.target.style.boxShadow = 'none'; }}
      />
      {preparations && preparations.length > 0 && (
        <select
          aria-label="links to prep"
          value={option.preparationId || ''}
          onChange={(e) => onUpdate(groupIndex, optionIndex, 'preparationId', e.target.value)}
          style={{
            padding: '7px 6px',
            border: '1px solid #e2e8f0',
            borderRadius: '7px',
            fontSize: '12px',
            color: '#475569',
            backgroundColor: '#fff',
            minHeight: '36px',
            outline: 'none',
            maxWidth: '130px',
          }}
          onFocus={(e) => { e.target.style.borderColor = '#2563eb'; }}
          onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; }}
        >
          <option value="">— no prep —</option>
          {preparations.map((p) => (
            <option key={p._id} value={p._id}>{p.name}</option>
          ))}
        </select>
      )}
      <button
        type="button"
        onClick={() => onRemove(groupIndex, optionIndex)}
        aria-label={`Remove option ${option.label || optionIndex + 1}`}
        style={{
          color: '#dc2626',
          background: 'none',
          border: '1px solid transparent',
          borderRadius: '6px',
          fontSize: '16px',
          fontWeight: '800',
          padding: '4px 8px',
          cursor: 'pointer',
          lineHeight: 1,
          minWidth: '32px',
          minHeight: '32px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'background 150ms ease',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = '#fef2f2'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
      >
        ×
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GroupCard — one modifier group
// ---------------------------------------------------------------------------
function GroupCard({ group, groupIndex, onChange, onRemoveGroup, nameInputId, requiredCheckId, preparations, priceVariants, ingredients }) {
  const isSingle = group.max === 1;

  function updateGroup(patch) {
    const updated = canonicalize({ ...group, ...patch });
    onChange(groupIndex, updated);
  }

  function handleNameChange(e) {
    updateGroup({ name: e.target.value });
  }

  function handleRequiredChange(e) {
    updateGroup({ required: e.target.checked });
  }

  function handleSingle() {
    updateGroup({ max: 1 });
  }

  function handleMultiple() {
    updateGroup({ max: Math.max(2, group.options.length) });
  }

  function handleAddOption() {
    const newOption = { id: genId(), label: '', priceAdjust: 0 };
    const newOptions = [...group.options, newOption];
    const updated = canonicalize({ ...group, options: newOptions });
    onChange(groupIndex, updated);
  }

  function handleUpdateOption(gIdx, oIdx, field, value) {
    const newOptions = group.options.map((o, i) =>
      i === oIdx ? { ...o, [field]: value } : o
    );
    const updated = canonicalize({ ...group, options: newOptions });
    onChange(groupIndex, updated);
  }

  function handleRemoveOption(gIdx, oIdx) {
    const newOptions = group.options.filter((_, i) => i !== oIdx);
    const updated = canonicalize({ ...group, options: newOptions });
    onChange(groupIndex, updated);
  }

  const activeStyle = {
    border: '0',
    borderRadius: '6px',
    padding: '5px 12px',
    fontSize: '12px',
    fontWeight: '800',
    cursor: 'pointer',
    minHeight: '30px',
    transition: 'background 150ms ease, color 150ms ease',
  };

  return (
    <div style={{
      background: '#fff',
      border: '1px solid #dbeafe',
      borderRadius: '10px',
      padding: '12px',
      marginBottom: '10px',
    }}>
      {/* Group header row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px', flexWrap: 'wrap' }}>
        {/* Group name input */}
        <input
          id={nameInputId}
          aria-label="group name"
          type="text"
          value={group.name}
          placeholder="Group name (e.g. Roti type)"
          onChange={handleNameChange}
          style={{
            flex: '1 1 140px',
            padding: '8px 10px',
            border: '1px solid #e2e8f0',
            borderRadius: '8px',
            fontSize: '14px',
            fontWeight: '700',
            color: '#0f172a',
            backgroundColor: '#fff',
            minHeight: '40px',
            outline: 'none',
          }}
          onFocus={(e) => { e.target.style.borderColor = '#2563eb'; e.target.style.boxShadow = '0 0 0 3px rgba(37,99,235,0.12)'; }}
          onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; e.target.style.boxShadow = 'none'; }}
        />

        {/* Required checkbox */}
        <label
          htmlFor={requiredCheckId}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '12px',
            color: '#0f172a',
            fontWeight: '700',
            cursor: 'pointer',
            userSelect: 'none',
            whiteSpace: 'nowrap',
            minHeight: '44px',
          }}
        >
          <input
            id={requiredCheckId}
            aria-label="Required"
            type="checkbox"
            checked={group.required}
            onChange={handleRequiredChange}
            style={{ width: '15px', height: '15px', cursor: 'pointer', accentColor: '#2563eb' }}
          />
          Required
        </label>

        {/* Single / Multiple toggle */}
        <div
          role="group"
          aria-label="Selection mode"
          style={{
            display: 'flex',
            background: '#f1f5f9',
            borderRadius: '8px',
            padding: '2px',
            gap: '0',
          }}
        >
          <button
            type="button"
            role="button"
            onClick={handleSingle}
            aria-pressed={isSingle}
            style={{
              ...activeStyle,
              background: isSingle ? '#111' : 'transparent',
              color: isSingle ? '#fff' : '#64748b',
            }}
          >
            Single
          </button>
          <button
            type="button"
            role="button"
            onClick={handleMultiple}
            aria-pressed={!isSingle}
            style={{
              ...activeStyle,
              background: !isSingle ? '#111' : 'transparent',
              color: !isSingle ? '#fff' : '#64748b',
            }}
          >
            Multiple
          </button>
        </div>

        {/* Remove group button */}
        <button
          type="button"
          onClick={() => onRemoveGroup(groupIndex)}
          aria-label={`Remove group ${group.name || groupIndex + 1}`}
          title="Remove this group"
          style={{
            color: '#dc2626',
            background: 'none',
            border: '1px solid transparent',
            borderRadius: '6px',
            padding: '5px 7px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '32px',
            transition: 'background 150ms ease',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = '#fef2f2'; e.currentTarget.style.borderColor = '#fecaca'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; e.currentTarget.style.borderColor = 'transparent'; }}
        >
          <TrashIcon />
        </button>
      </div>

      {/* Option rows — Fix 4: use option.id in DOM id suffix for stable for/id linkage */}
      {group.options.map((option, oIdx) => (
        <div key={option.id}>
          <OptionRow
            option={option}
            groupIndex={groupIndex}
            optionIndex={oIdx}
            onUpdate={handleUpdateOption}
            onRemove={handleRemoveOption}
            labelId={`${nameInputId}-opt-label-${option.id}`}
            priceId={`${nameInputId}-opt-price-${option.id}`}
            preparations={preparations}
          />
          {/* Size scoping + per-size stock (#11) — only for items that have sizes. */}
          {priceVariants.length > 1 && (
            <OptionSizeLinks
              option={option}
              priceVariants={priceVariants}
              ingredients={ingredients}
              onUpdate={(field, val) => handleUpdateOption(groupIndex, oIdx, field, val)}
            />
          )}
        </div>
      ))}

      {/* Add option button */}
      <button
        type="button"
        onClick={handleAddOption}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '5px',
          background: '#f1f5f9',
          border: '1px solid #e2e8f0',
          color: '#0f172a',
          borderRadius: '7px',
          padding: '6px 11px',
          fontSize: '12px',
          fontWeight: '800',
          cursor: 'pointer',
          marginTop: '4px',
          minHeight: '34px',
          transition: 'background 150ms ease',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = '#e2e8f0'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = '#f1f5f9'; }}
      >
        <PlusIcon />
        Add option
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// AddonsEditor — FULLY CONTROLLED component
// Fix 1: No local groups state. Renders directly from `value` prop.
//         Every mutation computes next array from `value` and calls onChange(next).
// Fix 2: New-group creation goes through canonicalize so all emits are canonical.
// Props:
//   value:        ModifierGroup[]            — controlled groups array (source of truth)
//   onChange:     (groups: ModifierGroup[]) => void
//   preparations: { _id: string, name: string }[]  — optional; when non-empty each option row
//                 shows a small "links to prep" select that sets option.preparationId
// ---------------------------------------------------------------------------
export default function AddonsEditor({ value = [], onChange, preparations = [], priceVariants = [], ingredients = [] }) {
  const baseId = useId();

  // Fix 1: read directly from value prop — no local snapshot
  const groups = value;

  function handleAddGroup() {
    // Fix 2: route new group through canonicalize so invariants hold
    const newGroup = canonicalize({
      id: genId(),
      name: '',
      required: false,
      min: 0,
      max: 1,          // Single by default → canonicalize sets max=1, min=0
      options: [],
    });
    onChange([...groups, newGroup]);
  }

  function handleGroupChange(groupIndex, updatedGroup) {
    const next = groups.map((g, i) => (i === groupIndex ? updatedGroup : g));
    onChange(next);
  }

  function handleRemoveGroup(groupIndex) {
    onChange(groups.filter((_, i) => i !== groupIndex));
  }

  return (
    <div style={{ border: '2px solid #bfdbfe', borderRadius: '12px', padding: '14px', background: '#eff6ff' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
        <div style={{ fontSize: '14px', fontWeight: '900', color: '#0f172a' }}>Add-ons &amp; choices</div>
        <button
          type="button"
          onClick={handleAddGroup}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: '#2563eb',
            color: '#fff',
            border: '0',
            borderRadius: '8px',
            padding: '7px 12px',
            fontSize: '13px',
            fontWeight: '800',
            cursor: 'pointer',
            minHeight: '36px',
            transition: 'background 150ms ease',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = '#1d4ed8'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = '#2563eb'; }}
        >
          <PlusIcon />
          Add a group
        </button>
      </div>

      {/* Help text */}
      <p style={{ fontSize: '12px', color: '#475569', lineHeight: '1.5', marginBottom: '12px', margin: '0 0 12px 0' }}>
        Named choice groups — like &quot;Roti type&quot; or &quot;Extras&quot;. Make it{' '}
        <strong style={{ color: '#0f172a' }}>Required</strong> (customer must pick) or optional, and{' '}
        <strong style={{ color: '#0f172a' }}>Single</strong> (pick one) or{' '}
        <strong style={{ color: '#0f172a' }}>Multiple</strong>. Each option has your own label + price.
      </p>

      {/* Group cards */}
      {groups.length === 0 && (
        <div style={{
          textAlign: 'center',
          padding: '20px',
          color: '#94a3b8',
          fontSize: '13px',
          border: '1px dashed #bfdbfe',
          borderRadius: '8px',
          background: '#fff',
        }}>
          No groups yet — click <strong>Add a group</strong> to start.
        </div>
      )}

      {groups.map((group, gIdx) => (
        <GroupCard
          key={group.id}
          group={group}
          groupIndex={gIdx}
          onChange={handleGroupChange}
          onRemoveGroup={handleRemoveGroup}
          nameInputId={`${baseId}-g${gIdx}-name`}
          requiredCheckId={`${baseId}-g${gIdx}-req`}
          preparations={preparations}
          priceVariants={priceVariants}
          ingredients={ingredients}
        />
      ))}
    </div>
  );
}
