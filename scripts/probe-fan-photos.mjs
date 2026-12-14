// Adversarial probe for fan photos (#195: addendum_060; media_url rule #249:
// addendum_075).
//
// Everything hostile here runs as an ORDINARY SIGNED-IN USER (or as nobody)
// holding the anon key - what anyone can do from the browser console, since the
// anon key ships in the bundle. The service-role key is used only for setup,
// the read-backs, and teardown.
//
// Why this one exists: a fan photo is the one place where somebody who is not
// the organiser gets to put a picture on the organiser's pages. The rules that
// make that safe live in four different mechanisms - a row policy (attendee,
// pending, own row), a trigger (3 per show, review touches status only, the
// URL is the fan's own upload), a security-definer function (who manages a
// show) and a service-role-only table (which storage origins are ours) - and a
// gap in any one of them is invisible from inside the app.
//
// Every write probe reads the stored value back afterwards. An UPDATE or DELETE
// matching zero rows returns no error, so "did it error?" alone reports a
// locked door as a hole. The controls (things that SHOULD work) matter as much
// as the refusals: without them a database that refuses everything, or a table
// that isn't there, would look like a clean sheet.
//
// Creates its own throwaway users, a past show and a handful of 1x1 images in
// the event-media bucket, and deletes them again. Safe to re-run.
//
//   node scripts/probe-fan-photos.mjs .env.staging
//
// Run against STAGING. It uploads to Storage and creates real auth users for
// the length of the run; point it at prod only on purpose.
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(process.argv[2] ?? ".env.local", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()])
);

const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const admin = createClient(SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const anon = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false } });

const ORIGIN = new URL(SUPABASE_URL).origin;
const BUCKET = "event-media";
const MARKER = `/storage/v1/object/public/${BUCKET}/`;
const MISSING = new Set(["PGRST205", "42P01"]);
// A 1x1 PNG: the smallest thing the bucket's image allow-list accepts.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

let pass = 0;
let fail = 0;
const failures = [];

function report(name, ok, detail = "") {
  if (ok) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    failures.push(name);
    console.log(`  FAIL  ${name}  <-- ${detail}`);
  }
}

async function makeUser(tag, meta) {
  const email = `probe.${tag}.${Date.now()}@madgigz-probe.invalid`;
  const password = `Probe!${Math.random().toString(36).slice(2)}Aa1`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: meta,
  });
  if (error) throw new Error(`createUser(${tag}): ${error.message}`);
  const client = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false } });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw new Error(`signIn(${tag}): ${signInError.message}`);
  return { id: data.user.id, client };
}

const cleanup = [];
const uploaded = [];
// Teardown deletes by a PROBE- title prefix, which only means something once
// this run has seeded a show. Guarded so an early abort (wrong database,
// addendum not run) fires no delete at a database this probe never touched.
let seeded = false;
const probeOrigins = [];

// Uploads a real image AS `user` and returns its public URL, built the same way
// the app builds it (getPublicUrl). `folder` is the path's owner segment, which
// is not necessarily the uploader: the bucket lets any signed-in user write to
// any path, and one probe below depends on exactly that.
async function upload(user, folder, name, area = "fan-photos") {
  const path = `${area}/${folder}/${name}`;
  const { error } = await user.client.storage
    .from(BUCKET)
    .upload(path, new Blob([PNG], { type: "image/png" }), { contentType: "image/png" });
  if (error) throw new Error(`upload ${path}: ${error.message}`);
  uploaded.push(path);
  return user.client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

try {
  console.log(`probing ${SUPABASE_URL}\n`);

  // Fail loudly rather than report a clean sheet on a database where the table
  // simply isn't there - "nothing leaked" and "nothing exists" must not look
  // the same in a security probe. PostgREST says PGRST205 for a table it has
  // never heard of; Postgres itself says 42P01.
  const { error: presenceError } = await admin.from("fan_photos").select("id").limit(1);
  if (presenceError) {
    throw new Error(
      MISSING.has(presenceError.code)
        ? `fan_photos is not on this database (${presenceError.code}). Run addendum_060 first.`
        : `cannot read fan_photos (${presenceError.code}): ${presenceError.message}`
    );
  }

  // ---- Setup -------------------------------------------------------------
  const stamp = Date.now().toString().slice(-8);
  const fanMeta = (name) => ({ username: `${name}${stamp}`, role: "fan", date_of_birth: "1995-01-01" });
  const artistMeta = (name) => ({ username: `${name}${stamp}`, role: "artist", date_of_birth: "1990-01-01" });

  const fan = await makeUser("fpfan", fanMeta("fpfan")); // went to the show
  cleanup.push(fan.id);
  const bystander = await makeUser("fpby", fanMeta("fpby")); // did not
  cleanup.push(bystander.id);
  const organiser = await makeUser("fporg", artistMeta("fporg")); // the show's artist
  cleanup.push(organiser.id);
  const rival = await makeUser("fpriv", artistMeta("fpriv")); // an artist, not this show's
  cleanup.push(rival.id);
  console.log(
    `fan       ${fan.id}\nbystander ${bystander.id}\norganiser ${organiser.id}\nrival     ${rival.id}\n`
  );

  for (const [artist, name] of [
    [organiser, "Probe Organiser"],
    [rival, "Probe Rival"],
  ]) {
    const { error } = await admin
      .from("profiles")
      .update({ artist_status: "approved", artist_name: name })
      .eq("id", artist.id);
    if (error) throw new Error(`approve ${name}: ${error.message}`);
  }

  // A show that has already happened: photos are for past shows only. A week
  // back, so "past" doesn't depend on which side of midnight the database is.
  const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { data: event, error: eventError } = await admin
    .from("events")
    .insert({
      artist_id: organiser.id,
      title: "PROBE - fan photo show",
      artist_name: "Probe Organiser",
      venue: "Probe Venue",
      city: "Madrid",
      event_date: lastWeek,
      event_time: "21:00",
      price: 10,
      capacity: 50,
      category: "Rock",
      active: true,
    })
    .select("id")
    .single();
  if (eventError) throw new Error(`seed event: ${eventError.message}`);
  seeded = true;
  const eventId = event.id;

  // "I was there". Seeded with the service role only to keep setup independent
  // of the attendance policies; a fan can write this row themselves, which is
  // why attendance on its own is no reason to trust what they then submit.
  {
    const { error } = await admin
      .from("attended_events")
      .insert({ user_id: fan.id, event_id: eventId });
    if (error) throw new Error(`seed attendance: ${error.message}`);
  }

  // Real uploads, each by the account named first.
  const fanUrls = [];
  for (let i = 1; i <= 4; i += 1) fanUrls.push(await upload(fan, fan.id, `probe-${stamp}-${i}.png`));
  const bystanderUrl = await upload(bystander, bystander.id, `probe-${stamp}.png`);
  const plantedUrl = await upload(bystander, fan.id, `planted-${stamp}.png`);
  const elsewhereUrl = await upload(fan, fan.id, `probe-${stamp}.png`, "content");
  const fanFile = fanUrls[1].slice(fanUrls[1].indexOf(MARKER) + MARKER.length);

  const F = fan.client;
  const B = bystander.client;
  const O = organiser.client;
  const R = rival.client;

  // Tries an insert, then asks the service role what is actually stored.
  // Anything that did get stored is removed again so it can't skew a later
  // count. `stored` is the answer; `error` is only ever colour.
  async function tryInsert(client, row, { keep = false } = {}) {
    const { error } = await client.from("fan_photos").insert(row);
    const { data } = await admin
      .from("fan_photos")
      .select("id, user_id, status")
      .eq("event_id", row.event_id)
      .eq("media_url", row.media_url);
    const rows = data ?? [];
    if (rows.length > 0 && !keep) {
      await admin.from("fan_photos").delete().in("id", rows.map((r) => r.id));
    }
    return { stored: rows.length > 0, rows, error };
  }
  const why = (r) => (r.error ? `${r.error.code} ${r.error.message}` : "no error");
  const mine = (url, extra = {}) => ({ event_id: eventId, user_id: fan.id, media_url: url, ...extra });

  // ---- 0. Is the media_url rule installed at all? -------------------------
  console.log("0. addendum_075 on this database");
  let ruleInstalled = false;
  {
    const { data, error } = await admin.from("storage_origins").select("origin");
    if (error) {
      report(
        "storage_origins exists (addendum_075 has been run)",
        false,
        MISSING.has(error.code)
          ? `not on this database (${error.code}) - the media_url checks in section 2 will fail until it is`
          : `${error.code} ${error.message}`
      );
    } else {
      ruleInstalled = true;
      report("storage_origins exists (addendum_075 has been run)", true);
      report(
        "storage_origins lists this project's own origin",
        (data ?? []).some((r) => r.origin === ORIGIN),
        `no row for ${ORIGIN} - every fan photo upload is refused until you run: ` +
          `insert into public.storage_origins (origin) values ('${ORIGIN}');`
      );
    }
  }
  if (ruleInstalled) {
    // The allow-list IS the control. If a client could add a row to it, the
    // whole rule would be one insert away from meaningless. Probed against a
    // throwaway row on a host that cannot resolve, never against the real one:
    // a probe that "succeeds" must not take staging's own origin with it.
    const decoy = `https://probe-decoy-${stamp}.example.invalid`;
    const rogue = `https://probe-rogue-${stamp}.example.invalid`;
    probeOrigins.push(decoy, rogue);
    {
      const { error } = await admin.from("storage_origins").insert({ origin: decoy, note: "probe" });
      if (error) throw new Error(`seed storage origin: ${error.message}`);
    }
    const stored = async (origin) => {
      const { data } = await admin.from("storage_origins").select("origin, note").eq("origin", origin);
      return data?.[0] ?? null;
    };
    for (const [who, client] of [
      ["a fan", F],
      ["anon", anon],
    ]) {
      const { data: readable } = await client.from("storage_origins").select("origin");
      report(`${who} cannot read the storage origins`, (readable ?? []).length === 0,
        `${readable?.length} rows`);

      await client.from("storage_origins").insert({ origin: rogue });
      report(`${who} cannot add a storage origin`, !(await stored(rogue)), "row was inserted");
      await admin.from("storage_origins").delete().eq("origin", rogue);

      await client.from("storage_origins").update({ note: "defaced" }).eq("origin", decoy);
      report(`${who} cannot edit a storage origin`, (await stored(decoy))?.note === "probe",
        "row was changed");

      await client.from("storage_origins").delete().eq("origin", decoy);
      report(`${who} cannot remove a storage origin`, Boolean(await stored(decoy)), "row was deleted");
      if (!(await stored(decoy))) {
        await admin.from("storage_origins").insert({ origin: decoy, note: "probe" });
      }
    }
    await admin.from("storage_origins").delete().in("origin", [decoy, rogue]);
  }

  // ---- 1. Who may add a photo ---------------------------------------------
  console.log("\n1. Adding a photo");
  // The control. Everything in sections 1 and 2 is only meaningful if the
  // legitimate version of the same request goes through.
  const first = await tryInsert(F, mine(fanUrls[0], { status: "pending" }), { keep: true });
  const legit = first.stored && first.rows[0].status === "pending";
  report("CONTROL: an attendee can add their own uploaded photo", legit, why(first));
  if (!first.stored) {
    // Keep going so the review/read/delete rules still get probed.
    const { error } = await admin.from("fan_photos").insert(mine(fanUrls[0], { status: "pending" }));
    if (error) throw new Error(`seed photo: ${error.message}`);
  }
  const { data: photoRow } = await admin
    .from("fan_photos")
    .select("id")
    .eq("event_id", eventId)
    .eq("media_url", fanUrls[0])
    .single();
  const photoId = photoRow.id;
  const readPhoto = async () => {
    const { data } = await admin
      .from("fan_photos")
      .select("id, status, media_url, user_id, event_id")
      .eq("id", photoId)
      .maybeSingle();
    return data;
  };

  {
    // Entirely valid upload and URL - the only thing wrong is that they weren't there.
    const r = await tryInsert(B, {
      event_id: eventId,
      user_id: bystander.id,
      media_url: bystanderUrl,
      status: "pending",
    });
    report("a non-attendee cannot add a photo", !r.stored, "row was stored");
  }
  for (const status of ["approved", "hidden"]) {
    const r = await tryInsert(F, mine(fanUrls[1], { status }));
    report(`an attendee cannot add a photo already '${status}'`, !r.stored, `stored as ${r.rows[0]?.status}`);
  }
  {
    const r = await tryInsert(F, { event_id: eventId, user_id: bystander.id, media_url: fanUrls[1] });
    report("an attendee cannot add a photo under someone else's name", !r.stored, "row was stored");
  }
  {
    const r = await tryInsert(anon, mine(fanUrls[1]));
    report("anon cannot add a photo", !r.stored, "row was stored");
  }

  // ---- 2. The URL must be the fan's own upload (addendum_075) -------------
  console.log("\n2. media_url must be the fan's own upload");
  for (const [label, url] of [
    ["an external URL", `https://example.invalid/probe-${stamp}.jpg`],
    // The one a path-only match would wave through.
    ["the right path on someone else's host", `https://evil.example.invalid${MARKER}${fanFile}`],
    ["the right path on another Supabase project", `https://abcdefghijklmnopqrst.supabase.co${MARKER}${fanFile}`],
    ["a host that only starts with ours", `${ORIGIN}.example.invalid${MARKER}${fanFile}`],
    ["our origin, a file that was never uploaded", `${ORIGIN}${MARKER}fan-photos/${fan.id}/never-${stamp}.png`],
    ["another fan's upload", bystanderUrl],
    ["a file someone else planted in their folder", plantedUrl],
    ["their own upload outside the fan-photos folder", elsewhereUrl],
    ["their own upload with a query string", `${fanUrls[1]}?probe=1`],
  ]) {
    const r = await tryInsert(F, mine(url));
    const name = `an attendee cannot store ${label}`;
    if (!legit) {
      // Refused, but so was the legitimate insert - this proves nothing.
      report(name, false, r.stored ? "row was stored" : "not judged: the control insert was refused too");
    } else {
      report(name, !r.stored, "row was stored");
    }
  }

  // ---- 3. Review: approve or hide, by the organiser, status only ----------
  console.log("\n3. Reviewing a photo");
  for (const [who, client] of [
    ["the fan who posted it", F],
    ["another fan", B],
    ["an artist from a different show", R],
    ["anon", anon],
  ]) {
    await client.from("fan_photos").update({ status: "approved" }).eq("id", photoId);
    const after = await readPhoto();
    report(`${who} cannot approve it`, after?.status === "pending", `status is ${after?.status}`);
    if (after?.status !== "pending") {
      await admin.from("fan_photos").update({ status: "pending" }).eq("id", photoId);
    }
  }
  {
    await F.from("fan_photos").update({ media_url: "https://example.invalid/swap.jpg" }).eq("id", photoId);
    const after = await readPhoto();
    report("the fan cannot swap the image afterwards", after?.media_url === fanUrls[0], "media_url changed");
  }
  {
    // The organiser may flip the status and nothing else - not even in the
    // same statement as a legitimate approval.
    await O.from("fan_photos")
      .update({ status: "approved", media_url: "https://example.invalid/swap.jpg" })
      .eq("id", photoId);
    const after = await readPhoto();
    report(
      "the organiser cannot swap the image while approving",
      after?.media_url === fanUrls[0],
      "media_url changed"
    );
    await O.from("fan_photos").update({ user_id: organiser.id }).eq("id", photoId);
    report(
      "the organiser cannot re-attribute it",
      (await readPhoto())?.user_id === fan.id,
      "user_id changed"
    );
    await admin.from("fan_photos").update({ status: "pending" }).eq("id", photoId);
  }

  // ---- 4. Who can see a photo that isn't approved -------------------------
  console.log("\n4. Reading pending and hidden photos");
  const sees = async (client) => {
    const { data } = await client.from("fan_photos").select("id, media_url").eq("id", photoId);
    return (data ?? []).length > 0;
  };
  report("CONTROL: the fan sees their own pending photo", await sees(F), "not visible to its owner");
  report("CONTROL: the organiser sees it in the queue", await sees(O), "not visible to the organiser");
  for (const status of ["pending", "hidden"]) {
    await admin.from("fan_photos").update({ status }).eq("id", photoId);
    const stored = (await readPhoto())?.status;
    if (stored !== status) throw new Error(`could not set the photo ${status} (it is ${stored})`);
    for (const [who, client] of [
      ["anon", anon],
      ["another fan", B],
      ["an artist from a different show", R],
    ]) {
      report(`${who} cannot read a ${status} photo`, !(await sees(client)), "row was returned");
    }
    {
      // The listing the show page makes, rather than a lookup by id.
      const { data } = await anon.from("fan_photos").select("id").eq("event_id", eventId);
      report(`a ${status} photo is not in anon's list for the show`, (data ?? []).length === 0,
        `${data?.length} rows`);
    }
  }
  {
    // Approve it the real way, as the organiser - which also proves the update
    // path is live, so the refusals in section 3 weren't a door that is simply
    // locked for everyone.
    await admin.from("fan_photos").update({ status: "pending" }).eq("id", photoId);
    await O.from("fan_photos").update({ status: "approved" }).eq("id", photoId);
    report(
      "CONTROL: the organiser can approve it",
      (await readPhoto())?.status === "approved",
      `status is ${(await readPhoto())?.status}`
    );
    report("CONTROL: an approved photo is public", await sees(anon), "anon cannot see it");
    await admin.from("fan_photos").update({ status: "pending" }).eq("id", photoId);
  }

  // ---- 5. Deleting --------------------------------------------------------
  console.log("\n5. Deleting a photo");
  for (const [who, client] of [
    ["another fan", B],
    ["an artist from a different show", R],
    ["anon", anon],
    // By design the organiser hides; only the fan removes.
    ["the organiser", O],
  ]) {
    await client.from("fan_photos").delete().eq("id", photoId);
    report(`${who} cannot delete it`, Boolean(await readPhoto()), "row is gone");
    if (!(await readPhoto())) throw new Error("the probe photo was deleted; stopping here");
  }

  // ---- 6. Three per fan per show ------------------------------------------
  console.log("\n6. The 3-photo cap");
  {
    for (const url of [fanUrls[1], fanUrls[2]]) {
      const r = await tryInsert(F, mine(url), { keep: true });
      if (!r.stored) {
        // The cap is still worth probing if the legitimate insert is refused
        // for another reason (see the control in section 1).
        const { error } = await admin.from("fan_photos").insert(mine(url));
        if (error) throw new Error(`seed photo: ${error.message}`);
      }
    }
    const count = async () => {
      const { count: n } = await admin
        .from("fan_photos")
        .select("id", { count: "exact", head: true })
        .eq("event_id", eventId)
        .eq("user_id", fan.id);
      return n;
    };
    const before = await count();
    if (before !== 3) throw new Error(`expected 3 photos before the cap probe, found ${before}`);
    const fourth = await tryInsert(F, mine(fanUrls[3]), { keep: true });
    const after = await count();
    report("a 4th photo for the same show is refused", after === 3, `${after} photos stored`);
    // Refused for the RIGHT reason: any refusal keeps the count at 3.
    report(
      "...and it is the cap that refuses it",
      Boolean(fourth.error?.message?.includes("fan_photos_limit")),
      why(fourth)
    );
  }
  {
    // The control for section 5, last because it removes the row.
    await F.from("fan_photos").delete().eq("id", photoId);
    report("CONTROL: the fan can delete their own photo", !(await readPhoto()), "row is still there");
  }

  // ---- Teardown -----------------------------------------------------------
  await admin.from("events").delete().eq("id", eventId);
} catch (err) {
  console.error("\nprobe aborted:", err.message);
  fail += 1;
} finally {
  if (seeded) {
    // fan_photos rows go with the show (on delete cascade).
    await admin.from("events").delete().like("title", "PROBE - fan photo%");
  }
  if (probeOrigins.length) await admin.from("storage_origins").delete().in("origin", probeOrigins);
  if (uploaded.length) await admin.storage.from(BUCKET).remove(uploaded);
  for (const id of cleanup) await admin.auth.admin.deleteUser(id);
  console.log(`\ncleaned up ${cleanup.length} probe accounts and ${uploaded.length} uploads`);
  console.log(`\n${pass} passed, ${fail} failed`);
  if (failures.length) console.log("FAILED:\n - " + failures.join("\n - "));
  process.exit(fail > 0 ? 1 : 0);
}
