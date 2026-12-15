"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import BackButton from "@/components/ui/BackButton";
import FanPhotoReviewCard from "@/components/fan-photos/FanPhotoReviewCard";
import PhotoViewer from "@/components/fan-photos/PhotoViewer";
import { useT } from "@/lib/i18n/LocaleProvider";
import { dateLocale } from "@/lib/dates";
import { EventItem } from "@/lib/types";
import type { FanPhoto, FanPhotoStatus } from "@/lib/fan-photos";
import { reviewAllPending, reviewFanPhoto } from "@/app/(app)/profile/fan-photo-actions";

type Tab = FanPhotoStatus;

export default function FanPhotoReviewClient({
  event,
  initialPhotos,
}: {
  event: EventItem;
  initialPhotos: FanPhoto[];
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const [photos, setPhotos] = useState(initialPhotos);
  const [tab, setTab] = useState<Tab>("pending");
  const [open, setOpen] = useState<FanPhoto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const counts = {
    pending: photos.filter((p) => p.status === "pending").length,
    approved: photos.filter((p) => p.status === "approved").length,
    hidden: photos.filter((p) => p.status === "hidden").length,
  };
  const shown = photos.filter((p) => p.status === tab);

  function review(photo: FanPhoto, status: Exclude<FanPhotoStatus, "pending">) {
    const previous = photos;
    setPhotos((ps) => ps.map((p) => (p.id === photo.id ? { ...p, status } : p)));
    setError(null);
    startTransition(async () => {
      const r = await reviewFanPhoto(photo.id, event.id, status);
      if (!r.ok) {
        setPhotos(previous);
        setError(t("friends.failed"));
        return;
      }
      router.refresh();
    });
  }

  function approveAll() {
    const previous = photos;
    const ids = photos.filter((p) => p.status === "pending").map((p) => p.id);
    setPhotos((ps) => ps.map((p) => (p.status === "pending" ? { ...p, status: "approved" } : p)));
    startTransition(async () => {
      const r = await reviewAllPending(event.id, "approved", ids);
      if (!r.ok) {
        setPhotos(previous);
        setError(t("friends.failed"));
        return;
      }
      router.refresh();
    });
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: "pending", label: t("fanPhotos.waiting") },
    { key: "approved", label: t("fanPhotos.public") },
    { key: "hidden", label: t("fanPhotos.hiddenTab") },
  ];

  const date = new Date(event.date).toLocaleDateString(dateLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

  return (
    <div className="p-4 md:mx-auto md:max-w-2xl">
      <div className="mb-5 flex items-center gap-3">
        <BackButton fallbackHref="/profile" />
        <div className="min-w-0">
          <h1 className="font-display text-2xl text-foreground">{t("fanPhotos.reviewTitle")}</h1>
          <p className="truncate text-xs text-muted">
            {event.title} · {event.venue} · {date}
          </p>
        </div>
      </div>

      <div className="flex gap-1 rounded-full bg-surface p-1">
        {tabs.map((tb) => (
          <button
            key={tb.key}
            type="button"
            onClick={() => setTab(tb.key)}
            aria-pressed={tab === tb.key}
            className={`flex-1 whitespace-nowrap rounded-full px-1 py-2 text-xs font-heading sm:text-sm ${
              tab === tb.key ? "bg-surface-raised text-foreground" : "text-muted"
            }`}
          >
            {tb.label} · {counts[tb.key]}
          </button>
        ))}
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted">{t("fanPhotos.reviewIntro")}</p>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}

      {shown.length === 0 ? (
        <p className="mt-8 text-center text-sm text-muted">{t("fanPhotos.reviewEmpty")}</p>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {shown.map((p) => (
            <FanPhotoReviewCard
              key={p.id}
              photo={p}
              disabled={isPending}
              onOpen={() => setOpen(p)}
              onReview={(status) => review(p, status)}
            />
          ))}
        </div>
      )}

      {tab === "pending" && counts.pending > 1 && (
        <button
          type="button"
          onClick={approveAll}
          disabled={isPending}
          className="mt-4 w-full rounded-full border border-muted/40 py-3 text-sm font-heading text-foreground disabled:opacity-60"
        >
          {t("fanPhotos.approveAll", { count: counts.pending })}
        </button>
      )}

      {open && <PhotoViewer photo={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
