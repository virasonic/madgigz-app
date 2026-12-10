"use client";

import Link from "next/link";
import { useState } from "react";
import Avatar from "@/components/ui/Avatar";
import { useT } from "@/lib/i18n/LocaleProvider";
import type { FanPhoto } from "@/lib/fan-photos";
import PhotoViewer from "./PhotoViewer";

// The public side of fan photos (#195), on a past show's page: "From the
// night", the approved ones from whoever else was there. The visitor's own
// photos and the upload live in MyNightPhotos, which the page leads with for
// an attendee; a signed-in visitor who hasn't said they were there gets the
// hint that points them at the mark above instead.
export default function FanPhotosSection({
  eventId,
  photos,
  userId,
  attended,
}: {
  eventId: string;
  photos: FanPhoto[];
  userId: string | null;
  attended: boolean;
}) {
  const { t } = useT();
  const [open, setOpen] = useState<FanPhoto | null>(null);

  const others = photos.filter((p) => p.status === "approved" && p.userId !== userId);

  return (
    <section className="mt-8">
      {userId && !attended && (
        <p className="rounded-xl bg-surface px-4 py-3 text-xs text-muted">{t("fanPhotos.markFirst")}</p>
      )}

      <h2 className="mb-2 mt-6 font-heading text-sm uppercase tracking-wide text-muted">
        {t("fanPhotos.fromTheNight")}
        {others.length > 0 ? ` · ${others.length}` : ""}
      </h2>
      {others.length === 0 ? (
        <p className="text-sm text-muted">{t("fanPhotos.none")}</p>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {others.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setOpen(p)}
              className="relative aspect-[3/4] overflow-hidden rounded-xl bg-surface"
              aria-label={p.user?.username ?? t("fanPhotos.title")}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- Supabase Storage URL */}
              <img src={p.mediaUrl} alt="" className="h-full w-full object-cover" />
              {p.user && (
                <span className="absolute left-1.5 top-1.5 rounded-full ring-2 ring-background">
                  <Avatar photoUrl={p.user.photoUrl} name={p.user.username} size={22} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {!userId && others.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          <Link href={`/signin?next=${encodeURIComponent(`/e/${eventId}`)}`} className="text-accent">
            {t("common.signIn")}
          </Link>
        </p>
      )}

      {open && <PhotoViewer photo={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
