import { useMemo } from 'react';

/**
 * Renders plain text with simple markdown: **bold**, *italic*, `code`.
 * Safe for user/assistant content; no raw HTML.
 */
export default function ChatMessageContent({ text, className = '' }) {
  const segments = useMemo(() => {
    if (typeof text !== 'string' || !text) return [];
    const result = [];
    let remaining = text;
    const boldRe = /\*\*([^*]+)\*\*/g;
    const italicRe = /\*([^*]+)\*/g;
    const codeRe = /`([^`]+)`/g;
    const combinedRe = /\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g;

    let lastIndex = 0;
    let match;
    while ((match = combinedRe.exec(remaining)) !== null) {
      if (match.index > lastIndex) {
        result.push({ type: 'text', content: remaining.slice(lastIndex, match.index) });
      }
      if (match[1] !== undefined) {
        result.push({ type: 'bold', content: match[1] });
      } else if (match[2] !== undefined) {
        result.push({ type: 'italic', content: match[2] });
      } else if (match[3] !== undefined) {
        result.push({ type: 'code', content: match[3] });
      }
      lastIndex = combinedRe.lastIndex;
    }
    if (lastIndex < remaining.length) {
      result.push({ type: 'text', content: remaining.slice(lastIndex) });
    }
    return result;
  }, [text]);

  if (segments.length === 0) return null;

  return (
    <span className={className}>
      {segments.map((seg, i) => {
        if (seg.type === 'text') return <span key={i}>{seg.content}</span>;
        if (seg.type === 'bold') return <strong key={i} className="font-semibold">{seg.content}</strong>;
        if (seg.type === 'italic') return <em key={i} className="italic">{seg.content}</em>;
        if (seg.type === 'code') return <code key={i} className="rounded bg-black/10 px-1 py-0.5 font-mono text-xs">{seg.content}</code>;
        return <span key={i}>{seg.content}</span>;
      })}
    </span>
  );
}
