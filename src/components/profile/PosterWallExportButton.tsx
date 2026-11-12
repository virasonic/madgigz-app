"use client";

import { useEffect, useState } from "react";
import { logPosterWallExport } from "@/app/(app)/profile/attendance-actions";
import { useT } from "@/lib/i18n/LocaleProvider";
import {
  canShareToInstagramStories,
  renderPosterWall,
  sharePosterWall,
  sharePosterWallToStories,
  type WallShareOutcome,
} from "@/lib/poster-wall-export";
import type { EventItem } from "@/lib/types";

// "Share my wall" (#228): one tap renders the attended poster wall as a
// 1080x1920 story image and hands it to the share sheet (or a download). The
// usage log is written only once the image has actually left - a share that
// was dismissed, or a device that can't share, is not an export.
//
// In the native apps, when Instagram is installed and the Meta app id is set,
// the single button becomes two: "Instagram Stories" (straight into the Stories
// composer via native/instagram-stories) and "Share…" (the sheet, as before).

type Status = "idle" | "working" | "unsupported" | "failed" | "storiesFailed" | "downloaded";
type Target = "sheet" | "stories";

const FILENAME = "madgigz-wall.jpg";

export default function PosterWallExportButton({ events }: { events: EventItem[] }) {
  const { t } = useT();
  const [status, setStatus] = useState<Status>("idle");
  const [stories, setStories] = useState(false);

  useEffect(() => {
    let cancelled = false;
    canShareToInstagramStories().then((ok) => {
      if (!cancelled && ok) setStories(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleShare(target: Target) {
    setStatus("working");
    const ordered = [...events].sort((a, b) => b.date.localeCompare(a.date));
    const count = ordered.length;
    let blob: Blob | null = null;
    try {
      blob = await renderPosterWall(ordered, {
        title: t("profile.wallImageTitle"),
        subtitle: count === 1 ? t("profile.wallImageCountOne") : t("profile.wallImageCount", { count }),
        footer: t("profile.wallImageFooter"),
        more: (n) => t("profile.wallImageMore", { count: n }),
      });
    } catch {
      blob = null;
    }
    if (!blob) {
      setStatus("failed");
      return;
    }
    const outcome: WallShareOutcome =
      target === "stories"
        ? await sharePosterWallToStories(blob, FILENAME)
        : await sharePosterWall(blob, FILENAME, t("profile.wallImageTitle"));
    if (outcome === "shared" || outcome === "downloaded") {
      // Fire and forget: logging must never get in the way of the share.
      void logPosterWallExport(count);
    }
    if (target === "stories" && (outcome === "unsupported" || outcome === "failed")) {
      // Instagram went missing or refused the hand-off: point at the sheet,
      // which still lists Instagram among its targets, and stop offering the
      // direct route.
      setStories(false);
      setStatus("storiesFailed");
      return;
    }
    setStatus(outcome === "downloaded" ? "downloaded" : outcome === "unsupported" ? "unsupported" : outcome === "failed" ? "failed" : "idle");
  }

  const note =
    status === "unsupported"
      ? t("profile.wallShareUnsupported")
      : status === "failed"
        ? t("profile.wallShareFailed")
        : status === "storiesFailed"
          ? t("profile.wallStoriesFailed")
          : status === "downloaded"
            ? t("profile.wallShareDownloaded")
            : null;
  const busy = status === "working" || events.length === 0;
  const primary =
    "rounded-full bg-primary px-4 py-2 font-heading text-xs text-foreground transition-colors hover:bg-primary-dark disabled:opacity-60";
  const secondary =
    "rounded-full bg-surface-raised px-4 py-2 font-heading text-xs text-foreground transition-colors hover:bg-primary-dark disabled:opacity-60";

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      {stories ? (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => handleShare("stories")} disabled={busy} className={primary}>
            {status === "working" ? t("profile.wallSharing") : t("profile.wallShareStories")}
          </button>
          <button type="button" onClick={() => handleShare("sheet")} disabled={busy} className={secondary}>
            {t("profile.wallShareOther")}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => handleShare("sheet")} disabled={busy} className={primary}>
          {status === "working" ? t("profile.wallSharing") : t("profile.wallShare")}
        </button>
      )}
      {note && <p className="max-w-[12rem] text-right text-[11px] leading-snug text-muted">{note}</p>}
    </div>
  );
}
