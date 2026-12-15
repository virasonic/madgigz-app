# Staging / pre-production environment (#108)

_A second, **locked** copy of the app that runs the real stack — its own
Supabase database, Stripe **test** mode, its own keys — so a big change can be
exercised end-to-end **before** it touches the live site. Decided 11 Aug 2026:
same Vercel project, a long-lived `staging` git branch that deploys as a locked
Preview. The lock is an access code the site itself asks for (see below) — it
was Vercel's own login until Nov 2026._

## This project's staging (resolved 11 Aug 2026)
- **Staging app (bookmark this):** https://madgigz-app-git-staging-aura-sonic.vercel.app
- **Staging Supabase host:** `hzuqhraoslgjibdcccyx.supabase.co` (checked against
  `/api/health` 9 Dec 2026; the project was recreated since this doc was first
  written). Prod reports `auth.aurasonic.es`, its custom auth domain — the two
  must differ, and `/api/health` on each site is the source of truth, not this line.
- **Branch:** `staging` · **Stripe:** test · **Lock:** an access code, typed into
  the site's own `/staging-access` screen (step 5).
- The per-deployment URL (random letters, e.g. `madgigz-knf1mrjux-…`) changes
  every build — ignore it; always use the `git-staging` address above.

## The mental model

- **`main` branch → madgigz.aurasonic.es → real users.** Don't test here.
- **`staging` branch → a locked `…-git-staging-….vercel.app` URL → a throwaway
  database.** Break whatever you like here.

The everyday flow becomes:

```
make a change  →  push it to `staging`  →  open the locked staging URL, test it
→  happy?  →  merge `staging` into `main`  →  it goes live
```

Nothing about staging costs real money (Stripe stays in test mode) and nothing
staging does can touch production data — **as long as the env vars are scoped
right**, which is the one thing to get correct below.

## ⚠️ The one real danger: env-var scope

Vercel lets one variable hold **different values per environment**
(Production / Preview / Development). Staging is a **Preview** deployment.

If a production variable — especially `NEXT_PUBLIC_SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY` — is set to **"All
Environments"**, then your staging Preview inherits the **production** value and
becomes a second front door to the **live database**. That defeats the whole
point.

**The rule:** every variable in the table below must have a **Preview-scoped**
value pointing at staging. Where a prod variable is currently "All
Environments", edit it to **Production only**, then add a separate **Preview**
entry with the staging value.

We can *prove* it's right afterwards: `/api/health` now reports `supabaseHost`.
Prod and staging must show **different** hosts. If staging shows the prod host,
a variable is still leaking — fix its scope.

---

## Setup — do these once

Steps marked **(you)** are in your dashboards and need your login. The last code
step (pushing the branch) is **(me)** — tell me once your Preview env vars are
set and I'll push.

### 1. Create a separate staging Supabase project — **(you)**
Supabase → **New project** (same org is fine). Name it `madgigz-staging` so it's
never confused with prod. Pick a region near you. Save the database password.

When it's up, from **Settings → API** copy three values for step 4:
- **Project URL** (`https://<ref>.supabase.co`) → `NEXT_PUBLIC_SUPABASE_URL`
- **anon public** key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- **service_role** key (secret) → `SUPABASE_SERVICE_ROLE_KEY`

### 2. Build the staging database in one paste — **(you)**
Staging Supabase → **SQL Editor → New query** → open
[`supabase/staging_full_setup.sql`](../supabase/staging_full_setup.sql), paste
the **whole** file, **Run**. That one file is `schema.sql` + every `addendum_*`
in order — it creates all tables, RLS policies, column grants, and the storage
buckets. A fresh green run means the schema now matches production exactly.

(If you later add a new `addendum_NNN` for a real change, regenerate this file by
concatenating `schema.sql` + the addenda in numeric order, or just run the new
addendum against staging the same way you would against prod.)

### 3. Point staging Supabase auth at the staging URL — **(you)**
You'll know the staging URL after step 6; come back and set this then.
Staging Supabase → **Authentication → URL Configuration**:
- **Site URL**: the staging `…vercel.app` URL from step 6.
- **Redirect URLs**: add `<staging-url>/**`.

Skip it and email-confirmation / Google sign-in on staging bounce people to the
root with no session. (Google sign-in also needs the staging Supabase callback
added in Google Cloud if you want to test it — optional for now.)

### 4. Add the staging env vars in Vercel — **Preview scope** — **(you)**
Vercel → the project → **Settings → Environment Variables**. For each row below,
add the value with the **Preview** checkbox ticked (and Production/Development
**un**ticked). Re-read the scope warning above first.

| Variable | Staging value | Needed? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | staging project URL (step 1) | required |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | staging anon key | required |
| `SUPABASE_SERVICE_ROLE_KEY` | staging service_role key | required |
| `STRIPE_SECRET_KEY` | your `sk_test_…` key (reuse prod's test key) | required |
| `STRIPE_WEBHOOK_SECRET` | staging test webhook secret (step 5) | required |
| `STRIPE_WEBHOOK_SECRET_CONNECT` | staging Connect webhook secret (step 5) | if testing payouts |
| `RESEND_API_KEY` | `re_…` (reuse prod's, or a separate key) | required for emails |
| `RESEND_FROM_EMAIL` | same as prod | required for emails |
| `SUPPORT_EMAIL` | same as prod | recommended |
| `NEXT_PUBLIC_APP_URL` | the staging URL (step 6) | required |
| `CRON_SECRET` | a **new** random string (not prod's) | required |
| `ALLOW_ADMIN_IMPERSONATION` | `true` (fine on a test env) | optional |
| `NEXT_PUBLIC_TURNSTILE_*` | leave unset to skip captcha on staging | optional |

The `.env.staging.example` file on disk is the same list for local script runs
(the probes and the `simulate-users` skill read `.env.staging`).

### 5. Set the access code — **(you)**
Staging is locked by the app itself, not by Vercel: anyone opening a Preview
deployment is sent to `/staging-access` and has to type one shared code. Set it
in Vercel → **Settings → Environment Variables**:

- **`STAGING_ACCESS_CODE`** = the code (eight digits is what we use), scoped to
  **Preview only**. Then redeploy `staging` — a changed variable only takes
  effect on a new build.

Things worth knowing:
- **Vercel Authentication is OFF** for Preview (Settings → Deployment
  Protection), and has to stay off: the phone app and outside testers can't sign
  in to Vercel. The access code is what stands in for it, so **never delete the
  variable without putting Vercel Authentication back on** — with neither, every
  Preview deployment is open to anyone with the link.
- The older `STAGING_SHARED_PASSWORD` (the browser-popup password from #227) is
  still accepted as the code while `STAGING_ACCESS_CODE` is unset, so there was
  never a moment with no lock. Once the new one works, delete the old one.
- It can't lock the live site: the check only runs on Preview deployments, even
  if the variable is scoped to every environment by mistake.
- A phone or browser that has entered the code stays in for 90 days. Changing the
  code asks everyone again.
- It's a door, not a vault: an eight-digit code can be guessed by a script that
  tries long enough. What actually protects staging's data is the same RLS as
  prod, and nothing in staging is real.
- To try the gate on your own machine: the `madgigz-staging-gate` launch config
  runs the app as if it were a Preview deployment, code `24681357`.

### 6. Push the `staging` branch — **(me)**
Once your Preview env vars are set, tell me and I'll `git push` the `staging`
branch. Vercel builds it as a locked Preview and gives you the stable staging
URL (`madgigz-app-git-staging-<you>.vercel.app`). Then go back and fill the
staging URL into steps 3 and 4 (`NEXT_PUBLIC_APP_URL`) and redeploy.

### 7. Add the staging Stripe **test** webhook — **(you)**
Needs the staging URL from step 6. Stripe **test** dashboard → **Developers →
Webhooks → Add endpoint** → URL `<staging-url>/api/stripe/webhook`, select the
same events prod uses (`checkout.session.completed`, `checkout.session.expired`,
`account.updated`, and the async-payment ones). Copy its **signing secret** into
`STRIPE_WEBHOOK_SECRET` (Preview scope). Without this, staging checkouts take
(fake) money and never issue a ticket — the same quiet failure as prod.

---

## Verify staging is real and isolated
Once the branch is pushed and env is set:

1. Open the staging URL in a browser where you're logged into Vercel → it loads.
   Open it logged-out (or incognito) → Vercel's login wall blocks it. **Locked.**
2. Open `<staging-url>/api/health`:
   - `"ok": true`
   - `appUrl` is the **staging** URL
   - `supabaseHost` is the **staging** `<ref>.supabase.co` — **not** the prod
     host (open prod's `/api/health` in another tab and compare; they must
     differ). This is the proof that staging ≠ prod.
   - `stripeMode` is `"test"`.
3. Staging shows **no real users/shows** (it's a fresh DB) while prod is full —
   another quick confirmation they're separate stacks.
4. Sign up a throwaway account on staging → it lands in the staging DB only.

## External providers on a fresh staging project
The staging Supabase project and the Cloudflare widget don't know about the
staging domain until you tell them. Two gaps show up the first time you test
onboarding:

- **Google sign-in.** OAuth runs through the *staging* Supabase project, which
  starts with no Google provider. Fix: (1) staging Supabase → **Authentication →
  Providers → Google** → enable, paste the same Client ID + Secret as prod (both
  are in Google Cloud Console → **Credentials → the OAuth client**); (2) in that
  same Google client, add the staging Supabase callback to **Authorized redirect
  URIs**: `https://<staging-ref>.supabase.co/auth/v1/callback` (keep the prod one
  too). The app's own `/auth/callback` already uses the staging origin.
- **Cloudflare Turnstile captcha.** Turnstile keys are locked to specific
  hostnames, so prod's keys fail on the staging domain. Simplest on a
  login-locked staging: scope both `*_TURNSTILE_*` vars to **Production only**
  (untick Preview) so signup skips the captcha — **then redeploy Preview**, since
  the site key is build-time inlined and a cached build keeps showing it. To keep
  it instead, add the staging domain in Cloudflare → **Turnstile → the widget →
  Hostname Management**.

## The staging app on your phone — "MGZ Staging" (#244)

The App Store app always loads the live site, so it can't show you a change that
is still on `staging`. Anything that depends on the phone itself — the camera,
permission prompts, deep links, the status bar — therefore used to get its first
real test on prod. **MGZ Staging** is the same app built to load *this* staging
site instead. It has its own bundle id (`es.aurasonic.madgigz.staging`), name and
orange-banded icon, so it sits next to the real MadGigz on your phone.

The app holds no secret and needs none: staging's lock is a page, and the app
shows that page like any other.

### One-time setup — **(you)**

Only needed for **Google/Apple sign-in** inside the test app (email and password
works without it): staging Supabase → **Auth → URL Configuration → Redirect
URLs** → add `madgigz-staging://auth-callback` and
`madgigz-staging://auth-callback**`.

### Install it

Open `ios/App/App.xcodeproj` in Xcode, pick the **MadGigz Staging** scheme (top
bar, next to the device), choose your iPhone, press Run. The first time, Xcode
registers the new bundle id with Apple on its own.

To check a `staging` change later you usually **don't rebuild**: the app loads
the staging site, so a pushed web change is there the next time you open it.
Rebuild only when something under `ios/` changed.

### What to know

- **The first time you open it, it asks for the staging access code** (step 5
  above) — the same screen a browser gets. It remembers for 90 days.
- **It cannot be shipped by accident.** The staging address is compiled in only
  for the `Staging` configuration (`#if STAGING` in `SceneDelegate.swift`); the
  normal `App` scheme produces a build with no staging address in it at all.
- **Debugging on the phone:** Safari on the Mac → Develop → your iPhone → the
  page. The console and network tab work in this build.
- **Other testers get it through TestFlight** (set up 10 Dec 2026). Internal
  testers only, so each one is first invited in App Store Connect → Users and
  Access, then added to the Internal Testing group on the "MGZ Staging" app.
  They still need the staging access code and a staging account of their own.
  For a new native build: scheme "MadGigz Staging" → Any iOS Device → Product →
  Archive → Distribute App → TestFlight Internal Only, with the build number
  raised by one. Web changes need no upload.
- **Not there yet:** an Android version.

### Push notifications on staging (#253) — **(you)**, once

1. **Apple key.** developer.apple.com → Certificates, Identifiers & Profiles →
   Keys → **+** → tick *Apple Push Notifications service (APNs)* → environment
   *Sandbox & Production*, team scoped → Register → download the `.p8` (Apple lets
   you download it once; keep it in the password manager). One key covers both
   MadGigz and MGZ Staging, and prod later.
2. **Vercel**, scope **Preview** only: `APNS_KEY_ID` (the 10-character Key ID) and
   `APNS_PRIVATE_KEY` (everything inside the `.p8`). Then redeploy `staging`.
   `/api/health` shows both as `ok`.
3. **Staging Supabase:** Database → Extensions → enable `pg_net`; then run
   `supabase/addendum_076_push_notifications.sql` in the SQL editor.
4. Tell that database where its app is:
   `update public.push_settings set dispatch_url = 'https://madgigz-app-git-staging-aura-sonic.vercel.app/api/push/dispatch';`
5. **A new MGZ Staging build**, because the push plugin is native.

Then, in the app: Profile → bell → *Turn on notifications*, lock the phone, and
have another staging account send you a friend request.

Nothing arrives? In order: `select status_code, content from net._http_response
order by created desc limit 5;` (401 = wrong project's URL, 503 = key missing or
not redeployed), then `select * from push_devices;` (empty = the phone never
registered), then the Vercel logs for "push: Apple refused some".

## Promoting a change to production

What has to be tested first, and the prod steps in order:
`docs/staging-test-checklist.md`.

When a change tested on `staging` is good: merge `staging` → `main` (or
cherry-pick the commits), push `main`, and the normal prod deploy carries it
live. The tooling files added for staging (`supabase/staging_full_setup.sql`,
this doc, the `/api/health` `supabaseHost` field) ride along on that first merge.

## Never `drop schema public` to start over
It looks like a clean reset, but it **wipes Supabase's default table grants** for
`anon`/`authenticated`. RLS policies still show in the dashboard, so it looks
fine — but the roles have no table *privilege*, so every logged-in write fails
(e.g. "Couldn't save that file" on evidence upload) and reads on an empty DB just
look empty. Explicit column grants in the migrations (profiles, tickets, events)
survive; everything relying on the defaults (artist_evidence, saved_events,
content_posts, follows, notifications, …) silently breaks. **If a setup run says
"… already exists", the project isn't fresh — delete and recreate the Supabase
project instead of dropping the schema.** A fresh project + one run of
`staging_full_setup.sql` reproduces prod exactly. (Learned the hard way, 11 Aug
2026.)

## Notes
- **Emails:** a fresh Supabase project's default email sender is heavily rate
  limited (a few per hour). Fine for occasional test signups; for a load test
  point staging at your own Resend SMTP or raise the limit (see
  `docs/load-and-capacity.md`).
- **Cost:** a second Supabase project on the free tier is €0. Preview
  deployments don't add Vercel cost. Only a marketing-scale load test would push
  either past free.
- **Secrets:** staging holds its own set of the same secrets — include it when
  rotating (see `docs/key-rotation.md`).
