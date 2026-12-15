// The colour a show or a MadGigz post carries, as the app should draw it.
//
// Orange was the brand colour before #250 and the default a show was saved
// with, so dozens of stored rows still have it. They are read as purple here
// rather than rewritten in the database: nobody chose that orange over another
// colour, it was simply the first swatch.

/** The logo's purple. Same value as --primary in globals.css. */
export const BRAND_PURPLE = "#432663";
/** For thin or small things, where the fill is lost on near-black. Same value
 *  as --primary-bright. */
export const BRAND_PURPLE_BRIGHT = "#b703ff";
/** For the soft glow behind a text announcement: the fill would not show. */
export const BRAND_PURPLE_GLOW = "#683dbe";

const RETIRED_ORANGE = "#d76616";

function isRetired(hex: string | null | undefined): boolean {
  return !hex || hex.toLowerCase() === RETIRED_ORANGE;
}

/** A show's colour, as a fill. */
export function showAccent(hex: string | null | undefined): string {
  return isRetired(hex) ? BRAND_PURPLE : hex!;
}

/** The same colour for an icon, a line or a small bar on a dark surface. */
export function accentInk(hex: string | null | undefined): string {
  const accent = showAccent(hex);
  return accent.toLowerCase() === BRAND_PURPLE ? BRAND_PURPLE_BRIGHT : accent;
}

/** A MadGigz post's colour: `glow` behind the text, `fill` for its label. */
export function announcementAccent(hex: string | null | undefined): { glow: string; fill: string } {
  if (isRetired(hex) || hex!.toLowerCase() === BRAND_PURPLE_GLOW) {
    return { glow: BRAND_PURPLE_GLOW, fill: BRAND_PURPLE };
  }
  return { glow: hex!, fill: hex! };
}
