/**
 * The Weekend Bell mark: Monday's bell drawn as the weekend forecast.
 * The left half is the market's price buckets, stepped like the guard's capped moves; the right half
 * is the smooth curve; the dot underneath is Monday's opening print. See docs/brand/README.md.
 * Same drawing as the favicon (public/bell.svg), the apple-touch icon, the OG image and the share card.
 */
export const MARK_PATH = 'M3 36L3 29.94L10 29.94L10 16.91L17 16.91L17 8L24 8L24 8L24.35 8.03L24.7 8.11L25.05 8.24L25.4 8.43L25.75 8.66L26.1 8.95L26.45 9.28L26.8 9.66L27.15 10.09L27.5 10.56L27.85 11.06L28.2 11.6L28.55 12.18L28.9 12.79L29.25 13.42L29.6 14.08L29.95 14.77L30.3 15.47L30.65 16.18L31 16.91L31.35 17.64L31.7 18.38L32.05 19.12L32.4 19.87L32.75 20.6L33.1 21.34L33.45 22.06L33.8 22.78L34.15 23.48L34.5 24.17L34.85 24.84L35.2 25.49L35.55 26.13L35.9 26.74L36.25 27.33L36.6 27.9L36.95 28.45L37.3 28.97L37.65 29.47L38 29.94L38.35 30.4L38.7 30.82L39.05 31.23L39.4 31.61L39.75 31.97L40.1 32.3L40.45 32.62L40.8 32.91L41.15 33.19L41.5 33.44L41.85 33.68L42.2 33.89L42.55 34.1L42.9 34.28L43.25 34.45L43.6 34.61L43.95 34.75L44.3 34.88L44.65 35L45 35.11L45 36Z';
/** The clapper dot, on the same 48-unit grid as MARK_PATH. */
export const MARK_DOT = { cx: 24, cy: 41.5, r: 3.3 } as const;

/** The mark alone in one colour (currentColor by default), cropped to its bounds. */
export function BellGlyph({ size = 24, fill = 'currentColor' }: { size?: number; fill?: string }) {
  return (
    <svg width={size} height={size} viewBox="2 4 44 44" fill={fill} aria-hidden="true">
      <path d={MARK_PATH} />
      <circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r} />
    </svg>
  );
}

/** The brand mark in brass (`--brand-mark`), used next to the wordmark. */
export function BellMark({ size = 28, title }: { size?: number; title?: string }) {
  // Cropped to the drawing (43 × 38.5 units), so `size` is the mark's height.
  return (
    <svg width={Math.round(size * 1.117)} height={size} viewBox="2.5 7 43 38.5" className="bellmark" fill="var(--brand-mark, #e0b23f)" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <path d={MARK_PATH} />
      <circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r} />
    </svg>
  );
}
