import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { Wordmark } from "@/components/ui/Wordmark";
import {
  STAGING_ACCESS_COOKIE,
  STAGING_ACCESS_MAX_AGE_SECONDS,
  STAGING_ACCESS_PATH,
  safeNextPath,
  stagingAccessCode,
  stagingAccessToken,
  tokensEqual,
} from "@/lib/staging-access";

// The screen that asks for the staging access code (#244). The middleware sends
// anyone without the cookie here; see src/lib/staging-access.ts.
//
// It is a real page under the root layout on purpose, rather than a bare
// response from the middleware: the native shell keeps its splash up until
// NativeBridge (mounted in that layout) takes it down, so a page outside the
// layout would leave the "MGZ Staging" app frozen on the logo.
//
// English only and not in the i18n catalog, like /admin: this is our own test
// tooling, it never exists on the live site (404 there, below), and no fan or
// organiser will ever see it.

export const metadata: Metadata = {
  title: "MadGigz staging",
  robots: { index: false, follow: false },
};

function gateUrl(next: string, error: boolean): string {
  const params = new URLSearchParams();
  if (error) params.set("error", "1");
  if (next !== "/") params.set("next", next);
  const query = params.toString();
  return query ? `${STAGING_ACCESS_PATH}?${query}` : STAGING_ACCESS_PATH;
}

async function submitCode(formData: FormData) {
  "use server";

  const next = safeNextPath(String(formData.get("next") ?? ""));
  const code = stagingAccessCode();
  if (!code) redirect(next);

  // Spaces are forgiven: a code read out or pasted as "1234 5678" still works.
  const supplied = String(formData.get("code") ?? "").replace(/\s+/g, "");
  const [expected, got] = await Promise.all([
    stagingAccessToken(code),
    stagingAccessToken(supplied),
  ]);

  if (!tokensEqual(expected, got)) {
    // A pause on every miss: no cost to a person, some to a script guessing in
    // sequence. Not a rate limit - see the note in staging-access.ts.
    await new Promise((resolve) => setTimeout(resolve, 700));
    redirect(gateUrl(next, true));
  }

  (await cookies()).set(STAGING_ACCESS_COOKIE, expected, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: STAGING_ACCESS_MAX_AGE_SECONDS,
  });
  redirect(next);
}

export default async function StagingAccessPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  // No gate on this deployment (prod, local dev, or a Preview with no code set):
  // the page doesn't exist.
  const code = stagingAccessCode();
  if (!code) notFound();

  const params = await searchParams;
  const next = safeNextPath(params.next);
  // A phone gets the number pad when the code is all digits, and a normal
  // keyboard when it's still the older worded password.
  const numeric = /^\d+$/.test(code);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-6 py-12">
      <div className="flex flex-col gap-4">
        <Wordmark width={230} />
        <span className="w-fit rounded-full bg-accent-dark px-3 py-1 font-heading text-xs uppercase tracking-widest text-foreground">
          Staging
        </span>
        <p className="text-sm leading-relaxed text-muted">
          This is the test version of MadGigz. Nothing here is real: the shows, the tickets and the
          payments are all practice data. Enter the access code to continue.
        </p>
      </div>

      <form action={submitCode} className="flex flex-col gap-4">
        <input type="hidden" name="next" value={next} />
        <Input
          label="Access code"
          name="code"
          type={numeric ? "text" : "password"}
          inputMode={numeric ? "numeric" : undefined}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          required
          error={params.error ? "That code isn't right. Try again." : undefined}
        />
        <Button type="submit">Continue</Button>
      </form>
    </main>
  );
}
