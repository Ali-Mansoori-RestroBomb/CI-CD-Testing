/**
 * Single message in Ask panel — user bubble, or assistant with status, answer, actions, follow-ups.
 * Styling aligned with modern assistant UIs (clear hierarchy, readable type, restrained color).
 */
function formatAnswer(text) {
  if (!text || typeof text !== 'string') return text;
  return text.replace(/\nFOLLOW_UPS:\s*\[.*\]\s*$/s, '').trim();
}

function formatInline(str) {
  if (!str) return null;
  const parts = str.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-zinc-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function renderAssistantContent(text) {
  const cleaned = formatAnswer(text);
  if (!cleaned) return null;

  return cleaned.split(/\n\n+/).map((para, pi) => {
    const trimmed = para.trim();
    if (!trimmed) return null;

    const lines = para.split('\n');
    const rawLines = lines.map((l) => l.trim()).filter(Boolean);
    const listLike = rawLines.length > 0 && rawLines.every((l) => /^[-*•]\s+/.test(l));

    if (listLike) {
      return (
        <ul key={pi} className="my-1 list-none space-y-2 pl-0">
          {lines
            .map((l) => l.trim())
            .filter(Boolean)
            .map((line, li) => (
              <li key={li} className="flex gap-2.5 text-[15px] leading-snug text-zinc-700">
                <span
                  className="mt-2 h-1 w-1 shrink-0 rounded-full bg-zinc-400"
                  aria-hidden
                />
                <span>{formatInline(line.replace(/^[-*•]\s+/, ''))}</span>
              </li>
            ))}
        </ul>
      );
    }

    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch && lines.length === 1) {
      const level = hMatch[1].length;
      const cls =
        level === 1
          ? 'mt-1 text-base font-semibold tracking-tight text-zinc-900'
          : 'text-[15px] font-semibold text-zinc-900';
      return (
        <p key={pi} className={cls}>
          {formatInline(hMatch[2])}
        </p>
      );
    }

    return (
      <p key={pi} className="whitespace-pre-wrap text-[15px] leading-[1.65] text-zinc-700">
        {formatInline(trimmed)}
      </p>
    );
  });
}

function IconThinking() {
  return (
      <svg className="h-3.5 w-3.5 shrink-0 text-zinc-400" fill="none" viewBox="0 0 24 24" aria-hidden>
      <path
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H8.25m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H12m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z"
      />
    </svg>
  );
}

function IconTool() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0 text-zinc-400" fill="none" viewBox="0 0 24 24" aria-hidden>
      <path
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
      />
    </svg>
  );
}

function IconCheck() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0 text-emerald-500" fill="none" viewBox="0 0 24 24" aria-hidden>
      <path
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
      />
    </svg>
  );
}

function IconEscalate() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0 text-zinc-400" fill="none" viewBox="0 0 24 24" aria-hidden>
      <path
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.75 3v11.25A2.25 2.25 0 006 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3"
      />
    </svg>
  );
}

function StatusIcon({ type }) {
  switch (type) {
    case 'thinking':
      return <IconThinking />;
    case 'tool':
      return <IconTool />;
    case 'tool_result':
      return <IconCheck />;
    case 'escalate':
      return <IconEscalate />;
    default:
      return <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-300" aria-hidden />;
  }
}

function StatusRow({ status }) {
  const isResult = status.type === 'tool_result';
  return (
    <div
      className={`flex items-start gap-2 py-0.5 text-[12px] leading-snug ${
        isResult ? 'text-zinc-500' : 'text-zinc-500'
      }`}
    >
      <span className="mt-0.5">
        <StatusIcon type={status.type} />
      </span>
      <span className="min-w-0 flex-1">
        {status.message}
        {status.type === 'thinking' && (
          <span className="ml-0.5 inline-flex gap-0.5" aria-hidden>
            <span className="inline-block h-1 w-1 animate-bounce rounded-full bg-zinc-400 [animation-delay:-0.2s]" />
            <span className="inline-block h-1 w-1 animate-bounce rounded-full bg-zinc-400 [animation-delay:-0.1s]" />
            <span className="inline-block h-1 w-1 animate-bounce rounded-full bg-zinc-400" />
          </span>
        )}
      </span>
    </div>
  );
}

function StreamingCursor() {
  return (
    <span className="ml-0.5 inline-flex h-4 w-0.5 translate-y-0.5 animate-pulse rounded-full bg-primary-500 align-middle" />
  );
}

function ActionCard({ action, onConfirm, onDismiss }) {
  if (action.status === 'done') {
    return (
      <div className="mt-3 rounded-xl border border-emerald-200/80 bg-emerald-50/80 px-3.5 py-2.5 text-sm text-emerald-900">
        Done — {action.label}
      </div>
    );
  }
  if (action.status === 'failed') {
    return (
      <div className="mt-3 rounded-xl border border-red-200/80 bg-red-50/80 px-3.5 py-2.5 text-sm text-red-900">
        Failed — {action.label}
      </div>
    );
  }
  if (action.status === 'dismissed') return null;

  return (
    <div className="mt-3 rounded-xl border border-zinc-200 bg-white px-3.5 py-3 shadow-sm">
      <div className="mb-2.5 text-sm font-medium text-zinc-800">{action.label}</div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onConfirm}
          className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800"
        >
          Confirm
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

export default function AskMessage({
  message,
  role: legacyRole,
  children,
  className = '',
  onConfirmAction,
  onDismissAction,
  onFollowUp,
}) {
  if (message) {
    if (message.role === 'user') {
      return (
        <div className={`mb-5 flex justify-end ${className}`}>
          <div className="max-w-[min(85%,28rem)] rounded-[1.25rem] rounded-br-md bg-zinc-800 px-4 py-2.5 text-[15px] leading-relaxed text-zinc-50 shadow-sm ring-1 ring-zinc-900/20">
            {message.content}
          </div>
        </div>
      );
    }

    const hasStatuses = message.statuses?.length > 0;
    const hasBody =
      message.content != null && message.content !== '' && formatAnswer(message.content);

    return (
      <div className={`mb-5 max-w-full ${className}`}>
        <div className="flex gap-3">
          <div
            className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary-500 to-primary-600 text-[10px] font-bold tracking-tight text-white shadow-sm"
            aria-hidden
          >
            AI
          </div>
          <div className="min-w-0 flex-1">
            {hasStatuses && (
              <div className="mb-2 rounded-xl border border-zinc-100 bg-zinc-50/90 px-3 py-2">
                {message.statuses.map((s, i) => (
                  <StatusRow key={i} status={s} />
                ))}
              </div>
            )}
            {(hasBody || message.streaming) && (
              <div className="rounded-2xl rounded-tl-md border border-zinc-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                {hasBody && <div className="space-y-1">{renderAssistantContent(message.content)}</div>}
                {message.streaming && !hasBody && (
                  <div className="flex items-center gap-2 py-1 text-sm text-zinc-400">
                    <span className="inline-flex gap-1">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-300 [animation-duration:0.6s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-300 [animation-duration:0.6s] [animation-delay:0.1s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-300 [animation-duration:0.6s] [animation-delay:0.2s]" />
                    </span>
                    <span>Thinking</span>
                  </div>
                )}
                {message.streaming && hasBody && <StreamingCursor />}
              </div>
            )}
            {message.error && !message.content && (
              <p className="mt-2 text-sm text-red-600">Something went wrong. Please try again.</p>
            )}
            {message.actions?.map((action) => (
              <ActionCard
                key={action.id || action.tool}
                action={action}
                onConfirm={() => onConfirmAction?.(action)}
                onDismiss={() => onDismissAction?.(action)}
              />
            ))}
            {message.followUps?.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {message.followUps.map((text) => (
                  <button
                    key={text}
                    type="button"
                    onClick={() => onFollowUp?.(text)}
                    className="rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 text-left text-[13px] font-medium text-zinc-700 shadow-sm transition hover:border-zinc-300 hover:bg-zinc-50 hover:shadow"
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const isUser = legacyRole === 'user';
  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'} ${className}`}>
      <div
        className={`max-w-[90%] rounded-2xl px-4 py-2 text-sm leading-relaxed ${
          isUser
            ? 'bg-zinc-900 text-white shadow-sm'
            : 'border border-zinc-200 bg-white text-zinc-800 shadow-sm'
        }`}
      >
        {children}
      </div>
    </div>
  );
}
