"use client";

import { useEffect, useState } from "react";
import PreferencesForm from "@/components/preferences/PreferencesForm";
import { createClient } from "@/lib/supabase/client";
import { fetchFanPreferences, fetchGenres } from "@/lib/supabase/queries";
import { useT } from "@/lib/i18n/LocaleProvider";
import { Genre } from "@/lib/types";
import type { FanPreferences } from "@/lib/fan-preferences";

// Desktop: the fan's preferences (#170) drop down from the feed's Preferences
// pill instead of leaving the feed for /preferences. Same form as that screen;
// the genres and saved choices load when the panel opens. The phone keeps the
// full screen, where a tall picker in a dropdown would have nowhere to go.
export default function PreferencesDropdown({
  userId,
  onClose,
}: {
  userId: string;
  onClose: () => void;
}) {
  const { t } = useT();
  const [data, setData] = useState<{ genres: Genre[]; preferences: FanPreferences } | null>(null);

  useEffect(() => {
    let live = true;
    const supabase = createClient();
    Promise.all([fetchGenres(supabase), fetchFanPreferences(supabase, userId)]).then(
      ([genres, preferences]) => {
        if (live) setData({ genres, preferences });
      }
    );
    return () => {
      live = false;
    };
  }, [userId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      {/* Click-outside catcher, transparent like the announcements tray. */}
      <div className="fixed inset-0 z-20" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-label={t("preferences.title")}
        className="absolute left-6 top-14 z-30 flex max-h-[calc(100%-4.5rem)] w-[24rem] flex-col rounded-2xl border border-muted/15 bg-surface shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
          <div className="min-w-0">
            <h2 className="font-display text-xl text-foreground">{t("preferences.title")}</h2>
            <p className="mt-1 text-sm text-muted">{t("preferences.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-raised text-muted transition-colors hover:bg-primary hover:text-foreground"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          {data ? (
            <PreferencesForm genres={data.genres} initialPreferences={data.preferences} />
          ) : (
            <p className="py-6 text-center text-sm text-muted">{t("common.loading")}</p>
          )}
        </div>
      </div>
    </>
  );
}
