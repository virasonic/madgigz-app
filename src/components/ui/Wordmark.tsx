import Image from "next/image";

// The MadGigz wordmark: the hand-drawn lowercase "madgigz" (#250). One
// component so the asset path and its 1600×330 intrinsic ratio live in exactly
// one place: `width` is the layout width Next uses to pick srcset candidates,
// the height follows. The file carries a distinct name from the marks it
// replaced so no browser, CDN or image-optimiser cache can keep serving an old
// one.
//
// Sizing note: the drawn word has ascenders and descenders, so at the same
// width its letters are smaller than the old all-x-height mark's were. Call
// sites run about 15% wider than they did for that reason.
const WORDMARK_SRC = "/logos/madgigz-wordmark-hand.png";
const RATIO = 330 / 1600;

export function Wordmark({ width, className }: { width: number; className?: string }) {
  return (
    <Image
      src={WORDMARK_SRC}
      alt="MadGigz"
      width={width}
      height={Math.round(width * RATIO)}
      className={className}
      priority
    />
  );
}
