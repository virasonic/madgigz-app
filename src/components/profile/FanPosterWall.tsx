"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deleteFanPhoto } from "@/app/(app)/profile/fan-photo-actions";
import PhotoViewer from "@/components/fan-photos/PhotoViewer";
import { inAppEventPath } from "@/lib/event-url";
import type { FanPhoto } from "@/lib/fan-photos";
import { useT } from "@/lib/i18n/LocaleProvider";
import { buildWallTiles, type WallFilter, type WallTile } from "@/lib/memory-wall";
import type { EventItem } from "@/lib/types";

// #201 poster-wall collage. A measured masonry: each poster spans 1 or 2 grid
// columns (so some are big, some small - the "dynamic" Vir wanted from the
// vintage-poster murals) and its ROW span is computed from the poster's real
// aspect ratio, so it's shown at its true shape with no crop (a tall poster
// stays tall, a wide one wide). `grid-auto-flow: dense` tessellates the big and
// small tiles together so it reads as one packed wall. A faint tilt nods to the
// street fly-poster look without the tap-breaking overlap.
//
// The fan's own photos from a night are pinned into the same wall, straight
// after that night's poster (the order is lib/memory-wall's; this file only
// sizes the tiles). They are measured exactly like the posters.
const COLLAGE_GAP = 4; // px, matches the grid's gap-1
const COLLAGE_ROW = 8; // px, the grid-auto-rows unit a tile's height rounds to
const COLLAGE_TILTS = ["-rotate-1", "rotate-1", "rotate-0", "rotate-[0.5deg]", "-rotate-[0.5deg]"];

const TILE =
  "group block overflow-hidden rounded-sm bg-surface transition-transform duration-150 hover:z-10 hover:rotate-0 hover:scale-[1.04]";
// Same look as the status pill on a fan photo tile (FanPhotosSection). It sits
// inside the poster's link and must never take a tap of its own.
const PILL =
  "pointer-events-none absolute bottom-1 left-1 flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded-full bg-background/85 px-1.5 py-0.5 font-heading text-[10px] text-foreground";

type PosterWallTile = Extract<WallTile, { kind: "poster" }>;
type PhotoWallTile = Extract<WallTile, { kind: "photo" }>;

function collageColumns(n: number, width: number, tiles = n): number {
  const byCount = n <= 1 ? 1 : n <= 3 ? 2 : n <= 8 ? 3 : 4;
  // On a wide screen (#242 round 2) the count alone made three posters a
  // metre tall: add columns until a single-width tile is about 180px, never
  // more than there are tiles to fill them.
  const byWidth = Math.floor(width / 180);
  return Math.max(byCount, Math.min(tiles, byWidth, 6));
}
// Newest is a big (2-col) feature; then a sparse rhythm of big tiles among the
// small (1-col) ones. Capped at the column count so it can't overflow the grid.
function collageColSpan(i: number, cols: number): number {
  if (cols < 2) return 1;
  return Math.min(cols, i === 0 || i % 4 === 2 ? 2 : 1);
}

// The column span of every tile, in order. Posters take the rhythm on their
// index among POSTERS, so adding photos to a night never changes which posters
// are big. Photos are single-width beside them - except on a photos-only wall,
// where they take the rhythm themselves or it would be a flat grid.
function tileColSpans(tiles: WallTile[], cols: number): number[] {
  const photosOnly = tiles.every((tile) => tile.kind === "photo");
  let posters = 0;
  let photos = 0;
  return tiles.map((tile) => {
    if (tile.kind === "poster") return collageColSpan(posters++, cols);
    return photosOnly ? collageColSpan(photos++, cols) : 1;
  });
}

// A tile's grid placement from its image's real shape. Assume portrait (3:4)
// until the image loads and we know its aspect, then derive the row-span so
// the tile matches it.
function useTileShape(colSpan: number, colWidth: number) {
  const [aspect, setAspect] = useState<number | null>(null);
  const tileWidth = colSpan * colWidth + (colSpan - 1) * COLLAGE_GAP;
  const ratio = aspect ?? 4 / 3;
  const tileHeight = tileWidth > 0 ? tileWidth * ratio : 0;
  const rowSpan = Math.max(1, Math.round((tileHeight + COLLAGE_GAP) / (COLLAGE_ROW + COLLAGE_GAP)));
  // An image the browser already had (a return visit, or one that finished
  // before hydration) fires `load` before React is listening, and the tile
  // stayed at the assumed 3:4 - which cropped every landscape photo. The ref
  // reads the size of an image that is already complete; onLoad covers the rest.
  const measure = useCallback((img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth > 0) setAspect(img.naturalHeight / img.naturalWidth);
  }, []);
  return {
    style: { gridColumn: `span ${colSpan}`, gridRow: `span ${rowSpan}` },
    measure,
    onLoad: (e: React.SyntheticEvent<HTMLImageElement>) =>
      setAspect(e.currentTarget.naturalHeight / e.currentTarget.naturalWidth),
  };
}

function PosterTile({
  tile,
  colSpan,
  colWidth,
  tilt,
}: {
  tile: PosterWallTile;
  colSpan: number;
  colWidth: number;
  tilt: string;
}) {
  const { t } = useT();
  const { style, measure, onLoad } = useTileShape(colSpan, colWidth);
  const { event, photoCount, invite } = tile;
  return (
    // ONE link over the whole tile: the pill below is decoration inside it, not
    // a second control (a button nested in a link is invalid and untappable).
    <Link href={inAppEventPath(event)} style={style} className={`${TILE} relative ${tilt}`}>
      {event.image ? (
        // Plain img (not next/image): arbitrary Storage URLs shown at their
        // natural aspect, which next/image's fixed-size/fill model doesn't fit.
        // The tile's own height tracks the aspect, so object-cover shows the
        // whole poster (any crop is sub-pixel rounding).
        // eslint-disable-next-line @next/next/no-img-element -- natural-aspect poster, see note
        <img
          src={event.image}
          alt={event.title}
          ref={measure}
          loading="lazy"
          onLoad={onLoad}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center p-2 text-center">
          <span className="line-clamp-3 font-heading text-xs text-muted">{event.title}</span>
        </div>
      )}
      {photoCount > 0 ? (
        <span className={PILL}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
            <path
              d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="13.5" r="3" stroke="currentColor" strokeWidth="2" />
          </svg>
          <span aria-hidden="true">{photoCount}</span>
          <span className="sr-only">
            {photoCount === 1
              ? t("profile.wallPhotoCountOne")
              : t("profile.wallPhotoCount", { count: photoCount })}
          </span>
        </span>
      ) : (
        invite && (
          <span className={PILL}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
            <span className="truncate">{t("profile.wallAddPhotos")}</span>
          </span>
        )
      )}
    </Link>
  );
}

function PhotoTile({
  tile,
  mine,
  colSpan,
  colWidth,
  tilt,
  onOpen,
}: {
  tile: PhotoWallTile;
  mine: boolean;
  colSpan: number;
  colWidth: number;
  tilt: string;
  onOpen: () => void;
}) {
  const { t } = useT();
  const { style, measure, onLoad } = useTileShape(colSpan, colWidth);
  return (
    // The cream border is what tells a snapshot from a poster at a glance.
    <button
      type="button"
      onClick={onOpen}
      style={style}
      className={`${TILE} border-2 border-foreground ${tilt}`}
    >
      {/* Plain img, never next/image: the global loader would turn every fan
          photo into a billed Supabase image transformation. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- fan photo, see note */}
      <img
        src={tile.photo.mediaUrl}
        alt={t(mine ? "profile.wallPhotoAlt" : "profile.wallFanPhotoAlt", { what: tile.event.title })}
        ref={measure}
        loading="lazy"
        onLoad={onLoad}
        className="h-full w-full object-cover"
      />
    </button>
  );
}

function PosterCollage({
  tiles,
  userId,
  onOpenPhoto,
}: {
  tiles: WallTile[];
  userId: string;
  onOpenPhoto: (tile: PhotoWallTile) => void;
}) {
  // Measure the grid's own width so a tile's pixel height can be derived from
  // its aspect ratio. ResizeObserver (not a layout effect) keeps the setState
  // out of the effect body; a sensible default avoids a first-paint collapse.
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(384);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Sized by the POSTERS when there are any: pinning photos in beside them
  // must not tip the wall into another column and shrink every poster (seven
  // nights and three photos went from three columns to four on a phone).
  const posterCount = tiles.filter((tile) => tile.kind === "poster").length;
  // One night with photos still gets two columns on a phone, so the photos
  // sit in pairs under the poster instead of each filling the screen.
  const sizing = posterCount === 1 && tiles.length > 1 ? 2 : posterCount || tiles.length;
  const cols = collageColumns(sizing, width, tiles.length);
  const colWidth = (width - (cols - 1) * COLLAGE_GAP) / cols;
  const spans = tileColSpans(tiles, cols);
  return (
    <div
      ref={ref}
      className="mt-3 grid gap-1 [grid-auto-flow:dense]"
      style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridAutoRows: `${COLLAGE_ROW}px` }}
    >
      {tiles.map((tile, i) => {
        const tilt = COLLAGE_TILTS[i % COLLAGE_TILTS.length];
        return tile.kind === "poster" ? (
          <PosterTile key={tile.key} tile={tile} colSpan={spans[i]} colWidth={colWidth} tilt={tilt} />
        ) : (
          <PhotoTile
            key={tile.key}
            tile={tile}
            mine={tile.photo.userId === userId}
            colSpan={spans[i]}
            colWidth={colWidth}
            tilt={tilt}
            onOpen={() => onOpenPhoto(tile)}
          />
        );
      })}
    </div>
  );
}

const FILTERS: { key: WallFilter; labelKey: string }[] = [
  { key: "posters", labelKey: "profile.wallContentPosters" },
  { key: "both", labelKey: "profile.wallContentBoth" },
  { key: "photos", labelKey: "profile.wallContentPhotos" },
];

// A memories wall (#116) on the Recuerdos tab, its only user: the posters of a
// set of nights with the photos from each pinned in beside them, newest night
// first, packed into the measured masonry above. Two walls use it: the nights
// someone went to, with their own photos, and the nights an artist played, with
// the crowd's approved photos as well as their own.
export function FanPosterGrid({
  title,
  subtitle,
  events,
  photos,
  userId,
  action,
}: {
  title: string;
  subtitle: string;
  events: EventItem[];
  /** Their own photos in any status, plus anyone else's the wall should show. */
  photos: FanPhoto[];
  /** Whose wall it is: only their own photos can be deleted from it. */
  userId: string;
  /** Optional control beside the heading - the story export button (#228). */
  action?: React.ReactNode;
}) {
  const { t } = useT();
  const router = useRouter();
  const [filter, setFilter] = useState<WallFilter>("both");
  const [open, setOpen] = useState<PhotoWallTile | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);

  // Date-only in UTC: the same "today" the upload gate compares a show against.
  const todayUtc = new Date().toISOString().slice(0, 10);

  // The filter is only offered when there is a photo ON the wall (one from a
  // night that is no longer on it doesn't count). Without one the wall falls
  // back to "both", so deleting the last photo while on "Photos" can't leave an
  // empty wall with no chips to get out of it.
  const hasPhotos = useMemo(
    () => buildWallTiles(events, photos, "photos", todayUtc).length > 0,
    [events, photos, todayUtc]
  );
  const shown: WallFilter = hasPhotos ? filter : "both";
  const tiles = useMemo(
    () => buildWallTiles(events, photos, shown, todayUtc),
    [events, photos, shown, todayUtc]
  );

  async function handleDelete(photo: FanPhoto) {
    setOpen(null);
    setDeleteFailed(false);
    // A request that never reaches the server rejects rather than returning
    // { ok: false }; both mean the photo is still there and the fan should know.
    let ok = false;
    try {
      ok = (await deleteFanPhoto(photo.id, photo.eventId)).ok;
    } catch {
      ok = false;
    }
    if (!ok) setDeleteFailed(true);
    router.refresh();
  }

  return (
    <div className="mb-8">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading text-sm uppercase tracking-wide text-muted">{title}</h2>
          <p className="mt-1 text-xs text-muted">{subtitle}</p>
        </div>
        {action}
      </div>

      {hasPhotos && (
        <div role="group" aria-label={t("profile.wallFilterLabel")} className="mt-3 flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              aria-pressed={shown === f.key}
              className={`rounded-full px-3.5 py-1.5 text-xs font-heading transition-colors ${
                shown === f.key
                  ? "bg-primary text-foreground"
                  : "bg-surface text-foreground hover:bg-surface-raised"
              }`}
            >
              {t(f.labelKey)}
            </button>
          ))}
        </div>
      )}

      {deleteFailed && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {t("fanPhotos.deleteFailed")}
        </p>
      )}

      <PosterCollage tiles={tiles} userId={userId} onOpenPhoto={setOpen} />

      {/* Outside the grid: a tile is rotated, and a transformed ancestor would
          become the containing block of the viewer's fixed overlay. */}
      {open && (
        <PhotoViewer
          // The wall's read doesn't embed the show; name the dialog after it.
          photo={{ ...open.photo, eventTitle: open.event.title }}
          eventHref={inAppEventPath(open.event)}
          onClose={() => setOpen(null)}
          onDelete={open.photo.userId === userId ? () => handleDelete(open.photo) : undefined}
        />
      )}
    </div>
  );
}
