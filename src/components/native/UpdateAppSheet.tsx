"use client";

import Button from "@/components/ui/Button";
import { useDragToDismiss } from "@/components/ui/useDragToDismiss";
import { useT } from "@/lib/i18n/LocaleProvider";
import { storeUrlFor } from "@/lib/app-update";
import { currentPlatform } from "@/lib/native";

// "Get the new version" (#251). Always has a way out: whoever sees it may be at
// a door with a ticket to show, and can't update there and then.
export default function UpdateAppSheet({
  title,
  body,
  onClose,
}: {
  title: string;
  body: string;
  onClose: () => void;
}) {
  const { t } = useT();
  const { handleProps, sheetStyle } = useDragToDismiss(onClose);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-app-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl bg-surface p-6 pb-10 text-center"
        style={sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div {...handleProps} className="mx-auto -mt-3 mb-2 flex w-full justify-center pb-3 pt-3">
          <div className="h-1 w-10 rounded-full bg-muted/30" />
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- tiny static icon, no need for next/image here */}
        <img
          src="/icons/icon-192.png"
          alt=""
          width={64}
          height={64}
          className="mx-auto rounded-2xl"
        />
        <h2 id="update-app-title" className="mt-4 font-heading text-lg text-foreground">
          {title}
        </h2>
        <p className="mt-1 text-sm text-muted">{body}</p>

        {/* A plain link on purpose: the shell hands a store address to the
            system, which opens the App Store / Play Store itself. The in-app
            browser (openExternal) would stop at the store's web page. */}
        <a href={storeUrlFor(currentPlatform())} onClick={onClose} className="mt-6 block">
          <Button className="w-full">{t("appUpdate.button")}</Button>
        </a>
        <button
          type="button"
          onClick={onClose}
          className="mt-3 w-full py-1 text-center text-sm text-muted underline underline-offset-2"
        >
          {t("appUpdate.later")}
        </button>
      </div>
    </div>
  );
}
