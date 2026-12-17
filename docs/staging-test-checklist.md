# Staging test checklist — everything to check before the next prod push

Backlog: #255. Started 15 Dec 2026. Tick a box when you have seen it work
yourself; write anything odd next to the line. **Prod gets nothing from this list
until every box in parts 1 to 7 is ticked** (or crossed out on purpose).

Boxes already ticked were confirmed on Vir's iPhone, with the date. Re-check them
if that part of the app changes before the release.

## What you need

- **The MGZ Staging app on your iPhone, build 5 or later**, plus the same app from
  **TestFlight** (not only run from Xcode) for the notification checks in part 2.
- **A second account** in a browser on your laptop, so you can be "the other
  person": send friend requests, buy tickets, follow.
- **One artist account with at least one upcoming show**, and one fan account that
  was at a show in the last 30 days (mark "Were you here?" on a past show).
- **Test card:** `4242 4242 4242 4242`, any future date, any CVC. Staging never
  takes real money.

Three things that look like bugs on staging but aren't:

- **The nightly job does not run on staging** (Vercel only runs scheduled jobs on
  prod). "Your gig is tomorrow" and "How was it? Add your photos" therefore never
  arrive by themselves: ask Claude to trigger them.
- **Most notifications wait between 22:00 and 10:00** and arrive at 10:00. Only
  friend requests, accepts, shared shows and ticket offers come through at night.
- **Staging sends only a few emails an hour.** If a resend is refused, that is the
  limit, and the app should say so.

---

## 1. Posting content (#243) — artist account

The "+" on the feed. Replaces the old upload sheet.

**Recording**

- [x] "+" opens the camera straight away, inside the app (9 Dec)
- [x] Record, stop, and the Preview plays with sound (9 Dec)
- [ ] First time only: iPhone asks for camera and microphone, and both questions
      read properly
- [ ] The timer runs, and the flip button switches front/back camera
- [ ] A long take stops by itself at 2 minutes and goes to Preview
- [ ] Refuse the camera (iPhone Settings → MGZ Staging → Camera off): "+" still
      works, using the phone's own camera or Upload
- [ ] Close the flow in the middle of recording: the green/orange camera dot at the
      top of the phone goes off

**Uploading from the library**

- [x] Upload opens the Photos picker directly, without the three-option menu (9 Dec)
- [ ] Pick a **video** → Preview shows its first frame → all the way to posted
- [ ] Pick a **photo** → all the way to posted
- [ ] Cancel the picker: you are back in the flow and can try again
- [ ] A long or heavy video (over 200 MB) uploads and posts

**Preview and details**

- [ ] Drag the cover strip: the frame you pick is the one shown on the feed
- [ ] Retake really replaces the clip (the old one is not what gets posted)
- [ ] Posting without a gig is refused with "Tag the gig first"
- [ ] The gig list only offers shows from today onwards
- [ ] Tag another artist: they get "You're on the bill" / it shows on the post
- [ ] Post while the upload is still running: it finishes and appears on For You
- [ ] An artist with **no upcoming shows** gets a clear message, and the camera
      never opens

**After posting**

- [ ] The reel plays on For You with sound and the right caption and gig
- [ ] It opens from the gig's page and from your profile
- [ ] You can delete it from Manage Show, and it leaves the feed
- [ ] On a laptop, the same flow works in the browser

## 2. Notifications on the phone (#253)

- [x] Turn on from Profile → bell → Turn on notifications → Allow (15 Dec)
- [x] A friend request arrives with the phone locked (15 Dec, Xcode build)
- [ ] **Same test from the TestFlight build.** It uses Apple's live service, which
      is what the App Store app will use
- [ ] The app never asks for permission by itself when you open it
- [ ] Tap a notification with the app **fully closed**: it opens the right page
- [ ] Tap one with the app in the background, and with the app open
- [ ] After tapping, it is no longer unread behind the bell
- [ ] The red number on the icon matches the bell, and goes away once all is read
- [ ] Switch the app to Spanish, send another: it arrives in Spanish
- [ ] Settings → "Notifications on this phone" off: nothing arrives. On: it does
- [ ] Turn them off in iPhone Settings: our Settings row says so, and tapping it
      takes you there
- [ ] **Log out:** that phone gets nothing more for that account
- [ ] Log in as someone else on the same phone: only their notifications arrive
- [ ] Buy two tickets from the second account: the artist gets **one** buzz

Each kind, at least once. Where it should open is in brackets:

| ☐ | Kind | How to cause it |
|---|---|---|
| ☐ | Friend request [the bell] | Second account adds you |
| ☐ | Friend accepted [their profile] | Accept one from the second account |
| ☐ | A friend is going [the show] | Friend gets a ticket for a show you saved |
| ☐ | A show sent to you [the show] | Friend shares a show inside the app |
| ☐ | A ticket sent to you [claim page] | Friend sends you a ticket |
| ☐ | New follower [the bell] | Follow the artist |
| ☐ | Artist you follow announced a show [the show] | Artist publishes one |
| ☐ | You're on the bill [the show] | Another artist adds you to a line-up |
| ☐ | Ticket sold [the show] | Second account buys |
| ☐ | Photo waiting for approval [approve page] | Fan adds a photo to your show |
| ☐ | Your photo was approved [the show] | Artist approves it |
| ☐ | Your gig is tomorrow [the show] | Ask Claude to trigger the nightly job |
| ☐ | How was it? Add your photos [Your night] | Ask Claude to trigger the nightly job |

## 3. Share my wall and Instagram Stories (#228)

- [x] "Instagram Stories" opens Instagram with the image ready (15 Dec)
- [ ] All three formats look right: Wall, Timeline, Night
- [ ] Posters / Both / Photos changes the preview
- [ ] What Instagram shows is exactly the preview, nothing cut off
- [ ] "Share…" opens the normal iPhone share sheet, and "Save Image" there puts it
      in Photos
- [ ] On a laptop, "Save image" downloads it
- [ ] On a phone **without** Instagram, the Instagram button isn't there
- [ ] A wall with only one night, and one with many, both look fine

## 4. Memories (#248) — already on prod, check nothing broke

- [ ] Posters and your own photos are mixed on the wall; Posters / Both / Photos
      filters work
- [ ] "Add photos" shows on a recent night that has none, and the upload works
- [ ] A fourth photo for the same show is refused kindly (the limit is 3)
- [ ] Tap a photo: full screen, "See the night" and Delete both work
- [ ] On a past gig you went to, "Your night" is there with your photos
- [ ] "Were you here?" on a past show brings that block up
- [ ] A photo the artist hasn't approved is visible to you, and **not** to anyone
      else
- [ ] After approval it shows on the gig page for everyone

## 4b. Memories for artists, and fan photos on their profile (#257, #258)

Needs `addendum_075` **and its one-line insert** on staging first (#249). Without
the insert, every fan photo upload is refused.

- [ ] Artist account: Memories is in the bottom bar, Friends is a row on the profile
- [ ] "I played" shows your past shows, including one another artist tagged you on
- [ ] "I went" shows only gigs you went to
- [ ] Add a photo to a night you played, without marking "Were you here?"
- [ ] "Fan photos waiting" opens your profile on Fan photos; Approve, Hide and
      Approve all work
- [ ] An approved photo shows on the public profile of every artist on that show
- [ ] "Share my wall" on "I played": three designs, fan photos included, and it
      opens in Instagram from the phone
- [ ] A promoter or venue account: Memories and the profile look normal
- [ ] The same in Spanish

## 5. Ways back and signing in (#252)

- [ ] Share my wall: the close button is always reachable, nothing hides under the
      clock
- [ ] Signed out, tap something that needs an account: "Keep browsing" closes it,
      and so does dragging it down
- [ ] The sign-in screen has a way back
- [x] Forgot password: the code from the email works inside the app (15 Dec)
- [ ] Resend counts down from 60, then says it was sent, or says it was refused
- [ ] The clock and battery at the top are readable (light on dark) on every screen
- [ ] New account with email, from start to finish
- [ ] Sign in with Google, and with Apple: you land back **in the app**, signed in

## 6. Nothing else broke (the new build touches the whole app)

- [ ] Buy a ticket with the test card, and get a free ticket
- [ ] The ticket and its QR show up in Tickets
- [ ] Aeroplane mode: tickets still open
- [ ] Scan a ticket at the door with the artist account
- [ ] Explore, search, filters and a gig page look normal
- [ ] Create a show, edit it, cancel it
- [ ] Profile photo and intro video upload
- [ ] Switch English/Spanish: no mixed languages on any screen above
- [ ] The same quick tour in a laptop browser
- [ ] Delete a throwaway account

### The "Update the app" popup (#251)

It stays off until a number is set on Vercel. To see it on staging, set
`NEXT_PUBLIC_APP_LATEST_BUILD_IOS` to `99` for **Preview** and redeploy; delete it
and redeploy again afterwards.

- [ ] With the number set, opening MGZ Staging shows "New version available"
- [ ] Update opens the App Store on MadGigz
- [ ] Not now closes it, and it stays away when you reopen the app
- [ ] The same in Spanish
- [ ] With the number removed: no popup
- [ ] In a browser: never

### Settings in a laptop browser (#259)

- [ ] The cog opens Settings as a full page, with the list of sections on the left
- [ ] Change your photo and bio, save, and see them on your profile
- [ ] Change your password there, then sign in with the new one
- [ ] Artist: "Connect payouts" goes to Stripe and comes back to Payouts
- [ ] Promoter or venue account: "Pro panel" is under More
- [ ] On the phone, Settings is still the panel that slides up

### Friends button on artist, promoter and venue profiles (#260)

- [ ] Artist: a round Friends button left of the bell, and it opens Friends
- [ ] Your artist name reads well next to the three buttons
- [ ] Fan: Friends is still a row in the page

### Colours and feed buttons (#250)

- [ ] Buttons and selected tabs are the logo's dark purple, and easy to read on the phone
- [ ] No orange button anywhere, also on older shows
- [ ] The bell's dot, switches and upload bars are easy to see
- [ ] In the feed, "View profile" and "Get Tickets" fit their text, and "Get Tickets" is
      always purple
- [ ] Every button is in the rounder font (Poppins); show and page titles keep the tall one
- [ ] A confirmation and a reset email have a purple button (after pasting the two templates)

### The name on a guest ticket (#240)

Needs `addendum_077` on staging first. Use a show with guest checkout switched on.

- [ ] Without an account, the sheet asks for a full name and won't continue without it
- [ ] After paying with a test card, the door list shows that name, with the username under it
- [ ] Searching the door list by name finds it, with or without accents
- [ ] The same name shows in admin, on the event page and in Users
- [ ] It shows nowhere else: not on the profile, not to friends

### Past shows fold away (#261)

- [ ] Artist with more than 3 past shows: "Past shows" starts closed with the number
      next to it, and a tap opens and closes it
- [ ] The same on that artist's public page
- [ ] With 3 or fewer, the shows are just listed

## 7. Still to be built or finished first

These get their own checks here once they are on staging.

- [ ] **Unread badge bug (#254).** The number on the bell updates by itself when
      something arrives, without changing page
- [ ] **Android.** There is no Android staging app, so #243 and Instagram Stories
      have never run on an Android phone. Needs one real run before the Play Store
      release. Notifications there are separate (#256)
- [ ] **New app icon (#262).** The cat, on iPhone, Android, the web and both store
      listings. Waiting for the final files
- [ ] Anything else Vir adds to staging before the release: add it here

---

## When everything above is ticked: going to prod

Already on prod since 15 Dec 2026 (`ca2a3dc`), at Vir's request: #251, #259, #260, #261,
#240 and the new colours and fonts (#250). Their SQL and email steps below still count.

Also on prod since 15 Dec 2026 (`7298ecb`), at Vir's request: Memories for artists and fan
photos on the profile (#257, #258), the ways back on the phone and the reset code (#252),
the fan-photo address check (#249) and the Instagram hand-off code, hidden until the store
release (#228). **Only notifications (#253) and the new posting flow (#243) still wait for
the store release**, plus MGZ Staging's own code (#244). Steps 075 and 077 in part 2 below were
done on prod on 17 Dec, and so were the two emails (Vir confirmed both work).
**Use the `confirm-signup.html` of 17 Dec or later, on staging too:** the earlier copy had no
code, and the sign-up screen asks for one.

In this order. Each one is done by hand, and the order matters.

1. **Prod setup for notifications**
   - Supabase **prod**: enable `pg_net`, run `addendum_076_push_notifications.sql`,
     then `update public.push_settings set dispatch_url = 'https://madgigz.app/api/push/dispatch';`
   - Vercel **Production**: `APNS_KEY_ID` and `APNS_PRIVATE_KEY` (the same key)
2. **Prod setup for the rest**
   - Supabase **prod**: run `addendum_075_fan_photo_media_url.sql` and, straight
     after it, its **prod** insert. Between the two, photo uploads are refused
   - Terms, section 11 ("Tu contenido"): a line saying artists can share the photos
     fans add to their shows (#258)
   - Vercel **Production**: `NEXT_PUBLIC_META_APP_ID`, or the Instagram button
     stays hidden
   - Supabase **prod**: run `addendum_077_ticket_buyer_name.sql` (#240)
   - Supabase **prod**: run `addendum_078_scrub_deleted_logins.sql` (#264)
   - Supabase **prod** → Auth → Email Templates: paste
     `supabase/email-templates/reset-password.html` into Reset Password and
     `confirm-signup.html` into Confirm signup
3. **Privacy texts:** the privacy policy (in the app and on aurasonic.es) and the
   App Store and Play answers mention the phone identifier used for notifications
4. **Release the new version** on the App Store and Google Play, and wait until it
   is actually available. Build numbers must go up: iPhone above 3
   (`CURRENT_PROJECT_VERSION`), Android above 5 (`versionCode`)
5. **Turn on the "Update the app" popup (#251):** on Vercel **Production**, set
   `NEXT_PUBLIC_APP_LATEST_BUILD_IOS` and `NEXT_PUBLIC_APP_LATEST_BUILD_ANDROID` to
   those two new build numbers. They take effect with the push in step 6. If one
   store is slower, leave its number out until it has the new version
6. **Promote staging.** On an old iPhone app "+" now asks people to update instead
   of crashing, but they need a new version to update to, hence step 4 first.
   `main` and `staging` have split, so follow the steps written in #243. #244 (MGZ
   Staging) was meant to stay on staging: decide then whether its code may come
   along, since it does nothing on prod
7. **Check on prod, with the store app:** post a clip, receive one notification,
   share to Instagram, reset a password, buy one real ticket
