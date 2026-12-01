import { useId } from 'react';

export interface TrendChartProps {
  title: string;
  /** One value per day, oldest first. */
  values: number[];
  labels: string[];
  /** Stroke colour of the line and area. */
  color?: string;
  wide?: boolean;
}

const W = 600;
const H = 160;
const PAD = 6;

function fmt(n: number): string {
  return n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : n.toLocaleString('en-US');
}

function shortDate(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Last 7 days compared with the 7 days before, as a percentage change. */
function weekDelta(values: number[]): number | null {
  if (values.length < 14) return null;
  const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
  const last = sum(values.slice(-7));
  const prev = sum(values.slice(-14, -7));
  if (prev === 0) return last === 0 ? 0 : null;
  return Math.round(((last - prev) / prev) * 100);
}

/** Dependency-free SVG area chart with a period total and week-over-week change. */
export function TrendChart({ title, values, labels, color = '#896cfe', wide = false }: TrendChartProps) {
  const gradientId = useId();
  const max = Math.max(1, ...values);
  const total = values.reduce((s, v) => s + v, 0);
  const step = values.length > 1 ? (W - PAD * 2) / (values.length - 1) : 0;
  const coords = values.map((v, i) => [PAD + i * step, H - PAD - (v / max) * (H - PAD * 2)] as const);
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = coords.length
    ? `M${coords[0]![0].toFixed(1)},${H} L${line.replace(/ /g, ' L')} L${coords[coords.length - 1]![0].toFixed(1)},${H} Z`
    : '';
  const lastPoint = coords[coords.length - 1];
  const delta = weekDelta(values);
  const deltaClass = delta === null || delta === 0 ? 'flat' : delta > 0 ? 'up' : 'down';

  return (
    <figure className={`chart${wide ? ' wide' : ''}`}>
      <div className="chart-head">
        <div>
          <figcaption>{title}</figcaption>
          <div className="chart-total">{fmt(total)}</div>
        </div>
        {delta !== null ? (
          <span className={`chart-delta ${deltaClass}`} title="Last 7 days vs previous 7 days">
            {delta > 0 ? '▲' : delta < 0 ? '▼' : '•'} {Math.abs(delta)}% wk
          </span>
        ) : null}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${title}: ${labels[0] ?? ''} to ${labels[labels.length - 1] ?? ''}, peak ${max}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} strokeDasharray="4 6" vectorEffect="non-scaling-stroke" />
        ))}
        {area ? <path d={area} fill={`url(#${gradientId})`} /> : null}
        <polyline
          fill="none"
          stroke={color}
          strokeWidth="2.2"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          points={line}
        />
        {lastPoint ? <circle cx={lastPoint[0]} cy={lastPoint[1]} r="4" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      <div className="chart-axis">
        <span>{shortDate(labels[0])}</span>
        <span>Peak {fmt(max)}</span>
        <span>{shortDate(labels[labels.length - 1])}</span>
      </div>
    </figure>
  );
}
