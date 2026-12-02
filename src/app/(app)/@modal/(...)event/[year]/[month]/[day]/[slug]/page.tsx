import { createClient } from "@/lib/supabase/server";
import { resolveEvent, type EventRouteParams, type EventRouteSearchParams } from "@/lib/resolve-event";
import { EventPageView } from "@/app/event/[year]/[month]/[day]/[slug]/EventPageView";
import EventPageOverlay from "@/app/(app)/@modal/EventPageOverlay";

// Intercepts /event/yyyy/mm/dd/<slug> for soft navigations made inside the app
// shell (#237).
//
// What it is for: the ticket sheet opens by pushing the show's own URL - the
// same one the Share button hands out - instead of ?ticket=<uuid>. Pushing a
// path through the router needs a route to land on, and because this one
// lives in a parallel slot, landing here leaves the `children` slot (Explore,
// Feed, Saved, a profile) exactly as it was: mounted, scrolled, with its own
// state. On a phone this renders nothing: that screen notices the pathname
// and renders TicketModal from the events it already holds
// (src/lib/useEventSheet.ts). A hard load of the same URL is not intercepted
// and gets the full public page at src/app/event/....
//
// From md (#242 round 2) the push carries ?layout=page, and then this renders
// the two-column event page - the same EventPageView the public URL serves -
// over the content column, under the app's bar, with the screen beneath still
// mounted for the back chip to return to. The marker, rather than the
// viewport, decides, so the queries behind the page run only when a desktop
// asked for it and a phone tap stays as cheap as it was.
//
// Why go through the router at all rather than history.pushState: a Server
// Action posts to the router's current URL, and when it revalidates, the
// client navigates there. With this route in place that navigation is the
// intercepted one and the screen underneath survives; without it, the pretty
// URL would resolve to the public page and replace the screen mid-purchase.
export default async function InterceptedEventPage({
  params,
  searchParams,
}: {
  params: EventRouteParams;
  searchParams: EventRouteSearchParams;
}) {
  const sp = await searchParams;
  if (sp.layout !== "page") return null;

  const supabase = await createClient();
  const event = await resolveEvent(supabase, params, searchParams);
  if (!event || !event.active) return null;

  return (
    <EventPageOverlay>
      <EventPageView event={event} supabase={supabase} inApp />
    </EventPageOverlay>
  );
}
