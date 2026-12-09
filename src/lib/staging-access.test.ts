import { describe, expect, it } from "vitest";
import {
  safeNextPath,
  stagingAccessCode,
  stagingAccessToken,
  tokensEqual,
} from "./staging-access";

describe("stagingAccessCode", () => {
  it("is off outside Preview deployments, whatever is configured", () => {
    expect(stagingAccessCode({ STAGING_ACCESS_CODE: "12345678" })).toBeNull();
    expect(
      stagingAccessCode({ VERCEL_ENV: "production", STAGING_ACCESS_CODE: "12345678" })
    ).toBeNull();
    expect(
      stagingAccessCode({ VERCEL_ENV: "development", STAGING_ACCESS_CODE: "12345678" })
    ).toBeNull();
  });

  it("is off on a Preview deployment with nothing configured", () => {
    expect(stagingAccessCode({ VERCEL_ENV: "preview" })).toBeNull();
    expect(stagingAccessCode({ VERCEL_ENV: "preview", STAGING_ACCESS_CODE: "  " })).toBeNull();
  });

  it("uses the access code on a Preview deployment", () => {
    expect(stagingAccessCode({ VERCEL_ENV: "preview", STAGING_ACCESS_CODE: " 12345678 " })).toBe(
      "12345678"
    );
  });

  it("falls back to the old shared password so staging is never left open", () => {
    expect(stagingAccessCode({ VERCEL_ENV: "preview", STAGING_SHARED_PASSWORD: "hunter2" })).toBe(
      "hunter2"
    );
    expect(
      stagingAccessCode({
        VERCEL_ENV: "preview",
        STAGING_ACCESS_CODE: "",
        STAGING_SHARED_PASSWORD: "hunter2",
      })
    ).toBe("hunter2");
    expect(
      stagingAccessCode({
        VERCEL_ENV: "preview",
        STAGING_ACCESS_CODE: "12345678",
        STAGING_SHARED_PASSWORD: "hunter2",
      })
    ).toBe("12345678");
  });
});

describe("stagingAccessToken", () => {
  it("is stable for a code, different across codes, and never the code itself", async () => {
    const a = await stagingAccessToken("12345678");
    expect(a).toBe(await stagingAccessToken("12345678"));
    expect(a).not.toBe(await stagingAccessToken("12345679"));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain("12345678");
  });
});

describe("tokensEqual", () => {
  it("matches only identical strings", () => {
    expect(tokensEqual("abc", "abc")).toBe(true);
    expect(tokensEqual("abc", "abd")).toBe(false);
    expect(tokensEqual("abc", "abcd")).toBe(false);
    expect(tokensEqual("", "")).toBe(true);
  });
});

describe("safeNextPath", () => {
  it("keeps paths on this site, query included", () => {
    expect(safeNextPath("/feed")).toBe("/feed");
    expect(safeNextPath("/auth/confirm?token_hash=abc&type=signup")).toBe(
      "/auth/confirm?token_hash=abc&type=signup"
    );
  });

  it("sends anything off-site home", () => {
    expect(safeNextPath("https://evil.example/feed")).toBe("/");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
    expect(safeNextPath("feed")).toBe("/");
    expect(safeNextPath("")).toBe("/");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
  });

  it("never bounces back to the gate itself", () => {
    expect(safeNextPath("/staging-access")).toBe("/");
    expect(safeNextPath("/staging-access?next=/feed")).toBe("/");
    expect(safeNextPath("/staging-access-notes")).toBe("/staging-access-notes");
  });
});
