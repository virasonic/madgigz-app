"use server";

import { revalidatePath } from "next/cache";
import { adminClient, requireAdmin } from "@/lib/supabase/admin-queries";

// The default path: an admin types a headline and body, and it renders on the
// brand template (a CSS card, see AnnouncementCard) - no image generation, no
// upload, editable later.
export async function createTextAnnouncement(input: {
  headline: string;
  body: string;
  accent: string;
  // Optional Spanish variants (addendum_043). Left blank = English-only, and
  // every reader sees the base headline/body.
  headlineEs?: string;
  bodyEs?: string;
  // Who it's for (addendum_055): "fans", "organisers", or anything else / absent
  // = everyone. Stored as null for "everyone" so the default carries no value.
  audience?: string;
}): Promise<{ error: string | null }> {
  const admin = await requireAdmin();

  const headline = input.headline.trim();
  const body = input.body.trim();
  const headlineEs = (input.headlineEs ?? "").trim();
  const bodyEs = (input.bodyEs ?? "").trim();
  if (!headline) return { error: "Write a headline" };
  if (headline.length > 120) return { error: "Headline is a bit long - keep it punchy" };
  if (body.length > 500) return { error: "Body is over 500 characters" };
  if (headlineEs.length > 120) return { error: "Spanish headline is a bit long - keep it punchy" };
  if (bodyEs.length > 500) return { error: "Spanish body is over 500 characters" };

  const accent = /^#[0-9a-fA-F]{6}$/.test(input.accent) ? input.accent : "#683dbe";

  const { error } = await insertAnnouncement({
    event_id: null,
    artist_id: admin.id,
    artist_name: "MadGigz",
    show_title: "",
    headline,
    caption: body,
    accent_color: accent,
    media_url: null,
    media_type: "text",
    headline_es: headlineEs || null,
    caption_es: bodyEs || null,
    audience: normaliseAudience(input.audience),
  });

  if (error) {
    console.error("text announcement insert failed:", error);
    return { error: "Couldn't post that. Please try again." };
  }

  revalidatePath("/admin/announcements");
  revalidatePath("/feed");
  return { error: null };
}

// The audience is stored as null for "everyone" (addendum_055) so the default
// carries no value to keep in step. Only the two targeting values are kept.
function normaliseAudience(audience: string | undefined): string | null {
  return audience === "fans" || audience === "organisers" ? audience : null;
}

// Inserts an announcement row, degrading gracefully in the window before a
// newer column's addendum has been run: if a column doesn't exist yet the insert
// fails with 42703 (undefined column), so we strip the newest optional columns
// and retry. Newest first: audience (055), then the Spanish pair (043). Once the
// migrations are in, the first attempt succeeds. Same ship-code-before-SQL
// pattern the rest of the app uses.
async function insertAnnouncement(
  row: Record<string, unknown> & {
    headline_es: string | null;
    caption_es: string | null;
    audience: string | null;
  }
): Promise<{ error: { code?: string } | null }> {
  const db = adminClient();
  let { error } = await db.from("content_posts").insert(row);

  if (error?.code === "42703") {
    // audience (addendum_055) missing — retry without it.
    const noAudience: Record<string, unknown> = { ...row };
    delete noAudience.audience;
    ({ error } = await db.from("content_posts").insert(noAudience));

    if (error?.code === "42703") {
      // Spanish columns (addendum_043) also missing — retry without those too.
      delete noAudience.headline_es;
      delete noAudience.caption_es;
      ({ error } = await db.from("content_posts").insert(noAudience));
    }
  }

  return { error };
}

// The upload path, for when a designed image or a video is the point rather
// than text on the template.
//
// The file itself never comes through here. A server action's request body is
// capped at 1MB by default (and Vercel caps any function body at 4.5MB), so a
// phone photo sent as FormData threw before this ran and the admin landed on
// the error page. The browser uploads to event-media itself (uploadEventMedia,
// which downscales images) and this only records the URL.
const EVENT_MEDIA_MARKER = "/storage/v1/object/public/event-media/";

export async function createAnnouncement(input: {
  headline?: string;
  headlineEs?: string;
  caption: string;
  captionEs?: string;
  audience?: string;
  mediaType: "image" | "video";
  mediaUrl: string;
}): Promise<{ error: string | null }> {
  const admin = await requireAdmin();

  // The card lays headline and caption over the media just like a text card,
  // so either one will do; a media card with neither would say nothing.
  const headline = (input.headline ?? "").trim();
  const headlineEs = (input.headlineEs ?? "").trim();
  const caption = input.caption.trim();
  const captionEs = (input.captionEs ?? "").trim();
  if (!headline && !caption) return { error: "Write a headline or a caption" };
  if (headline.length > 120) return { error: "Headline is a bit long - keep it punchy" };
  if (headlineEs.length > 120) return { error: "Spanish headline is a bit long - keep it punchy" };
  if (caption.length > 500) return { error: "Caption is over 500 characters" };
  if (captionEs.length > 500) return { error: "Spanish caption is over 500 characters" };

  const mediaType = input.mediaType === "video" ? "video" : "image";
  // Only accept a URL in our own public event-media bucket.
  const mediaUrl = String(input.mediaUrl ?? "");
  if (!mediaUrl.startsWith("https://") || !mediaUrl.includes(EVENT_MEDIA_MARKER)) {
    return { error: "Choose an image or video" };
  }

  const { error } = await insertAnnouncement({
    event_id: null,
    artist_id: admin.id,
    artist_name: "MadGigz",
    show_title: "",
    headline: headline || null,
    caption,
    media_url: mediaUrl,
    media_type: mediaType,
    headline_es: headlineEs || null,
    caption_es: captionEs || null,
    audience: normaliseAudience(input.audience),
  });

  if (error) {
    console.error("announcement insert failed:", error);
    return { error: "Couldn't post that. Please try again." };
  }

  revalidatePath("/admin/announcements");
  revalidatePath("/feed");
  return { error: null };
}

// Add or change the Spanish variants on an announcement that already exists -
// the "editable later" the create path promised. Lets an admin translate the
// English-only announcements posted before addendum_043 without re-posting them
// (which would lose their place in the feed). Scoped to event_id null so it
// can't touch an artist's post, exactly like deleteAnnouncement.
export async function updateAnnouncementLocale(input: {
  id: string;
  headlineEs: string;
  captionEs: string;
}): Promise<{ error: string | null }> {
  await requireAdmin();

  const headlineEs = input.headlineEs.trim();
  const captionEs = input.captionEs.trim();
  if (headlineEs.length > 120) return { error: "Spanish headline is a bit long - keep it punchy" };
  if (captionEs.length > 500) return { error: "Spanish caption is over 500 characters" };

  const { error } = await adminClient()
    .from("content_posts")
    .update({ headline_es: headlineEs || null, caption_es: captionEs || null })
    .eq("id", input.id)
    .is("event_id", null);

  if (error) {
    // Ship-before-SQL: if addendum_043 hasn't been run on this project yet the
    // columns don't exist (42703). Say so plainly rather than a generic failure.
    if (error.code === "42703") {
      return { error: "The Spanish columns aren't in this database yet — run addendum_043, then try again." };
    }
    console.error("announcement locale update failed:", error);
    return { error: "Couldn't save the Spanish. Please try again." };
  }

  revalidatePath("/admin/announcements");
  revalidatePath("/feed");
  return { error: null };
}

export async function deleteAnnouncement(id: string): Promise<{ error: string | null }> {
  await requireAdmin();

  // Scoped to announcements explicitly. Without the null check this action
  // would happily delete an artist's post given its id.
  const { error } = await adminClient()
    .from("content_posts")
    .delete()
    .eq("id", id)
    .is("event_id", null);

  if (error) {
    console.error("announcement delete failed:", error);
    return { error: "Couldn't remove that." };
  }

  revalidatePath("/admin/announcements");
  revalidatePath("/feed");
  return { error: null };
}
