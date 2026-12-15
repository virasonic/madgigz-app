"use client";

import Link from "next/link";
import Avatar from "@/components/ui/Avatar";
import { useT } from "@/lib/i18n/LocaleProvider";
import type { FanPhoto, FanPhotoStatus } from "@/lib/fan-photos";

// One photo with its approve / hide controls (#195). Shared by the per-show
// review screen and the Fan photos tab on the organiser's own profile.
export default function FanPhotoReviewCard({
  photo,
  disabled,
  onOpen,
  onReview,
}: {
  photo: FanPhoto;
  disabled: boolean;
  onOpen: () => void;
  onReview: (status: Exclude<FanPhotoStatus, "pending">) => void;
}) {
  const { t } = useT();
  return (
    <div className="flex gap-3 rounded-2xl bg-surface p-3">
      <button
        type="button"
        onClick={onOpen}
        className="h-32 w-24 shrink-0 overflow-hidden rounded-xl bg-background"
        aria-label={t("fanPhotos.title")}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- Supabase Storage URL */}
        <img src={photo.mediaUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {photo.user && (
          <Link href={`/profile/${photo.user.username}`} className="flex items-center gap-2">
            <Avatar photoUrl={photo.user.photoUrl} name={photo.user.username} size={28} />
            <span className="truncate font-heading text-sm text-foreground">{photo.user.username}</span>
          </Link>
        )}
        <div className="mt-auto flex gap-2">
          {photo.status !== "approved" && (
            <button
              type="button"
              onClick={() => onReview("approved")}
              disabled={disabled}
              className="flex-1 rounded-full bg-primary py-2 text-sm font-heading text-foreground disabled:opacity-60"
            >
              {photo.status === "hidden" ? t("fanPhotos.unhide") : t("fanPhotos.approve")}
            </button>
          )}
          {photo.status !== "hidden" && (
            <button
              type="button"
              onClick={() => onReview("hidden")}
              disabled={disabled}
              className="flex-1 rounded-full border border-muted/40 py-2 text-sm font-heading text-muted disabled:opacity-60"
            >
              {t("fanPhotos.hide")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
