// Copy the upcoming public shows from one Supabase project into another, so
// staging has real-looking data to test against without typing shows in by
// hand. Reads the SOURCE with its anon key (only what the public app can see),
// writes the TARGET with its service-role key, in the exact shape the admin
// gig importer uses (artist_id null, venue linked by name, poster re-hosted in
// the target's own event-media bucket - never a cross-project image URL).
//
//   node scripts/seed-staging-shows.mjs .env.staging                 # dry run
//   node scripts/seed-staging-shows.mjs .env.staging --commit        # write
//   node scripts/seed-staging-shows.mjs .env.staging --from .env.local
//
// Internally-ticketed shows need a payee on the target, or checkout fails on
// "payouts not ready": they are attached to the target's first artist profile
// with a connected Stripe account (override with --owner <username>). Dedup is
// title + venue + event_date, like the importer, so re-running is safe.
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

function readEnv(path) {
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()])
  );
}

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : (args[i + 1] ?? null);
};
const targetFile = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1]?.startsWith("--") !== true) ?? ".env.staging";
const sourceFile = flag("--from") ?? ".env.local";
const commit = args.includes("--commit");
const ownerUsername = flag("--owner");

const source = readEnv(sourceFile);
const target = readEnv(targetFile);

if (!source.NEXT_PUBLIC_SUPABASE_URL || !source.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
  throw new Error(`${sourceFile}: missing NEXT_PUBLIC_SUPABASE_URL / ANON key`);
}
if (!target.NEXT_PUBLIC_SUPABASE_URL || !target.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error(`${targetFile}: missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY`);
}
if (target.NEXT_PUBLIC_SUPABASE_URL === source.NEXT_PUBLIC_SUPABASE_URL) {
  throw new Error("source and target are the same project - refusing");
}
// The prod project sits behind the custom auth domain. Writing there is never
// what this script is for.
if (/aurasonic\.es/.test(target.NEXT_PUBLIC_SUPABASE_URL)) {
  throw new Error(`target ${target.NEXT_PUBLIC_SUPABASE_URL} looks like prod - refusing`);
}

const src = createClient(source.NEXT_PUBLIC_SUPABASE_URL, source.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});
const dst = createClient(target.NEXT_PUBLIC_SUPABASE_URL, target.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

console.log(`source  ${new URL(source.NEXT_PUBLIC_SUPABASE_URL).host} (anon)`);
console.log(`target  ${new URL(target.NEXT_PUBLIC_SUPABASE_URL).host} (service role)`);
console.log(commit ? "mode    COMMIT" : "mode    dry run (pass --commit to write)");

const today = new Date().toISOString().slice(0, 10);

// ---- source -------------------------------------------------------------
const { data: shows, error: showsError } = await src
  .from("events")
  .select(
    "*, venues(name, address, city, postal_code, capacity, latitude, longitude, verified), event_genres(genres(name)), event_tiers(name, price, capacity, available_until, sort_order, max_per_order)"
  )
  .gte("event_date", today)
  .eq("active", true)
  .eq("cancelled", false)
  .order("event_date");
if (showsError) throw showsError;
console.log(`\n${shows.length} upcoming shows on source\n`);

// ---- target lookups -----------------------------------------------------
const { data: existing, error: existingError } = await dst
  .from("events")
  .select("title, venue, event_date")
  .gte("event_date", today);
if (existingError) throw existingError;
const key = (e) => `${e.title.trim().toLowerCase()}|${e.venue.trim().toLowerCase()}|${e.event_date}`;
const seen = new Set(existing.map(key));

const { data: genres, error: genresError } = await dst.from("genres").select("id, name");
if (genresError) throw genresError;
const genreId = new Map(genres.map((g) => [g.name.toLowerCase(), g.id]));

const { data: venues, error: venuesError } = await dst
  .from("venues")
  .select("id, name")
  .eq("city", "Madrid");
if (venuesError) throw venuesError;
const venueByName = new Map(venues.map((v) => [v.name.toLowerCase(), v.id]));

// Payee for internally-ticketed shows: checkout reads stripe_account_id and
// stripe_payouts_ready through the admin client, so without one the Pay
// button dead-ends.
let owner = null;
{
  let q = dst
    .from("profiles")
    .select("id, username, stripe_account_id, stripe_payouts_ready")
    .not("stripe_account_id", "is", null)
    .in("role", ["artist", "admin"]);
  if (ownerUsername) q = q.eq("username", ownerUsername);
  const { data, error } = await q.order("created_at").limit(5);
  if (error) throw error;
  owner = (data ?? []).find((p) => p.stripe_payouts_ready) ?? data?.[0] ?? null;
  if (owner) {
    console.log(
      `internal shows -> @${owner.username} (${owner.id})${owner.stripe_payouts_ready ? "" : " WARNING: stripe_payouts_ready is false"}`
    );
  } else {
    console.log("internal shows -> no connected artist on target; they will be inserted ownerless");
  }
}

// ---- helpers ------------------------------------------------------------
const EXT_BY_TYPE = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

async function rehostPoster(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!contentType.startsWith("image/")) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024) return null;
    const path = `imported/${Date.now()}-${crypto.randomUUID()}.${EXT_BY_TYPE[contentType] ?? "img"}`;
    const { error } = await dst.storage
      .from("event-media")
      .upload(path, bytes, { contentType, upsert: false });
    if (error) {
      console.error("  poster upload failed:", error.message);
      return null;
    }
    return dst.storage.from("event-media").getPublicUrl(path).data.publicUrl;
  } catch (err) {
    console.error("  poster fetch failed:", url, err?.message ?? err);
    return null;
  }
}

async function resolveVenue(name, details) {
  const trimmed = name.trim();
  const hit = venueByName.get(trimmed.toLowerCase());
  if (hit) return hit;
  if (!commit) return null;
  const { data, error } = await dst
    .from("venues")
    .insert({
      name: trimmed,
      city: "Madrid",
      address: details?.address ?? null,
      postal_code: details?.postal_code ?? null,
      capacity: details?.capacity ?? null,
      latitude: details?.latitude ?? null,
      longitude: details?.longitude ?? null,
      verified: details?.verified ?? false,
    })
    .select("id")
    .single();
  if (error) throw error;
  venueByName.set(trimmed.toLowerCase(), data.id);
  console.log(`  + venue "${trimmed}"`);
  return data.id;
}

// ---- copy ---------------------------------------------------------------
let inserted = 0;
let skipped = 0;
const unknownGenres = new Set();

for (const show of shows) {
  const label = `${show.event_date}  ${show.title} @ ${show.venue}`;
  if (seen.has(key(show))) {
    skipped += 1;
    console.log(`= ${label}  (already there)`);
    continue;
  }

  const genreNames = (show.event_genres ?? []).map((g) => g.genres?.name).filter(Boolean);
  const genreIds = [];
  for (const name of genreNames) {
    const id = genreId.get(name.toLowerCase());
    if (id) genreIds.push(id);
    else unknownGenres.add(name);
  }

  const internal = show.ticketing_mode === "internal";
  console.log(
    `+ ${label}  [${show.ticketing_mode}${internal ? `, ${show.event_tiers?.length ?? 0} tiers` : ""}${genreNames.length ? `, ${genreNames.join("/")}` : ""}]`
  );
  if (!commit) {
    inserted += 1;
    continue;
  }

  const venueId = await resolveVenue(show.venue, show.venues);
  const imageUrl = show.image_url ? (await rehostPoster(show.image_url)) ?? show.image_url : null;

  const { data: created, error } = await dst
    .from("events")
    .insert({
      artist_id: internal ? owner?.id ?? null : null,
      pro_account_id: null,
      venue_id: venueId,
      title: show.title,
      artist_name: show.artist_name,
      venue: show.venue,
      city: show.city ?? "Madrid",
      event_date: show.event_date,
      event_time: show.event_time,
      price: show.price,
      currency: show.currency ?? "EUR",
      accent_color: show.accent_color,
      category: show.category ?? "Live Music",
      image_url: imageUrl,
      capacity: show.capacity,
      max_per_order: show.max_per_order ?? 6,
      description: show.description,
      lineup: show.lineup ?? [],
      doors: show.doors,
      age_restriction: show.age_restriction,
      rating: 0,
      ticketing_mode: show.ticketing_mode,
      ticketing_url: show.ticketing_url,
      house_run: show.house_run ?? false,
      guest_checkout: show.guest_checkout ?? false,
      featured: show.featured ?? false,
      publish_at: show.publish_at,
      active: true,
      cancelled: false,
      sold: 0,
    })
    .select("id, slug")
    .single();
  if (error) {
    console.error("  insert failed:", error.message);
    continue;
  }
  seen.add(key(show));
  inserted += 1;

  if (genreIds.length > 0) {
    const { error: gErr } = await dst
      .from("event_genres")
      .insert(genreIds.map((genre_id) => ({ event_id: created.id, genre_id })));
    if (gErr) console.error("  genres failed:", gErr.message);
  }

  if (internal && show.event_tiers?.length) {
    const { error: tErr } = await dst.from("event_tiers").insert(
      show.event_tiers.map((t) => ({
        event_id: created.id,
        name: t.name,
        price: t.price,
        capacity: t.capacity,
        sold: 0,
        available_until: t.available_until,
        sort_order: t.sort_order ?? 0,
        max_per_order: t.max_per_order,
      }))
    );
    if (tErr) console.error("  tiers failed:", tErr.message);
  }
  console.log(`  -> /event/${show.event_date.replaceAll("-", "/")}/${created.slug}`);
}

console.log(`\n${commit ? "inserted" : "would insert"} ${inserted}, skipped ${skipped} already present`);
if (unknownGenres.size) console.log(`genres not on target (dropped): ${[...unknownGenres].join(", ")}`);
