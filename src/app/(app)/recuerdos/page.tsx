import { redirect } from "next/navigation";
import { fetchFanPhotosForEvents, fetchMyFanPhotos } from "@/lib/fan-photos";
import { createClient } from "@/lib/supabase/server";
import {
  fetchAttendedEvents,
  fetchCurrentUser,
  fetchNotAttendedEventIds,
  fetchPastSavedEvents,
  fetchShowsByArtist,
  fetchTaggedShows,
} from "@/lib/supabase/queries";
import { playedNights } from "@/lib/memory-wall";
import { isArtistRole } from "@/lib/roles";
import RecuerdosClient from "./RecuerdosClient";

// #230: Recuerdos is its own bottom-nav tab - the attended "memories" wall and
// the "Share my wall" export that used to live on the profile. Everyone signed
// in has one (#258); a guest is sent to sign in. The attended wall and the
// "Were you there?" prompt are #116. Their own photos are pinned into the wall
// beside the posters, in any status: it is their wall, and approval only decides
// what the public sees.
//
// An artist gets a second wall: the nights they PLAYED, own shows and tagged
// ones, with the crowd's approved photos. Approving stays on their profile; this
// only counts what is waiting and links there.
export default async function RecuerdosPage() {
  const supabase = await createClient();
  const user = await fetchCurrentUser(supabase);
  if (!user) redirect("/signin?next=/recuerdos");
  const isArtist = isArtistRole(user.role);

  const [attendedEvents, pastSaved, notAttendedIds, myPhotos, ownShows, taggedShows] = await Promise.all([
    fetchAttendedEvents(supabase, user.id),
    fetchPastSavedEvents(supabase, user.id),
    fetchNotAttendedEventIds(supabase, user.id),
    fetchMyFanPhotos(supabase, user.id),
    isArtist ? fetchShowsByArtist(supabase, user.id) : Promise.resolve([]),
    isArtist ? fetchTaggedShows(supabase, user.id) : Promise.resolve([]),
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const played = playedNights([...ownShows, ...taggedShows], today);
  const [crowdPhotos, waiting] = await Promise.all([
    fetchFanPhotosForEvents(supabase, played.map((e) => e.id), ["approved"]),
    fetchFanPhotosForEvents(
      supabase,
      ownShows.filter((e) => e.date < today).map((e) => e.id),
      ["pending"]
    ),
  ]);

  // A night they played belongs to "I played", even if they also marked it "I
  // was there" (adding photos to it does that): one night, one wall.
  const playedIds = new Set(played.map((e) => e.id));
  const went = attendedEvents.filter((e) => !playedIds.has(e.id));

  // "Were you there?" candidates: past shows they saved that aren't already on
  // a wall (scanned, marked or played) and haven't been answered "no".
  const attendedIds = new Set(attendedEvents.map((e) => e.id));
  const notAttended = new Set(notAttendedIds);
  const attendanceCandidates = pastSaved.filter(
    (e) => !attendedIds.has(e.id) && !playedIds.has(e.id) && !notAttended.has(e.id)
  );

  return (
    <RecuerdosClient
      userId={user.id}
      attendedEvents={went}
      attendanceCandidates={attendanceCandidates}
      photos={myPhotos.filter((p) => !playedIds.has(p.eventId))}
      // An admin only gets the second wall if they have actually played.
      played={
        user.role === "artist" || played.length > 0
          ? {
              events: played,
              photos: [
                ...myPhotos.filter((p) => playedIds.has(p.eventId)),
                ...crowdPhotos.filter((p) => p.userId !== user.id),
              ],
              waitingCount: waiting.length,
            }
          : null
      }
    />
  );
}
