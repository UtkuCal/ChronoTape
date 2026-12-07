import { useState } from 'react';

import type { DatasetMeta, EngineMode, PerformanceMetrics, Trade } from '../types/engine';

export interface MetricsBarProps {
  metrics: PerformanceMetrics | null;
  initialCapital: number;
  trades: Trade[];
  meta: DatasetMeta | null;
  engineMode: EngineMode;
  isReplayActive?: boolean;
}

function formatMoney(val: number): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPct(val: number): string {
  const absFormatted = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${val >= 0 ? '+' : '-'}${absFormatted}%`;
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
  isReplayActive = false,
}: MetricsBarProps) {
  const [openTooltipId, setOpenTooltipId] = useState<string | null>(null);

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
      className="relative z-20 grid shrink-0 grid-cols-2 divide-x divide-y divide-[#1e222b] border-b border-[#1e222b] bg-[#101217] sm:grid-cols-4 lg:grid-cols-7 lg:divide-y-0"
    >
      <KpiCell
        id="equity"
        label={isReplayActive ? 'REPLAY EQUITY' : 'FINAL EQUITY'}
        tooltip="Ending portfolio value after all closed trades, commissions, and slippage."
        value={metrics ? formatMoney(metrics.finalEquity) : '—'}
        sub={
          metrics
            ? `${netPnl >= 0 ? '+' : '-'}${formatMoney(Math.abs(netPnl))} vs ${formatMoney(initialCapital)}`
            : 'Awaiting run'
        }
        valueClass={metrics ? (isPositive ? 'text-[#e5e7eb]' : 'text-rose-300') : 'text-[#737c91]'}
        openId={openTooltipId}
        onToggle={setOpenTooltipId}
      />

      <KpiCell
        id="return"
        label="NET RETURN"
        tooltip="Total percentage gain or loss compared to initial capital."
        value={metrics ? formatPct(metrics.netReturnPct) : '—'}
        sub={
          isReplayActive
            ? 'Live Replay mark-to-market'
            : metrics
              ? isPositive
                ? 'Outperforming cash'
                : 'Below initial capital'
              : '—'
        }
        valueClass={
          !metrics
            ? 'text-[#737c91]'
            : isPositive
              ? 'text-emerald-400'
              : 'text-rose-400'
        }
        openId={openTooltipId}
        onToggle={setOpenTooltipId}
      />

      <KpiCell
        id="drawdown"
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
        openId={openTooltipId}
        onToggle={setOpenTooltipId}
      />

      <KpiCell
        id="sharpe"
        label="SHARPE RATIO"
        tooltip="Risk-adjusted return (annualized via Welford online variance). Above 1.0 is solid; above 2.0 is strong."
        value={metrics ? metrics.sharpeRatio.toFixed(2) : '—'}
        sub="Annualized (Welford)"
        valueClass={sharpeClass}
        openId={openTooltipId}
        onToggle={setOpenTooltipId}
      />

      <KpiCell
        id="winrate"
        label="WIN RATE"
        tooltip="Percentage of executed trades that closed with a positive net profit."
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
        openId={openTooltipId}
        onToggle={setOpenTooltipId}
      />

      <KpiCell
        id="pf"
        label="PROFIT FACTOR"
        tooltip="Gross winning profit divided by gross losing amount. Above 1.5 means winners out-earned losers by 1.5x or more."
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
        alignRight
        openId={openTooltipId}
        onToggle={setOpenTooltipId}
      />

      <KpiCell
        id="latency"
        label={engineMode === 'wasm' ? 'WASM LATENCY' : 'PURE JS LATENCY'}
        tooltip={
          engineMode === 'wasm'
            ? 'Wall-clock compute time inside C++20 WebAssembly. Sub-0.1ms runs fall below browser timer granularity — try 100K BENCH to compare against Pure JS.'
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
        alignRight
        openId={openTooltipId}
        onToggle={setOpenTooltipId}
      />
    </section>
  );
}

interface KpiCellProps {
  id: string;
  label: string;
  tooltip: string;
  value: string;
  sub: string;
  valueClass: string;
  highlightClass?: string;
  alignRight?: boolean;
  openId: string | null;
  onToggle: (id: string | null) => void;
}

function KpiCell({
  id,
  label,
  tooltip,
  value,
  sub,
  valueClass,
  highlightClass = '',
  alignRight = false,
  openId,
  onToggle,
}: KpiCellProps) {
  const isOpen = openId === id;

  return (
    <div
      className={`group relative flex flex-col justify-between px-3 py-2 ${highlightClass}`}
      onMouseLeave={() => {
        if (isOpen) onToggle(null);
      }}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="font-mono text-[10px] tracking-[0.1em] text-[#9aa3b5]">{label}</span>
        <button
          type="button"
          aria-label={`Explain ${label}`}
          aria-expanded={isOpen}
          onClick={() => onToggle(isOpen ? null : id)}
          className={`inline-flex h-3.5 w-3.5 items-center justify-center border font-mono text-[9px] leading-none transition-colors ${
            isOpen
              ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
              : 'border-[#242936] bg-[#090a0d] text-[#737c91] hover:border-amber-500/50 hover:text-amber-300'
          }`}
        >
          ?
        </button>
      </div>
      <span className={`mt-0.5 font-mono text-base font-semibold leading-tight ${valueClass}`}>
        {value}
      </span>
      <span className="mt-0.5 truncate font-mono text-[10px] text-[#737c91]">{sub}</span>

      {/* Instant Terminal Popover on Hover, Click, or Keyboard Focus */}
      <div
        role="tooltip"
        className={`pointer-events-none absolute top-full z-40 mt-1 w-60 border border-[#2c3240] bg-[#151820] px-2.5 py-2 font-sans text-[11px] leading-snug text-[#d1d5db] shadow-xl transition-opacity duration-75 ${
          alignRight ? 'right-1' : 'left-1'
        } ${
          isOpen
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
        }`}
      >
        <div className="mb-0.5 font-mono text-[9px] font-semibold tracking-wider text-amber-400">
          {label}
        </div>
        {tooltip}
      </div>
    </div>
  );
}
