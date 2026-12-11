import { useState } from 'react';
import MobileSheet from '../mobile/MobileSheet.jsx';

const keyOf = (row, i, getRowKey) => (getRowKey ? getRowKey(row, i) : row.id ?? row._id ?? i);
const renderCell = (col, row) => (col.cell ? col.cell(row) : row[col.key]);

function IconOverflow() {
  return (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6h.01M12 12h.01M12 18h.01" />
    </svg>
  );
}

/**
 * Responsive data surface: a normal <table> at md+ (unchanged desktop look) and a
 * stacked card list below md. Columns carry a `priority` (primary=title line,
 * secondary=label/value rows, meta=small/muted) and optional `mobileHidden`.
 * `rowActions(row)` collapses into a bottom-sheet menu on mobile.
 */
export default function DataView({ rows, columns, getRowKey, onRowClick, rowActions, emptyState }) {
  const [actionRow, setActionRow] = useState(null);

  if (!rows || rows.length === 0) return emptyState || null;

  const primary = columns.filter((c) => c.priority === 'primary');
  const cardCols = columns.filter((c) => c.priority !== 'primary' && !c.mobileHidden);
  const actionsFor = (row) => (rowActions ? rowActions(row) : null);

  return (
    <div>
      {/* Desktop: table (md and up) */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-gray-500">
              {columns.map((c) => (
                <th key={c.key} className={`px-3 py-2 font-medium ${c.align === 'right' ? 'text-right' : ''}`}>{c.header}</th>
              ))}
              {rowActions && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr
                key={keyOf(row, i, getRowKey)}
                className={`border-b border-gray-100 ${onRowClick ? 'cursor-pointer hover:bg-gray-50' : ''}`}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={`px-3 py-2 ${c.align === 'right' ? 'text-right' : ''}`}>{renderCell(c, row)}</td>
                ))}
                {rowActions && (
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      aria-label="Actions"
                      onClick={(e) => { e.stopPropagation(); setActionRow(row); }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded text-gray-500 hover:bg-gray-100"
                    >
                      <IconOverflow />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile: cards (below md) */}
      <div data-testid="dataview-cards" className="space-y-2 md:hidden">
        {rows.map((row, i) => (
          <div
            key={keyOf(row, i, getRowKey)}
            data-testid="dataview-card"
            className={`rounded-xl border border-gray-200 bg-white p-3 ${onRowClick ? 'min-h-[44px] active:bg-gray-50' : ''}`}
            onClick={onRowClick ? () => onRowClick(row) : undefined}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-gray-900">
                  {primary.map((c) => renderCell(c, row))}
                </div>
                <div className="mt-1 space-y-0.5">
                  {cardCols.map((c) => (
                    <div key={c.key} className={`flex justify-between gap-3 ${c.priority === 'meta' ? 'text-xs text-gray-400' : 'text-sm text-gray-600'}`}>
                      <span className="text-gray-400">{c.header}</span>
                      <span className="text-right">{renderCell(c, row)}</span>
                    </div>
                  ))}
                </div>
              </div>
              {rowActions && (
                <button
                  type="button"
                  aria-label="Actions"
                  onClick={(e) => { e.stopPropagation(); setActionRow(row); }}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
                >
                  <IconOverflow />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Shared row-actions sheet */}
      <MobileSheet open={!!actionRow} onClose={() => setActionRow(null)} title="Actions">
        <div className="p-2">
          {actionRow && (actionsFor(actionRow) || []).map((a, ai) => (
            <button
              key={ai}
              type="button"
              onClick={() => { a.onSelect(actionRow); setActionRow(null); }}
              className={`flex min-h-[44px] w-full items-center px-4 text-left text-sm ${a.destructive ? 'text-red-600' : 'text-gray-800'}`}
            >
              {a.label}
            </button>
          ))}
        </div>
      </MobileSheet>
    </div>
  );
}
