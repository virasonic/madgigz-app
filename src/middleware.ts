import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  STAGING_ACCESS_COOKIE,
  STAGING_ACCESS_PATH,
  stagingAccessCode,
  stagingAccessToken,
  tokensEqual,
} from "@/lib/staging-access";

// Access-code gate for Preview deployments only (#244; it replaces #227's HTTP
// Basic prompt, which the native webview could not answer - see
// src/lib/staging-access.ts for the why and the rules about when it's on).
//
// Someone without the cookie is sent to /staging-access to type the code, and
// brought back to the page they asked for. It fails OPEN when no code is
// configured, and never runs outside VERCEL_ENV === "preview", so prod is wholly
// untouched.
async function stagingAccessGate(request: NextRequest): Promise<NextResponse | null> {
  const code = stagingAccessCode();
  if (!code) return null;

  const { pathname, search } = request.nextUrl;
  // The page that collects the code - and the form post back to it - must be
  // reachable without it.
  if (pathname === STAGING_ACCESS_PATH) return null;

  const cookie = request.cookies.get(STAGING_ACCESS_COOKIE)?.value;
  if (cookie && tokensEqual(cookie, await stagingAccessToken(code))) return null;

  // Only a page navigation can usefully be redirected to a form. A fetch, a
  // server action or a prefetch gets a plain 401 instead of an HTML page it
  // would try to parse.
  const isPageNavigation =
    request.method === "GET" && (request.headers.get("accept") ?? "").includes("text/html");
  if (!isPageNavigation) {
    return new NextResponse("Staging access code required.", { status: 401 });
  }

  const url = request.nextUrl.clone();
  url.pathname = STAGING_ACCESS_PATH;
  url.search = "";
  const next = `${pathname}${search}`;
  if (next !== "/") url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export async function middleware(request: NextRequest) {
  // Gate first: an unauthenticated browser short-circuits below before any
  // Supabase work, so the access-code check has to come ahead of that.
  const gate = await stagingAccessGate(request);
  if (gate) return gate;

  // This middleware exists to refresh auth tokens, and that's a network call
  // to Supabase on every matched request. With no auth cookies there's nothing
  // to refresh - visitors who aren't signed in (and crawlers) skip the
  // round-trip entirely.
  const hasAuthCookie = request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-"));
  if (!hasAuthCookie) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refreshes the auth token - keep this call between createServerClient and
  // returning the response, nothing else in between.
  await supabase.auth.getUser();

  return supabaseResponse;
}

export const config = {
  // api/stripe/webhook, api/cron and api/push/dispatch are excluded
  // deliberately: they're called by Stripe, by Vercel Cron and by our own
  // database (addendum_076), not by a signed-in browser, so a Supabase
  // auth round-trip per call is pure overhead - and the cookie rewriting this
  // middleware does has no business touching a machine-to-machine request that
  // carries its own credential.
  matcher: [
    "/((?!api/stripe/webhook|api/cron|api/push/dispatch|api/health|sw.js|offline.html|manifest.webmanifest|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
