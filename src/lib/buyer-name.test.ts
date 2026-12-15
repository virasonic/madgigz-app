import { describe, expect, it } from "vitest";
import { BUYER_NAME_MAX, buyerNameMissing, cleanBuyerName } from "./buyer-name";

describe("cleanBuyerName", () => {
  it("tidies spaces and keeps accents, hyphens and apostrophes", () => {
    expect(cleanBuyerName("  Marta \n García-O'Neill ")).toBe("Marta García-O'Neill");
    expect(cleanBuyerName("李 雷")).toBe("李 雷");
  });

  it("refuses what isn't a name", () => {
    for (const bad of ["", "   ", "M", "12345", "--", null, undefined, 7, {}])
      expect(cleanBuyerName(bad)).toBeNull();
  });

  it("refuses a name longer than the column allows", () => {
    expect(cleanBuyerName("a".repeat(BUYER_NAME_MAX))).toHaveLength(BUYER_NAME_MAX);
    expect(cleanBuyerName("a".repeat(BUYER_NAME_MAX + 1))).toBeNull();
  });

  it("drops invisible and direction-changing characters", () => {
    expect(cleanBuyerName("Ma​rta‮ López\u0000")).toBe("Marta López");
  });
});

describe("buyerNameMissing", () => {
  it("is true only for a missing column", () => {
    expect(buyerNameMissing({ code: "42703" })).toBe(true);
    expect(buyerNameMissing({ code: "PGRST204" })).toBe(true);
    expect(buyerNameMissing({ code: "42501" })).toBe(false);
    expect(buyerNameMissing(null)).toBe(false);
  });
});
