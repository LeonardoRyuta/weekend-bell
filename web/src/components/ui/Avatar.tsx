import { tickerOf } from '../../copy';

/** Fixed colours for the tickers we list; anything else gets a stable colour from its name. */
const KNOWN: Record<string, string> = {
  TSLA: '#E31937',
  QQQ: '#2D6CDF',
  VOO: '#96151D',
  NVDA: '#76B900',
  '100': '#2D6CDF',
  '500': '#1F7A4D',
  AAPL: '#555B66',
  SPY: '#1F7A4D',
  A: '#7C5CFF',
  B: '#0EA5A4',
  C: '#E8772E',
};
const PALETTE = ['#7C5CFF', '#0EA5A4', '#E8772E', '#2D6CDF', '#D946EF', '#16A34A', '#E11D48'];

export function avatarColor(label: string): string {
  if (KNOWN[label]) return KNOWN[label];
  let h = 0;
  for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/** A coloured circle with the ticker (or the practice letter). Decorative: the name sits beside it. */
export function Avatar({ symbol, size = 'md' }: { symbol: string; size?: 'sm' | 'md' | 'lg' }) {
  const t = tickerOf(symbol);
  return (
    <span className={`avatar${size === 'md' ? '' : ` avatar-${size}`}`} style={{ ['--avatar' as string]: avatarColor(t) }} aria-hidden="true">
      {t.length > 4 ? t.slice(0, 4) : t}
    </span>
  );
}
