// The result card: a 1200×630 PNG drawn on a canvas in the browser ("Tesla 02:30 · Higher · Won
// $18.91"), for download, plus the words and link to copy. Nothing is posted anywhere.

import { MARK_DOT, MARK_PATH } from '../components/BellMark';
import { usd } from '../lib/format';

export interface ShareInput {
  name: string;
  /** "02:30" (practice) or "Mon 28 Dec" (weekend). */
  when: string;
  /** "Higher than $390.90", or two legs joined. */
  pick: string;
  result: 'won' | 'lost';
  /** Won: what it pays. Lost: what was paid (null if unknown). */
  amount: number | null;
  start: number;
  ended: number;
  practice: boolean;
}

/** The words that go with the card (pure; tested in shareCard.test.ts). */
export function shareText(s: ShareInput): string {
  const dir = s.ended >= s.start ? 'up' : 'down';
  const head =
    s.result === 'won'
      ? `I called ${s.name} at ${s.when}: ${s.pick}. Won ${s.amount !== null ? usd(s.amount) : ''}`.trim()
      : `${s.name} at ${s.when} went the other way: ${s.pick}${s.amount !== null ? `, lost ${usd(s.amount)}` : ''}`;
  return `${head}. Ended ${usd(s.ended)} (${dir} from ${usd(s.start)}). ${s.practice ? 'Practice' : 'Weekend market'} on Weekend Bell, Stellar testnet, test money.`;
}

/** A link to the round on this deployment. */
export function shareLink(marketId: number, loc: Pick<Location, 'origin' | 'pathname' | 'search'> = window.location): string {
  return `${loc.origin}${loc.pathname}${loc.search}#/market/${marketId}`;
}

/** Draws the card and resolves with a PNG blob. */
export async function drawCard(s: ShareInput): Promise<Blob> {
  const W = 1200;
  const H = 630;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  try {
    await document.fonts?.ready;
  } catch {
    /* system font is fine */
  }
  const font = (w: number, px: number) => `${w} ${px}px 'Inter Variable', Inter, system-ui, sans-serif`;
  const won = s.result === 'won';
  const tone = won ? '#22c55e' : '#ef4444';
  ctx.fillStyle = '#0a0f15';
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.85, H * 0.1, 10, W * 0.85, H * 0.1, 700);
  g.addColorStop(0, won ? 'rgba(34,197,94,0.22)' : 'rgba(239,68,68,0.18)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Brand mark (brass) + wordmark in the display face.
  ctx.save();
  ctx.translate(72 - 3 * 1.5, 70 - 8 * 1.5);
  ctx.scale(1.5, 1.5);
  ctx.fillStyle = '#e0b23f';
  ctx.fill(new Path2D(MARK_PATH));
  ctx.beginPath();
  ctx.arc(MARK_DOT.cx, MARK_DOT.cy, MARK_DOT.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#f1f2f0';
  ctx.font = `680 31px 'Archivo Variable', 'Inter Variable', Inter, system-ui, sans-serif`;
  ctx.fontStretch = 'expanded';
  ctx.fillText('Weekend Bell', 148, 112);
  ctx.fontStretch = 'normal';

  ctx.fillStyle = '#8b94a3';
  ctx.font = font(500, 30);
  ctx.fillText(`${s.name} at ${s.when}`, 72, 210);
  ctx.fillStyle = '#f2f4f7';
  ctx.font = font(650, 44);
  ctx.fillText(s.pick, 72, 268);

  ctx.fillStyle = tone;
  ctx.font = font(800, 128);
  const big = won ? `Won ${s.amount !== null ? usd(s.amount) : ''}` : `Lost${s.amount !== null ? ` ${usd(s.amount)}` : ''}`;
  ctx.fillText(big.trim(), 66, 420);

  ctx.fillStyle = '#8b94a3';
  ctx.font = font(500, 30);
  const arrow = s.ended >= s.start ? '▲' : '▼';
  ctx.fillText(`Started ${usd(s.start)}   Ended ${usd(s.ended)} ${arrow}`, 72, 482);

  ctx.fillStyle = '#5b6472';
  ctx.font = font(500, 24);
  ctx.fillText(`${s.practice ? 'Practice round' : 'Weekend market'} · Stellar testnet · test money, no value`, 72, 566);

  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('No image'))), 'image/png'));
}

/** Saves the card as a PNG file. */
export async function downloadCard(s: ShareInput, file: string): Promise<void> {
  const blob = await drawCard(s);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
