"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FanPosterGrid } from "@/components/profile/FanPosterWall";
import PosterWallExportButton from "@/components/profile/PosterWallExportButton";
import { markAttended, markNotAttended } from "@/app/(app)/profile/attendance-actions";
import { useT } from "@/lib/i18n/LocaleProvider";
import { dateLocale } from "@/lib/dates";
import { inAppEventPath } from "@/lib/event-url";
import type { FanPhoto } from "@/lib/fan-photos";
import { photoUrlsByEvent } from "@/lib/memory-wall";
import type { EventItem } from "@/lib/types";

// #230: the Recuerdos tab. The attended "memories" wall (#116) + the "Share my
// wall" export (#228), moved off the profile into their own bottom-nav tab, plus
// the "Were you there?" prompt that feeds the wall. That half is all the caller's
// own data - including the photos, which the wall shows and the export draws
// whatever their review status.
//
// An artist has a second wall and a switch between the two: "I played", their
// past shows with the crowd's approved photos, and "I went", the wall above.

function formatDate(iso: string, dl: string) {
  return new Date(iso).toLocaleDateString(dl, { day: "numeric", month: "short", timeZone: "UTC" });
}

interface PlayedWall {
  events: EventItem[];
  /** Approved photos from those nights, plus the artist's own in any status. */
  photos: FanPhoto[];
  /** Fan photos on their own shows still to be reviewed (on the profile). */
  waitingCount: number;
}

export default function RecuerdosClient({
  userId,
  attendedEvents,
  attendanceCandidates,
  photos,
  played,
}: {
  userId: string;
  attendedEvents: EventItem[];
  attendanceCandidates: EventItem[];
  photos: FanPhoto[];
  /** Null for anyone who isn't an artist: then there is just the one wall. */
  played: PlayedWall | null;
}) {
  const { t, locale } = useT();
  const dl = dateLocale(locale);
  const router = useRouter();
  const [candidates, setCandidates] = useState<EventItem[]>(attendanceCandidates);
  // An artist lands on the nights they played, unless there are none yet.
  const [side, setSide] = useState<"played" | "went">(played && played.events.length > 0 ? "played" : "went");
  const [markingId, setMarkingId] = useState<string | null>(null);
  // Memoised: the export re-renders its preview whenever this changes identity.
  const exportPhotos = useMemo(() => photoUrlsByEvent(photos), [photos]);

  async function handleWent(eventId: string) {
    setMarkingId(eventId);
    const { ok } = await markAttended(eventId);
    setMarkingId(null);
    if (!ok) return;
    // Drop it from the prompt and refresh so the wall picks it up.
    setCandidates((list) => list.filter((e) => e.id !== eventId));
    router.refresh();
  }

  async function handleDidntGo(eventId: string) {
    setMarkingId(eventId);
    const { ok } = await markNotAttended(eventId);
    setMarkingId(null);
    if (!ok) return;
    setCandidates((list) => list.filter((e) => e.id !== eventId));
  }

  return (
    <div className="p-4 md:mx-auto md:max-w-3xl">
      <h1 className="mb-6 font-display text-2xl text-foreground">{t("nav.recuerdos")}</h1>

      {played && (
        <div className="mb-6 flex gap-1 rounded-full bg-surface p-1">
          {(
            [
              ["played", t("profile.memoriesPlayed")],
              ["went", t("profile.memoriesWent")],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSide(key)}
              aria-pressed={side === key}
              className={`flex-1 rounded-full py-2 font-heading text-sm ${
                side === key ? "bg-surface-raised text-foreground" : "text-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {played && side === "played" ? (
        <PlayedSide played={played} userId={userId} />
      ) : (
        <>
          {attendedEvents.length > 0 ? (
            <FanPosterGrid
              title={t("profile.pastShowsTitle")}
              subtitle={t("profile.pastShowsSubtitle")}
              events={attendedEvents}
              photos={photos}
              userId={userId}
              action={<PosterWallExportButton wall="went" events={attendedEvents} photosByEvent={exportPhotos} />}
            />
          ) : (
            candidates.length === 0 && (
              <div className="mb-8 rounded-2xl bg-surface p-6 text-center">
                <p className="text-sm text-muted">{t("profile.recuerdosEmpty")}</p>
              </div>
            )
          )}

          {/* #116 manual attendance: past shows the fan saved but wasn't scanned in
              to. "Yes, I went" adds one to the wall above. */}
          {candidates.length > 0 && (
            <div className="mb-8">
              <h2 className="font-heading text-sm uppercase tracking-wide text-muted">
                {t("profile.wereYouThereTitle")}
              </h2>
              <p className="mt-1 text-xs text-muted">{t("profile.wereYouThereSubtitle")}</p>
              <div className="mt-3 flex flex-col gap-2">
                {candidates.map((event) => (
                  <div key={event.id} className="flex items-center gap-3 rounded-2xl bg-surface p-2.5">
                    <Link
                      href={inAppEventPath(event)}
                      className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-background"
                    >
                      {event.image ? (
                        <Image src={event.image} alt={event.title} fill sizes="56px" className="object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center p-1 text-center font-heading text-[10px] text-muted">
                          {event.title}
                        </span>
                      )}
                    </Link>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-foreground">{event.title}</p>
                      <p className="truncate text-xs text-muted">{formatDate(event.date, dl)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDidntGo(event.id)}
                        disabled={markingId === event.id}
                        className="rounded-full border border-muted/30 px-3 py-1.5 text-xs font-heading text-muted transition-colors hover:text-foreground disabled:opacity-50"
                      >
                        {t("profile.wereYouThereNo")}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleWent(event.id)}
                        disabled={markingId === event.id}
                        className="rounded-full bg-primary px-3 py-1.5 text-xs font-heading text-foreground disabled:opacity-50"
                      >
                        {markingId === event.id ? t("common.saving") : t("profile.wereYouThereYes")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// The nights this artist was on the bill. Nothing to manage here except the
// pointer to what is waiting: approving lives on the profile, beside the page it
// affects.
function PlayedSide({ played, userId }: { played: PlayedWall; userId: string }) {
  const { t } = useT();
  // The shared image draws what the wall shows: the artist's own photos first,
  // then the crowd's approved ones. Uncredited by decision (Vir, 15 Dec 2026);
  // the note under the upload tile tells fans artists can share them.
  const sharePhotos = useMemo(() => photoUrlsByEvent(played.photos), [played.photos]);
  return (
    <>
      {played.waitingCount > 0 && (
        <Link
          href="/profile?tab=photos"
          className="mb-6 flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3.5 text-sm"
        >
          <span className="font-heading text-foreground">
            {played.waitingCount === 1
              ? t("profile.memoriesWaitingOne")
              : t("profile.memoriesWaiting", { count: played.waitingCount })}
          </span>
          <span className="shrink-0 font-heading text-primary-bright">
            {t("profile.memoriesReview")} &rarr;
          </span>
        </Link>
      )}
      {played.events.length > 0 ? (
        <FanPosterGrid
          title={t("profile.playedTitle")}
          subtitle={t("profile.playedSubtitle")}
          events={played.events}
          photos={played.photos}
          userId={userId}
          action={<PosterWallExportButton wall="played" events={played.events} photosByEvent={sharePhotos} />}
        />
      ) : (
        <div className="mb-8 rounded-2xl bg-surface p-6 text-center">
          <p className="text-sm text-muted">{t("profile.playedEmpty")}</p>
        </div>
      )}
    </>
  );
}
