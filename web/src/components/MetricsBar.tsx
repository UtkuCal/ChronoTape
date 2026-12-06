import type { DatasetMeta, PerformanceMetrics, Trade } from '../types/engine';

export interface MetricsBarProps {
  metrics: PerformanceMetrics | null;
  initialCapital: number;
  trades: Trade[];
  meta: DatasetMeta | null;
}

function formatMoney(val: number): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function MetricsBar({ metrics, initialCapital, trades, meta }: MetricsBarProps) {
  const winningCount = trades.reduce((acc, tr) => acc + (tr.pnl > 0 ? 1 : 0), 0);
  const losingCount = trades.reduce((acc, tr) => acc + (tr.pnl < 0 ? 1 : 0), 0);

  const netPnl = metrics ? metrics.finalEquity - initialCapital : 0;
  const isPositive = (metrics?.netReturnPct ?? 0) >= 0;

  const sharpeClass = !metrics
    ? 'text-[#555d70]'
    : metrics.sharpeRatio >= 1.5
      ? 'text-emerald-400'
      : metrics.sharpeRatio >= 0.5
        ? 'text-amber-400'
        : 'text-rose-400';

  const pfDisplay = !metrics
    ? '—'
    : metrics.totalTrades === 0
      ? '0.00'
      : metrics.profitFactor >= 999.9
        ? '∞ (999+)'
        : metrics.profitFactor.toFixed(2);

  return (
    <section
      aria-label="Performance KPIs"
      className="grid shrink-0 grid-cols-2 divide-x divide-y divide-[#1e222b] border-b border-[#1e222b] bg-[#101217] sm:grid-cols-4 lg:grid-cols-7 lg:divide-y-0"
    >
      <KpiCell
        label="FINAL EQUITY"
        value={metrics ? formatMoney(metrics.finalEquity) : '—'}
        sub={
          metrics
            ? `${netPnl >= 0 ? '+' : '-'}${formatMoney(Math.abs(netPnl))} vs ${formatMoney(initialCapital)}`
            : 'Awaiting run'
        }
        valueClass={metrics ? (isPositive ? 'text-[#e5e7eb]' : 'text-rose-300') : 'text-[#555d70]'}
      />

      <KpiCell
        label="NET RETURN"
        value={
          metrics
            ? `${metrics.netReturnPct >= 0 ? '+' : ''}${metrics.netReturnPct.toFixed(2)}%`
            : '—'
        }
        sub={metrics ? (isPositive ? 'Outperforming cash' : 'Below initial capital') : '—'}
        valueClass={
          !metrics
            ? 'text-[#555d70]'
            : isPositive
              ? 'text-emerald-400'
              : 'text-rose-400'
        }
      />

      <KpiCell
        label="MAX DRAWDOWN"
        value={metrics ? `-${metrics.maxDrawdownPct.toFixed(2)}%` : '—'}
        sub="Peak-to-trough equity"
        valueClass={
          !metrics
            ? 'text-[#555d70]'
            : metrics.maxDrawdownPct > 20
              ? 'text-rose-400'
              : metrics.maxDrawdownPct > 10
                ? 'text-amber-400'
                : 'text-[#e5e7eb]'
        }
      />

      <KpiCell
        label="SHARPE RATIO"
        value={metrics ? metrics.sharpeRatio.toFixed(2) : '—'}
        sub="Annualized (Welford)"
        valueClass={sharpeClass}
      />

      <KpiCell
        label="WIN RATE"
        value={metrics ? `${metrics.winRatePct.toFixed(1)}%` : '—'}
        sub={
          metrics
            ? `${metrics.totalTrades} trades (${winningCount}W / ${losingCount}L)`
            : '0 trades'
        }
        valueClass={
          !metrics
            ? 'text-[#555d70]'
            : metrics.winRatePct >= 50
              ? 'text-emerald-400'
              : 'text-[#e5e7eb]'
        }
      />

      <KpiCell
        label="PROFIT FACTOR"
        value={pfDisplay}
        sub="Gross profit / loss"
        valueClass={
          !metrics
            ? 'text-[#555d70]'
            : metrics.profitFactor >= 1.5
              ? 'text-emerald-400'
              : metrics.profitFactor >= 1.0
                ? 'text-amber-400'
                : 'text-rose-400'
        }
      />

      <KpiCell
        label="ENGINE LATENCY"
        value={metrics ? `${metrics.computeTimeMs.toFixed(3)} ms` : '—'}
        sub={
          meta
            ? `Parse ${meta.parseTimeMs.toFixed(2)} ms · ${meta.barCount.toLocaleString('en-US')} bars`
            : 'C++20 WASM'
        }
        valueClass={metrics ? 'text-amber-400' : 'text-[#555d70]'}
      />
    </section>
  );
}

interface KpiCellProps {
  label: string;
  value: string;
  sub: string;
  valueClass: string;
}

function KpiCell({ label, value, sub, valueClass }: KpiCellProps) {
  return (
    <div className="flex flex-col justify-between px-3 py-2">
      <span className="font-mono text-[10px] tracking-[0.1em] text-[#8b93a6]">{label}</span>
      <span className={`mt-0.5 font-mono text-base font-semibold leading-tight ${valueClass}`}>
        {value}
      </span>
      <span className="mt-0.5 truncate font-mono text-[10px] text-[#555d70]">{sub}</span>
    </div>
  );
}
