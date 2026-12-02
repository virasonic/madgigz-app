"use client";

import { usePathname } from "next/navigation";

// Lays the desktop event page over the (app) content column (#242 round 2).
// A parallel slot keeps its last content on soft navigations - go from the
// event to a profile and the slot would still be showing the event - so this
// draws only while the pathname is the show's own. Keyed on the path so each
// show starts scrolled to the top rather than where the last one was left.
// hidden below md: a phone has the sheet, and never sees this.
export default function EventPageOverlay({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (!pathname.startsWith("/event/")) return null;
  return (
    <div
      key={pathname}
      className="no-scrollbar absolute inset-0 z-20 hidden overflow-y-auto overscroll-contain bg-background md:block"
    >
      {children}
    </div>
  );
}
