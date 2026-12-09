import { describe, expect, it } from "vitest";
import {
  baseMimeType,
  clipFileName,
  formatClipTime,
  pickRecorderMimeType,
  usableDuration,
} from "./recorder";

describe("pickRecorderMimeType", () => {
  it("prefers MP4 when the browser records it (iOS records nothing else)", () => {
    expect(pickRecorderMimeType((t) => t === "video/mp4" || t.startsWith("video/webm"))).toBe(
      "video/mp4"
    );
  });

  it("takes the most specific MP4 the browser accepts", () => {
    expect(pickRecorderMimeType(() => true)).toBe("video/mp4;codecs=avc1.42E01E,mp4a.40.2");
  });

  it("falls back to WebM where MP4 isn't offered", () => {
    expect(pickRecorderMimeType((t) => t === "video/webm")).toBe("video/webm");
  });

  it("returns null so the browser can pick its own default", () => {
    expect(pickRecorderMimeType(() => false)).toBeNull();
  });
});

describe("baseMimeType", () => {
  it("strips the codec list", () => {
    expect(baseMimeType("video/webm;codecs=vp9,opus")).toBe("video/webm");
    expect(baseMimeType("Video/MP4; codecs=avc1")).toBe("video/mp4");
  });

  it("assumes MP4 when the recorder reports nothing usable", () => {
    expect(baseMimeType("")).toBe("video/mp4");
    expect(baseMimeType(null)).toBe("video/mp4");
    expect(baseMimeType("audio/webm")).toBe("video/mp4");
  });
});

describe("clipFileName", () => {
  const at = new Date(2026, 11, 9, 17, 5, 3);

  it("stamps the name and matches the extension to the container", () => {
    expect(clipFileName("video/mp4;codecs=avc1", at)).toBe("clip-20261209-170503.mp4");
    expect(clipFileName("video/webm", at)).toBe("clip-20261209-170503.webm");
  });

  it("uses .mp4 when the type is unknown", () => {
    expect(clipFileName("", at)).toBe("clip-20261209-170503.mp4");
  });
});

describe("formatClipTime", () => {
  it("formats minutes and zero-padded seconds", () => {
    expect(formatClipTime(0)).toBe("0:00");
    expect(formatClipTime(7.9)).toBe("0:07");
    expect(formatClipTime(75)).toBe("1:15");
    expect(formatClipTime(-3)).toBe("0:00");
  });
});

describe("usableDuration", () => {
  it("trusts the video's own duration when it has one", () => {
    expect(usableDuration(12.5, 30)).toBe(12.5);
  });

  it("falls back to the recorded length when the file reports none", () => {
    expect(usableDuration(Infinity, 8)).toBe(8);
    expect(usableDuration(NaN, 8)).toBe(8);
    expect(usableDuration(0, 8)).toBe(8);
  });

  it("is 0 when neither is known, so callers can skip seeking", () => {
    expect(usableDuration(NaN, 0)).toBe(0);
    expect(usableDuration(Infinity, NaN)).toBe(0);
  });
});
