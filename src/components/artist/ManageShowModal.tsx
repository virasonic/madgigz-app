"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import { fetchPendingPhotoCount } from "@/lib/fan-photos";
import FeeBreakdown from "@/components/artist/FeeBreakdown";
import ArtistTierEditor, { type ArtistTier } from "@/components/artist/ArtistTierEditor";
import DoorLinks from "@/components/organiser/DoorLinks";
import { removeSelfFromShow } from "@/app/(app)/profile/show-actions";
import { createClient } from "@/lib/supabase/client";
import {
  fetchShowBuyers,
  fetchShowContent,
  fetchShowTicketCounts,
  ShowBuyer,
  ShowTicketCounts,
} from "@/lib/supabase/queries";
import { removeEventMedia } from "@/lib/supabase/storage";
import { uploadContentMedia } from "@/lib/content-upload";
import UploadProgressBar from "@/components/ui/UploadProgressBar";
import PostViewerModal from "@/components/artist/PostViewerModal";
import { streamThumbnailUrl } from "@/lib/cloudflare-stream";
import { deleteReelStreamVideo } from "@/app/(app)/feed/stream-actions";
import { maxBytesForMediaType, mediaTypeForFile } from "@/lib/media";
import { ContentPost, EventItem } from "@/lib/types";
import { updateShow } from "@/app/(app)/profile/show-actions";
import LineupEditor, { LineupEntry, lineupToEntries } from "@/components/artist/LineupEditor";
import ExtraTagPicker from "@/components/artist/ExtraTagPicker";
import DateInput from "@/components/ui/DateInput";
import { formatPublishAt, isScheduled } from "@/lib/schedule";
import VenuePicker, { VenueSelection } from "@/components/artist/VenuePicker";
import GenrePicker from "@/components/artist/GenrePicker";
import {
  fetchTaggablePeople,
  fetchEventGenreIds,
  fetchGenres,
  fetchTaggedArtistIds,
  fetchVenues,
} from "@/lib/supabase/queries";
import { Genre, PublicArtistProfile, Venue } from "@/lib/types";
import { useT } from "@/lib/i18n/LocaleProvider";
import { dateLocale } from "@/lib/dates";
import { useDragToDismiss } from "@/components/ui/useDragToDismiss";
import { accentInk } from "@/lib/accent";

// <input type="time"> wants HH:MM; Postgres hands back HH:MM:SS.
function toTimeInput(value: string) {
  return value.slice(0, 5);
}

type Tab = "overview" | "content" | "buyers";

interface ManageShowModalProps {
  show: EventItem;
  artistName: string;
  onClose: () => void;
  onChanged: () => void;
  // False when the viewer is only tagged on the bill. They can see the show and
  // post about it - that is the whole point of being tagged - but the show is
  // not theirs to change, its takings are not theirs to see, and the fee split
  // is between MadGigz and whoever is actually being paid.
  canManage?: boolean;
}

function formatDate(iso: string, dl: string) {
  return new Date(iso).toLocaleDateString(dl, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

export default function ManageShowModal({
  show,
  artistName,
  onClose,
  onChanged,
  canManage = true,
}: ManageShowModalProps) {
  const { t, locale } = useT();
  const dl = dateLocale(locale);
  const { handleProps, sheetStyle } = useDragToDismiss(onClose);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [posts, setPosts] = useState<ContentPost[]>([]);
  const [caption, setCaption] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [posting, setPosting] = useState(false);
  // Percent for large (TUS) video uploads (#140); null for quick uploads.
  const [progress, setProgress] = useState<number | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | undefined>();
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  // #184: the post being viewed full-size / played in the lightbox, or null.
  const [viewingPost, setViewingPost] = useState<ContentPost | null>(null);
  const [buyers, setBuyers] = useState<ShowBuyer[] | null>(null);
  const [ticketCounts, setTicketCounts] = useState<ShowTicketCounts | null>(null);
  const [active, setActive] = useState(show.active);
  // Scheduled publishing (#204). The database clears publish_at the moment the
  // show goes live, so "Publish now" drops it locally too.
  const [publishAt, setPublishAt] = useState(show.publishAt);
  const scheduled = isScheduled({ active, publishAt });
  const [togglingVisibility, setTogglingVisibility] = useState(false);
  const [visibilityError, setVisibilityError] = useState<string | undefined>();

  // Held locally so a save shows immediately - the `show` prop only refreshes
  // once the parent refetches.
  const [details, setDetails] = useState({
    description: show.description,
    lineup: show.lineup,
    date: show.date,
    time: show.time,
    venue: show.venue,
  });
  const [editing, setEditing] = useState(false);
  const [removingTag, setRemovingTag] = useState(false);
  const [draft, setDraft] = useState(details);
  const [savingEdits, setSavingEdits] = useState(false);
  const [editError, setEditError] = useState<string | undefined>();
  const [artists, setArtists] = useState<PublicArtistProfile[]>([]);
  const [taggedIds, setTaggedIds] = useState<string[]>([]);
  const [lineupEntries, setLineupEntries] = useState<LineupEntry[]>([]);
  // #156: approved artists tagged for posting rights but NOT shown on the printed
  // line-up (band members / collaborators). Kept separate from lineupEntries;
  // merged into taggedArtistIds on save.
  const [extraTaggedIds, setExtraTaggedIds] = useState<string[]>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [allGenres, setAllGenres] = useState<Genre[]>([]);
  const [genreIds, setGenreIds] = useState<string[]>([]);
  const [venueDraft, setVenueDraft] = useState<VenueSelection>({
    name: show.venue,
    venueId: show.venueId,
  });

  useEffect(() => {
    const supabase = createClient();
    fetchTaggablePeople(supabase).then(setArtists);
    fetchTaggedArtistIds(supabase, show.id).then(setTaggedIds);
    fetchVenues(supabase).then(setVenues);
    fetchGenres(supabase).then(setAllGenres);
    fetchEventGenreIds(supabase, show.id).then(setGenreIds);
  }, [show.id]);

  useEffect(() => {
    const supabase = createClient();
    fetchShowContent(supabase, show.id).then(setPosts);
    fetchShowTicketCounts(supabase, show.id).then(setTicketCounts);
  }, [show.id]);

  // Fan photos waiting for review (#195). null = not a past show (or not the
  // manager), so the row doesn't render; the date compare lives in the effect
  // so render stays pure.
  const [pendingPhotos, setPendingPhotos] = useState<number | null>(null);
  useEffect(() => {
    if (!canManage || show.date >= new Date().toISOString().slice(0, 10)) return;
    fetchPendingPhotoCount(createClient(), show.id).then(setPendingPhotos);
  }, [canManage, show.id, show.date]);

  // Price tiers (#151) for this show, loaded for the editor. tiersVersion bumps
  // after a save so the editor remounts with the freshly-saved rows (which now
  // carry real ids — otherwise a second save would re-insert the new ones).
  // Who gets paid for this night decides whether a commission exists at all.
  // A MadGigz house show (#157) has no artist and no pro account - it is ours
  // end to end - so the 5% + IVA never applies and every "you keep" figure on
  // this sheet would be stating a deduction that doesn't happen. An artist's or
  // a promoter's show absorbs the fee as normal.
  const paysCommission = Boolean(show.artistId || show.proAccountId);
  const [tiers, setTiers] = useState<ArtistTier[]>([]);
  const [tiersVersion, setTiersVersion] = useState(0);
  // Pricing shows a read-only fee breakdown by default (one card per tier), and
  // only reveals the editable rows on Edit (#151 feedback).
  const [editingPrice, setEditingPrice] = useState(false);
  function loadTiers() {
    const supabase = createClient();
    supabase
      .from("event_tiers")
      .select("id, name, price, capacity, max_per_order, available_until, sold")
      .eq("event_id", show.id)
      .order("sort_order", { ascending: true })
      .then(({ data, error }) => {
        if (error || !data) return;
        setTiers(
          data.map((r) => ({
            id: r.id as string,
            name: r.name as string,
            price: Number(r.price),
            capacity: r.capacity as number,
            maxPerOrder: (r.max_per_order as number | null) ?? 6,
            availableUntil: (r.available_until as string | null) ?? null,
            sold: r.sold as number,
          }))
        );
        setTiersVersion((v) => v + 1);
      });
  }
  useEffect(() => {
    loadTiers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show.id]);

  useEffect(() => {
    if (tab !== "buyers" || buyers !== null) return;
    const supabase = createClient();
    fetchShowBuyers(supabase, show.id).then(setBuyers);
  }, [tab, buyers, show.id]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const soldPercent = Math.round((show.sold / show.capacity) * 100);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    if (!selected) return;

    const mt = mediaTypeForFile(selected);
    if (!mt) {
      setError(t("addContent.errorChooseMedia"));
      return;
    }
    const cap = maxBytesForMediaType(mt);
    if (selected.size > cap) {
      setError(t("addContent.errorTooLarge", { mb: Math.round(cap / (1024 * 1024)) }));
      return;
    }

    setError(undefined);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
  }

  async function handlePost() {
    if (!file) {
      setError(t("addContent.errorAddMedia"));
      return;
    }
    const mediaType = mediaTypeForFile(file);
    if (!mediaType) return;

    setPosting(true);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setPosting(false);
      setError(t("addContent.errorSignedIn"));
      return;
    }

    let media;
    try {
      // Shared with AddContentModal so video reliably goes to Cloudflare Stream
      // from here too (this path used to upload straight to Supabase — #138).
      media = await uploadContentMedia(supabase, file, mediaType, `content/${show.id}`, (f) =>
        setProgress(Math.round(f * 100))
      );
    } catch {
      setPosting(false);
      setProgress(null);
      setError(t("addContent.errorUpload"));
      return;
    }
    setProgress(null);

    const { error: insertError } = await supabase.from("content_posts").insert({
      event_id: show.id,
      artist_id: user.id,
      artist_name: artistName,
      show_title: show.title,
      caption: caption.trim(),
      media_url: media.mediaUrl,
      media_type: mediaType,
      ...(media.streamUid ? { stream_uid: media.streamUid } : {}),
    });

    setPosting(false);

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setPosts(await fetchShowContent(supabase, show.id));
    setCaption("");
    setFile(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
  }

  async function handleDeletePost(post: ContentPost) {
    if (!window.confirm(t("manageShow.deletePostConfirm"))) return;

    setDeletingPostId(post.id);
    const supabase = createClient();

    // Delete the Cloudflare Stream video first (#139), while the row still exists
    // for the ownership check; legacy/image media is cleaned from Supabase.
    if (post.streamUid) await deleteReelStreamVideo(post.streamUid);
    await removeEventMedia(supabase, [post.mediaType === "video" ? post.videoUrl : post.image]);
    await supabase.from("content_posts").delete().eq("id", post.id);

    setPosts((current) => current.filter((p) => p.id !== post.id));
    setDeletingPostId(null);
  }

  async function handleToggleVisibility() {
    const next = !active;
    setTogglingVisibility(true);
    setVisibilityError(undefined);
    const supabase = createClient();

    // .select() so a row-level-security refusal reads as zero rows changed
    // rather than a silent success - see handleDeleteShow for why that matters.
    const { data, error } = await supabase
      .from("events")
      .update({ active: next })
      .eq("id", show.id)
      .select("id");

    setTogglingVisibility(false);

    if (error || !data || data.length === 0) {
      setVisibilityError(t("manageShow.visibilityError"));
      return;
    }

    setActive(next);
    if (next) setPublishAt(null);
    onChanged();
  }

  function startEditing() {
    setDraft(details);
    setVenueDraft({ name: details.venue, venueId: show.venueId });
    const entries = lineupToEntries(
      details.lineup,
      artists.filter((a) => taggedIds.includes(a.id))
    );
    setLineupEntries(entries);
    // Any tagged artist not represented by a line-up row is an "extra" tag
    // (band member / collaborator) — seed the separate picker with those.
    const onBill = new Set(entries.map((e) => e.profileId).filter(Boolean));
    setExtraTaggedIds(taggedIds.filter((id) => !onBill.has(id)));
    setEditError(undefined);
    setEditing(true);
  }

  async function handleSaveEdits() {
    setSavingEdits(true);
    setEditError(undefined);

    const cleaned = lineupEntries
      .map((entry) => ({ ...entry, name: entry.name.trim() }))
      .filter((entry) => entry.name);

    // Tags = the acts matched on the bill PLUS the extra (off-bill) tags (#156),
    // deduped. Line-up display names are unaffected by the extra tags.
    const lineupTagIds = cleaned
      .map((entry) => entry.profileId)
      .filter((id): id is string => Boolean(id));
    const taggedArtistIds = [...new Set([...lineupTagIds, ...extraTaggedIds])];

    const result = await updateShow(show.id, {
      description: draft.description,
      lineup: cleaned.map((entry) => entry.name),
      date: draft.date,
      time: draft.time,
      venueName: venueDraft.name,
      venueId: venueDraft.venueId,
      genreIds,
      taggedArtistIds,
    });

    setSavingEdits(false);

    if (result.error) {
      setEditError(result.error);
      return;
    }

    setDetails({
      ...draft,
      description: draft.description.trim(),
      lineup: cleaned.map((entry) => entry.name),
      venue: venueDraft.name.trim(),
    });
    setTaggedIds(taggedArtistIds);
    setEditing(false);
    onChanged();
  }

  async function handleDeleteShow() {
    setRemoving(true);
    setRemoveError(undefined);
    const supabase = createClient();

    // Deleted rows are requested back, because a delete blocked by row-level
    // security is not an error - Postgres just matches nothing. Without this
    // the modal would report success on a show that is still there.
    const { data, error: deleteError } = await supabase
      .from("events")
      .delete()
      .eq("id", show.id)
      .select("id");

    if (deleteError || !data || data.length === 0) {
      setRemoving(false);
      setRemoveError(t("manageShow.deleteError"));
      // The counts are the thing that decides which options are offered, so
      // re-read them: they are what was out of date if we got here.
      setTicketCounts(await fetchShowTicketCounts(supabase, show.id));
      return;
    }

    // Only once the row is genuinely gone - otherwise a failed delete would
    // strip the poster off a show that is still live.
    await removeEventMedia(supabase, [
      show.image,
      ...posts.map((p) => (p.mediaType === "video" ? p.videoUrl : p.image)),
    ]);

    setRemoving(false);
    onChanged();
    onClose();
  }

  return (
    <>
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-surface p-6 pb-10"
        style={sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div {...handleProps} className="mx-auto -mt-3 mb-2 flex w-full justify-center pb-3 pt-3">
          <div className="h-1 w-10 rounded-full bg-muted/30" />
        </div>

        <h2 className="font-display text-2xl text-foreground">{show.title}</h2>
        <p className="mt-1 text-sm text-muted">
          {details.venue} · {formatDate(details.date, dl)} · {toTimeInput(details.time)}
        </p>

        {/* The owner learns this from the visibility controls further down, which
            a tagged artist doesn't get - without this they'd see a normal sheet
            and be invited to post about a gig that is off. */}
        {!canManage && (show.cancelled || !show.active) && (
          <p className="mt-2 rounded-xl bg-primary/10 px-3 py-2 text-xs text-primary-bright">
            {show.cancelled
              ? t("manageShow.cancelledNotice")
              : isScheduled(show)
                ? t("manageShow.scheduledNotice", {
                    when: formatPublishAt(show.publishAt as string, dl),
                  })
                : t("manageShow.hiddenNotice")}
          </p>
        )}

        <div className="mt-5 flex gap-2 rounded-full bg-background p-1">
          <button
            onClick={() => setTab("overview")}
            className={`flex-1 rounded-full py-2 text-sm font-heading ${
              tab === "overview" ? "bg-primary text-foreground" : "text-muted"
            }`}
          >
            {t("manageShow.tabOverview")}
          </button>
          <button
            onClick={() => setTab("content")}
            className={`flex-1 rounded-full py-2 text-sm font-heading ${
              tab === "content" ? "bg-primary text-foreground" : "text-muted"
            }`}
          >
            {t("manageShow.tabContent")}
          </button>
          {canManage && (
            <button
              onClick={() => setTab("buyers")}
              className={`flex-1 rounded-full py-2 text-sm font-heading ${
                tab === "buyers" ? "bg-primary text-foreground" : "text-muted"
              }`}
            >
              {t("manageShow.tabBuyers")}
            </button>
          )}
        </div>

        {tab === "overview" ? (
          <div className="mt-6 flex flex-col gap-5">
            {pendingPhotos !== null && (
              <Link
                href={`/profile/fan-photos/${show.id}`}
                className="flex items-center justify-between rounded-2xl bg-background px-4 py-3 text-sm"
              >
                <span className="font-heading text-foreground">{t("fanPhotos.manageRow")}</span>
                <span className={pendingPhotos > 0 ? "font-heading text-primary-bright" : "text-muted"}>
                  {t("fanPhotos.manageWaiting", { count: pendingPhotos })} &rarr;
                </span>
              </Link>
            )}
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-muted">{t("manageShow.location")}</p>
                <p className="text-foreground">{details.venue}</p>
              </div>
              <div>
                <p className="text-muted">{t("manageShow.dateTime")}</p>
                <p className="text-foreground">
                  {formatDate(details.date, dl)}, {toTimeInput(details.time)}
                </p>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted">{t("manageShow.capacity")}</span>
                <span className="text-foreground">
                  {show.sold} / {show.capacity}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted/20">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${soldPercent}%`, backgroundColor: accentInk(show.accentColor) }}
                />
              </div>
            </div>

            {canManage && show.ticketing?.mode !== "external" && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-muted">{t("manageShow.ticketPrice")}</p>
                  <button
                    type="button"
                    onClick={() => setEditingPrice((v) => !v)}
                    className="font-heading text-xs text-accent"
                  >
                    {editingPrice ? t("common.cancel") : t("common.edit")}
                  </button>
                </div>
                {/* View (default): the fee breakdown card(s) — one per tier when
                    tiered, a single card otherwise. Edit: the row editor (#151
                    feedback). A save (or Cancel) drops back to the view. */}
                {editingPrice ? (
                  <ArtistTierEditor
                    key={tiersVersion}
                    eventId={show.id}
                    initialTiers={tiers}
                    showNet={paysCommission}
                    onSaved={() => {
                      loadTiers();
                      setEditingPrice(false);
                    }}
                  />
                ) : tiers.length === 0 ? (
                  <FeeBreakdown priceEuros={show.price} paysCommission={paysCommission} />
                ) : (
                  <div className="flex flex-col gap-3">
                    {tiers.map((tier) => (
                      <div key={tier.id} className="flex flex-col gap-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-heading uppercase tracking-wide text-foreground">
                            {tier.name}
                          </span>
                          <span className="text-muted">
                            {t("manageShow.tierAvailable", {
                              n: Math.max(tier.capacity - tier.sold, 0),
                            })}
                          </span>
                        </div>
                        <FeeBreakdown priceEuros={tier.price} paysCommission={paysCommission} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Door links (#218): a per-show scan link the organiser can hand to
                door staff who have no account and no app. Only on a show whose
                tickets we scan, and only while it can still be run. */}
            {canManage && show.ticketing?.mode !== "external" && !show.cancelled && (
              <DoorLinks eventId={show.id} />
            )}

            <div>
              <p className="text-sm text-muted">{t("manageShow.lineup")}</p>
              <p className="mt-1 text-sm text-foreground/90">{details.lineup.join(" · ")}</p>
            </div>

            <div>
              <p className="text-sm text-muted">{t("manageShow.description")}</p>
              <p className="mt-1 text-sm text-foreground/90">{details.description}</p>
            </div>

            {editing ? (
              <div className="flex flex-col gap-4 rounded-2xl bg-background p-4">
                <p className="font-heading text-sm text-foreground">{t("manageShow.editDetails")}</p>

                <div className="flex gap-2">
                  <label className="flex flex-1 flex-col gap-1.5">
                    <span className="text-xs text-muted">{t("manageShow.date")}</span>
                    <DateInput
                      value={draft.date}
                      onChange={(iso) => setDraft((d) => ({ ...d, date: iso }))}
                      className="w-full rounded-xl border border-muted/20 bg-surface px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary-bright"
                    />
                  </label>
                  <label className="flex flex-1 flex-col gap-1.5">
                    <span className="text-xs text-muted">{t("manageShow.time")}</span>
                    <input
                      type="time"
                      value={toTimeInput(draft.time)}
                      onChange={(e) => setDraft((d) => ({ ...d, time: e.target.value }))}
                      className="w-full rounded-xl border border-muted/20 bg-surface px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary-bright"
                    />
                  </label>
                </div>

                {show.sold > 0 && (
                  <p className="text-xs text-muted">
                    {t("manageShow.soldWarning", {
                      count: show.sold,
                      people:
                        show.sold === 1
                          ? t("manageShow.soldWarningOne")
                          : t("manageShow.soldWarningMany"),
                    })}
                  </p>
                )}

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-muted">{t("manageShow.venue")}</span>
                  <VenuePicker
                    value={venueDraft}
                    onChange={setVenueDraft}
                    venues={venues}
                    compact
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <span className="text-xs text-muted">{t("manageShow.genres")}</span>
                  <GenrePicker
                    genres={allGenres}
                    selectedIds={genreIds}
                    onChange={setGenreIds}
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <span className="text-xs text-muted">{t("manageShow.lineup")}</span>
                  <LineupEditor
                    entries={lineupEntries}
                    onChange={setLineupEntries}
                    artists={artists}
                    excludeProfileId={show.artistId ?? undefined}
                    compact
                  />
                  <p className="text-xs text-muted">{t("manageShow.lineupHint")}</p>
                </div>

                <div className="flex flex-col gap-2">
                  <span className="text-xs text-muted">{t("manageShow.tagExtraLabel")}</span>
                  <ExtraTagPicker
                    artists={artists}
                    selectedIds={extraTaggedIds}
                    onChange={setExtraTaggedIds}
                    excludeIds={
                      new Set(
                        [
                          show.artistId ?? undefined,
                          ...lineupEntries.map((e) => e.profileId ?? undefined),
                        ].filter((id): id is string => Boolean(id))
                      )
                    }
                  />
                  <p className="text-xs text-muted">{t("manageShow.tagExtraHint")}</p>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span className="text-xs text-muted">{t("manageShow.description")}</span>
                  <textarea
                    value={draft.description}
                    onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                    rows={4}
                    className="w-full rounded-xl border border-muted/20 bg-surface px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary-bright"
                  />
                </label>

                {/* Said out loud rather than just leaving the field out, so it
                    doesn't read as something we forgot to build. */}
                <p className="text-xs text-muted">
                  {t("manageShow.priceLockedLead")}{" "}
                  <a href="mailto:support@aurasonic.es" className="text-accent underline">
                    support@aurasonic.es
                  </a>{" "}
                  {t("manageShow.priceLockedTail")}
                </p>

                {editError && <p className="text-sm text-danger">{editError}</p>}

                <div className="flex gap-3">
                  <Button
                    variant="ghost"
                    className="flex-1"
                    onClick={() => setEditing(false)}
                    disabled={savingEdits}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button className="flex-1" onClick={handleSaveEdits} disabled={savingEdits}>
                    {savingEdits ? t("common.saving") : t("manageShow.saveChanges")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex gap-3">
                {canManage && (
                  <Button variant="ghost" className="flex-1 text-lg" onClick={startEditing}>
                    {t("manageShow.editDetails")}
                  </Button>
                )}
                <Button className="flex-1 text-lg" onClick={() => setTab("content")}>
                  {t("manageShow.addContentBtn")}
                </Button>
              </div>
            )}

            {!canManage && (
              <div className="border-t border-muted/15 pt-5">
                <button
                  onClick={async () => {
                    setRemovingTag(true);
                    const result = await removeSelfFromShow(show.id);
                    setRemovingTag(false);
                    if (result.error) {
                      setError(result.error);
                      return;
                    }
                    onChanged();
                    onClose();
                  }}
                  disabled={removingTag}
                  className="text-sm font-heading text-danger disabled:opacity-50"
                >
                  {removingTag ? t("manageShow.removing") : t("manageShow.removeFromProfile")}
                </button>
                <p className="mt-1 text-xs text-muted">{t("manageShow.removeFromProfileHint")}</p>
              </div>
            )}

            {canManage && (
            <div className="flex flex-col gap-5 border-t border-muted/15 pt-5">
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-heading text-sm text-foreground">
                      {scheduled
                        ? t("manageShow.scheduledTitle")
                        : active
                          ? t("manageShow.visibleToFans")
                          : t("manageShow.hiddenFromFans")}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      {scheduled
                        ? t("manageShow.scheduledDesc", {
                            when: formatPublishAt(publishAt as string, dl),
                          })
                        : active
                          ? t("manageShow.visibleDesc")
                          : t("manageShow.hiddenDesc")}
                    </p>
                  </div>
                  {/* Deliberately not the Button component: its base class sets
                      w-full, which no width utility passed in can reliably beat
                      (Tailwind resolves by stylesheet order, not class order),
                      and a full-width button crushes the label beside it. */}
                  <button
                    type="button"
                    onClick={handleToggleVisibility}
                    disabled={togglingVisibility}
                    className="font-display shrink-0 rounded-full border border-muted/40 px-5 py-2.5 text-sm tracking-wide text-foreground transition-colors duration-150 hover:border-foreground disabled:border-muted/20 disabled:text-muted"
                  >
                    {togglingVisibility
                      ? t("common.saving")
                      : scheduled
                        ? t("manageShow.publishNow")
                        : active
                          ? t("manageShow.hide")
                          : t("manageShow.unhide")}
                  </button>
                </div>
                {visibilityError && <p className="text-sm text-danger">{visibilityError}</p>}
              </div>

              {confirmingRemove ? (
                <div className="flex flex-col gap-3">
                  {ticketCounts === null ? (
                    <p className="text-sm text-muted">{t("manageShow.checkingRecords")}</p>
                  ) : ticketCounts.live > 0 ? (
                    // Real money has moved for these tickets, so calling the
                    // show off means a real refund - only the admin's
                    // Stripe-connected tools can do that safely. Self-service
                    // here would either strand fans holding a valid ticket, or
                    // fake a refund we cannot actually issue.
                    <p className="text-sm text-muted">
                      {t("manageShow.soldCantDeleteLead", {
                        count: ticketCounts.live,
                        tickets:
                          ticketCounts.live === 1
                            ? t("manageShow.soldTicketHas")
                            : t("manageShow.soldTicketsHave"),
                      })}{" "}
                      <a href="mailto:support@aurasonic.es" className="text-accent underline">
                        support@aurasonic.es
                      </a>{" "}
                      {t("manageShow.soldCantDeleteTail")}
                    </p>
                  ) : ticketCounts.total > 0 ? (
                    // Every ticket was refunded, so nobody is left to strand -
                    // but the rows are the record of money that moved, and they
                    // have to outlive the show. Hiding is the answer here.
                    <p className="text-sm text-muted">{t("manageShow.refundedCantDelete")}</p>
                  ) : (
                    <p className="text-sm text-danger">{t("manageShow.deletePermanent")}</p>
                  )}
                  {removeError && <p className="text-sm text-danger">{removeError}</p>}
                  <div className="flex gap-3">
                    <Button
                      variant="ghost"
                      className="flex-1"
                      onClick={() => setConfirmingRemove(false)}
                      disabled={removing}
                    >
                      {ticketCounts && ticketCounts.total === 0 ? t("common.cancel") : t("common.close")}
                    </Button>
                    {ticketCounts?.total === 0 && (
                      <Button className="flex-1" onClick={handleDeleteShow} disabled={removing}>
                        {removing ? t("manageShow.working") : t("manageShow.deleteShow")}
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmingRemove(true)}
                  className="self-start text-sm font-heading text-danger"
                >
                  {t("manageShow.removeShow")}
                </button>
              )}
            </div>
            )}
          </div>
        ) : tab === "buyers" ? (
          <div className="mt-6 flex flex-col gap-3">
            {buyers === null ? (
              <p className="text-sm text-muted">{t("manageShow.loadingBuyers")}</p>
            ) : buyers.length === 0 ? (
              <p className="text-sm text-muted">{t("manageShow.noBuyers")}</p>
            ) : (
              <>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted">
                    {t("manageShow.orders", {
                      count: buyers.length,
                      orderWord:
                        buyers.length === 1 ? t("manageShow.orderOne") : t("manageShow.orderMany"),
                    })}
                  </span>
                  <span className="text-muted">
                    {t("manageShow.ticketsCount", {
                      count: buyers.reduce((sum, b) => sum + b.quantity, 0),
                    })}
                  </span>
                </div>
                {buyers.map((buyer) => (
                  <div
                    key={buyer.ticketId}
                    className="flex items-center justify-between gap-3 rounded-2xl bg-background p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-heading text-sm text-foreground">
                        {buyer.username}
                      </p>
                      <p className="text-xs text-muted">
                        {new Date(buyer.purchasedAt).toLocaleDateString(dl, {
                          day: "numeric",
                          month: "short",
                        })}{" "}
                        · {buyer.quantity} {buyer.quantity === 1 ? t("ticket.one") : t("ticket.many")} · €
                        {buyer.pricePaid.toFixed(2)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-heading uppercase ${
                        buyer.refunded
                          ? "bg-danger/15 text-danger"
                          : buyer.checkedInAt
                            ? "bg-accent/15 text-accent"
                            : "bg-muted/15 text-muted"
                      }`}
                    >
                      {buyer.refunded ? t("savedPage.statusRefunded") : buyer.checkedInAt ? t("savedPage.statusCheckedIn") : t("manageShow.statusGoing")}
                    </span>
                  </div>
                ))}
              </>
            )}
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-5">
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="overflow-hidden rounded-2xl border border-dashed border-muted/30 text-center text-sm text-muted"
              >
                {previewUrl ? (
                  file?.type.startsWith("video/") ? (
                    <video src={previewUrl} className="h-40 w-full object-cover" muted />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- local blob preview only
                    <img src={previewUrl} alt={t("addContent.previewAlt")} className="h-40 w-full object-cover" />
                  )
                ) : (
                  <span className="block px-4 py-6">{t("addContent.tapToAdd")}</span>
                )}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={handleFileChange}
              />

              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder={t("addContent.captionPlaceholder")}
                rows={2}
                className="w-full rounded-2xl border border-muted/20 bg-background px-4 py-3 text-foreground placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary-bright"
              />
              {error && <p className="text-sm text-danger">{error}</p>}
              {posting && progress !== null && <UploadProgressBar pct={progress} />}
              <Button onClick={handlePost} disabled={posting}>
                {posting
                  ? progress !== null
                    ? t("addContent.uploadingPercent", { pct: progress })
                    : t("addContent.posting")
                  : t("addContent.post")}
              </Button>
            </div>

            <div className="flex flex-col gap-3">
              {posts.length === 0 ? (
                <p className="text-sm text-muted">{t("manageShow.noPosts")}</p>
              ) : (
                [...posts].reverse().map((post) => (
                  <div key={post.id} className="flex items-center gap-3 rounded-2xl bg-background p-3">
                    {/* #184: the thumbnail (and caption) open the post full-size /
                        play it, instead of being a dead 56px square. */}
                    <button
                      type="button"
                      onClick={() => setViewingPost(post)}
                      aria-label={t("manageShow.viewPost")}
                      className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-bright"
                    >
                      {post.mediaType === "video" ? (
                        post.streamUid ? (
                          // eslint-disable-next-line @next/next/no-img-element -- remote Stream thumbnail
                          <img
                            src={streamThumbnailUrl(post.streamUid)}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <video src={post.videoUrl} className="h-full w-full object-cover" muted />
                        )
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element -- remote content image
                        <img src={post.image} alt="" className="h-full w-full object-cover" />
                      )}
                      {post.mediaType === "video" && (
                        <span className="absolute inset-0 flex items-center justify-center">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/50">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="white" aria-hidden="true">
                              <path d="M8 5v14l11-7z" />
                            </svg>
                          </span>
                        </span>
                      )}
                    </button>
                    {post.caption && (
                      <button
                        type="button"
                        onClick={() => setViewingPost(post)}
                        className="min-w-0 flex-1 self-center text-left text-sm text-foreground"
                      >
                        {post.caption}
                      </button>
                    )}
                    <button
                      onClick={() => handleDeletePost(post)}
                      disabled={deletingPostId === post.id}
                      className="ml-auto shrink-0 text-xs font-heading text-danger disabled:opacity-50"
                    >
                      {deletingPostId === post.id ? t("manageShow.deletingPost") : t("manageShow.deletePost")}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
    {viewingPost && (
      <PostViewerModal post={viewingPost} onClose={() => setViewingPost(null)} />
    )}
    </>
  );
}
