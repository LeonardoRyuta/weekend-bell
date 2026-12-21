/** One tiny bar per range: the market's odds over the gap buckets, centre bucket marked. */
export function OddsSpark({ odds, winning, width = 132, height = 36 }: { odds: number[]; winning?: number; width?: number; height?: number }) {
  const max = Math.max(...odds, 0.01);
  const n = odds.length;
  const w = width / n;
  // Odd counts have a centre (flat) range; even counts (a 0 bps edge) split at the middle.
  const side = (i: number) => (n % 2 ? (i < (n - 1) / 2 ? 'down' : i > (n - 1) / 2 ? 'up' : 'flat') : i < n / 2 ? 'down' : 'up');
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <line x1={w * (n / 2)} x2={w * (n / 2)} y1={0} y2={height} className="spark-mid" />
      {odds.map((p, i) => {
        const h = Math.max(1.5, (p / max) * (height - 4));
        const cls = winning === i ? 'spark-win' : `spark-${side(i)}`;
        return <rect key={i} x={i * w + 1.5} y={height - h} width={w - 3} height={h} rx={1} className={cls} />;
      })}
    </svg>
  );
}
