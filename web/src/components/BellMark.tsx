/**
 * The Weekend Bell mark: the market's bell curve as a bell. The silhouette is a bell curve
 * leaning a touch to the right (the crowd usually expects a little up), its flared tails are
 * the bell's lip, and the dot underneath is the clapper: the expected open.
 * Drawn by hand on a 32 grid; the same path is the favicon (public/favicon.svg).
 */
export const BELL_PATH =
  'M1.5 24.2C7.4 24.2 9.7 22.1 11.4 15.6 12.8 10.1 14.1 5.1 16.7 5.1 19.4 5.1 20.5 10.3 21.8 15.8 23.3 22.2 25.4 24.2 30.5 24.2Z';

export function BellMark({ size = 22, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className="bellmark" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <path d={BELL_PATH} fill="currentColor" />
      <circle cx="17.4" cy="27.9" r="2.2" fill="currentColor" />
    </svg>
  );
}
