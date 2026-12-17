/** 11 tiny bars: the market's odds over the gap buckets, centre bucket marked. */
export function OddsSpark({ odds, winning, width = 132, height = 36 }: { odds: number[]; winning?: number; width?: number; height?: number }) {
  const max = Math.max(...odds, 0.01);
  const w = width / odds.length;
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <line x1={w * 5.5} x2={w * 5.5} y1={0} y2={height} className="spark-mid" />
      {odds.map((p, i) => {
        const h = Math.max(1.5, (p / max) * (height - 4));
        const cls = winning === i ? 'spark-win' : i < 5 ? 'spark-down' : i > 5 ? 'spark-up' : 'spark-flat';
        return <rect key={i} x={i * w + 1.5} y={height - h} width={w - 3} height={h} rx={1} className={cls} />;
      })}
    </svg>
  );
}
