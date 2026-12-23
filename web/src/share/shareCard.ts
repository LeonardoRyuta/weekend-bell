// The result card: a 1200×630 PNG drawn on a canvas in the browser ("Tesla 02:30 · Higher · Won
// $18.91"), for download, plus the words and link to copy. Nothing is posted anywhere.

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

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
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
  ctx.fillStyle = '#0b0d10';
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.85, H * 0.1, 10, W * 0.85, H * 0.1, 700);
  g.addColorStop(0, won ? 'rgba(34,197,94,0.22)' : 'rgba(239,68,68,0.18)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Brand tile + name.
  ctx.fillStyle = '#3a6af5';
  roundRect(ctx, 72, 64, 56, 56, 14);
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.save();
  ctx.translate(81, 72);
  ctx.scale(1.6, 1.6);
  ctx.stroke(new Path2D('M6 15.5V11a6 6 0 0 1 12 0v4.5l1.6 2.2a.5.5 0 0 1-.4.8H4.8a.5.5 0 0 1-.4-.8Z'));
  ctx.stroke(new Path2D('M10 21a2.2 2.2 0 0 0 4 0'));
  ctx.restore();
  ctx.fillStyle = '#f2f4f7';
  ctx.font = font(700, 30);
  ctx.fillText('Weekend Bell', 146, 102);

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
