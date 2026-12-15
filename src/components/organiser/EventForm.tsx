"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import VenuePicker, { VenueSelection } from "@/components/artist/VenuePicker";
import GenrePicker from "@/components/artist/GenrePicker";
import LineupEditor, { LineupEntry } from "@/components/artist/LineupEditor";
import ExtraTagPicker from "@/components/artist/ExtraTagPicker";
import DateInput from "@/components/ui/DateInput";
import FormSteps, { FormSectionHeading } from "@/components/ui/FormSteps";
import PublishPicker, {
  type PublishMode,
} from "@/components/organiser/PublishPicker";
import {
  checkPublishAt,
  formatPublishAt,
  isoToMadridFields,
  madridToIso,
} from "@/lib/schedule";
import { dateLocale } from "@/lib/dates";
import {
  createAdminEvent,
  updateAdminEvent,
} from "@/app/admin/events/event-actions";
import { createProEvent, updateProEvent } from "@/app/pro/events/event-actions";
import { setEventTiers } from "@/app/admin/events/tier-actions";
import { setProEventTiers } from "@/app/pro/events/tier-actions";
import { TierRowsFields } from "@/components/organiser/TierManager";
import { tierRowIsBlank, tierRowsToInput, type TierRow } from "@/lib/tier-rows";
import { validateTiers } from "@/lib/tiers-apply";
import {
  breakdownFor,
  FEE_PERCENT,
  formatEuros,
  MIN_FEE_CENTS,
  parseEuros,
  toCents,
  VAT_PERCENT,
} from "@/lib/pricing";
import { uploadEventMedia } from "@/lib/supabase/storage";
import { createClient } from "@/lib/supabase/client";
import { useT } from "@/lib/i18n/LocaleProvider";
import type { EventItem, Genre, PublicArtistProfile, Venue } from "@/lib/types";
import { BRAND_PURPLE } from "@/lib/accent";

// Which panel is using the form. The fields are identical on purpose - a show
// is a show - so this picks the write path and where to go afterwards, nothing
// else. The two actions take the same payload type for exactly this reason.
export type OrganiserMode = "admin" | "pro";

const MODES = {
  admin: {
    create: createAdminEvent,
    update: updateAdminEvent,
    setTiers: setEventTiers,
    listPath: "/admin/events",
  },
  pro: {
    create: createProEvent,
    update: updateProEvent,
    setTiers: setProEventTiers,
    listPath: "/pro/events",
  },
} as const;

const ACCENT_SWATCHES = [
  { nameKey: "organiserForm.swatchPurple", value: BRAND_PURPLE },
  { nameKey: "organiserForm.swatchMaroon", value: "#73241d" },
  { nameKey: "organiserForm.swatchTeal", value: "#54c3bd" },
  { nameKey: "organiserForm.swatchDarkTeal", value: "#0d5c6d" },
];

const AGE_OPTIONS = ["All ages", "16+", "18+", "21+"];

type Ticketing = "internal" | "external";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-heading text-xs uppercase tracking-wide text-muted">
        {label}
      </span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

// Same trap as the shared Input component: a focused number field steps on
// wheel, so scrolling the page past it edits the value. Give the scroll back.
function blurOnWheel(e: React.WheelEvent<HTMLInputElement>) {
  e.currentTarget.blur();
}

const inputClass =
  "w-full rounded-xl bg-background px-4 py-2.5 text-sm text-foreground outline-none ring-1 ring-muted/20 focus:ring-primary-bright";

export default function EventForm({
  venues,
  genres,
  artists,
  existing,
  taggedArtistIds: initialTaggedIds = [],
  genreIds: initialGenreIds = [],
  mode = "admin",
  lockedVenue = null,
}: {
  venues: Venue[];
  genres: Genre[];
  artists: PublicArtistProfile[];
  // Present when editing. The same form either way - a create screen and an
  // edit screen that drift apart is how a field ends up settable but not
  // changeable.
  existing?: EventItem;
  taggedArtistIds?: string[];
  genreIds?: string[];
  mode?: OrganiserMode;
  // A venue account books into its own room and nowhere else, so the picker is
  // replaced by the room's name. The server re-derives it from the account
  // regardless - this is the honest UI for a rule that already holds, not the
  // rule itself.
  lockedVenue?: { id: string; name: string } | null;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Scheduled publishing (#204). Offered on create, and on edit only while the
  // show is still waiting to go live - once it's public there is nothing to
  // schedule. Seeded from the pending time so an unchanged save keeps it.
  const schedulable = !existing || existing.publishAt !== null;
  const pendingFields = existing?.publishAt
    ? isoToMadridFields(existing.publishAt)
    : null;
  const [publishMode, setPublishMode] = useState<PublishMode>(
    pendingFields ? "later" : "now"
  );
  const [publishDate, setPublishDate] = useState(pendingFields?.date ?? "");
  const [publishTime, setPublishTime] = useState(
    pendingFields?.time ?? "20:00"
  );

  const [title, setTitle] = useState(existing?.title ?? "");
  const [artistName, setArtistName] = useState(existing?.artist ?? "");
  const [venue, setVenue] = useState<VenueSelection>({
    name: lockedVenue?.name ?? existing?.venue ?? "",
    venueId: lockedVenue?.id ?? existing?.venueId ?? null,
  });
  const [date, setDate] = useState(existing?.date ?? "");
  const [time, setTime] = useState(existing?.time?.slice(0, 5) ?? "21:00");
  const [price, setPrice] = useState(existing ? String(existing.price) : "0");
  const [capacity, setCapacity] = useState(
    existing ? String(existing.capacity) : "100"
  );
  const [maxPerOrder, setMaxPerOrder] = useState(
    existing ? String(existing.maxPerOrder) : "6"
  );
  // Guest checkout (#234): admin-only, and only meaningful on a show MadGigz
  // sells itself.
  const [guestCheckout, setGuestCheckout] = useState(
    existing?.guestCheckout ?? false
  );
  const [description, setDescription] = useState(existing?.description ?? "");
  const [entries, setEntries] = useState<LineupEntry[]>(
    existing && existing.lineup.length > 0
      ? existing.lineup.map((name) => ({
          name,
          profileId:
            artists.find(
              (a) => a.artistName === name && initialTaggedIds.includes(a.id)
            )?.id ?? null,
        }))
      : [{ name: "", profileId: null }]
  );
  // #156: artists tagged for posting rights but NOT on the printed line-up (band
  // members / collaborators). Seeded from any tag that isn't matched to a
  // line-up name; merged back into taggedArtistIds on submit.
  const [extraTaggedIds, setExtraTaggedIds] = useState<string[]>(() => {
    const onBill = new Set(
      (existing?.lineup ?? [])
        .map(
          (name) =>
            artists.find(
              (a) => a.artistName === name && initialTaggedIds.includes(a.id)
            )?.id
        )
        .filter((id): id is string => Boolean(id))
    );
    return initialTaggedIds.filter((id) => !onBill.has(id));
  });
  const [genreIds, setGenreIds] = useState<string[]>(initialGenreIds);
  const [accentColor, setAccentColor] = useState(
    existing?.accentColor ?? ACCENT_SWATCHES[0].value
  );
  const [ageRestriction, setAgeRestriction] = useState(
    existing?.ageRestriction ?? "18+"
  );
  const [ticketing, setTicketing] = useState<Ticketing>(
    existing?.ticketing?.mode === "external"
      ? "external"
      : existing
      ? "internal"
      : "external"
  );
  const [ticketingUrl, setTicketingUrl] = useState(
    existing?.ticketing?.url ?? ""
  );
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [posterPreview, setPosterPreview] = useState<string | null>(null);
  // Ticket types, on the CREATE screen only (#151). Editing an existing show
  // uses the standalone TierManager card instead, which saves on its own button
  // - a tier refusal ("that one has already sold 12") shouldn't block an
  // unrelated date change, and two tier editors on one page would be worse.
  const [tierRows, setTierRows] = useState<TierRow[]>([]);

  // Once there are ticket types, the single Price field stops being a thing
  // anyone can set: applyEventTiers overwrites events.price with the cheapest
  // type, because that is what "from \u20ac8" on a card means. The field used to
  // stay editable, so a price typed here was silently thrown away - it looked
  // like the show had simply dropped an option. Show the derived number instead.
  const activeTierRows = tierRows.filter((r) => !tierRowIsBlank(r));
  const tierPrices = activeTierRows
    .map((r) => parseEuros(r.price))
    .filter(Number.isFinite);
  const cheapestTierPrice =
    tierPrices.length > 0 ? Math.min(...tierPrices) : null;
  const priceFromTypes =
    !existing && ticketing === "internal" && cheapestTierPrice !== null;

  // A promoter or venue sells on their own account and pays the commission; an
  // admin's internal show is a MadGigz house show, which pays none.
  const organiserSells = mode === "pro";
  const priceCents = toCents(Number(price));
  const breakdown =
    organiserSells &&
    ticketing === "internal" &&
    Number.isFinite(priceCents) &&
    priceCents > 0
      ? breakdownFor(priceCents)
      : null;

  function handlePoster(file: File | null) {
    setPosterFile(file);
    setPosterPreview(file ? URL.createObjectURL(file) : null);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    // Check the ticket types BEFORE anything is created or uploaded.
    // applyEventTiers rejects the same rows a moment later, but by then the show
    // exists and the only honest move is to navigate away - so a blank
    // "Available" produced a single-price show and no visible complaint, which
    // from outside looks like the panel refusing ticket types altogether. Runs
    // the same validateTiers the server does, so the two can't disagree, and
    // runs before the poster upload so a rejected tier doesn't strand a file.
    const tierInput = tierRowsToInput(tierRows);
    if (!existing && tierInput.length > 0) {
      const invalidTier = validateTiers(tierInput);
      if (invalidTier) {
        setError(invalidTier);
        return;
      }
    }

    // undefined = leave scheduling alone (editing a live show); null = live
    // now / publish now; a string = the Madrid instant to go live at. Checked
    // here with the same rule the server applies, so the message is in the
    // organiser's language rather than the action's English.
    let publishAt: string | null | undefined;
    if (schedulable) {
      if (publishMode === "later") {
        const iso = madridToIso(publishDate, publishTime);
        const problem = iso ? checkPublishAt(iso, { date, time }) : "invalid";
        if (problem) {
          setError(
            t(
              problem === "past"
                ? "organiserForm.publishErrPast"
                : problem === "afterShow"
                ? "organiserForm.publishErrAfterShow"
                : "organiserForm.publishErrInvalid"
            )
          );
          return;
        }
        publishAt = iso;
      } else {
        publishAt = null;
      }
    }

    startTransition(async () => {
      let imageUrl = "";
      if (posterFile) {
        try {
          imageUrl = await uploadEventMedia(
            createClient(),
            posterFile,
            "posters"
          );
        } catch (uploadError) {
          console.error("Poster upload failed:", uploadError);
          setError(t("organiserForm.posterUploadError"));
          return;
        }
      }

      const lineup = entries.map((en) => en.name.trim()).filter(Boolean);
      const lineupTagIds = entries
        .map((en) => en.profileId)
        .filter((id): id is string => Boolean(id));
      // Line-up tags plus the off-bill extra tags (#156), deduped.
      const taggedArtistIds = [
        ...new Set([...lineupTagIds, ...extraTaggedIds]),
      ];

      const payload = {
        title,
        artistName,
        venueName: venue.name,
        venueId: venue.venueId,
        date,
        time,
        // The cheapest type when there are types - applyEventTiers would set it a
        // moment later anyway, and this way the row is never briefly wrong.
        price: priceFromTypes ? (cheapestTierPrice as number) : Number(price),
        capacity: Number(capacity),
        maxPerOrder: Number(maxPerOrder),
        description,
        lineup,
        genreIds,
        taggedArtistIds,
        accentColor,
        imageUrl,
        ageRestriction,
        ticketingMode: ticketing,
        ticketingUrl,
        publishAt,
        guestCheckout:
          mode === "admin"
            ? guestCheckout && ticketing === "internal"
            : undefined,
      };

      const { create, update, setTiers, listPath } = MODES[mode];
      const result = existing
        ? { ...(await update(existing.id, payload)), id: existing.id }
        : await create(payload);

      if (result.error && !result.id) {
        setError(result.error);
        return;
      }

      // Tiers are applied after the show exists, because they hang off its id.
      // A tier failure here is reported as a warning rather than an error: the
      // show was created, and sending the organiser back to a form that would
      // create a second one is worse than a single-price show they can fix.
      let tierWarning: string | null = null;
      if (!existing && result.id && tierInput.length > 0) {
        const tierResult = await setTiers(result.id, tierInput);
        if (tierResult.error)
          tierWarning = t("organiserForm.tierWarning", {
            reason: tierResult.error,
          });
      }
      // A partial success (show created, tags failed) still navigates - the show
      // exists, and stranding the organiser on a form for a show that was
      // already created is how duplicates get made.
      const warning = result.error ?? tierWarning;
      router.push(
        warning
          ? `${listPath}?warning=${encodeURIComponent(warning)}`
          : listPath
      );
      router.refresh();
    });
  }

  const steps = [
    { id: "basics", label: t("organiserForm.secBasics") },
    { id: "when", label: t("organiserForm.secWhen") },
    { id: "tickets", label: t("organiserForm.secTickets") },
    { id: "lineup", label: t("organiserForm.secLineup") },
    { id: "look", label: t("organiserForm.secLook") },
    { id: "publish", label: t("organiserForm.secPublish") },
  ];

  return (
    // Phone and the narrow panels: one column, as before. From lg (#242
    // round 2): the DICE editor shape - a numbered section rail that follows
    // the scroll beside the form, which is split into headed sections.
    <form onSubmit={handleSubmit} className="lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-12">
      <FormSteps steps={steps} />
      <div className="flex min-w-0 flex-col gap-6">
        {error && (
          <p className="rounded-xl bg-primary/10 px-4 py-3 text-sm text-primary-bright">
            {error}
          </p>
        )}

        {existing?.publishAt && (
          <p className="rounded-xl bg-accent/10 px-4 py-3 text-sm text-foreground">
            {t("organiserForm.scheduledNotice", {
              when: formatPublishAt(existing.publishAt, dateLocale(locale)),
            })}
          </p>
        )}

        <section id="basics" className="scroll-mt-6 flex flex-col gap-6">
          <FormSectionHeading title={t("organiserForm.secBasics")} hint={t("organiserForm.secBasicsHint")} />
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t("organiserForm.showTitle")}>
            <input
              className={inputClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field
            label={t("organiserForm.billedAs")}
            hint={t("organiserForm.billedAsHint")}
          >
            <input
              className={inputClass}
              value={artistName}
              onChange={(e) => setArtistName(e.target.value)}
            />
          </Field>
        </div>

        <Field
          label={t("organiserForm.venue")}
          hint={lockedVenue ? t("organiserForm.lockedVenueHint") : undefined}
        >
          {lockedVenue ? (
            <p className={`${inputClass} text-muted`}>{lockedVenue.name}</p>
          ) : (
            <VenuePicker
              value={venue}
              onChange={setVenue}
              venues={venues}
              compact
            />
          )}
        </Field>

        <Field label={t("organiserForm.genres")}>
          <GenrePicker
            genres={genres}
            selectedIds={genreIds}
            onChange={setGenreIds}
          />
        </Field>
        </section>
        <section id="when" className="scroll-mt-6 flex flex-col gap-6 lg:mt-4">
          <FormSectionHeading title={t("organiserForm.secWhen")} hint={t("organiserForm.secWhenHint")} />
        <div className="grid gap-4 md:grid-cols-4">
          <Field label={t("organiserForm.date")}>
            <DateInput className={inputClass} value={date} onChange={setDate} />
          </Field>
          <Field label={t("organiserForm.time")}>
            <input
              type="time"
              className={inputClass}
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </Field>
          <Field
            label={t("organiserForm.capacity")}
            hint={
              priceFromTypes
                ? t("organiserForm.capacityWithTypesHint")
                : undefined
            }
          >
            <input
              type="number"
              onWheel={blurOnWheel}
              min={1}
              className={inputClass}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </Field>
          <Field label={t("organiserForm.age")}>
            <select
              className={inputClass}
              value={ageRestriction}
              onChange={(e) => setAgeRestriction(e.target.value)}
            >
              {AGE_OPTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </Field>
        </div>
        </section>
        <section id="tickets" className="scroll-mt-6 flex flex-col gap-6 lg:mt-4">
          <FormSectionHeading title={t("organiserForm.secTickets")} hint={t("organiserForm.secTicketsHint")} />
        <div className="rounded-2xl bg-background p-4">
          <p className="font-heading text-xs uppercase tracking-wide text-muted">
            {t("organiserForm.ticketing")}
          </p>

          {/* The two panels mean genuinely different things by "we sell it". An
              admin creating a show here is MadGigz running its own night: the
              money is ours and there is no commission, because we don't charge
              ourselves. A promoter is a THIRD PARTY - the money is theirs, into
              their own Stripe, and the commission very much applies. Telling a
              promoter otherwise (which this form did) is not a wording slip; it
              misstates who holds their takings. */}
          <div className="mt-3 flex flex-col gap-2">
            <label className="flex items-start gap-3 text-sm text-foreground">
              <input
                type="radio"
                className="mt-1"
                checked={ticketing === "external"}
                onChange={() => setTicketing("external")}
              />
              <span>
                {t("organiserForm.soldElsewhere")}
                <span className="block text-xs text-muted">
                  {t("organiserForm.soldElsewhereHint")}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3 text-sm text-foreground">
              <input
                type="radio"
                className="mt-1"
                checked={ticketing === "internal"}
                onChange={() => setTicketing("internal")}
              />
              <span>
                {t(
                  organiserSells
                    ? "organiserForm.sellThrough"
                    : "organiserForm.houseShow"
                )}
                <span className="block text-xs text-muted">
                  {organiserSells
                    ? t("organiserForm.sellThroughHint", {
                        pct: FEE_PERCENT,
                        min: formatEuros(MIN_FEE_CENTS),
                        vat: VAT_PERCENT,
                      })
                    : t("organiserForm.houseShowHint")}
                </span>
              </span>
            </label>
          </div>

          {ticketing === "external" ? (
            <div className="mt-4">
              <Field label={t("organiserForm.ticketLink")}>
                <input
                  className={inputClass}
                  placeholder="https://www.entradium.com/..."
                  value={ticketingUrl}
                  onChange={(e) => setTicketingUrl(e.target.value)}
                />
              </Field>
            </div>
          ) : mode === "admin" ? (
            <label className="mt-4 flex items-start gap-3 text-sm text-foreground">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-primary-bright"
                checked={guestCheckout}
                onChange={(e) => setGuestCheckout(e.target.checked)}
              />
              <span>
                {t("organiserForm.guestCheckout")}
                <span className="block text-xs text-muted">
                  {t("organiserForm.guestCheckoutHint")}
                </span>
              </span>
            </label>
          ) : null}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Field
            label={t("organiserForm.price")}
            hint={
              priceFromTypes
                ? t("organiserForm.priceFromTypesHint")
                : ticketing === "external"
                ? t("organiserForm.priceExternalHint")
                : undefined
            }
          >
            <input
              type="number"
              onWheel={blurOnWheel}
              min={0}
              step="0.01"
              className={`${inputClass} ${priceFromTypes ? "opacity-60" : ""}`}
              value={priceFromTypes ? String(cheapestTierPrice) : price}
              onChange={(e) => setPrice(e.target.value)}
              disabled={priceFromTypes}
            />
            {/* What you actually keep. The organiser absorbs the fee - the price
                set here is exactly what the fan pays - so without this the number
                typed above quietly isn't the number received. Omitted for an admin
                house show, where there is no fee to show. */}
            {breakdown && (
              <span className="mt-1 block text-xs text-muted">
                {t("organiserForm.breakdown", {
                  fan: formatEuros(breakdown.fanPaysCents),
                  fee: formatEuros(breakdown.feeCents),
                })}{" "}
                <span className="text-foreground">
                  {t("organiserForm.youKeep", {
                    net: formatEuros(breakdown.artistReceivesCents),
                  })}
                </span>
              </span>
            )}
          </Field>
          <Field label={t("organiserForm.maxPerOrder")}>
            <input
              type="number"
              onWheel={blurOnWheel}
              min={1}
              className={inputClass}
              value={maxPerOrder}
              onChange={(e) => setMaxPerOrder(e.target.value)}
            />
          </Field>
        </div>

        {/* Create only, and only when MadGigz is selling: an external-link show
            has no ticket types of ours to price. On an existing show the
            standalone TierManager card takes over. */}
        {!existing && ticketing === "internal" && (
          <Field
            label={t("organiserForm.ticketTypes")}
            hint={t("organiserForm.ticketTypesHint")}
          >
            <TierRowsFields
              rows={tierRows}
              onChange={setTierRows}
              showNet={organiserSells}
            />
          </Field>
        )}
        </section>
        <section id="lineup" className="scroll-mt-6 flex flex-col gap-6 lg:mt-4">
          <FormSectionHeading title={t("organiserForm.secLineup")} hint={t("organiserForm.secLineupHint")} />
        <Field
          label={t("organiserForm.lineup")}
          hint={t("organiserForm.lineupHint")}
        >
          <LineupEditor
            entries={entries}
            onChange={setEntries}
            artists={artists}
            compact
          />
        </Field>

        <Field
          label={t("organiserForm.extraTags")}
          hint={t("organiserForm.extraTagsHint")}
        >
          <ExtraTagPicker
            artists={artists}
            selectedIds={extraTaggedIds}
            onChange={setExtraTaggedIds}
            excludeIds={
              new Set(
                entries
                  .map((en) => en.profileId)
                  .filter((id): id is string => Boolean(id))
              )
            }
          />
        </Field>

        <Field label={t("organiserForm.description")}>
          <textarea
            rows={4}
            className={inputClass}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        </section>
        <section id="look" className="scroll-mt-6 flex flex-col gap-6 lg:mt-4">
          <FormSectionHeading title={t("organiserForm.secLook")} hint={t("organiserForm.secLookHint")} />
        <div className="grid gap-4 md:grid-cols-2">
          <Field
            label={t(
              existing ? "organiserForm.replacePoster" : "organiserForm.poster"
            )}
          >
            <input
              type="file"
              accept="image/*"
              className="text-sm text-muted"
              onChange={(e) => handlePoster(e.target.files?.[0] ?? null)}
            />
          </Field>
          <Field label={t("organiserForm.accentColour")}>
            <div className="flex gap-3">
              {ACCENT_SWATCHES.map((swatch) => (
                <button
                  key={swatch.value}
                  type="button"
                  aria-label={t(swatch.nameKey)}
                  onClick={() => setAccentColor(swatch.value)}
                  style={{ backgroundColor: swatch.value }}
                  className={`h-9 w-9 rounded-full ${
                    accentColor === swatch.value
                      ? "ring-2 ring-foreground ring-offset-2 ring-offset-surface"
                      : ""
                  }`}
                />
              ))}
            </div>
          </Field>
        </div>


        {posterPreview && (
          // A blob: URL for a file that hasn't been uploaded yet - next/image
          // can't optimise something with no remote source.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={posterPreview}
            alt={t("organiserForm.posterPreview")}
            className="max-h-64 w-fit rounded-xl"
          />
        )}
        </section>
        <section id="publish" className="scroll-mt-6 flex flex-col gap-6 lg:mt-4">
          <FormSectionHeading title={t("organiserForm.secPublish")} hint={t("organiserForm.secPublishHint")} />
        {schedulable && (
          <div className="rounded-2xl bg-background p-4">
            <PublishPicker
              mode={publishMode}
              onModeChange={setPublishMode}
              date={publishDate}
              time={publishTime}
              onDateChange={setPublishDate}
              onTimeChange={setPublishTime}
              inputClassName={`${inputClass} bg-surface`}
              labels={{
                heading: t("organiserForm.publish"),
                now: t("organiserForm.publishNow"),
                nowHint: t("organiserForm.publishNowHint"),
                later: t("organiserForm.publishLater"),
                laterHint: t("organiserForm.publishLaterHint"),
                date: t("organiserForm.publishDate"),
                time: t("organiserForm.publishTime"),
              }}
            />
          </div>
        )}

        <div className="flex gap-3">
          <button
            type="submit"
            disabled={isPending}
            className="rounded-full bg-primary px-6 py-3 font-heading text-sm text-foreground disabled:opacity-50"
          >
            {isPending
              ? t("common.saving")
              : t(
                  existing
                    ? "organiserForm.saveChanges"
                    : "organiserForm.createShow"
                )}
          </button>
          <button
            type="button"
            onClick={() => router.push("/admin/events")}
            className="rounded-full bg-surface-raised px-6 py-3 font-heading text-sm text-muted"
          >
            Cancel
          </button>
        </div>
        </section>
      </div>
    </form>
  );
}
