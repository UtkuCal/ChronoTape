import type { DatasetMeta, EngineMode, PerformanceMetrics, Trade } from '../types/engine';

export interface MetricsBarProps {
  metrics: PerformanceMetrics | null;
  initialCapital: number;
  trades: Trade[];
  meta: DatasetMeta | null;
  engineMode: EngineMode;
}

function formatMoney(val: number): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatLatency(ms: number): string {
  if (ms < 0.05) return '< 0.1 ms';
  if (ms >= 100) return `${ms.toFixed(1)} ms`;
  return `${ms.toFixed(2)} ms`;
}

export function MetricsBar({
  metrics,
  initialCapital,
  trades,
  meta,
  engineMode,
}: MetricsBarProps) {
  const winningCount = trades.reduce((acc, tr) => acc + (tr.pnl > 0 ? 1 : 0), 0);
  const losingCount = trades.reduce((acc, tr) => acc + (tr.pnl < 0 ? 1 : 0), 0);

  const netPnl = metrics ? metrics.finalEquity - initialCapital : 0;
  const isPositive = (metrics?.netReturnPct ?? 0) >= 0;

  const sharpeClass = !metrics
    ? 'text-[#737c91]'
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

  const tradeWord = metrics?.totalTrades === 1 ? 'trade' : 'trades';

  return (
    <section
      aria-label="Performance KPIs"
      className="grid shrink-0 grid-cols-2 divide-x divide-y divide-[#1e222b] border-b border-[#1e222b] bg-[#101217] sm:grid-cols-4 lg:grid-cols-7 lg:divide-y-0"
    >
      <KpiCell
        label="FINAL EQUITY"
        tooltip="Ending portfolio value after all closed trades, commissions, and slippage."
        value={metrics ? formatMoney(metrics.finalEquity) : '—'}
        sub={
          metrics
            ? `${netPnl >= 0 ? '+' : '-'}${formatMoney(Math.abs(netPnl))} vs ${formatMoney(initialCapital)}`
            : 'Awaiting run'
        }
        valueClass={metrics ? (isPositive ? 'text-[#e5e7eb]' : 'text-rose-300') : 'text-[#737c91]'}
      />

      <KpiCell
        label="NET RETURN"
        tooltip="Total percentage gain or loss compared to initial capital."
        value={
          metrics
            ? `${metrics.netReturnPct >= 0 ? '+' : ''}${metrics.netReturnPct.toFixed(2)}%`
            : '—'
        }
        sub={metrics ? (isPositive ? 'Outperforming cash' : 'Below initial capital') : '—'}
        valueClass={
          !metrics
            ? 'text-[#737c91]'
            : isPositive
              ? 'text-emerald-400'
              : 'text-rose-400'
        }
      />

      <KpiCell
        label="MAX DRAWDOWN"
        tooltip="Largest peak-to-trough percentage drop in portfolio equity. Smaller magnitude means lower downside risk."
        value={metrics ? `-${metrics.maxDrawdownPct.toFixed(2)}%` : '—'}
        sub="Peak-to-trough equity"
        valueClass={
          !metrics
            ? 'text-[#737c91]'
            : metrics.maxDrawdownPct > 20
              ? 'text-rose-400'
              : metrics.maxDrawdownPct > 10
                ? 'text-amber-400'
                : 'text-[#e5e7eb]'
        }
      />

      <KpiCell
        label="SHARPE RATIO"
        tooltip="Risk-adjusted return (annualized via Welford online variance). Above 1.0 is generally solid; above 2.0 is strong."
        value={metrics ? metrics.sharpeRatio.toFixed(2) : '—'}
        sub="Annualized (Welford)"
        valueClass={sharpeClass}
      />

      <KpiCell
        label="WIN RATE"
        tooltip="Percentage of executed trades that ended with a positive net PnL."
        value={metrics ? `${metrics.winRatePct.toFixed(1)}%` : '—'}
        sub={
          metrics
            ? `${metrics.totalTrades} ${tradeWord} (${winningCount}W / ${losingCount}L)`
            : '0 trades'
        }
        valueClass={
          !metrics
            ? 'text-[#737c91]'
            : metrics.winRatePct >= 50
              ? 'text-emerald-400'
              : 'text-[#e5e7eb]'
        }
      />

      <KpiCell
        label="PROFIT FACTOR"
        tooltip="Gross winning PnL divided by gross losing PnL. Above 1.5 means winners out-earned losers by 1.5x or more."
        value={pfDisplay}
        sub="Gross profit / loss"
        valueClass={
          !metrics
            ? 'text-[#737c91]'
            : metrics.profitFactor >= 1.5
              ? 'text-emerald-400'
              : metrics.profitFactor >= 1.0
                ? 'text-amber-400'
                : 'text-rose-400'
        }
      />

      <KpiCell
        label={engineMode === 'wasm' ? 'WASM LATENCY' : 'PURE JS LATENCY'}
        tooltip={
          engineMode === 'wasm'
            ? 'Wall-clock compute time inside C++20 WebAssembly (sub-0.1ms runs fall below browser performance.now() granularity; try 100K BENCH to compare against Pure JS).'
            : 'Wall-clock compute time inside the Pure JavaScript reference engine (identical math, <= 1e-6 parity).'
        }
        value={metrics ? formatLatency(metrics.computeTimeMs) : '—'}
        sub={
          meta
            ? `Parse ${meta.parseTimeMs.toFixed(1)} ms · ${meta.barCount.toLocaleString('en-US')} bars`
            : engineMode === 'wasm'
              ? 'C++20 WASM'
              : 'Pure JS'
        }
        valueClass={
          !metrics
            ? 'text-[#737c91]'
            : engineMode === 'wasm'
              ? 'text-amber-400'
              : 'text-sky-400'
        }
        highlightClass={
          engineMode === 'wasm'
            ? 'bg-[#12141b] shadow-[inset_0_2px_0_0_rgba(245,158,11,0.65)]'
            : 'bg-[#10151d] shadow-[inset_0_2px_0_0_rgba(56,189,248,0.65)]'
        }
      />
    </section>
  );
}

interface KpiCellProps {
  label: string;
  tooltip: string;
  value: string;
  sub: string;
  valueClass: string;
  highlightClass?: string;
}

function KpiCell({ label, tooltip, value, sub, valueClass, highlightClass = '' }: KpiCellProps) {
  return (
    <div className={`flex flex-col justify-between px-3 py-2 ${highlightClass}`} title={tooltip}>
      <div className="flex items-center justify-between gap-1">
        <span className="font-mono text-[10px] tracking-[0.1em] text-[#9aa3b5]">{label}</span>
        <span
          aria-hidden="true"
          className="cursor-help font-mono text-[9px] text-[#636c80] transition-colors hover:text-amber-400"
        >
          ?
        </span>
      </div>
      <span className={`mt-0.5 font-mono text-base font-semibold leading-tight ${valueClass}`}>
        {value}
      </span>
      <span className="mt-0.5 truncate font-mono text-[10px] text-[#737c91]">{sub}</span>
    </div>
  );
}
