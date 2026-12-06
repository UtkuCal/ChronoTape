import type { LogicalRange } from 'lightweight-charts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { EquityChart, type EquityChartHandle } from './components/EquityChart';
import { MetricsBar } from './components/MetricsBar';
import { PriceChart, type PriceChartHandle } from './components/PriceChart';
import { TradeTable } from './components/TradeTable';
import { WasmEngineClient } from './engines/wasmClient';
import {
  DEFAULT_STRATEGY_CONFIG,
  type BacktestResponse,
  type DatasetMeta,
  type OhlcvColumns,
  type StrategyConfig,
  type Trade,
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

export default function App() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [engineVersion, setEngineVersion] = useState<string>('');
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [ohlcv, setOhlcv] = useState<OhlcvColumns | null>(null);
  const [strategyConfig] = useState<StrategyConfig>(DEFAULT_STRATEGY_CONFIG);
  const [result, setResult] = useState<BacktestResponse | null>(null);
  const [selectedTradeIdx, setSelectedTradeIdx] = useState<number | null>(null);

  const priceChartRef = useRef<PriceChartHandle | null>(null);
  const equityChartRef = useRef<EquityChartHandle | null>(null);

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

  const handlePriceRangeChange = useCallback((range: LogicalRange | null) => {
    if (range) {
      equityChartRef.current?.setVisibleLogicalRange(range);
    }
  }, []);

  const handleEquityRangeChange = useCallback((range: LogicalRange | null) => {
    if (range) {
      priceChartRef.current?.setVisibleLogicalRange(range);
    }
  }, []);

  const handleSelectTrade = useCallback((tradeIndex: number, trade: Trade) => {
    setSelectedTradeIdx(tradeIndex);
    priceChartRef.current?.focusTrade(trade.entryIndex, trade.exitIndex);
  }, []);

  const handleResetSelection = useCallback(() => {
    setSelectedTradeIdx(null);
    priceChartRef.current?.fitContent();
    equityChartRef.current?.fitContent();
  }, []);

  const metrics = result?.metrics ?? null;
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
                <span className="hidden text-[#555d70] sm:inline">·</span>
                <span className="hidden sm:inline">
                  {(meta.memoryBytes / 1024).toFixed(1)} KB SoA
                </span>
              </>
            )}
          </div>

          <span className="hidden h-4 w-px bg-[#1e222b] sm:inline-block" />

          <span className="hidden border border-[#1e222b] bg-[#090a0d] px-2 py-0.5 font-mono text-[10px] tracking-wider text-amber-400 sm:inline-block">
            {strategySummary(strategyConfig)}
          </span>
        </div>

        {/* Right Engine Status */}
        <div className="flex items-center gap-2 font-mono text-[11px]">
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

      {/* KPI Telemetry Ribbon */}
      {status === 'ready' && (
        <MetricsBar
          metrics={metrics}
          initialCapital={strategyConfig.initialCapital}
          trades={trades}
          meta={meta}
        />
      )}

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
            <section className="min-h-0 flex-[3] border-b border-[#1e222b]">
              <PriceChart
                ref={priceChartRef}
                ohlcv={ohlcv}
                strategyConfig={strategyConfig}
                overlays={result?.overlays ?? null}
                trades={trades}
                datasetLabel="BTC/USDT · 1H"
                onVisibleLogicalRangeChange={handlePriceRangeChange}
              />
            </section>

            {/* Bottom Split: Equity & Drawdown (7 cols) + Trade Ledger (5 cols) */}
            <section className="grid min-h-0 flex-[2] grid-cols-1 divide-y divide-[#1e222b] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
              <div className="min-h-0 lg:col-span-7">
                <EquityChart
                  ref={equityChartRef}
                  timestamps={ohlcv?.timestamps ?? null}
                  equityCurve={result?.equityCurve ?? null}
                  initialCapital={strategyConfig.initialCapital}
                  onVisibleLogicalRangeChange={handleEquityRangeChange}
                />
              </div>
              <div className="min-h-0 lg:col-span-5">
                <TradeTable
                  trades={trades}
                  timestamps={ohlcv?.timestamps ?? null}
                  selectedIndex={selectedTradeIdx}
                  onSelectTrade={handleSelectTrade}
                  onResetSelection={handleResetSelection}
                />
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
