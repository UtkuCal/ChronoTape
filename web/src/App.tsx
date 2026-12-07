import type { LogicalRange } from 'lightweight-charts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  CsvDropzone,
  SAMPLE_DATASETS,
  type SampleDatasetOption,
} from './components/CsvDropzone';
import { EngineSwitch, type LatencySample } from './components/EngineSwitch';
import { EquityChart, type EquityChartHandle } from './components/EquityChart';
import { HeatmapCanvas } from './components/HeatmapCanvas';
import { MetricsBar } from './components/MetricsBar';
import { PriceChart, type PriceChartHandle } from './components/PriceChart';
import { StrategyControls } from './components/StrategyControls';
import { TradeTable } from './components/TradeTable';
import { WasmEngineClient } from './engines/wasmClient';
import {
  DEFAULT_STRATEGY_CONFIG,
  type BacktestResponse,
  type DatasetMeta,
  type EngineMode,
  type GridSearchResponse,
  type OhlcvColumns,
  type OptimizationMetric,
  type StrategyConfig,
  type Trade,
} from './types/engine';
import {
  buildGridPreset,
  type GridAxisMode,
  type GridResolution,
} from './utils/gridPresets';
import { generateSyntheticBenchmarkCsv } from './utils/syntheticData';

const MAX_DROP_BYTES = 150 * 1024 * 1024;
const MAX_LATENCY_SAMPLES = 20;

type MainView = 'chart' | 'heatmap';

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

function formatFileLabel(fileName: string): string {
  const clean = fileName.replace(/\.csv$/i, '').toUpperCase();
  return clean.length > 20 ? `${clean.slice(0, 19)}…` : clean;
}

export default function App() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bootError, setBootError] = useState<string | null>(null);
  const [engineVersion, setEngineVersion] = useState<string>('');
  const [engineMode, setEngineMode] = useState<EngineMode>('wasm');

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mainView, setMainView] = useState<MainView>('chart');
  const [activeDatasetId, setActiveDatasetId] = useState<string>(SAMPLE_DATASETS[0].id);
  const [datasetLabel, setDatasetLabel] = useState<string>(SAMPLE_DATASETS[0].label);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [windowDragActive, setWindowDragActive] = useState(false);

  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [ohlcv, setOhlcv] = useState<OhlcvColumns | null>(null);
  const [strategyConfig, setStrategyConfig] = useState<StrategyConfig>(DEFAULT_STRATEGY_CONFIG);
  const [result, setResult] = useState<BacktestResponse | null>(null);
  const [selectedTradeIdx, setSelectedTradeIdx] = useState<number | null>(null);

  // Live latency telemetry for WASM vs Pure JS comparison
  const [latencyHistory, setLatencyHistory] = useState<LatencySample[]>([]);
  const [lastWasmMs, setLastWasmMs] = useState<number | null>(null);
  const [lastJsMs, setLastJsMs] = useState<number | null>(null);

  // 2D Grid Search Heatmap state
  const [gridMetric, setGridMetric] = useState<OptimizationMetric>('netReturnPct');
  const [gridAxisMode, setGridAxisMode] = useState<GridAxisMode>('strategy');
  const [gridResolution, setGridResolution] = useState<GridResolution>(20);
  const [gridResult, setGridResult] = useState<GridSearchResponse | null>(null);
  const [isGridRunning, setIsGridRunning] = useState(false);
  const [gridError, setGridError] = useState<string | null>(null);
  const [datasetVersion, setDatasetVersion] = useState(0);

  const clientRef = useRef<WasmEngineClient | null>(null);
  const strategyConfigRef = useRef<StrategyConfig>(strategyConfig);
  strategyConfigRef.current = strategyConfig;

  const engineModeRef = useRef<EngineMode>(engineMode);
  engineModeRef.current = engineMode;

  // Latest-wins coalescing + sequence guard prevents worker backlog & stale UI updates while dragging sliders.
  const backtestSeqRef = useRef(0);
  const backtestInFlightRef = useRef(false);
  const queuedBacktestRef = useRef<{ config: StrategyConfig; mode: EngineMode } | null>(null);
  const loadSeqRef = useRef(0);
  const gridSeqRef = useRef(0);
  const dragDepthRef = useRef(0);

  const priceChartRef = useRef<PriceChartHandle | null>(null);
  const equityChartRef = useRef<EquityChartHandle | null>(null);

  const gridPreset = useMemo(
    () => buildGridPreset(strategyConfig.type, gridAxisMode, gridResolution),
    [strategyConfig.type, gridAxisMode, gridResolution]
  );

  const recordLatency = useCallback((mode: EngineMode, ms: number) => {
    setLatencyHistory((prev) => {
      const next = [...prev, { mode, ms }];
      return next.length > MAX_LATENCY_SAMPLES ? next.slice(-MAX_LATENCY_SAMPLES) : next;
    });
    if (mode === 'wasm') {
      setLastWasmMs(ms);
    } else {
      setLastJsMs(ms);
    }
  }, []);

  const resetLatencyComparison = useCallback(() => {
    setLatencyHistory([]);
    setLastWasmMs(null);
    setLastJsMs(null);
  }, []);

  const runCoalescedBacktest = useCallback(
    async (config: StrategyConfig, modeOverride?: EngineMode) => {
      const client = clientRef.current;
      if (!client) return;

      const targetMode = modeOverride ?? engineModeRef.current;
      if (backtestInFlightRef.current) {
        queuedBacktestRef.current = { config, mode: targetMode };
        return;
      }

      backtestInFlightRef.current = true;
      let nextJob: { config: StrategyConfig; mode: EngineMode } | null = {
        config,
        mode: targetMode,
      };

      try {
        while (nextJob !== null) {
          const job: { config: StrategyConfig; mode: EngineMode } = nextJob;
          queuedBacktestRef.current = null;
          const seq = ++backtestSeqRef.current;

          try {
            const bt = await client.runBacktest(job.config, job.mode);
            if (seq === backtestSeqRef.current) {
              setResult(bt);
              setBacktestError(null);
              recordLatency(job.mode, bt.metrics.computeTimeMs);
            }
          } catch (err) {
            if (seq === backtestSeqRef.current) {
              setBacktestError(err instanceof Error ? err.message : String(err));
            }
          }

          nextJob = queuedBacktestRef.current;
        }
      } finally {
        backtestInFlightRef.current = false;
      }
    },
    [recordLatency]
  );

  const runGridSweep = useCallback(
    async (modeOverride?: EngineMode) => {
      const client = clientRef.current;
      if (!client) return;

      const targetMode = modeOverride ?? engineModeRef.current;
      const seq = ++gridSeqRef.current;
      setIsGridRunning(true);
      setGridError(null);

      try {
        const res = await client.runGridSearch(
          {
            baseConfig: strategyConfigRef.current,
            xParam: gridPreset.xParam,
            xValues: gridPreset.xValues,
            yParam: gridPreset.yParam,
            yValues: gridPreset.yValues,
            metric: gridMetric,
          },
          targetMode
        );
        if (seq === gridSeqRef.current) {
          setGridResult(res);
          recordLatency(targetMode, res.computeTimeMs);
        }
      } catch (err) {
        if (seq === gridSeqRef.current) {
          setGridError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (seq === gridSeqRef.current) {
          setIsGridRunning(false);
        }
      }
    },
    [gridPreset, gridMetric, recordLatency]
  );

  // Automatically sweep whenever Heatmap view is active and axes/metric/strategy-type/dataset/engine change.
  useEffect(() => {
    if (status === 'ready' && mainView === 'heatmap' && datasetVersion > 0) {
      void runGridSweep(engineMode);
    }
  }, [status, mainView, datasetVersion, engineMode, runGridSweep]);

  const loadCsvIntoEngine = useCallback(
    async (id: string, label: string, csvText: string) => {
      const client = clientRef.current;
      if (!client) return;

      const seq = ++loadSeqRef.current;
      setIsLoadingData(true);
      setCsvError(null);

      try {
        const loaded = await client.loadCsv(csvText, engineModeRef.current);
        if (seq !== loadSeqRef.current) return;

        setActiveDatasetId(id);
        setDatasetLabel(label);
        setMeta(loaded.meta);
        setOhlcv(loaded.ohlcv);
        setSelectedTradeIdx(null);
        setGridResult(null);
        resetLatencyComparison();
        setDatasetVersion((v) => v + 1);

        await runCoalescedBacktest(strategyConfigRef.current, engineModeRef.current);
      } catch (err) {
        if (seq === loadSeqRef.current) {
          setCsvError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setIsLoadingData(false);
        }
      }
    },
    [runCoalescedBacktest, resetLatencyComparison]
  );

  const handleSelectSample = useCallback(
    async (sample: SampleDatasetOption) => {
      setIsLoadingData(true);
      setCsvError(null);
      try {
        const resp = await fetch(sample.url);
        if (!resp.ok) {
          throw new Error(`Failed to fetch ${sample.label} (${resp.status})`);
        }
        const csvText = await resp.text();
        await loadCsvIntoEngine(sample.id, sample.label, csvText);
      } catch (err) {
        setCsvError(err instanceof Error ? err.message : String(err));
        setIsLoadingData(false);
      }
    },
    [loadCsvIntoEngine]
  );

  const handleGenerateBenchmark = useCallback(() => {
    setIsLoadingData(true);
    setCsvError(null);
    // Defer generation by a tick so the UI displays LOADING state immediately.
    window.setTimeout(() => {
      try {
        const csvText = generateSyntheticBenchmarkCsv(100_000);
        void loadCsvIntoEngine('bench_100k', 'BENCH 100K · 1M', csvText);
      } catch (err) {
        setCsvError(err instanceof Error ? err.message : String(err));
        setIsLoadingData(false);
      }
    }, 16);
  }, [loadCsvIntoEngine]);

  const handleLoadCustomCsv = useCallback(
    (fileName: string, csvText: string) => {
      void loadCsvIntoEngine('custom', formatFileLabel(fileName), csvText);
    },
    [loadCsvIntoEngine]
  );

  // Bootstrap persistent WASM Worker and initial bundled dataset once.
  useEffect(() => {
    let cancelled = false;
    const client = new WasmEngineClient();
    clientRef.current = client;

    async function bootstrap() {
      try {
        const { version } = await client.init();
        if (cancelled) return;
        setEngineVersion(version);

        const initial = SAMPLE_DATASETS[0];
        const resp = await fetch(initial.url);
        if (!resp.ok) {
          throw new Error(`Failed to fetch sample dataset (${resp.status})`);
        }
        const csvText = await resp.text();
        if (cancelled) return;

        const loaded = await client.loadCsv(csvText, 'wasm');
        if (cancelled) return;
        setMeta(loaded.meta);
        setOhlcv(loaded.ohlcv);
        setDatasetVersion(1);

        const bt = await client.runBacktest(DEFAULT_STRATEGY_CONFIG, 'wasm');
        if (cancelled) return;
        setResult(bt);
        setLatencyHistory([{ mode: 'wasm', ms: bt.metrics.computeTimeMs }]);
        setLastWasmMs(bt.metrics.computeTimeMs);
        setStatus('ready');
      } catch (err) {
        if (!cancelled) {
          setBootError(err instanceof Error ? err.message : String(err));
          setStatus('error');
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
      clientRef.current = null;
      client.dispose();
    };
  }, []);

  // Global window drag-and-drop CSV handler.
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setWindowDragActive(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setWindowDragActive(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setWindowDragActive(false);

      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (file.size === 0) {
        setCsvError('Dropped CSV file is empty.');
        return;
      }
      if (file.size > MAX_DROP_BYTES) {
        setCsvError(
          `CSV exceeds 150 MB browser safety limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`
        );
        return;
      }
      void file
        .text()
        .then((text) => handleLoadCustomCsv(file.name, text))
        .catch((err: unknown) =>
          setCsvError(err instanceof Error ? err.message : 'Failed to read dropped file.')
        );
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);

    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleLoadCustomCsv]);

  const handleSwitchMainView = useCallback(
    (nextView: MainView) => {
      if (nextView === mainView) return;
      setMainView(nextView);
      resetLatencyComparison();
    },
    [mainView, resetLatencyComparison]
  );

  const handleEngineModeChange = useCallback(
    (nextMode: EngineMode) => {
      if (nextMode === engineModeRef.current) return;
      engineModeRef.current = nextMode;
      setEngineMode(nextMode);
      if (status === 'ready') {
        void runCoalescedBacktest(strategyConfigRef.current, nextMode);
      }
    },
    [status, runCoalescedBacktest]
  );

  const handleStrategyConfigChange = useCallback(
    (next: StrategyConfig) => {
      setStrategyConfig(next);
      setSelectedTradeIdx(null);
      if (status === 'ready') {
        void runCoalescedBacktest(next, engineModeRef.current);
      }
    },
    [status, runCoalescedBacktest]
  );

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

  const handleSelectTrade = useCallback(
    (tradeIndex: number, trade: Trade) => {
      setSelectedTradeIdx(tradeIndex);
      if (mainView !== 'chart') {
        setMainView('chart');
      }
      const range = priceChartRef.current?.focusTrade(trade.entryIndex, trade.exitIndex);
      if (range) {
        equityChartRef.current?.setVisibleLogicalRange(range);
      }
    },
    [mainView]
  );

  const handleResetSelection = useCallback(() => {
    setSelectedTradeIdx(null);
    priceChartRef.current?.fitContent();
    equityChartRef.current?.fitContent();
  }, []);

  const metrics = result?.metrics ?? null;
  const trades = result?.trades ?? [];

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#090a0d] text-[#e5e7eb]">
      {/* Global Drag-and-Drop Overlay */}
      {windowDragActive && status === 'ready' && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#090a0d]/85 backdrop-blur-[1px]">
          <div className="border border-amber-500 bg-[#101217] px-8 py-6 text-center font-mono">
            <div className="text-sm font-semibold tracking-[0.16em] text-amber-400">
              DROP OHLCV CSV FILE
            </div>
            <div className="mt-1 text-xs text-[#8b93a6]">
              Zero-copy C++20 WASM parser · timestamp,open,high,low,close,volume
            </div>
          </div>
        </div>
      )}

      {/* Top Terminal Status Strip */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[#1e222b] bg-[#101217] px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex h-5 w-5 items-center justify-center border border-amber-500/60 bg-amber-500/15 font-mono text-[10px] font-bold text-amber-400">
              CT
            </span>
            <span className="font-mono text-xs font-semibold tracking-[0.14em] text-[#e5e7eb]">
              CHRONOTAPE
            </span>
          </div>

          <span className="h-4 w-px shrink-0 bg-[#1e222b]" />

          {status === 'ready' && (
            <>
              <button
                type="button"
                onClick={() => setSidebarOpen((prev) => !prev)}
                className={`shrink-0 border px-2 py-0.5 font-mono text-[10px] tracking-wider transition-colors ${
                  sidebarOpen
                    ? 'border-amber-500/50 bg-amber-500/12 text-amber-300'
                    : 'border-[#1e222b] bg-[#090a0d] text-[#8b93a6] hover:border-[#2c3240] hover:text-[#e5e7eb]'
                }`}
                title="Toggle strategy controls panel"
              >
                {sidebarOpen ? '◀ CTRL' : '▶ CTRL'}
              </button>

              {/* Primary Workspace View Switch: Chart vs 2D Heatmap */}
              <div className="flex shrink-0 items-center border border-[#1e222b] bg-[#090a0d] font-mono text-[10px] tracking-wider">
                <button
                  type="button"
                  onClick={() => handleSwitchMainView('chart')}
                  className={`px-2.5 py-0.5 transition-colors ${
                    mainView === 'chart'
                      ? 'bg-amber-500/15 font-semibold text-amber-300'
                      : 'text-[#8b93a6] hover:text-[#e5e7eb]'
                  }`}
                >
                  CHART
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMainView('heatmap')}
                  className={`border-l border-[#1e222b] px-2.5 py-0.5 transition-colors ${
                    mainView === 'heatmap'
                      ? 'bg-amber-500/15 font-semibold text-amber-300'
                      : 'text-[#8b93a6] hover:text-[#e5e7eb]'
                  }`}
                >
                  HEATMAP
                </button>
              </div>
            </>
          )}

          <div className="hidden min-w-0 items-center gap-2 truncate font-mono text-[11px] text-[#8b93a6] md:flex">
            <span className="truncate text-[#e5e7eb]">{datasetLabel}</span>
            {meta && (
              <>
                <span className="text-[#555d70]">·</span>
                <span className="shrink-0">{meta.barCount.toLocaleString('en-US')} bars</span>
              </>
            )}
          </div>

          <span className="hidden shrink-0 border border-[#1e222b] bg-[#090a0d] px-2 py-0.5 font-mono text-[10px] tracking-wider text-amber-400 2xl:inline-block">
            {strategySummary(strategyConfig)}
          </span>
        </div>

        {/* Right Engine Switch & Live Latency Sparkline */}
        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
          {status === 'ready' ? (
            <EngineSwitch
              mode={engineMode}
              wasmVersion={engineVersion}
              disabled={isLoadingData}
              history={latencyHistory}
              lastWasmMs={lastWasmMs}
              lastJsMs={lastJsMs}
              onChangeMode={handleEngineModeChange}
            />
          ) : (
            <span
              className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[10px] tracking-wider ${
                status === 'error'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
              }`}
            >
              <span className="h-1.5 w-1.5 bg-current" />
              {status === 'error' ? 'ENGINE ERROR' : 'BOOTING WASM'}
            </span>
          )}
        </div>
      </header>

      {/* KPI Telemetry Ribbon */}
      {status === 'ready' && (
        <MetricsBar
          metrics={metrics}
          initialCapital={strategyConfig.initialCapital}
          trades={trades}
          meta={meta}
          engineMode={engineMode}
        />
      )}

      {/* Main Terminal Body: Collapsible Left Rail + Chart/Heatmap & Ledger Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {status === 'ready' && sidebarOpen && (
          <aside className="flex w-[264px] shrink-0 flex-col border-r border-[#1e222b] bg-[#101217]">
            <CsvDropzone
              activeDatasetId={activeDatasetId}
              activeDatasetLabel={datasetLabel}
              isLoading={isLoadingData}
              error={csvError}
              onSelectSample={(sample) => void handleSelectSample(sample)}
              onGenerateBenchmark={handleGenerateBenchmark}
              onLoadCsvFile={handleLoadCustomCsv}
              onReportError={setCsvError}
            />
            <StrategyControls
              config={strategyConfig}
              disabled={isLoadingData}
              onChange={handleStrategyConfigChange}
            />
          </aside>
        )}

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {(bootError || backtestError) && (
            <div className="border-b border-rose-500/40 bg-rose-950/30 px-4 py-2 font-mono text-xs text-rose-200">
              [ENGINE ERROR] {bootError ?? backtestError}
            </div>
          )}

          {status === 'loading' ? (
            <div className="flex flex-1 items-center justify-center font-mono text-xs tracking-wider text-[#8b93a6]">
              INITIALIZING C++20 WEBASSEMBLY WORKER &amp; LOADING OHLCV SERIES...
            </div>
          ) : (
            <>
              {/* Primary Workspace Pane: PriceChart (kept mounted for instant toggle) & HeatmapCanvas */}
              <section className="relative min-h-0 flex-[3] border-b border-[#1e222b]">
                <div className={mainView === 'chart' ? 'h-full w-full' : 'hidden'}>
                  <PriceChart
                    ref={priceChartRef}
                    ohlcv={ohlcv}
                    strategyConfig={strategyConfig}
                    overlays={result?.overlays ?? null}
                    trades={trades}
                    datasetLabel={datasetLabel}
                    onVisibleLogicalRangeChange={handlePriceRangeChange}
                  />
                </div>
                {mainView === 'heatmap' && (
                  <HeatmapCanvas
                    preset={gridPreset}
                    result={gridResult}
                    strategyConfig={strategyConfig}
                    metric={gridMetric}
                    axisMode={gridAxisMode}
                    resolution={gridResolution}
                    isRunning={isGridRunning}
                    error={gridError}
                    onChangeMetric={setGridMetric}
                    onChangeAxisMode={setGridAxisMode}
                    onChangeResolution={setGridResolution}
                    onRunSweep={() => void runGridSweep(engineMode)}
                    onApplyConfig={handleStrategyConfigChange}
                  />
                )}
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
    </div>
  );
}
