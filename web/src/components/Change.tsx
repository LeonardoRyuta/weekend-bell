/** A move from a reference price: "▲ +0.50%" / "▼ −0.20%" / "unchanged". Never colour alone. */
export function changeText(from: number, to: number): { text: string; dir: 'rise' | 'fall' | 'flat' } {
  if (!(from > 0)) return { text: '', dir: 'flat' };
  const pct = ((to - from) / from) * 100;
  if (Math.abs(pct) < 0.005) return { text: 'unchanged', dir: 'flat' };
  return pct > 0 ? { text: `▲ +${pct.toFixed(2)}%`, dir: 'rise' } : { text: `▼ −${Math.abs(pct).toFixed(2)}%`, dir: 'fall' };
}

export function Change({ from, to }: { from: number; to: number }) {
  const c = changeText(from, to);
  if (!c.text) return null;
  return <span className={`chg ${c.dir} fig`}>{c.text}</span>;
}
