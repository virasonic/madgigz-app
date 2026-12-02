import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveEvent } from "@/lib/resolve-event";
import { EventPageView, eventMetadata } from "./EventPageView";

// The one page in the app that a logged-out stranger is meant to see. Everything
// else redirects to "/" without a session; this is what a shared link opens, so
// it has to stand on its own - outside the (app) group, no bottom nav, no auth.
//
// The gate is on buying, not looking. Walling off the event itself would defeat
// the point of sharing: the person receiving the link has no account and no
// reason to make one until they can see what the gig actually is.
//
// The URL is /event/yyyy/mm/dd/<slug> (#236) - four explicit segments rather
// than a catch-all because Next refuses opengraph-image under a catch-all. The
// slug is what identifies the
// show; the date is there for the human reading the link. So the lookup is by
// slug alone, and a date that doesn't match the show's current date - it was
// rescheduled after the link went out - 308s to the right one rather than 404s.
// The old /e/<id> shape 308s here too (src/app/e/[eventId]/page.tsx). The
// lookup itself is src/lib/resolve-event.ts, shared with the (app) shell's
// intercepting route, which renders this same page over the app from md.

export async function generateMetadata({
  params,
}: PageProps<"/event/[year]/[month]/[day]/[slug]">): Promise<Metadata> {
  const supabase = await createClient();
  // No searchParams here on purpose: a stale-date redirect from metadata would
  // drop the query, and the page body (which has it) redirects first anyway.
  const event = await resolveEvent(supabase, params);

  return eventMetadata(event, supabase);
}

export default async function PublicEventPage({
  params,
  searchParams,
}: PageProps<"/event/[year]/[month]/[day]/[slug]">) {
  const supabase = await createClient();

  const event = await resolveEvent(supabase, params, searchParams);
  // A hidden show is hidden from everyone, link or no link. Cancelled shows
  // stay reachable on purpose - someone holding a ticket and a link deserves
  // to be told it's off, not shown a 404.
  if (!event || !event.active) notFound();

  return <EventPageView event={event} supabase={supabase} />;
}

