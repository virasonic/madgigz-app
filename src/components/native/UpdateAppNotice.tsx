"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/LocaleProvider";
import { isOutdated, isSnoozed, latestBuild, readSnooze, snoozeUpdate } from "@/lib/app-update";
import { currentPlatform } from "@/lib/native";
import UpdateAppSheet from "./UpdateAppSheet";

// The "a new version is available" popup (#251), mounted app-wide from the root
// layout. It is web-served, which is the point: it reaches the old builds that
// need it. Draws nothing in a browser, on an up-to-date app, or while the
// newest build number isn't set (see latestBuild).
export default function UpdateAppNotice() {
  const { t } = useT();
  const [latest, setLatest] = useState<number | null>(null);

  useEffect(() => {
    const newest = latestBuild(currentPlatform());
    if (newest === null || isSnoozed(readSnooze(), newest, Date.now())) return;

    let cancelled = false;
    (async () => {
      const { App } = await import("@capacitor/app");
      const { build } = await App.getInfo();
      if (!cancelled && isOutdated(build, newest)) setLatest(newest);
    })().catch(() => {
      // The shell wouldn't say which build it is: nothing to offer.
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (latest === null) return null;

  return (
    <UpdateAppSheet
      title={t("appUpdate.title")}
      body={t("appUpdate.body")}
      onClose={() => {
        snoozeUpdate(latest);
        setLatest(null);
      }}
    />
  );
}
