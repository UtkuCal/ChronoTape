import { useMemo, useState } from 'react';

import { exitReasonLabel, type ExitReason, type Trade } from '../types/engine';

export interface TradeTableProps {
  trades: Trade[];
  timestamps: Float64Array | null;
  selectedIndex: number | null;
  onSelectTrade: (tradeIndex: number, trade: Trade) => void;
  onResetSelection?: () => void;
}

type TradeFilter = 'all' | 'win' | 'loss';

function formatUsd(val: number): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatShortUtc(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

function exitReasonShort(reason: ExitReason): string {
  switch (reason) {
    case 0:
      return 'SIG';
    case 1:
      return 'SL';
    case 2:
      return 'TP';
    case 3:
      return 'EOD';
  }
}

function exitReasonStyle(reason: ExitReason): string {
  switch (reason) {
    case 0:
      return 'border-[#2c3240] text-[#8b93a6]';
    case 1:
      return 'border-rose-500/40 bg-rose-500/10 text-rose-300';
    case 2:
      return 'border-amber-500/40 bg-amber-500/10 text-amber-300';
    case 3:
      return 'border-slate-500/40 bg-slate-500/10 text-slate-300';
  }
}

export function TradeTable({
  trades,
  timestamps,
  selectedIndex,
  onSelectTrade,
  onResetSelection,
}: TradeTableProps) {
  const [filter, setFilter] = useState<TradeFilter>('all');

  const indexedTrades = useMemo(() => {
    const list = trades.map((trade, index) => ({ trade, index }));
    if (filter === 'win') {
      return list.filter((item) => item.trade.pnl > 0);
    }
    if (filter === 'loss') {
      return list.filter((item) => item.trade.pnl <= 0);
    }
    return list;
  }, [trades, filter]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#101217]">
      {/* Ledger Header Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#1e222b] px-3 py-1.5 font-mono text-[10px] tracking-wider">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[#e5e7eb]">TRADE LEDGER</span>
          <span className="text-[#737c91]">
            {indexedTrades.length}/{trades.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {(['all', 'win', 'loss'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setFilter(mode)}
              className={`border px-1.5 py-0.5 uppercase transition-colors ${
                filter === mode
                  ? 'border-amber-500/50 bg-amber-500/12 text-amber-300'
                  : 'border-[#1e222b] bg-[#090a0d] text-[#555d70] hover:text-[#8b93a6]'
              }`}
            >
              {mode}
            </button>
          ))}
          {selectedIndex !== null && onResetSelection && (
            <button
              type="button"
              onClick={onResetSelection}
              className="ml-1 border border-[#1e222b] bg-[#090a0d] px-1.5 py-0.5 text-[#8b93a6] transition-colors hover:border-[#2c3240] hover:text-[#e5e7eb]"
              title="Reset chart focus"
            >
              CLR
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Table */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left font-mono text-[11px]">
          <thead className="sticky top-0 z-10 border-b border-[#1e222b] bg-[#151820] text-[10px] uppercase tracking-wider text-[#8b93a6]">
            <tr>
              <th className="px-2 py-1.5 font-medium">#</th>
              <th className="px-2 py-1.5 font-medium">Entry</th>
              <th className="px-2 py-1.5 font-medium">Exit</th>
              <th className="px-2 py-1.5 text-right font-medium">Bars</th>
              <th className="px-2 py-1.5 text-right font-medium">PnL</th>
              <th className="px-2 py-1.5 text-right font-medium">Ret</th>
              <th className="px-2 py-1.5 text-right font-medium">Type</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1a1e27]">
            {indexedTrades.map(({ trade, index }) => {
              const isSelected = selectedIndex === index;
              const entryTs = timestamps?.[trade.entryIndex];
              const exitTs = timestamps?.[trade.exitIndex];
              const barsHeld = Math.max(0, trade.exitIndex - trade.entryIndex);

              return (
                <tr
                  key={`${trade.entryIndex}-${trade.exitIndex}-${index}`}
                  onClick={() => onSelectTrade(index, trade)}
                  className={`cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-amber-500/15 text-[#e5e7eb]'
                      : 'hover:bg-[#151820]'
                  }`}
                >
                  <td className="px-2 py-1 text-[#737c91]">{index + 1}</td>
                  <td className="whitespace-nowrap px-2 py-1">
                    <div className="text-[#e5e7eb]">{formatUsd(trade.entryPrice)}</div>
                    <div className="text-[10px] text-[#737c91]">
                      {entryTs !== undefined ? formatShortUtc(entryTs) : `#${trade.entryIndex}`}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-2 py-1">
                    <div className="text-[#e5e7eb]">{formatUsd(trade.exitPrice)}</div>
                    <div className="text-[10px] text-[#737c91]">
                      {exitTs !== undefined ? formatShortUtc(exitTs) : `#${trade.exitIndex}`}
                    </div>
                  </td>
                  <td className="px-2 py-1 text-right text-[#9aa3b5]">{barsHeld}</td>
                  <td
                    className={`whitespace-nowrap px-2 py-1 text-right ${
                      trade.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {trade.pnl >= 0 ? '+' : '-'}
                    {formatUsd(Math.abs(trade.pnl))}
                  </td>
                  <td
                    className={`whitespace-nowrap px-2 py-1 text-right ${
                      trade.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {trade.returnPct >= 0 ? '+' : ''}
                    {trade.returnPct.toFixed(2)}%
                  </td>
                  <td className="whitespace-nowrap px-2 py-1 text-right">
                    <span
                      title={exitReasonLabel(trade.exitReason)}
                      className={`inline-block border px-1.5 py-0.5 text-[9px] uppercase tracking-wider ${exitReasonStyle(trade.exitReason)}`}
                    >
                      <span className="hidden 2xl:inline">{exitReasonLabel(trade.exitReason)}</span>
                      <span className="2xl:hidden">{exitReasonShort(trade.exitReason)}</span>
                    </span>
                  </td>
                </tr>
              );
            })}
            {indexedTrades.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-[#737c91]">
                  {trades.length === 0
                    ? 'No trades executed for the current configuration.'
                    : 'No trades match the active filter.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
