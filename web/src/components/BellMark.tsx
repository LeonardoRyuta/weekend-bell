/**
 * The Weekend Bell mark: a brand-blue rounded tile with a plain white bell (2px stroke on a 24 grid).
 * The same drawing is the favicon (public/bell.svg), the apple-touch icon and the OG image.
 */
export const BELL_BODY = 'M6 15.5V11a6 6 0 0 1 12 0v4.5l1.6 2.2a.5.5 0 0 1-.4.8H4.8a.5.5 0 0 1-.4-.8Z';
export const BELL_CLAPPER = 'M10 21a2.2 2.2 0 0 0 4 0';

export function BellGlyph({ size = 24, stroke = 'currentColor' }: { size?: number; stroke?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={BELL_BODY} />
      <path d={BELL_CLAPPER} />
    </svg>
  );
}

export function BellMark({ size = 28, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className="bellmark" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <rect width="32" height="32" rx="8" fill="var(--brand-fill, #3a6af5)" />
      <g transform="translate(5 4.6) scale(0.917)" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d={BELL_BODY} />
        <path d={BELL_CLAPPER} />
      </g>
    </svg>
  );
}
