"use client";

import { usePathname } from "next/navigation";

// Lays the event page over the (app) content column (#242 round 2).
// A parallel slot keeps its last content on soft navigations - go from the
// event to a profile and the slot would still be showing the event - so this
// draws only while the pathname is the show's own. Keyed on the path so each
// show starts scrolled to the top rather than where the last one was left.
//
// Drawn at every width. It used to be hidden below md, on the reasoning that a
// phone has the ticket sheet and never asks for the page - but screens with no
// sheet of their own (Memories, notifications) do ask for it, on a phone too
// (inAppEventPath), and hidden meant an empty screen. The route only renders
// this when the URL carries ?layout=page, so a phone tap that opens the sheet
// still never gets here.
export default function EventPageOverlay({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (!pathname.startsWith("/event/")) return null;
  return (
    <div
      key={pathname}
      className="no-scrollbar absolute inset-0 z-20 overflow-y-auto overscroll-contain bg-background"
    >
      {children}
    </div>
  );
}
