import { useEffect, useRef, useState } from 'react';

import { PriceChart, type PriceChartHandle } from './components/PriceChart';
import { WasmEngineClient } from './engines/wasmClient';
import {
  DEFAULT_STRATEGY_CONFIG,
  exitReasonLabel,
  type BacktestResponse,
  type DatasetMeta,
  type OhlcvColumns,
  type StrategyConfig,
} from './types/engine';

function strategySummary(cfg: StrategyConfig): string {
  switch (cfg.type) {
    case 'ma_crossover':
      return `MA CROSS ${cfg.fastPeriod}/${cfg.slowPeriod}`;
    case 'rsi_reversion':
      return `RSI(${cfg.fastPeriod}) ${cfg.thresholdLow}/${cfg.thresholdHigh}`;
    case 'bollinger_breakout':
      return `BB(${cfg.fastPeriod}, ${cfg.bbStdDev.toFixed(1)}σ)`;
  }
}

function formatShortUtc(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

export default function App() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [engineVersion, setEngineVersion] = useState<string>('');
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [ohlcv, setOhlcv] = useState<OhlcvColumns | null>(null);
  const [strategyConfig] = useState<StrategyConfig>(DEFAULT_STRATEGY_CONFIG);
  const [result, setResult] = useState<BacktestResponse | null>(null);
  const [selectedTradeIdx, setSelectedTradeIdx] = useState<number | null>(null);

  const chartRef = useRef<PriceChartHandle | null>(null);

  useEffect(() => {
    let cancelled = false;
    const client = new WasmEngineClient();

    async function bootstrap() {
      try {
        const { version } = await client.init();
        if (cancelled) return;
        setEngineVersion(version);

        const resp = await fetch('./samples/btc_usdt_1h.csv');
        if (!resp.ok) {
          throw new Error(`Failed to fetch sample dataset (${resp.status})`);
        }
        const csvText = await resp.text();
        const loaded = await client.loadCsv(csvText);
        if (cancelled) return;
        setMeta(loaded.meta);
        setOhlcv(loaded.ohlcv);

        const bt = await client.runBacktest(DEFAULT_STRATEGY_CONFIG);
        if (cancelled) return;
        setResult(bt);
        setStatus('ready');
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setStatus('error');
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
      client.dispose();
    };
  }, []);

  const metrics = result?.metrics;
  const trades = result?.trades ?? [];

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#090a0d] text-[#e5e7eb]">
      {/* Top Terminal Status Strip */}
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-[#1e222b] bg-[#101217] px-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-5 w-5 items-center justify-center border border-amber-500/60 bg-amber-500/15 font-mono text-[10px] font-bold text-amber-400">
              CT
            </span>
            <span className="font-mono text-xs font-semibold tracking-[0.14em] text-[#e5e7eb]">
              CHRONOTAPE
            </span>
          </div>

          <span className="h-4 w-px bg-[#1e222b]" />

          <div className="flex items-center gap-2 font-mono text-[11px] text-[#8b93a6]">
            <span className="text-[#e5e7eb]">BTC/USDT 1H</span>
            {meta && (
              <>
                <span className="text-[#555d70]">·</span>
                <span>{meta.barCount.toLocaleString('en-US')} bars</span>
                <span className="text-[#555d70]">·</span>
                <span>{(meta.memoryBytes / 1024).toFixed(1)} KB SoA</span>
              </>
            )}
          </div>

          <span className="hidden h-4 w-px bg-[#1e222b] sm:inline-block" />

          <span className="hidden border border-[#1e222b] bg-[#090a0d] px-2 py-0.5 font-mono text-[10px] tracking-wider text-amber-400 sm:inline-block">
            {strategySummary(strategyConfig)}
          </span>
        </div>

        {/* Right Engine Telemetry */}
        <div className="flex items-center gap-3 font-mono text-[11px]">
          {metrics && (
            <div className="hidden items-center gap-3 md:flex">
              <span className="text-[#8b93a6]">
                NET{' '}
                <span
                  className={
                    metrics.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  {metrics.netReturnPct >= 0 ? '+' : ''}
                  {metrics.netReturnPct.toFixed(2)}%
                </span>
              </span>
              <span className="text-[#8b93a6]">
                MDD <span className="text-rose-400">-{metrics.maxDrawdownPct.toFixed(2)}%</span>
              </span>
              <span className="text-[#8b93a6]">
                WASM{' '}
                <span className="text-amber-400">{metrics.computeTimeMs.toFixed(3)} ms</span>
              </span>
            </div>
          )}

          <span className="h-4 w-px bg-[#1e222b]" />

          <span
            className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[10px] tracking-wider ${
              status === 'ready'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : status === 'error'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            <span className="h-1.5 w-1.5 bg-current" />
            {status === 'ready'
              ? `C++ WASM v${engineVersion}`
              : status === 'error'
                ? 'ENGINE ERROR'
                : 'BOOTING WASM'}
          </span>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex min-h-0 flex-1 flex-col">
        {status === 'error' && (
          <div className="border-b border-rose-500/40 bg-rose-950/30 px-4 py-3 font-mono text-xs text-rose-200">
            [ENGINE ERROR] {error}
          </div>
        )}

        {status === 'loading' ? (
          <div className="flex flex-1 items-center justify-center font-mono text-xs tracking-wider text-[#8b93a6]">
            INITIALIZING C++20 WEBASSEMBLY WORKER &amp; LOADING OHLCV SERIES...
          </div>
        ) : (
          <>
            {/* Primary Candlestick Chart Pane */}
            <section className="min-h-0 flex-1 border-b border-[#1e222b]">
              <PriceChart
                ref={chartRef}
                ohlcv={ohlcv}
                strategyConfig={strategyConfig}
                overlays={result?.overlays ?? null}
                trades={trades}
                datasetLabel="BTC/USDT · 1H"
              />
            </section>

            {/* Bottom Executed Trades Ledger (Click row to focus trade on chart) */}
            <section className="flex h-44 shrink-0 flex-col bg-[#101217]">
              <div className="flex items-center justify-between border-b border-[#1e222b] px-3 py-1 font-mono text-[10px] tracking-wider text-[#8b93a6]">
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-[#e5e7eb]">TRADE LEDGER</span>
                  <span>{trades.length} EXECUTED</span>
                  {metrics && (
                    <>
                      <span className="text-[#555d70]">|</span>
                      <span>WIN {metrics.winRatePct.toFixed(1)}%</span>
                      <span>PF {metrics.profitFactor.toFixed(2)}</span>
                      <span>SHARPE {metrics.sharpeRatio.toFixed(2)}</span>
                    </>
                  )}
                </div>
                <span className="text-[#555d70]">CLICK ROW TO FOCUS ON CHART</span>
              </div>

              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse text-left font-mono text-[11px]">
                  <thead className="sticky top-0 z-10 border-b border-[#1e222b] bg-[#151820] text-[10px] uppercase tracking-wider text-[#8b93a6]">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">#</th>
                      <th className="px-3 py-1.5 font-medium">Entry Time</th>
                      <th className="px-3 py-1.5 font-medium">Exit Time</th>
                      <th className="px-3 py-1.5 text-right font-medium">Entry</th>
                      <th className="px-3 py-1.5 text-right font-medium">Exit</th>
                      <th className="px-3 py-1.5 text-right font-medium">PnL</th>
                      <th className="px-3 py-1.5 text-right font-medium">Return</th>
                      <th className="px-3 py-1.5 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1a1e27]">
                    {trades.map((tr, idx) => {
                      const isSelected = selectedTradeIdx === idx;
                      const entryTs = ohlcv?.timestamps[tr.entryIndex];
                      const exitTs = ohlcv?.timestamps[tr.exitIndex];
                      return (
                        <tr
                          key={`${tr.entryIndex}-${tr.exitIndex}-${idx}`}
                          onClick={() => {
                            setSelectedTradeIdx(idx);
                            chartRef.current?.focusTrade(tr.entryIndex, tr.exitIndex);
                          }}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-amber-500/12 text-[#e5e7eb]'
                              : 'hover:bg-[#151820]'
                          }`}
                        >
                          <td className="px-3 py-1 text-[#555d70]">{idx + 1}</td>
                          <td className="px-3 py-1 text-[#8b93a6]">
                            {entryTs !== undefined ? formatShortUtc(entryTs) : `#${tr.entryIndex}`}
                          </td>
                          <td className="px-3 py-1 text-[#8b93a6]">
                            {exitTs !== undefined ? formatShortUtc(exitTs) : `#${tr.exitIndex}`}
                          </td>
                          <td className="px-3 py-1 text-right">${tr.entryPrice.toFixed(2)}</td>
                          <td className="px-3 py-1 text-right">${tr.exitPrice.toFixed(2)}</td>
                          <td
                            className={`px-3 py-1 text-right ${
                              tr.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {tr.pnl >= 0 ? '+' : ''}${tr.pnl.toFixed(2)}
                          </td>
                          <td
                            className={`px-3 py-1 text-right ${
                              tr.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {tr.returnPct >= 0 ? '+' : ''}
                            {tr.returnPct.toFixed(2)}%
                          </td>
                          <td className="px-3 py-1 text-[#8b93a6]">
                            {exitReasonLabel(tr.exitReason)}
                          </td>
                        </tr>
                      );
                    })}
                    {trades.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-3 py-6 text-center text-[#555d70]">
                          No trades executed for the current strategy configuration.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
