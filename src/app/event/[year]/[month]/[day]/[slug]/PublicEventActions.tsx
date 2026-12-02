"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Button from "@/components/ui/Button";
import TicketModal from "@/components/feed/TicketModal";
import SignInModal from "@/components/auth/SignInModal";
import { shareEvent } from "@/lib/share";
import { absoluteUrl } from "@/lib/site";
import { eventPath } from "@/lib/event-url";
import { EventItem } from "@/lib/types";
import { useUrlModal } from "@/lib/useUrlModal";
import { useT } from "@/lib/i18n/LocaleProvider";
import { isNativeApp, openExternal } from "@/lib/native";
import { recordEventLinkClick } from "@/lib/track";

export default function PublicEventActions({
  event,
  signedIn,
  soldOut,
  isPast,
}: {
  event: EventItem;
  signedIn: boolean;
  soldOut: boolean;
  isPast: boolean;
}) {
  const { t } = useT();
  const router = useRouter();
  // #102: ?buy=1 opens the ticket sheet - the event is already this page, so a
  // boolean is enough. The win here is the back button closing the sheet rather
  // than leaving the shared link.
  const buyModal = useUrlModal("buy");
  const modalOpen = buyModal.isOpen;
  // From md (#242 round 2) the sheet's purchase column drops down in place
  // under this price box instead of docking a panel over a page that already
  // shows the poster and the facts. Decided at the click from the viewport
  // and carried in the param (?buy=inline), so the server never has to guess;
  // a deep-linked ?buy=1 still gets the sheet, which works everywhere.
  const inlineOpen = buyModal.value === "inline";

  function openBuy() {
    buyModal.open(window.matchMedia("(min-width: 768px)").matches ? "inline" : "1");
  }
  const [shareLabel, setShareLabel] = useState<string | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [signInOpen, setSignInOpen] = useState(false);

  async function handleShare() {
    const outcome = await shareEvent(event);

    if (outcome === "copied") {
      setShareLabel(t("publicEvent.linkCopied"));
      setTimeout(() => setShareLabel(null), 2000);
      return;
    }

    // Neither the OS share sheet nor the clipboard was available - browsers
    // refuse clipboard writes without focus, and some refuse them outright.
    // Show the URL instead of a dead end: the person can still select it.
    if (outcome === "failed") setFallbackUrl(absoluteUrl(eventPath(event)));
  }

  const externalUrl =
    event.ticketing?.mode === "external" ? event.ticketing.url : undefined;

  function ticketButton() {
    if (event.cancelled) return null;

    // A past show can't be bought - the gig already happened. The fan's entry
    // point on a past show is the photos section below (#195), not a button here.
    if (isPast) return null;

    // Externally ticketed shows need no MadGigz account at all - sending someone
    // to sign up first, only to bounce them straight out to Entradium, would be
    // a toll booth on a road we don't own.
    if (externalUrl) {
      // A real anchor on the web (new tab, middle-click, SEO). In the native
      // shell we intercept and open an in-app browser sheet instead of throwing
      // the fan out to Safari - see openExternal.
      return (
        <a
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="block"
          onClick={(e) => {
            recordEventLinkClick(event.id);
            if (isNativeApp()) {
              e.preventDefault();
              void openExternal(externalUrl);
            }
          }}
        >
          <Button>{t("publicEvent.getTickets")}</Button>
        </a>
      );
    }

    if (soldOut) return <Button disabled>{t("publicEvent.soldOut")}</Button>;

    // Guest checkout (#234): the sheet itself offers the email-only route on a
    // show an admin opened to it, and falls back to sign-in on a €0 total.
    if (!signedIn && !event.guestCheckout) {
      // ?next brings them back here after signing in - with ?buy=1, so the
      // ticket sheet opens on return and the link they were sent is still the
      // thing they end up looking at. From md the sign-in is a modal over this
      // page (#211a, #242 phase C) rather than a trip to /signin; the modal
      // only renders from md, so phones keep the page.
      const next = `${eventPath(event)}?buy=1`;
      return (
        <Link
          href={`/signin?next=${encodeURIComponent(next)}`}
          className="block"
          onClick={(e) => {
            if (window.matchMedia("(min-width: 768px)").matches) {
              e.preventDefault();
              setSignInOpen(true);
            }
          }}
        >
          <Button>{t("publicEvent.signInToBuy")}</Button>
        </Link>
      );
    }

    // The picker is open below: the button would only repeat its Pay button.
    if (inlineOpen) return null;

    return <Button onClick={openBuy}>{t("publicEvent.getTickets")}</Button>;
  }

  return (
    <div className="mt-5 flex flex-col gap-3">
      {/* Side by side from lg (#242): the two buttons share the width of the
          price box they sit in, instead of stacking two full-width pills. */}
      <div className="flex flex-col gap-3 lg:flex-row">
        {!inlineOpen && <div className="min-w-0 flex-1">{ticketButton()}</div>}
        <div className="min-w-0 flex-1">
          <Button variant="ghost" onClick={handleShare}>
            {shareLabel ?? t("publicEvent.share")}
          </Button>
        </div>
      </div>

      {fallbackUrl && (
        <div className="rounded-xl bg-surface px-4 py-3">
          <p className="text-xs text-muted">{t("publicEvent.copyLink")}</p>
          <input
            readOnly
            value={fallbackUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-1 w-full bg-transparent text-sm text-foreground outline-none"
          />
        </div>
      )}

      {!signedIn && !event.cancelled && !isPast && (
        <p className="text-center text-xs text-muted">
          {t("publicEvent.newHere")}{" "}
          <Link
            href={`/?next=${encodeURIComponent(eventPath(event))}`}
            className="text-accent"
          >
            {t("publicEvent.createAccount")}
          </Link>
        </p>
      )}

      {signInOpen && (
        <SignInModal next={`${eventPath(event)}?buy=1`} onClose={() => setSignInOpen(false)} />
      )}

      {inlineOpen ? (
        <div className="mt-2 border-t border-muted/15 pt-5">
          <TicketModal
            inline
            event={event}
            isGuest={!signedIn}
            onClose={buyModal.close}
            onPurchased={() => router.refresh()}
          />
        </div>
      ) : (
        modalOpen && (
          <TicketModal
            event={event}
            isGuest={!signedIn}
            onClose={buyModal.close}
            onPurchased={() => router.refresh()}
          />
        )
      )}
    </div>
  );
}
