"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import ClampText from "@/components/ui/ClampText";
import Input from "@/components/ui/Input";
import Turnstile, { TurnstileHandle } from "@/components/ui/Turnstile";
import { LegalNotice } from "@/components/legal/LegalNotice";
import {
  createCheckout,
  createGuestCheckout,
  previewPromoCode,
} from "@/app/(app)/checkout-actions";
import TicketEmailPrompt from "./TicketEmailPrompt";
import { createClient } from "@/lib/supabase/client";
import {
  EventItem,
  EventTier,
  EventTierRow,
  mapEventTier,
  tierIsAvailable,
} from "@/lib/types";
import { eventPath } from "@/lib/event-url";
import ShareEventButton from "./ShareEventButton";
import FriendsGoingStrip from "@/components/friends/FriendsGoingStrip";
import SendToFriendSheet from "@/components/friends/SendToFriendSheet";
import PostPurchaseActions from "@/components/friends/PostPurchaseActions";
import LikeButton from "./LikeButton";
import { useT } from "@/lib/i18n/LocaleProvider";
import { dateLocale } from "@/lib/dates";
import { useStripeTestMode } from "@/lib/stripe-mode";
import { useLiveEventStats } from "@/lib/realtime";
import { useDragToDismiss } from "@/components/ui/useDragToDismiss";
import { navigateToStripe, openExternal } from "@/lib/native";
import { recordEventLinkClick } from "@/lib/track";
import {
  fetchPublicOrganiser,
  fetchTaggedArtistProfiles,
} from "@/lib/supabase/queries";
import { buildLineupLinks, normName } from "@/lib/lineup-links";
import { accentInk } from "@/lib/accent";
import { BUYER_NAME_MAX, cleanBuyerName } from "@/lib/buyer-name";

type Tab = "tickets" | "info";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

interface TicketModalProps {
  event: EventItem;
  initialTab?: Tab;
  onClose: () => void;
  onPurchased?: () => void;
  // Optional because the public /e/[id] page opens this sheet for people who
  // aren't signed in, and there's nowhere to record a like for them.
  liked?: boolean;
  onToggleLike?: () => void;
  // A guest browsing the feed can open this sheet to read a show, but buying a
  // MadGigz-ticketed show needs an account - the buy button becomes a sign-in
  // link. Externally-ticketed shows are unaffected (they need no account).
  isGuest?: boolean;
  // Inline (#242 round 2): just the purchase column - tiers, quantity, promo,
  // pay - dropped into the page under its own price box, no backdrop, no
  // poster, no tabs. The desktop event page uses it so Get tickets expands
  // in place instead of opening a side panel over a page that already shows
  // everything the panel's header would repeat.
  inline?: boolean;
}

function formatDate(iso: string, dl: string) {
  return new Date(iso).toLocaleDateString(dl, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

function BackIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M15 19l-7-7 7-7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export default function TicketModal({
  event,
  initialTab = "tickets",
  onClose,
  onPurchased,
  liked = false,
  onToggleLike,
  isGuest = false,
  inline = false,
}: TicketModalProps) {
  const { t, locale } = useT();
  const dl = dateLocale(locale);
  const { handleProps, sheetStyle } = useDragToDismiss(onClose);
  // A test-mode Stripe key can't charge a real card, so this is a heads-up, not
  // a guard. Sourced server-side from STRIPE_SECRET_KEY, so it turns itself off
  // the moment live keys are set.
  const isTestMode = useStripeTestMode();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [quantity, setQuantity] = useState(1);
  const [purchased, setPurchased] = useState(false);
  // The just-issued free ticket's id, so the success screen can email it (#155).
  // Paid tickets redirect out to Stripe and land on /checkout/complete instead,
  // which carries its own copy of this action.
  const [purchasedTicketId, setPurchasedTicketId] = useState<string | null>(
    null
  );
  const [buying, setBuying] = useState(false);
  const [buyError, setBuyError] = useState<string | undefined>();
  // "Send to a friend" (#149 Phase B): the in-app route beside the OS share.
  const [sendingToFriend, setSendingToFriend] = useState(false);

  // Guest checkout (#234): email-only purchase, offered on shows an admin has
  // opened to it. Everything else about the sheet is the signed-in one.
  const [guestName, setGuestName] = useState("");
  const [guestNameError, setGuestNameError] = useState<string | undefined>();
  const [guestEmail, setGuestEmail] = useState("");
  const [guestConsent, setGuestConsent] = useState(false);
  const [guestError, setGuestError] = useState<string | undefined>();
  const [guestHasAccount, setGuestHasAccount] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileHandle>(null);

  const [promoCode, setPromoCode] = useState("");
  const [promoLabel, setPromoLabel] = useState<string | null>(null);
  const [discountedTotal, setDiscountedTotal] = useState<number | null>(null);
  const [promoError, setPromoError] = useState<string | undefined>();
  const [checkingPromo, setCheckingPromo] = useState(false);

  // Price tiers (#151). Loaded on open — event_tiers is world-readable, so the
  // browser client reads them directly. Empty = a single-price show, and the
  // whole picker below simply doesn't render. Default the selection to the first
  // still-available tier.
  const [tiers, setTiers] = useState<EventTier[]>([]);
  const [selectedTierId, setSelectedTierId] = useState<string | null>(null);

  // Line-up act name -> profile id, so a printed act that's a tagged MadGigz
  // artist (or the owner) links to their profile. Fetched once per event.
  const [lineupLinks, setLineupLinks] = useState<Record<string, string>>({});
  // The promoter or venue presenting the night (#88). They are not on the
  // line-up - they didn't play - so without this credit a fan browsing in the
  // app has no route to their profile at all, and the Follow button on it might
  // as well not exist. The public /e/ page has the same credit; this is the
  // surface fans are actually on.
  const [organiser, setOrganiser] = useState<{
    id: string;
    name: string;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const [tagged, presenter] = await Promise.all([
        fetchTaggedArtistProfiles(supabase, event.id),
        fetchPublicOrganiser(supabase, event.proAccountId),
      ]);
      if (cancelled) return;
      setLineupLinks(
        buildLineupLinks(tagged, { id: event.artistId, name: event.artist })
      );
      // Returns null for a show with no pro owner, and for a pro account with
      // no public page - so the credit renders only when it links somewhere.
      setOrganiser(
        presenter ? { id: presenter.id, name: presenter.name } : null
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [event.id, event.artistId, event.artist, event.proAccountId]);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase
      .from("event_tiers")
      .select("*")
      .eq("event_id", event.id)
      .order("sort_order", { ascending: true })
      .order("price", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        const rows = (data as EventTierRow[]).map(mapEventTier);
        setTiers(rows);
        const firstAvailable =
          rows.find((tr) => tierIsAvailable(tr)) ?? rows[0] ?? null;
        setSelectedTierId(firstAvailable?.id ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [event.id]);

  const tiered = tiers.length > 0;
  const selectedTier = tiered
    ? tiers.find((tr) => tr.id === selectedTierId) ?? null
    : null;
  const unitPrice = selectedTier ? selectedTier.price : event.price;

  // The sold count is the one number here that goes stale while the sheet sits
  // open - other people are buying the same show. Subscribe to this event's row
  // so the bar, "Almost gone" and the sold-out lock stay honest (#101). Seeded
  // from the event we were handed, so there's no flash and it works even before
  // the first realtime message.
  const { sold, capacity } = useLiveEventStats(
    event.id,
    { sold: event.sold, capacity: event.capacity },
    true
  );

  const soldPercent = Math.round((sold / capacity) * 100);
  const remaining = Math.max(capacity - sold, 0);
  const soldOut = remaining <= 0;
  const almostGone = !soldOut && soldPercent >= 90;
  // Hide the capacity bar until the room is more than half sold. A near-empty
  // bar reads as "nobody's coming" and kills the scarcity signal; once it's
  // past halfway it does the opposite, so only show it from there on (soldOut
  // is 100% and always qualifies, so the sold-out state still surfaces).
  const showCapacityBar = sold * 2 > capacity;

  // With tiers, the seats that matter for the stepper and the buy button are the
  // chosen tier's, not the event aggregate. A tier that's sold out or past its
  // cutoff blocks the buy even if other tiers (and the event) still have room.
  const tierRemaining = selectedTier
    ? Math.max(selectedTier.capacity - selectedTier.sold, 0)
    : remaining;
  // Types share the room pool (#151), so the seats actually buyable is the
  // smaller of this type's own remaining and the room's remaining.
  const sellableRemaining = tiered
    ? Math.min(tierRemaining, remaining)
    : remaining;
  // Whichever runs out first: the per-order cap (the chosen type's for a tiered
  // show, the event's otherwise) or the seats left.
  const perOrderCap = selectedTier
    ? selectedTier.maxPerOrder
    : event.maxPerOrder;
  const maxQuantity = Math.max(Math.min(sellableRemaining, perOrderCap), 1);
  const tierUnavailable =
    tiered && (!selectedTier || !tierIsAvailable(selectedTier));
  const buyBlocked = soldOut || tierUnavailable;

  const subtotal = unitPrice * quantity;
  const total = buyBlocked ? 0 : discountedTotal ?? subtotal;

  function selectTier(id: string) {
    setSelectedTierId(id);
    setQuantity(1);
    setPromoLabel(null);
    setDiscountedTotal(null);
  }

  const externalUrl =
    event.ticketing?.mode === "external" ? event.ticketing.url : undefined;
  let externalHost = t("ticket.externalHostFallback");
  if (externalUrl) {
    try {
      externalHost = new URL(externalUrl).hostname.replace(/^www\./, "");
    } catch {
      // keep the generic fallback label
    }
  }

  async function handleApplyPromo() {
    if (!promoCode.trim()) return;
    setCheckingPromo(true);
    setPromoError(undefined);

    const result = await previewPromoCode(
      event.id,
      quantity,
      promoCode,
      selectedTierId
    );
    setCheckingPromo(false);

    if (result.error || result.totalEuros === undefined) {
      setPromoError(result.error ?? t("ticket.promoInvalid"));
      setPromoLabel(null);
      setDiscountedTotal(null);
      return;
    }
    setPromoLabel(result.label ?? null);
    setDiscountedTotal(result.totalEuros);
  }

  // Pricing, discount validation and ticket creation all happen server-side -
  // this only kicks it off and follows the redirect Stripe gives back. Free
  // tickets come back fulfilled with no redirect.
  async function handleBuy() {
    setBuying(true);
    setBuyError(undefined);
    recordEventLinkClick(event.id); // checkout-start interest signal (#clicks)

    const result = await createCheckout(
      event.id,
      quantity,
      promoCode.trim() || null,
      selectedTierId
    );

    if (result.error) {
      setBuying(false);
      setBuyError(result.error);
      return;
    }

    if (result.url) {
      void navigateToStripe(result.url);
      return;
    }

    setBuying(false);
    setPurchasedTicketId(result.freeTicketId ?? null);
    setPurchased(true);
    onPurchased?.();
  }

  async function handleGuestBuy() {
    setGuestError(undefined);
    setBuyError(undefined);
    setGuestHasAccount(false);
    const name = cleanBuyerName(guestName);
    const emailOk = /^\S+@\S+\.\S+$/.test(guestEmail.trim());
    setGuestNameError(name ? undefined : t("ticket.guestNameRequired"));
    if (!emailOk) setGuestError(t("signup.errorEmail"));
    if (!name || !emailOk) return;
    if (!guestConsent) {
      setBuyError(t("ticket.guestConsentRequired"));
      return;
    }
    setBuying(true);
    recordEventLinkClick(event.id);
    const result = await createGuestCheckout(
      event.id,
      quantity,
      promoCode.trim() || null,
      selectedTierId,
      { name, email: guestEmail.trim(), turnstileToken, locale }
    );
    if (result.url) {
      void navigateToStripe(result.url);
      return;
    }
    setBuying(false);
    turnstileRef.current?.reset();
    setTurnstileToken(null);
    if (result.code === "hasAccount") {
      setGuestHasAccount(true);
      return;
    }
    setBuyError(result.error ?? t("ticket.promoInvalid"));
  }

  function handleBuyExternal() {
    // In the native shell this opens an in-app browser sheet (keeps the fan in
    // MadGigz, with a built-in "open in Safari" option); on the web it's a new
    // tab, unchanged. See openExternal.
    recordEventLinkClick(event.id); // external-ticket-link open (#clicks)
    if (externalUrl) void openExternal(externalUrl);
  }

  const purchasedView = (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <div
              className="flex h-16 w-16 items-center justify-center rounded-full text-2xl"
              style={{ backgroundColor: event.accentColor }}
            >
              ✓
            </div>
            <h2 className="font-display text-2xl text-foreground">
              {t("ticket.goingTitle")}
            </h2>
            <p className="text-sm text-muted">
              {t("ticket.summary", {
                count: quantity,
                tickets: quantity === 1 ? t("ticket.one") : t("ticket.many"),
                title: event.title,
                venue: event.venue,
              })}
            </p>

            {/* Reassure the buyer the ticket is safe in the app, and offer to
                drop a copy in their inbox too (#155). Shared with the paid
                success page so the two stay identical. */}
            <div className="mt-4">
              <TicketEmailPrompt
                ticketId={purchasedTicketId}
                accentColor={event.accentColor}
              />
            </div>

            {/* Who's already in, invite more, hand a spare on (#149 Phase B). */}
            <div className="mt-2 w-full">
              <PostPurchaseActions event={event} quantity={quantity} />
            </div>

            <Button variant="ghost" className="mt-4" onClick={onClose}>
              {t("common.done")}
            </Button>
          </div>
  );

  const tabContent =
    tab === "tickets" && externalUrl ? (
                  <div className="mt-6 flex flex-col gap-6">
                    <div className="rounded-2xl border border-muted/20 bg-background p-4 text-sm text-muted">
                      {t("ticket.externalNote", { host: externalHost })}
                    </div>
                    <Button onClick={handleBuyExternal}>
                      {t("ticket.buyExternal", { host: externalHost })}
                    </Button>
                  </div>
                ) : tab === "tickets" ? (
                  <div className="mt-6 flex flex-col gap-6">
                    {/* Price tiers (#151): pick one before choosing a quantity.
                        Sold-out / past-cutoff tiers are shown but disabled. */}
                    {tiered && (
                      <div className="flex flex-col gap-2">
                        <span className="font-heading text-sm text-muted">
                          {t("ticket.chooseTier")}
                        </span>
                        {tiers.map((tr) => {
                          // Unavailable if the type is exhausted/closed OR the shared
                          // room is full (#151).
                          const available = tierIsAvailable(tr) && !soldOut;
                          const selected = tr.id === selectedTierId;
                          const subline = !available
                            ? soldOut || tr.sold >= tr.capacity
                              ? t("ticket.tierSoldOut")
                              : t("ticket.tierClosed")
                            : tr.availableUntil
                            ? t("ticket.tierUntil", {
                                date: new Date(
                                  tr.availableUntil
                                ).toLocaleDateString(dl, {
                                  day: "numeric",
                                  month: "short",
                                  timeZone: "UTC",
                                }),
                              })
                            : null;
                          return (
                            <button
                              key={tr.id}
                              type="button"
                              onClick={() => available && selectTier(tr.id)}
                              disabled={!available}
                              className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-left transition-colors ${
                                selected
                                  ? "border-primary-bright bg-primary/10"
                                  : "border-muted/20 bg-background"
                              } disabled:opacity-40`}
                            >
                              <span className="min-w-0">
                                <span className="block font-heading text-sm text-foreground">
                                  {tr.name}
                                </span>
                                {subline && (
                                  <span className="block text-xs text-muted">
                                    {subline}
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 font-display text-foreground">
                                €{tr.price.toFixed(2)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center justify-between">
                      <span className="font-heading text-sm text-muted">
                        {t("ticket.quantity")}
                      </span>
                      <div className="flex items-center gap-4">
                        <button
                          onClick={() => {
                            setQuantity((q) => Math.max(1, q - 1));
                            setPromoLabel(null);
                            setDiscountedTotal(null);
                          }}
                          disabled={buyBlocked}
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-muted/30 text-foreground disabled:opacity-30"
                        >
                          −
                        </button>
                        <span className="w-4 text-center font-display text-lg text-foreground">
                          {buyBlocked ? 0 : quantity}
                        </span>
                        <button
                          onClick={() => {
                            setQuantity((q) => Math.min(maxQuantity, q + 1));
                            setPromoLabel(null);
                            setDiscountedTotal(null);
                          }}
                          disabled={buyBlocked}
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-muted/30 text-foreground disabled:opacity-30"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {showCapacityBar && (
                      <div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/20">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${soldPercent}%`,
                              backgroundColor: accentInk(event.accentColor),
                            }}
                          />
                        </div>
                        {soldOut ? (
                          <p className="mt-2 text-xs text-danger">
                            {t("ticket.soldOutBar")}
                          </p>
                        ) : (
                          almostGone && (
                            <p className="mt-2 text-xs text-danger">
                              {t("ticket.almostGone", { remaining })}
                            </p>
                          )
                        )}
                      </div>
                    )}

                    {!buyBlocked && !isGuest && (
                      <div className="flex flex-col gap-1.5">
                        <span className="font-heading text-sm text-muted">
                          {t("ticket.promoCode")}
                        </span>
                        <div className="flex gap-2">
                          <input
                            value={promoCode}
                            onChange={(e) => {
                              setPromoCode(e.target.value);
                              setPromoLabel(null);
                              setDiscountedTotal(null);
                            }}
                            placeholder={t("ticket.promoPlaceholder")}
                            className="min-w-0 flex-1 rounded-2xl border border-muted/20 bg-background px-4 py-3 text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
                          />
                          <button
                            type="button"
                            onClick={handleApplyPromo}
                            disabled={checkingPromo || !promoCode.trim()}
                            className="shrink-0 rounded-2xl border border-muted/30 px-4 text-sm font-heading text-foreground disabled:opacity-40"
                          >
                            {checkingPromo ? "..." : t("ticket.apply")}
                          </button>
                        </div>
                        {promoError && (
                          <p className="text-sm text-danger">{promoError}</p>
                        )}
                        {promoLabel && (
                          <p className="text-sm text-accent">{promoLabel}</p>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between border-t border-muted/15 pt-4">
                      <span className="font-heading text-muted">
                        {t("ticket.total")}
                      </span>
                      <span className="font-display text-xl text-foreground">
                        €{total.toFixed(2)}
                      </span>
                    </div>
                    {buyError && <p className="text-sm text-danger">{buyError}</p>}

                    {/* Auto-detected from the Stripe key, so it shows for the
                        test-mode soft launch and vanishes the moment live keys are
                        set. Only for paid tickets - free ones never touch Stripe. */}
                    {isTestMode && !buyBlocked && total > 0 && (
                      <div className="rounded-2xl bg-accent-dark/20 px-4 py-3 text-xs leading-relaxed text-foreground">
                        {t("ticket.testMode")}
                      </div>
                    )}

                    {isGuest && !buyBlocked && event.guestCheckout && total > 0 ? (
                      // Guest checkout (#234): the account is made for the email at
                      // checkout and the ticket emailed, so there is somewhere to
                      // issue it after all. A €0 total still needs an account (the
                      // server refuses it too), hence the total > 0.
                      <div className="flex flex-col gap-3 rounded-2xl bg-background p-4">
                        <div>
                          <p className="font-heading text-sm text-foreground">
                            {t("ticket.guestTitle")}
                          </p>
                          <p className="mt-1 text-xs text-muted">
                            {t("ticket.guestBody")}
                          </p>
                        </div>
                        <div>
                          <Input
                            label={t("ticket.guestName")}
                            autoComplete="name"
                            autoCapitalize="words"
                            maxLength={BUYER_NAME_MAX}
                            value={guestName}
                            onChange={(e) => setGuestName(e.target.value)}
                            error={guestNameError}
                          />
                          <p className="mt-1.5 text-xs text-muted">
                            {t("ticket.guestNameHint")}
                          </p>
                        </div>
                        <Input
                          label={t("ticket.guestEmail")}
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          autoCapitalize="none"
                          value={guestEmail}
                          onChange={(e) => setGuestEmail(e.target.value)}
                          error={guestError}
                        />
                        <div className="flex items-start gap-3">
                          <input
                            id="guest-consent"
                            type="checkbox"
                            className="mt-0.5 h-4 w-4 shrink-0 accent-primary-bright"
                            checked={guestConsent}
                            onChange={(e) => setGuestConsent(e.target.checked)}
                          />
                          <label
                            htmlFor="guest-consent"
                            className="text-xs text-muted"
                          >
                            <LegalNotice messageKey="ticket.guestConsent" />
                          </label>
                        </div>
                        {TURNSTILE_SITE_KEY && (
                          <Turnstile
                            ref={turnstileRef}
                            siteKey={TURNSTILE_SITE_KEY}
                            onVerify={(token) => setTurnstileToken(token)}
                            onExpire={() => setTurnstileToken(null)}
                          />
                        )}
                        {guestHasAccount && (
                          <p className="text-sm text-foreground">
                            {t("ticket.guestHasAccount")}{" "}
                            <Link
                              href={`/signin?next=${encodeURIComponent(
                                eventPath(event)
                              )}`}
                              className="text-accent underline underline-offset-2"
                            >
                              {t("ticket.guestSignIn")}
                            </Link>
                          </p>
                        )}
                        <Button onClick={handleGuestBuy} disabled={buying}>
                          {buying ? t("ticket.buyStarting") : t("ticket.buyPay")}
                        </Button>
                        <p className="text-center text-xs text-muted">
                          {t("ticket.guestOr")}{" "}
                          <Link
                            href={`/signin?next=${encodeURIComponent(
                              eventPath(event)
                            )}`}
                            className="text-accent"
                          >
                            {t("ticket.guestSignIn")}
                          </Link>
                        </p>
                      </div>
                    ) : isGuest && !buyBlocked ? (
                      // No account, nowhere to issue a ticket - send them to sign in
                      // and back to this show's page (where they can complete it).
                      <Link
                        href={`/signin?next=${encodeURIComponent(
                          eventPath(event)
                        )}`}
                        className="block"
                      >
                        <Button>{t("publicEvent.signInToBuy")}</Button>
                      </Link>
                    ) : (
                      <Button onClick={handleBuy} disabled={buyBlocked || buying}>
                        {buyBlocked
                          ? t("ticket.buySoldOut")
                          : buying
                          ? t("ticket.buyStarting")
                          : total === 0
                          ? t("ticket.buyFree")
                          : t("ticket.buyPay")}
                      </Button>
                    )}

                    {/* Visible, not tapped-for: a fan deciding whether to buy needs
                        this before they pay, not tucked behind an icon they'd have
                        no reason to tap. */}
                    {!buyBlocked && (
                      <LegalNotice
                        messageKey="ticket.finalSale"
                        className="-mt-3 text-center text-[11px] text-muted"
                      />
                    )}
                  </div>
                ) : (
                  <div className="mt-6 flex flex-col gap-5">
                    {event.description && (
                      <ClampText
                        text={event.description}
                        lines={4}
                        className="text-sm text-foreground/90"
                      />
                    )}

                    <div>
                      <h3 className="font-heading text-sm text-muted">
                        {t("ticket.lineup")}
                      </h3>
                      <ol className="mt-2 flex flex-col gap-1.5">
                        {event.lineup.map((act, i) => {
                          const profileId = lineupLinks[normName(act)];
                          return (
                            <li
                              key={act}
                              className="flex items-baseline gap-2 text-sm text-foreground"
                            >
                              <span className="text-muted">{i + 1}.</span>
                              {profileId ? (
                                <Link
                                  href={`/profile/${profileId}`}
                                  className={`text-accent hover:underline ${
                                    i === 0 ? "font-heading" : ""
                                  }`}
                                >
                                  {act}
                                </Link>
                              ) : (
                                <span
                                  className={i === 0 ? "font-heading" : undefined}
                                >
                                  {act}
                                </span>
                              )}
                              {i === 0 && (
                                <span className="text-xs uppercase text-muted">
                                  {t("ticket.headliner")}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </div>

                    {organiser && (
                      <div>
                        <h3 className="font-heading text-sm text-muted">
                          {t("eventPage.presentedBy")}
                        </h3>
                        <Link
                          href={`/profile/${organiser.id}`}
                          className="mt-2 inline-block text-sm text-accent hover:underline"
                        >
                          {organiser.name}
                        </Link>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-4 border-t border-muted/15 pt-4 text-sm">
                      <div>
                        <p className="text-muted">{t("ticket.venue")}</p>
                        <p className="text-foreground">{event.venue}</p>
                      </div>
                      <div>
                        <p className="text-muted">{t("ticket.doors")}</p>
                        <p className="text-foreground">{event.doors}</p>
                      </div>
                      <div>
                        <p className="text-muted">{t("ticket.age")}</p>
                        <p className="text-foreground">{event.ageRestriction}</p>
                      </div>
                      {/* "Rating" was here, rendering event.rating as "0.0 / 5".
                          Nothing in the app has ever written a rating - both places
                          that create an event hard-code 0 - so every show was
                          advertising itself as nought out of five to anyone who
                          opened More Info. The column survives from the original
                          prototype spec; it stays in the database untouched, but it
                          has no business on screen until something can actually
                          produce a number. */}
                    </div>

                    <Button onClick={() => setTab("tickets")}>
                      {t("ticket.getTicketsTab")}
                    </Button>
                  </div>
                );

  if (inline) {
    return (
      <div className="relative">
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          className="absolute right-0 top-0 flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-background hover:text-foreground"
        >
          <CloseIcon />
        </button>
        {purchased ? purchasedView : tabContent}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/60 md:items-stretch md:justify-end"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface p-6 pb-10 md:h-full md:max-h-none md:max-w-lg md:rounded-none md:rounded-l-3xl md:pb-6 xl:max-w-[44vw] xl:px-8"
        style={sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile: drag the handle down to dismiss (#130). Kept off the
            scrollable body so it never fights the sheet's own overflow scroll.
            Desktop (#211b): the sheet is a right-docked, full-height panel, so a
            sticky back arrow replaces the handle. */}
        <div
          {...handleProps}
          className="mx-auto -mt-3 mb-2 flex w-full justify-center pb-3 pt-3 md:hidden"
        >
          <div className="h-1 w-10 rounded-full bg-muted/30" />
        </div>
        {/* -top-6 matches the -mt-6: the bar's flow position is the panel's
            top edge, inside the padding, and a sticky offset of 0 would pin it
            24px lower than that - over the first line of whatever follows. */}
        <div className="sticky -top-6 z-10 -mx-6 -mt-6 mb-1 hidden items-center bg-surface px-6 pb-3 pt-5 md:flex">
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.back")}
            className="-ml-1 flex items-center gap-1.5 rounded-full py-1 pl-1 pr-3 text-sm font-heading text-muted transition-colors hover:text-foreground"
          >
            <BackIcon />
            {t("common.back")}
          </button>
        </div>

        {purchased ? (
          purchasedView
        ) : (
          // From xl (#242 phase E) the panel is wide enough for the poster
          // and the facts side by side: poster left and sticky, everything
          // else - title, tabs, tiers, buy - in the right column.
          <div className="xl:grid xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:gap-8">
            {/* No poster yet: a low band in the show's colour, not a tall empty
                frame around a broken image. */}
            <div
              className={`relative mb-4 w-full overflow-hidden rounded-2xl bg-background xl:sticky xl:top-12 xl:mb-0 xl:self-start ${
                event.image ? "aspect-[3/4]" : "aspect-[3/1] xl:aspect-[3/4]"
              }`}
              style={event.image ? undefined : { backgroundColor: event.accentColor }}
            >
              {event.image && (
                <Image
                  src={event.image}
                  alt={event.title}
                  fill
                  sizes="480px"
                  className="object-contain"
                />
              )}
            </div>
            <div className="min-w-0">

            {/* Like and share both live here rather than on the cards behind
                it. This sheet is the one place every route into an event
                converges - Explore, This Week, For You - so one pair of controls
                covers all three, and they sit next to the show they act on
                rather than on a thumbnail of it. */}
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-display text-2xl text-foreground">
                {event.title}
              </h2>
              <div className="flex shrink-0 items-start gap-4 pt-1">
                {onToggleLike && (
                  <LikeButton
                    event={event}
                    liked={liked}
                    onToggle={onToggleLike}
                    showLabel
                  />
                )}
                <ShareEventButton event={event} showLabel />
                {!isGuest && (
                  <button
                    type="button"
                    onClick={() => setSendingToFriend(true)}
                    aria-label={t("friends.sendToFriend")}
                    className="flex flex-col items-center gap-1 text-foreground"
                  >
                    <svg
                      width="22"
                      height="22"
                      viewBox="0 0 24 24"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M21 3L10 14M21 3l-7 18-4-7-7-4z"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span className="whitespace-nowrap text-xs text-muted">
                      {t("friends.sendShort")}
                    </span>
                  </button>
                )}
              </div>
            </div>
            {sendingToFriend && (
              <SendToFriendSheet
                mode="event"
                event={event}
                onClose={() => setSendingToFriend(false)}
              />
            )}
            {event.artistId ? (
              <Link
                href={`/profile/${event.artistId}`}
                className="mt-1 inline-block text-sm text-accent"
              >
                {event.artist}
              </Link>
            ) : (
              <p className="mt-1 text-sm text-muted">{event.artist}</p>
            )}
            <p className="text-sm text-muted">
              {event.venue} · {formatDate(event.date, dl)} · {event.time}
            </p>

            {/* Which of your friends are going / interested / were there (#149).
                Renders nothing for guests and nothing when no friend is on the
                show, so the sheet is unchanged for everyone else. */}
            <FriendsGoingStrip eventId={event.id} isGuest={isGuest} />

            <div className="mt-5 flex gap-2 rounded-full bg-background p-1">
              <button
                onClick={() => setTab("tickets")}
                className={`flex-1 rounded-full py-2 text-sm font-heading ${
                  tab === "tickets"
                    ? "bg-primary text-foreground"
                    : "text-muted"
                }`}
              >
                {t("ticket.getTicketsTab")}
              </button>
              <button
                onClick={() => setTab("info")}
                className={`flex-1 rounded-full py-2 text-sm font-heading ${
                  tab === "info" ? "bg-primary text-foreground" : "text-muted"
                }`}
              >
                {t("ticket.moreInfoTab")}
              </button>
            </div>

            {tabContent}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
