import { inr } from '@/lib/money';

type Point = { label: string; revenue: number; profit: number };

// Server-rendered SVG: bars = money received, line = net profit. No chart library, nothing to load.
export function SalesChart({ points, title }: { points: Point[]; title: string }) {
  const W = 900, H = 300, L = 70, R = 16, T = 20, B = 40;
  const max = Math.max(1, ...points.map((p) => Math.max(p.revenue, p.profit)));
  const min = Math.min(0, ...points.map((p) => p.profit));
  const y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min || 1));
  const step = (W - L - R) / Math.max(points.length, 1);
  const bw = Math.max(2, Math.min(40, step * 0.6));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => min + (max - min) * f);
  const labelEvery = Math.ceil(points.length / 12);
  return (
    <figure style={{ margin: 0 }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#e0e5db" />
            <text x={L - 8} y={y(t) + 4} fontSize="11" textAnchor="end" fill="#6d7569">{inr(Math.round(t / 100) * 100).replace('.00', '')}</text>
          </g>
        ))}
        {points.map((p, i) => (
          <g key={p.label}>
            <rect x={L + i * step + (step - bw) / 2} y={y(Math.max(p.revenue, 0))} width={bw} height={Math.max(0, y(0) - y(p.revenue))} rx="3" fill="#c9d6bf">
              <title>{`${p.label}: received ${inr(p.revenue)}, net profit ${inr(p.profit)}`}</title>
            </rect>
            {i % labelEvery === 0 && <text x={L + i * step + step / 2} y={H - 14} fontSize="11" textAnchor="middle" fill="#6d7569">{p.label}</text>}
          </g>
        ))}
        <polyline fill="none" stroke="#4f6646" strokeWidth="2.5" points={points.map((p, i) => `${L + i * step + step / 2},${y(p.profit)}`).join(' ')} />
        {points.map((p, i) => <circle key={p.label} cx={L + i * step + step / 2} cy={y(p.profit)} r="3" fill="#4f6646" />)}
      </svg>
      <figcaption className="small muted" style={{ display: 'flex', gap: 18, marginTop: 6 }}>
        <span><span style={{ display: 'inline-block', width: 12, height: 12, background: '#c9d6bf', borderRadius: 2, verticalAlign: -1 }} /> Money received</span>
        <span><span style={{ display: 'inline-block', width: 14, height: 3, background: '#4f6646', verticalAlign: 3 }} /> Net profit</span>
      </figcaption>
    </figure>
  );
}
