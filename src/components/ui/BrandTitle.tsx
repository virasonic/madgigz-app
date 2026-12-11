// Page titles shout in slanted capitals (see globals.css), with one exception
// (#250): a title that reads as a sentence and names MadGigz or Madrid is set
// small and upright instead, with that one word hand-drawn - the logo itself for
// "MadGigz", the logo's own "m" and matching letters for "Madrid".
//
// Use it as the child of the heading: <h1 …><BrandTitle text={t("…")} /></h1>.
// A string that doesn't qualify comes back untouched, so the heading keeps the
// default treatment and translators are free to reword a title either way.
//
// The word itself stays in the markup; .brand-word paints the drawing over it.
const BRAND_WORD = /^(.*?)(madgigz|madrid)(.*)$/i;

export function BrandTitle({ text }: { text: string }) {
  const words = text.trim().split(/\s+/);
  const at = words.findIndex((word) => BRAND_WORD.test(word));
  // One- and two-word titles ("MadGigz Pro") are labels, not sentences.
  if (at < 0 || words.length < 3) return <>{text}</>;

  const [, lead, word, trail] = words[at].match(BRAND_WORD)!;
  const before = [...words.slice(0, at), lead].join(" ");
  const after = [trail, ...words.slice(at + 1)].join(" ");

  return (
    <span className="lowercase not-italic">
      {before}
      <span className={`brand-word ${word.toLowerCase() === "madgigz" ? "brand-word-madgigz" : "brand-word-madrid"}`}>
        {word}
      </span>
      {after}
    </span>
  );
}
