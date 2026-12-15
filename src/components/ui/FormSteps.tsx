"use client";

import { useEffect, useState } from "react";

export interface FormStep {
  /** The id of the <section> it scrolls to. */
  id: string;
  label: string;
}

// The numbered section list beside a long form on a desktop (#242 round 2),
// the shape DICE's event editor uses: the form stays one scroll, and this
// rail says where you are in it and jumps you to a section. Hidden below lg,
// where the form is the phone column it always was. The active step follows
// the section nearest the top of the viewport (IntersectionObserver, set only
// from its callback - never synchronously in the effect body).
// `numbered={false}` drops the numbers for a page that isn't filled in order
// (Settings, #259).
export default function FormSteps({
  steps,
  numbered = true,
}: {
  steps: FormStep[];
  numbered?: boolean;
}) {
  const [active, setActive] = useState(steps[0]?.id ?? "");

  useEffect(() => {
    // The callback only hears about sections that changed, so keep the set:
    // when short ones share the band, the topmost is the current one.
    const inBand = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => (e.isIntersecting ? inBand.add(e.target.id) : inBand.delete(e.target.id)));
        const top = steps.find((step) => inBand.has(step.id));
        if (top) setActive(top.id);
      },
      // A band across the upper third of the viewport: a section becomes the
      // current one as its top crosses into it.
      { rootMargin: "-10% 0px -65% 0px", threshold: 0 }
    );
    steps.forEach((step) => {
      const el = document.getElementById(step.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [steps]);

  return (
    <ol className="sticky top-6 hidden flex-col gap-1 self-start lg:flex">
      {steps.map((step, i) => {
        const current = step.id === active;
        return (
          <li key={step.id}>
            <button
              type="button"
              onClick={() => document.getElementById(step.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
              className={`flex w-full items-center gap-3 rounded-full py-2 pr-3 text-left font-heading text-sm transition-colors ${
                numbered ? "pl-1" : "pl-4"
              } ${current ? "text-foreground" : "text-muted hover:text-foreground"} ${
                current && !numbered ? "bg-surface" : ""
              }`}
            >
              {numbered && (
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs transition-colors ${
                    current ? "border-primary-bright bg-primary text-foreground" : "border-muted/30"
                  }`}
                >
                  {i + 1}
                </span>
              )}
              {step.label}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

// A section's heading on the desktop editor: hidden on a phone, where the
// form reads top to bottom as one column and the field labels carry it.
export function FormSectionHeading({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="hidden lg:block">
      <h2 className="font-display text-xl text-foreground">{title}</h2>
      <p className="mt-1 text-sm text-muted">{hint}</p>
    </div>
  );
}
