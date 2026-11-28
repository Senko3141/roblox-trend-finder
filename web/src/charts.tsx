import { useEffect, useMemo, useRef, useState } from 'react';
import { compact, full } from './format';

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function niceMax(v: number): number {
  if (v <= 0) return 10;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  // Steps whose quarters are round numbers, since the axis has four intervals.
  const step = [1, 2, 4, 6, 8, 10].find((s) => f <= s) ?? 10;
  return step * exp;
}

export interface Point {
  t: number; // ms
  v: number | null;
}

/** Single-series area chart with a hover crosshair, keyboard stepping and a table view. */
export function AreaChart({ points, height = 220, label, granularity }: { points: Point[]; height?: number; label: string; granularity: 'hour' | 'day' }) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 46, r: 12, t: 10, b: 26 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;

  const { max, path, area, xs } = useMemo(() => {
    const vals = points.map((p) => p.v).filter((v): v is number => v !== null);
    const max = niceMax(Math.max(1, ...vals) * 1.05);
    const xs = points.map((_, i) => pad.l + (points.length <= 1 ? iw / 2 : (i / (points.length - 1)) * iw));
    const y = (v: number) => pad.t + ih - (v / max) * ih;
    let path = '';
    let area = '';
    let run: [number, number][] = [];
    const flush = () => {
      if (!run.length) return;
      path += 'M' + run.map(([x, yy]) => `${x.toFixed(1)},${yy.toFixed(1)}`).join('L');
      area += `M${run[0][0].toFixed(1)},${pad.t + ih}L` + run.map(([x, yy]) => `${x.toFixed(1)},${yy.toFixed(1)}`).join('L') + `L${run[run.length - 1][0].toFixed(1)},${pad.t + ih}Z`;
      run = [];
    };
    points.forEach((p, i) => {
      if (p.v === null) flush();
      else run.push([xs[i], y(p.v)]);
    });
    flush();
    return { max, path, area, xs };
  }, [points, iw, ih, pad.l, pad.t]);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const fmtT = (t: number) =>
    granularity === 'hour'
      ? new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric' })
      : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  // x labels: day boundaries for hourly data, roughly weekly for daily data
  const xLabels: { x: number; text: string }[] = [];
  points.forEach((p, i) => {
    const d = new Date(p.t);
    if (granularity === 'hour' ? d.getHours() === 0 : i % 7 === (points.length - 1) % 7) {
      xLabels.push({ x: xs[i], text: granularity === 'hour' ? d.toLocaleDateString('en-US', { weekday: 'short' }) : fmtT(p.t) });
    }
  });

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * width;
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
    setHover(best);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? points.length) - 1));
    else if (e.key === 'ArrowRight') setHover((h) => Math.min(points.length - 1, (h ?? -1) + 1));
    else if (e.key === 'Escape') setHover(null);
    else return;
    e.preventDefault();
  };

  const hp = hover !== null ? points[hover] : null;
  return (
    <div className="chart" ref={wrapRef}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        height={height}
        role="img"
        aria-label={label}
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="chart-grid" x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} />
            <text className="chart-axis num" x={pad.l - 8} y={y(t) + 4} textAnchor="end">
              {compact(t)}
            </text>
          </g>
        ))}
        {xLabels.map((l, i) => (
          <text key={i} className="chart-axis" x={l.x} y={height - 6} textAnchor="middle">
            {l.text}
          </text>
        ))}
        <path className="chart-area" d={area} />
        <path className="chart-line" d={path} />
        {hp && hp.v !== null && (
          <>
            <line className="chart-cross" x1={xs[hover!]} x2={xs[hover!]} y1={pad.t} y2={pad.t + ih} />
            <circle className="chart-dot" cx={xs[hover!]} cy={y(hp.v)} r={5} />
          </>
        )}
        <rect
          x={pad.l}
          y={pad.t}
          width={Math.max(0, iw)}
          height={ih}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {hp && (
        <div className="tooltip" style={{ left: `${(xs[hover!] / width) * 100}%`, top: hp.v !== null ? y(hp.v) : pad.t + ih / 2 }}>
          <b className="num">{hp.v === null ? 'No data' : `${full(hp.v)} players`}</b> <span>{fmtT(hp.t)}</span>
        </div>
      )}
      <details className="data-table">
        <summary>Show as table</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{granularity === 'hour' ? 'Hour' : 'Day'}</th>
                <th className="r">Average players</th>
              </tr>
            </thead>
            <tbody>
              {points
                .filter((p) => p.v !== null)
                .slice(granularity === 'hour' ? -48 : 0)
                .reverse()
                .map((p) => (
                  <tr key={p.t}>
                    <td>{fmtT(p.t)}</td>
                    <td className="r num">{full(p.v)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** 72-hour trend for table rows. Gaps (unpolled hours) break the line. */
export function Sparkline({ values, width = 92, height = 26 }: { values: (number | null)[]; width?: number; height?: number }) {
  const present = values.filter((v): v is number => v !== null);
  if (present.length < 2) return <span className="faint">–</span>;
  const max = Math.max(...present);
  const min = Math.min(...present);
  const span = max - min || 1;
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    const x = (i / (values.length - 1)) * (width - 2) + 1;
    const y = height - 2 - ((v - min) / span) * (height - 4);
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  });
  const first = present[0];
  const last = present[present.length - 1];
  return (
    <svg className="spark" width={width} height={height} role="img" aria-label={`Last 3 days: ${compact(first)} to ${compact(last)} players`}>
      <title>{`Last 3 days: ${full(first)} → ${full(last)} players`}</title>
      <path d={d} />
    </svg>
  );
}
