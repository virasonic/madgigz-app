"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import EventCard from "@/components/feed/EventCard";
import TicketModal from "@/components/feed/TicketModal";
import FoldingSection from "@/components/ui/FoldingSection";
import { createClient } from "@/lib/supabase/client";
import { toggleSavedEvent } from "@/lib/supabase/queries";
import { EventItem } from "@/lib/types";
import { useEventSheet } from "@/lib/useEventSheet";
import { useGuestGate } from "@/components/auth/GuestGate";
import { useT } from "@/lib/i18n/LocaleProvider";

export default function ArtistShowsGrid({
  userId,
  upcoming,
  past,
  initialSavedIds,
}: {
  userId: string | null;
  upcoming: EventItem[];
  past: EventItem[];
  initialSavedIds: string[];
}) {
  const { t } = useT();
  const router = useRouter();
  const { promptSignup, sheet } = useGuestGate();
  const [savedIds, setSavedIds] = useState<string[]>(initialSavedIds);
  // #102/#237: the open ticket sheet is the show's own /event/... URL,
  // resolved from this artist's shows.
  const allShows = useMemo(() => [...upcoming, ...past], [upcoming, past]);
  const ticketModal = useEventSheet(allShows);
  const activeEvent = ticketModal.active;

  async function handleToggleSave(eventId: string) {
    // Guests can browse the shows but not save - the tap becomes the sign-up
    // prompt (same as Explore/Feed).
    if (!userId) {
      promptSignup();
      return;
    }
    const wasSaved = savedIds.includes(eventId);
    setSavedIds((ids) => (wasSaved ? ids.filter((id) => id !== eventId) : [...ids, eventId]));
    const supabase = createClient();
    const ok = await toggleSavedEvent(supabase, userId, eventId, wasSaved);
    if (!ok) {
      setSavedIds((ids) => (wasSaved ? [...ids, eventId] : ids.filter((id) => id !== eventId)));
      return;
    }
    // #185: refresh so the profile's Saved grid/count don't serve a stale
    // (up to 30s) cached payload after this client-only save.
    router.refresh();
  }

  return (
    <>
      <h2 className="mb-3 mt-8 font-heading text-sm uppercase tracking-wide text-muted">
        {t("profile.upcomingShows")}
      </h2>
      {upcoming.length === 0 ? (
        <p className="text-sm text-muted">{t("profile.noUpcomingShows")}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          {upcoming.map((show) => (
            <EventCard key={show.id} event={show} onOpen={() => ticketModal.open(show)} />
          ))}
        </div>
      )}

      {/* Past shows kept separate (#141): a fan browsing an artist wants to see
          what's coming up first, with the back catalogue below rather than mixed
          into "upcoming". */}
      {past.length > 0 && (
        <FoldingSection
          title={t("profile.pastShows")}
          count={past.length}
          className="mt-8"
          listClassName="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4"
        >
          {past.map((show) => (
            <EventCard key={show.id} event={show} onOpen={() => ticketModal.open(show)} />
          ))}
        </FoldingSection>
      )}

      {activeEvent && (
        <TicketModal
          key={activeEvent.id}
          event={activeEvent}
          isGuest={!userId}
          liked={savedIds.includes(activeEvent.id)}
          onToggleLike={() => handleToggleSave(activeEvent.id)}
          onClose={ticketModal.close}
        />
      )}
      {sheet}
    </>
  );
}
