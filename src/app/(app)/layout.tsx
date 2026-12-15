import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import BottomNav from "@/components/ui/BottomNav";
import TopNav from "@/components/ui/TopNav";
import LandscapeGuard from "@/components/ui/LandscapeGuard";
import ImpersonationBanner from "@/components/ImpersonationBanner";
import { createClient } from "@/lib/supabase/server";
import LegalUpdateNotice from "@/components/legal/LegalUpdateNotice";
import { CURRENT_LEGAL_UPDATE, shouldSeeLegalUpdate } from "@/lib/legal-updates";
import IntroReelNudge from "@/components/artist/IntroReelNudge";
import { fetchArtistIntro } from "@/lib/supabase/queries";
import { fetchShellUser } from "@/lib/shell-user";
import ActivityTouch from "@/components/analytics/ActivityTouch";
import PushSync from "@/components/native/PushSync";

export default async function AppLayout({
  children,
  modal,
}: {
  children: React.ReactNode;
  // The @modal parallel slot (#237): an intercepting route that claims
  // /event/... inside the shell so the ticket sheet can carry the show's own
  // URL while the screen underneath stays mounted. On a phone it renders
  // nothing (the screen's own sheet does the work); from md it renders the
  // two-column event page over the content column (#242).
  modal: React.ReactNode;
}) {
  const supabase = await createClient();
  // The session, role, unread count and pro flag the top bar draws itself
  // from - shared with PublicShell so the bar knows the same things about the
  // same person on every page (src/lib/shell-user.ts).
  const { user, profile, unreadCount, proAccount } = await fetchShellUser(supabase);

  // Guests are allowed in now: Feed and Explore render for a logged-out visitor
  // so they can scope the vibe before committing to an account, and any action
  // (save, follow, buy) prompts sign-up (useGuestGate). The private pages behind
  // this same nav - Tickets, Profile, Notifications - still guard themselves,
  // redirecting a guest to sign in; the nav routes guests there too rather than
  // opening them. So no blanket redirect here anymore, only the completion gate
  // below, which applies solely to a signed-in-but-unfinished account.
  const isGuest = !user;

  // Whether this person is in the announcement's audience is decided here, on
  // the server, where the role already is - the client only decides whether
  // they have dismissed it. A fan never receives the component for an
  // organiser-only change, so there is nothing to read in the page source
  // either.
  const showLegalUpdate = shouldSeeLegalUpdate(
    CURRENT_LEGAL_UPDATE,
    profile?.role ?? "fan",
    isGuest
  );

  // Set only while an admin is acting as this user (see impersonation-actions).
  const impersonating = (await cookies()).get("mg_impersonating")?.value;

  // A Google account that never finished the completion screen has a
  // placeholder username and no date of birth on file, so it must not reach a
  // checkout. Enforced here rather than only in the callback, because the
  // callback is one route and this is every screen behind the nav - closing a
  // tab mid-signup and reopening /feed shouldn't be a way in. Guests have no
  // profile row, so this never fires for them.
  if (profile && !profile.onboarding_complete) {
    redirect("/signup/complete-profile");
  }

  // Nudge a fully-onboarded artist who has no intro reel to add one (#143).
  // Computed after the completion redirect so a mid-signup artist isn't nagged.
  // Audience only (artist + no intro yet); the "don't stack on the legal notice"
  // decision is made on the CLIENT (via legalNoticePending below), because
  // whether that notice actually shows depends on a per-device dismissal the
  // server can't see - gating on the server flag here suppressed the nudge for
  // anyone who'd already dismissed the legal notice.
  const showIntroNudge =
    profile?.role === "artist" &&
    user != null &&
    !(await fetchArtistIntro(supabase, user.id));

  return (
    // pt-safe sits on the shell rather than inside the scroll area, so content
    // clears the notch permanently instead of sliding under it once scrolled.
    // Paired with pb-safe on BottomNav; both collapse to zero in a browser tab.
    // Mobile: a centred max-w-md phone column with the bottom nav (unchanged).
    // Desktop (md+): the width cap lifts and the top bar sits over a
    // full-height content column (#242) - the same bar PublicShell draws.
    <div className="pt-safe mx-auto flex h-screen w-full max-w-md flex-col bg-background md:max-w-none">
      <LandscapeGuard />
      {/* Signed-in only: a guest has no row to stamp (#228 activity). */}
      {user && <ActivityTouch userId={user.id} />}
      {/* Not while "viewing as" someone: their notifications aren't ours. */}
      {user && !impersonating && <PushSync userId={user.id} unreadCount={unreadCount} />}
      {showLegalUpdate && <LegalUpdateNotice />}
      {showIntroNudge && <IntroReelNudge legalNoticePending={showLegalUpdate} />}
      <TopNav
        role={profile?.role ?? "fan"}
        artistStatus={profile?.artist_status ?? null}
        userId={user?.id ?? ""}
        unreadCount={unreadCount}
        isGuest={isGuest}
        isPro={Boolean(proAccount?.active)}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {impersonating && <ImpersonationBanner username={impersonating} />}
        {/* relative: the @modal slot lays the event page over exactly this
            box - the scroll area, under the bar and above the phone's bottom
            nav - while the screen beneath stays mounted. BottomNav sits
            outside it so the tabs stay reachable from an event page. */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* no-scrollbar: hide the scroll indicator app-wide (the feed already
            hid its own). overflow-x-hidden + overscroll-x-none stop any sideways
            pan — a native phone screen never moves horizontally. */}
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-x-none">
          {children}
        </div>
        {modal}
        </div>
        <BottomNav
          role={profile?.role ?? "fan"}
          userId={user?.id ?? ""}
          unreadCount={unreadCount}
          isGuest={isGuest}
        />
      </div>
    </div>
  );
}
