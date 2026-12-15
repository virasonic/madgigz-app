import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getOwner } from "@/lib/account-switch";
import {
  fetchArtistIntro,
  fetchAttendedEvents,
  fetchCurrentUser,
  fetchMadGigzShows,
  fetchPastSavedEvents,
  fetchSavedEvents,
  fetchShowsByArtist,
  fetchShowsByProAccount,
  fetchTaggedShows,
} from "@/lib/supabase/queries";
import ProfileClient from "./ProfileClient";
import { isArtistRole } from "@/lib/roles";
import { fetchUnreadCount } from "@/lib/notifications";
import { fetchFanPhotosForEvents } from "@/lib/fan-photos";
import { hasFiscalIdentity } from "@/lib/fiscal-server";
import { fetchProAccount } from "@/lib/pro";

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  const supabase = await createClient();
  const user = await fetchCurrentUser(supabase);
  if (!user) redirect("/");

  // The admin-only account switcher (#192) shows for an admin, and stays visible
  // while an admin is "acting as" another account (the owner cookie is set) so
  // there's always a way back. Reads an httpOnly cookie, hence server-side here.
  const canSwitchAccounts = user.role === "admin" || getOwner(await cookies()) !== null;

  const [
    savedEvents,
    ownShows,
    taggedShows,
    madgigzShows,
    proShows,
    attendedEvents,
    pastSaved,
    unreadCount,
    intro,
    fiscalProvided,
    proAccount,
  ] = await Promise.all([
      // Fan-only, like the attended wall below: the saved grid is a fan surface,
      // and the count now reflects what the grid shows (upcoming saved), so a
      // tapped "3" never opens onto a different number.
      user.role === "fan" ? fetchSavedEvents(supabase, user.id) : Promise.resolve([]),
      isArtistRole(user.role) ? fetchShowsByArtist(supabase, user.id) : Promise.resolve([]),
      // Promoters/venues can be tagged on shows now too (to post about them), so
      // their own profile fetches tagged shows as well, not just artists'.
      isArtistRole(user.role) || user.proType
        ? fetchTaggedShows(supabase, user.id)
        : Promise.resolve([]),
      // Admins run MadGigz's own (ownerless) gigs, so those appear on the admin's
      // profile alongside any shows they personally own - manage/scan from here.
      user.role === "admin" ? fetchMadGigzShows(supabase) : Promise.resolve([]),
      // Same idea for a promoter or venue (#88): the shows they booked belong on
      // their profile, because that is where the scanner and the post button are
      // on a phone.
      user.proType ? fetchShowsByProAccount(supabase, user.id) : Promise.resolve([]),
      // The poster wall (#116) is a fan surface; artists/admins get their own tools
      // in place of the fan stats, so there's no need to run this for them.
      user.role === "fan" ? fetchAttendedEvents(supabase, user.id) : Promise.resolve([]),
      // Past saved shows -> candidates for the "Were you there?" prompt.
      user.role === "fan" ? fetchPastSavedEvents(supabase, user.id) : Promise.resolve([]),
      fetchUnreadCount(supabase, user.id),
      isArtistRole(user.role) ? fetchArtistIntro(supabase, user.id) : Promise.resolve(null),
      // Fiscal details (#97) are an organiser concern; fans never see the card.
      isArtistRole(user.role) ? hasFiscalIdentity(user.id) : Promise.resolve(false),
      // Promoters and venues (#88) reach their panel from here, the way an
      // admin reaches theirs. Read with the caller's own client - addendum_051
      // lets a pro user select their own row, and nobody else's.
      fetchProAccount(supabase, user.id),
    ]);

  // An admin's own shows plus the MadGigz-organised gigs they run, plus a
  // promoter's booked shows - merged and date-sorted into one list. All three
  // lists are empty for anyone the relevant branch didn't apply to.
  const shows = [...ownShows, ...madgigzShows, ...proShows].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  // Fan photos (#195) for the organiser's own Fan photos tab. Shows they run
  // bring photos in every state (theirs to review); shows they are only tagged
  // on bring the approved ones, which is what their public page shows too. The
  // waiting ones are read on their own so a long back catalogue of approved
  // photos can never push one past the limit.
  const today = new Date().toISOString().slice(0, 10);
  const managedPast = shows.filter((s) => s.date < today).map((s) => s.id);
  const managedIds = new Set(shows.map((s) => s.id));
  const taggedPast = taggedShows
    .filter((s) => s.date < today && !managedIds.has(s.id))
    .map((s) => s.id);
  const fanPhotos = (
    await Promise.all([
      fetchFanPhotosForEvents(supabase, managedPast, ["pending"]),
      fetchFanPhotosForEvents(supabase, [...managedPast, ...taggedPast], ["approved"]),
      fetchFanPhotosForEvents(supabase, managedPast, ["hidden"]),
    ])
  ).flat();

  // The wall now counts scanned-in tickets AND manual "I was there" marks, so the
  // stat tracks the wall (attendedEvents is already that union, deduped).
  const attendedCount = attendedEvents.length;

  // The Saved wall used to drop a gig the moment its date passed; now it keeps
  // the past ones too (Vir, Oct 2026). Hand SavedShowsGrid both halves - it does
  // the ordering (upcoming soonest-first, then past most-recent-first). The two
  // lists are already deduped within themselves and never overlap (one is
  // date >= today, the other date < today). The count tracks what the grid shows.
  const allSavedEvents = [...savedEvents, ...pastSaved];

  return (
    <ProfileClient
      user={user}
      savedCount={allSavedEvents.length}
      attendedCount={attendedCount}
      shows={shows}
      taggedShows={taggedShows}
      fanPhotos={fanPhotos}
      initialTab={tab === "photos" ? "fanPhotos" : "shows"}
      unreadCount={unreadCount}
      initialIntro={intro}
      fiscalProvided={fiscalProvided}
      proType={proAccount?.active ? proAccount.type : null}
      canSwitchAccounts={canSwitchAccounts}
    />
  );
}
