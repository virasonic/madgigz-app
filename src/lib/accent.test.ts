import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  accentInk,
  announcementAccent,
  BRAND_PURPLE,
  BRAND_PURPLE_BRIGHT,
  BRAND_PURPLE_GLOW,
  showAccent,
} from "./accent";

describe("accent colours", () => {
  it("draws the retired orange, or no colour at all, as the brand purple", () => {
    expect(showAccent("#d76616")).toBe(BRAND_PURPLE);
    expect(showAccent("#D76616")).toBe(BRAND_PURPLE);
    expect(showAccent(null)).toBe(BRAND_PURPLE);
  });

  it("leaves a colour somebody chose alone", () => {
    expect(showAccent("#54c3bd")).toBe("#54c3bd");
    expect(accentInk("#54c3bd")).toBe("#54c3bd");
    expect(announcementAccent("#54c3bd")).toEqual({ glow: "#54c3bd", fill: "#54c3bd" });
  });

  it("uses a purple that shows on black for thin things and glows", () => {
    expect(accentInk("#d76616")).toBe(BRAND_PURPLE_BRIGHT);
    expect(accentInk(BRAND_PURPLE)).toBe(BRAND_PURPLE_BRIGHT);
    expect(announcementAccent("#d76616")).toEqual({ glow: BRAND_PURPLE_GLOW, fill: BRAND_PURPLE });
  });

  it("matches the design tokens", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toContain(`--primary: ${BRAND_PURPLE};`);
    expect(css).toContain(`--primary-bright: ${BRAND_PURPLE_BRIGHT};`);
  });
});
