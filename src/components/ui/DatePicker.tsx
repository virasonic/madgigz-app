"use client";

import { useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n/LocaleProvider";
import { dateLocale } from "@/lib/dates";

// The on-brand calendar (#242 round 2): a popover in the app's own surface,
// type and maroon, replacing the browser's native date picker from md - a
// white Chrome widget in the middle of a near-black page read as someone
// else's. Phones keep the OS picker, which already matches the phone.
//
// Dates are yyyy-mm-dd strings and the arithmetic is done in UTC, like the
// rest of src/lib/dates.ts, so a Madrid calendar day never drifts with the
// viewer's zone. Weeks start on Monday (Spain).

function iso(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}

export default function DatePicker({
  value,
  min,
  anchor,
  onChange,
  onClose,
}: {
  /** The picked day, if any. */
  value: string | null;
  /** The first selectable day (today); also the day the Today button picks. */
  min: string;
  /** The chip that opened it: the popover hangs below its left edge. */
  anchor: DOMRect;
  onChange: (date: string | null) => void;
  onClose: () => void;
}) {
  const { t, locale } = useT();
  const dl = dateLocale(locale);

  const start = value ?? min;
  const [year, setYear] = useState(() => Number(start.slice(0, 4)));
  const [month, setMonth] = useState(() => Number(start.slice(5, 7)) - 1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const weekdays = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(dl, { weekday: "narrow", timeZone: "UTC" });
    // 2024-01-01 was a Monday.
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
  }, [dl]);

  const monthLabel = new Intl.DateTimeFormat(dl, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month, 1))
  );
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  // Monday-first offset of the 1st: Sunday (0) becomes 6.
  const lead = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const cells: (number | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  function step(delta: number) {
    const next = new Date(Date.UTC(year, month + delta, 1));
    setYear(next.getUTCFullYear());
    setMonth(next.getUTCMonth());
  }
  // Nothing before the min month is selectable, so no point going there.
  const canGoBack = iso(year, month, 1) > min.slice(0, 8) + "01";

  const width = 288;
  const left = Math.max(16, Math.min(anchor.left, window.innerWidth - width - 16));

  return (
    <>
      {/* Click-outside catcher. Transparent: the results stay visible and the
          calendar reads as a tray off the chip, not a modal. */}
      <div className="fixed inset-0 z-30" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-label={t("explore.pickDate")}
        className="fixed z-40 rounded-2xl border border-muted/15 bg-surface p-4 shadow-2xl"
        style={{ top: anchor.bottom + 8, left, width }}
      >
        <div className="flex items-center justify-between">
          <p className="font-display text-lg capitalize text-foreground">{monthLabel}</p>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => step(-1)}
              disabled={!canGoBack}
              aria-label={t("explore.calendarPrev")}
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-raised hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              onClick={() => step(1)}
              aria-label={t("explore.calendarNext")}
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-raised hover:text-foreground"
            >
              <Chevron dir="right" />
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-7 text-center font-heading text-[11px] uppercase text-muted">
          {weekdays.map((d, i) => (
            <span key={i} className="py-1">
              {d}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-1 text-center">
          {cells.map((d, i) => {
            if (d === null) return <span key={`pad-${i}`} />;
            const date = iso(year, month, d);
            const disabled = date < min;
            const selected = date === value;
            const today = date === min;
            return (
              <button
                key={date}
                type="button"
                disabled={disabled}
                onClick={() => {
                  onChange(date);
                  onClose();
                }}
                aria-pressed={selected}
                className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full font-heading text-sm transition-colors ${
                  selected
                    ? "bg-primary text-foreground"
                    : disabled
                      ? "text-muted/30"
                      : "text-foreground hover:bg-surface-raised"
                } ${today && !selected ? "ring-1 ring-accent" : ""}`}
              >
                {d}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-muted/15 pt-3">
          <button
            type="button"
            onClick={() => {
              onChange(null);
              onClose();
            }}
            className="font-heading text-sm text-muted transition-colors hover:text-foreground"
          >
            {t("explore.calendarClear")}
          </button>
          <button
            type="button"
            onClick={() => {
              onChange(min);
              onClose();
            }}
            className="font-heading text-sm text-accent hover:underline"
          >
            {t("explore.calendarToday")}
          </button>
        </div>
      </div>
    </>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d={dir === "left" ? "M15 5 8 12l7 7" : "m9 5 7 7-7 7"}
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
