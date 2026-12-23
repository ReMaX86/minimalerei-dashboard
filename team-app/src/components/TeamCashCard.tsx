import { Link } from 'react-router-dom';
import { fmtEuro } from '../lib/format';

function BarChartIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 19V9" />
      <path d="M10 19V5" />
      <path d="M16 19v-7" />
      <path d="M21 19H3" />
    </svg>
  );
}

// Mini-Verlauf des Kassenstands (letzte Monatsendstände, chronologisch) —
// Fläche + Linie in der Akzentfarbe (Trend, keine Wertung), der aktuelle
// Punkt als betonter Endpunkt (siehe dataviz-Leitfaden: "an emphasized
// endpoint"). Steigt/fällt die Kasse, entscheidet die Delta-Zeile daneben
// über Grün/Rot — nicht dieser Chart.
export function Sparkline({ values, width = 108, height = 40 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const pad = 4;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (v - min) / range) * (height - pad * 2);
    return [x, y] as const;
  });
  const linePath = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${points[points.length - 1][0].toFixed(1)},${height - pad} L${points[0][0].toFixed(1)},${height - pad} Z`;
  const [lastX, lastY] = points[points.length - 1];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
      <path d={areaPath} fill="var(--to-accent)" opacity="0.12" />
      <path d={linePath} fill="none" stroke="var(--to-accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lastX} cy={lastY} r="2.6" fill="var(--to-accent)" />
    </svg>
  );
}

export function TeamCashCard({ balance, deltaThisMonth, sparkline }: { balance: number; deltaThisMonth: number; sparkline: number[] }) {
  return (
    <section className="card flex flex-col gap-4 !p-5">
      <span className="to-label">MANNSCHAFTSKASSE</span>

      <div className="flex items-end justify-between gap-3.5">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="to-data text-[34px] font-semibold leading-none text-to-text">{fmtEuro(balance)}</span>
          {deltaThisMonth !== 0 && (
            <span className={`text-[13px] font-semibold ${deltaThisMonth > 0 ? 'text-to-accent' : 'text-to-dangerText'}`}>
              {deltaThisMonth > 0 ? '+' : ''}
              {fmtEuro(deltaThisMonth)} diesen Monat
            </span>
          )}
        </div>
        <Sparkline values={sparkline} />
      </div>

      <Link to="/kasse" className="flex min-h-[48px] items-center gap-2.5 border-t border-to-border pt-3.5 text-to-text">
        <BarChartIcon className="shrink-0 text-to-accent" />
        <span className="flex-1 text-[15px] font-semibold">Kasse ansehen</span>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-to-text3" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </Link>
    </section>
  );
}
