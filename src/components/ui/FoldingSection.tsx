"use client";

import { useId, useState } from "react";

// A headed list that starts folded once it is longer than `foldAbove`, and is
// simply listed up to then (#261): an artist's past shows grow for ever, and
// they push everything under them down the page. `foldAbove={0}` always folds.
//
// Folded items stay in the page, hidden, rather than being left out: search
// engines read the public artist page, and past shows are much of its text.
export default function FoldingSection({
  title,
  count,
  foldAbove = 3,
  className = "",
  listClassName,
  children,
}: {
  title: string;
  count: number;
  foldAbove?: number;
  className?: string;
  listClassName: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const folds = count > foldAbove;
  const shown = open || !folds;

  return (
    <section className={className}>
      <h2 className="font-heading text-sm uppercase tracking-wide text-muted">
        {folds ? (
          <button
            type="button"
            onClick={() => setOpen((wasOpen) => !wasOpen)}
            aria-expanded={open}
            aria-controls={listId}
            className="-my-2 flex items-center gap-2 py-2 uppercase tracking-wide transition-colors md:hover:text-foreground"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`}
            >
              <path
                d="M9 6l6 6-6 6"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {title} ({count})
          </button>
        ) : (
          title
        )}
      </h2>
      <div id={listId} hidden={!shown} className="mt-3">
        <div className={listClassName}>{children}</div>
      </div>
    </section>
  );
}
