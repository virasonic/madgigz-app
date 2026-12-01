# Desktop web analysis — MadGigz vs DICE, Resident Advisor, TikTok

_Captured 1 Dec 2026 at 1440×900 (plus 1280 and 900 wide), signed out, on prod.
Fourvenues sits behind a Cloudflare bot check and is described from its public
pages, not pictured. The screenshot version of this document is the "MadGigz
Desktop Audit" artifact._

## Short version

The `(app)` shell built for #105 (SideNav, centred 9:16 reel, 4-col Explore) is a
fair copy of the TikTok-web model and holds up at `lg` (≥1024px). The desktop
problem is mostly **outside** that shell:

1. **Public pages are a phone column.** The public event page
   (`/event/yyyy/mm/dd/slug`), the landing page, `/signin`, `/conciertos-hoy`
   and `/for-artists` all render the `max-w-md` column in the middle of the
   monitor with no nav and no footer. These are the pages Google, WhatsApp and
   Instagram send desktop traffic to — the SEO work (#236–#239) is routing
   desktop visitors to a phone layout.
2. **Dead zone from 768 to 1023px.** Half-screen windows and the 11" iPad get
   the phone column floating in the dark with a bottom nav and a visible
   scrollbar. Same bug as #154.
3. **Inside the shell, a few screens are stretched rather than designed.** The
   artist Content tab lays 9:16 tiles out in 2 columns (~640×1140px each).
   Explore has no date/price filter, no list view and no price on cards. The
   feed leaves ~40% of the screen empty.

## What the benchmarks do

- **DICE** — sticky top bar (logo, search, text links, "Get the app"); filter
  chips for city/date/price/type; 4-col grid of *square* artwork with
  title/date/venue/price **below** the art, never overlaid. Event page is
  two-column: artwork sticky left (~¼ width), right column = big title, venue,
  date in brand colour, price box with "Buy now" and "The price you'll pay. No
  surprises later.", About, refund policy, venue block with map + Follow, app
  banner, footer.
- **RA** — city page: huge city heading, tabs (All / For you / New / RA Picks),
  filter pills (Distance / Date / Genre / Event type), result count, a Popular
  row, then a **date-grouped list** (day heading → rows with thumbnail, title,
  venue, interest count) with a sticky right rail. Event page: blurred flyer
  hero, facts strip (venue/date/promoter/interested), ticket-tier table with
  stepper + Buy, line-up, genres, description, flyer on the right.
- **TikTok web** — the model the shell copied. Differences: the video fills the
  full viewport height; the like/comment/share column sits **outside** the
  frame; sign-in is a **modal with Skip**, not a page; the profile is a wide
  header (avatar, handle, counts, Follow/Message, bio) over tabs and a
  **6-column** grid.
- **Fourvenues** — venue-first (club page → date rows with price + reserve);
  the organiser side is a desktop dashboard. Lesson is for `/pro`: organisers
  work from a laptop, so that panel is the one surface where desktop is primary.

## Screen by screen

| Pri | Screen | Problem at desktop width |
|---|---|---|
| P0 | Public event page | Phone column, no nav/footer; poster fills the fold, price and buy button below it. DICE/RA have Buy above the fold on every event. |
| P0 | Landing, `/signin`, `/conciertos-hoy`, `/for-artists` | Same phone column. The SEO listing is a 448px text list; For Artists is the organiser pitch at phone width. |
| P1 | 768–1023px | Phone column + floating bottom nav + scrollbar (iPad 11", half-screen windows). |
| P2 | Sign-in signed out | The side nav already opens a modal for gated tabs (#211a); the event page's "Sign in to get tickets" button and /signin itself still leave the page. |
| P1 | Artist profile | Header spread across 1,300px with nothing in the middle; Content tab = 2 columns of 9:16 tiles. |
| P2 | Explore | Genre chips only (no date/price/venue), no list toggle, no price on cards, title overlaid on posters, right third unused. |
| P2 | Feed | Card is right; actions inside the card; small floating city pill + tabs; space either side empty. |
| P2 | Event panel / Announcements | Panel too narrow to show poster and price together; Announcements pushes the reel sideways (#211b, #211c). |

## What to borrow (per screen)

- **Public event page** — at `lg`, two columns inside a public shell: sticky
  poster left (~⅓), right = title, artist, venue + map link, date/doors, genre
  chips, **price box with the "price you see is the price you pay" line and the
  ticket button**, description, line-up, "more from this artist", "this week in
  Madrid" cards; footer. Reuse the existing `lg` right-hand ticket panel.
- **Public shell** — top bar (wordmark, search, Explore, For artists, Sign in) +
  footer, `max-w-5xl`. Landing gets a "tonight in Madrid" row under the role
  picker. `/conciertos-hoy` becomes the RA list (day headings, rows with
  thumbnail/time/venue/price). Sign-in uses `SignInModal` whenever the visitor
  already has a page under them.
- **768–1023** — move the shell breakpoint from `lg` to `md` with a 4rem
  icon-only rail (TikTok's collapsed nav), 3 Explore columns. Closes #154
  without a rebuild.
- **Artist profile** — header with avatar, name, genre chips, follower count,
  shows played, bio, buttons next to the name; below, upcoming shows list on the
  left and a 5-col 9:16 thumbnail grid on the right.
- **Explore** — date chips (Tonight / This weekend / Pick a date), price toggle
  (Free / under €10), grid↔list toggle reusing the "This Week" rows, result
  count, price on the card, title+date **under** the poster at `lg` (overlay
  stays on phones), `max-w-6xl` / 5 cols above 1440.
- **Feed** — at `xl`, action column outside the card (TikTok), "This week" rail
  on the right (the existing list), card uses the full content height. The #105
  deferred follow-up.
- **Event panel / Announcements** — widen the panel to ~44% at `xl` with poster
  and facts side by side; Announcements as a dropdown on the nav item.

## For the phone app too (cheap, same comparison)

- Price on the Explore card (DICE shows it everywhere; "This Week" already does).
- "Tonight" / "This weekend" chips on Explore (RA leads with date).
- Price box + Buy directly under the title on the event sheet, before the
  description, on every size.

## Sequence

| Phase | Work | Size |
|---|---|---|
| A | Public shell + two-column event page + wide `/conciertos-hoy` + landing "tonight" row | M · 2–3 days |
| B | Shell breakpoint to 768px with icon rail (closes #154) | S · 1 day |
| C | Sign-in modal from the event page's ticket button (reuse `SignInModal`); Announcements dropdown (#211c) | S · 1 day |
| D | Explore filters + price on cards + grid/list toggle + text under poster; profile header + 5-col grid | M · 2 days |
| E | Feed action column outside the card + "This week" rail; wider event panel | M · 2 days |

None needs a migration or a native rebuild. Before E, check what share of
sessions is desktop (attribution report / Vercel analytics): under ~10%, A–C
are the whole job for now.
