import { OPS_TEMPLATES } from '../../config/opsTemplates.js';

/**
 * Shown in place of "No tasks yet" the moment a process has zero tasks —
 * right after "New process" creates one, or any other time a process is
 * edited down to nothing. An empty builder is the hardest moment in this
 * whole feature (task-7 brief): nothing to react to, nothing to edit, just a
 * blank row the owner has to invent. Three real starting points plus "Start
 * empty" replace that with something to edit instead of something to write.
 *
 * Choosing a template does NOT save anything — `onChoose` only updates this
 * process's LOCAL state (`OpsBuilder.jsx`'s `handleApplyTemplate`), the same
 * unsaved-until-Save state every other edit in this builder already lives in.
 * A template that wrote straight to the database would take away the one
 * thing the owner needs most here: the chance to edit before committing.
 * "Start empty" makes no state change at all beyond dismissing this picker —
 * the always-present "Add task" button below it (unaffected by this
 * component) is what actually starts a manual row.
 */
function IconTemplate({ className = 'h-5 w-5' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}

export default function TemplatePicker({ onChoose, onStartEmpty }) {
  return (
    <div className="space-y-3 rounded-lg border border-dashed border-gray-300 bg-surface-50 p-3">
      <div>
        <p className="text-sm font-semibold text-gray-900">Start from a template</p>
        <p className="text-xs text-gray-500">Pick the closest match, then edit anything before saving.</p>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {OPS_TEMPLATES.map((tpl) => (
          <button
            key={tpl.id}
            type="button"
            aria-label={`Use the ${tpl.name} template`}
            onClick={() => onChoose(tpl)}
            className="flex flex-col items-start gap-1 rounded-lg border border-gray-200 bg-white p-3 text-left transition hover:border-primary-400 hover:bg-primary-50"
          >
            <IconTemplate className="h-5 w-5 text-primary-500" />
            <span className="text-sm font-semibold text-gray-900">{tpl.name}</span>
            <span className="text-xs text-gray-500">{tpl.blurb}</span>
            <span className="mt-1 text-[11px] font-medium text-primary-600">
              {tpl.tasks.length} task{tpl.tasks.length === 1 ? '' : 's'}
            </span>
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onStartEmpty}
        className="text-xs font-semibold text-gray-500 underline decoration-dotted underline-offset-2 transition hover:text-gray-700"
      >
        Start empty
      </button>
    </div>
  );
}
