import { describe, expect, it } from "vitest";
import { isOwnFanPhotoUrl } from "./fan-photo-url";

const ME = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";
const BASE = "https://abc.supabase.co";
const PATH = "/storage/v1/object/public/event-media/fan-photos";

describe("isOwnFanPhotoUrl", () => {
  it("accepts what the upload path produces", () => {
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${ME}/1765360000000-IMG_0042.jpg`, ME, BASE)).toBe(true);
  });

  it("accepts it whether or not the configured URL has a trailing slash", () => {
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${ME}/a.webp`, ME, `${BASE}/`)).toBe(true);
  });

  it("refuses an external URL", () => {
    expect(isOwnFanPhotoUrl("https://example.com/x.jpg", ME, BASE)).toBe(false);
  });

  it("refuses the right path on someone else's host", () => {
    expect(isOwnFanPhotoUrl(`https://evil.example${PATH}/${ME}/a.jpg`, ME, BASE)).toBe(false);
    expect(isOwnFanPhotoUrl(`https://other.supabase.co${PATH}/${ME}/a.jpg`, ME, BASE)).toBe(false);
  });

  it("refuses a host that merely starts with ours", () => {
    expect(isOwnFanPhotoUrl(`${BASE}.evil.example${PATH}/${ME}/a.jpg`, ME, BASE)).toBe(false);
    expect(isOwnFanPhotoUrl(`${BASE}@evil.example${PATH}/${ME}/a.jpg`, ME, BASE)).toBe(false);
  });

  it("refuses another fan's folder and other parts of the bucket", () => {
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${OTHER}/a.jpg`, ME, BASE)).toBe(false);
    expect(
      isOwnFanPhotoUrl(`${BASE}/storage/v1/object/public/event-media/content/${ME}/a.jpg`, ME, BASE)
    ).toBe(false);
  });

  it("refuses anything after the file name", () => {
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${ME}/a.jpg?x=1`, ME, BASE)).toBe(false);
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${ME}/a.jpg#x`, ME, BASE)).toBe(false);
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${ME}/../${OTHER}/a.jpg`, ME, BASE)).toBe(false);
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${ME}/`, ME, BASE)).toBe(false);
  });

  it("fails closed when the project URL is missing or malformed", () => {
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${ME}/a.jpg`, ME, undefined)).toBe(false);
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}/${ME}/a.jpg`, ME, "not a url")).toBe(false);
    expect(isOwnFanPhotoUrl(`${BASE}${PATH}//a.jpg`, "", BASE)).toBe(false);
  });
});
