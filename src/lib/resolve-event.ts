import { permanentRedirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchEventBySlug } from "@/lib/supabase/queries";
import { eventPath, parseEventPath } from "@/lib/event-url";
import type { EventItem } from "@/lib/types";

export type EventRouteParams = Promise<{ year: string; month: string; day: string; slug: string }>;
export type EventRouteSearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Resolve the show behind an /event/yyyy/mm/dd/<slug> path. Returns null for
 * a malformed path or an unknown slug; redirects (never returns) when the date
 * in the URL is stale. The query string survives the redirect: ?buy=1 opens
 * the ticket sheet, and a shared link with it on is the whole point of #102.
 *
 * Shared by the public page and the (app) shell's intercepting route (#242),
 * which renders the same page over the screen underneath from md.
 */
export async function resolveEvent(
  supabase: SupabaseClient,
  params: EventRouteParams,
  searchParams?: EventRouteSearchParams
): Promise<EventItem | null> {
  const { year, month, day, slug } = await params;
  const parts = [year, month, day, slug];
  const parsed = parseEventPath(parts);
  if (!parsed) return null;
  const event = await fetchEventBySlug(supabase, parsed.slug);
  if (!event) return null;
  const canonical = eventPath(event);
  if (canonical !== `/event/${parts.join("/")}`) {
    const query = searchParams ? queryString(await searchParams) : "";
    permanentRedirect(`${canonical}${query}`);
  }
  return event;
}

function queryString(sp: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
    else if (v !== undefined) q.set(k, v);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}
