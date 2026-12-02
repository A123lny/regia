"use client";

// Icona ? con popover di help contestuale.
// Il body dei testi help usa markdown leggero (**bold**, bullet, ecc).
// Un render inline sicuro trasforma **x** -> <strong>, backtick -> <code>,
// bullet "• " / "- " a inizio riga -> lista visuale.

import { useState } from "react";
import { HelpCircle, X } from "lucide-react";
import { getHelpEntry } from "./help-content";

function renderHelpInline(text: string): React.ReactNode {
  // Split per riga, poi markdown inline su ogni riga. Sicuro: regex-only.
  const lines = text.split("\n");
  return lines.map((line, i) => {
    const bulletMatch = line.match(/^(\s*)([•\-*])\s+(.*)$/);
    const content = bulletMatch ? bulletMatch[3]! : line;
    const inline = renderInline(content);
    if (bulletMatch) {
      return (
        <div key={i} className="flex gap-2">
          <span className="text-text-muted">•</span>
          <span>{inline}</span>
        </div>
      );
    }
    if (line.trim() === "") return <div key={i} className="h-2" />;
    return (
      <div key={i} className="mb-1">
        {inline}
      </div>
    );
  });
}

function renderInline(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  const re = /(\*\*[^*\n]+\*\*)|(`[^`\n]+`)/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > lastIndex) parts.push(text.slice(lastIndex, m.index));
    const token = m[0];
    if (token.startsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`")) {
      parts.push(
        <code key={key++} className="rounded bg-surface-muted px-1 text-[12px]">
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = m.index + token.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

export function HelpButton({ pageKey }: { pageKey: string }) {
  const [open, setOpen] = useState(false);
  const entry = getHelpEntry(pageKey);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-md p-1.5 text-text-muted hover:bg-surface-muted hover:text-primary"
        aria-label={`Aiuto: ${entry.title}`}
        title="Aiuto contestuale"
      >
        <HelpCircle className="h-4 w-4" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-end bg-black/30 p-4"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="mt-14 w-full max-w-md overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border p-4">
              <div className="flex items-center gap-2">
                <HelpCircle className="h-5 w-5 text-primary" />
                <h2
                  className="text-lg font-bold text-text"
                  style={{ fontFamily: "var(--font-bricolage)" }}
                >
                  {entry.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md p-1.5 text-text-muted hover:bg-surface-muted"
                aria-label="Chiudi aiuto"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-4">
              <div className="text-sm leading-relaxed text-text">
                {renderHelpInline(entry.body)}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
