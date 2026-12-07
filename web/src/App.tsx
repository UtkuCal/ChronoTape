import type { LogicalRange } from 'lightweight-charts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  CsvDropzone,
  SAMPLE_DATASETS,
  type SampleDatasetOption,
} from './components/CsvDropzone';
import { EngineSwitch, type LatencySample } from './components/EngineSwitch';
import { EquityChart, type EquityChartHandle } from './components/EquityChart';
import { GuideModal } from './components/GuideModal';
import { HeatmapCanvas } from './components/HeatmapCanvas';
import { MetricsBar } from './components/MetricsBar';
import { PriceChart, type PriceChartHandle } from './components/PriceChart';
import { ReplayToolbar, type ReplaySpeed } from './components/ReplayToolbar';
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
  type PerformanceMetrics,
  type StrategyConfig,
  type StrategyType,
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

function switchStrategyType(current: StrategyConfig, nextType: StrategyType): StrategyConfig {
  if (current.type === nextType) return current;
  const base: StrategyConfig = {
    ...DEFAULT_STRATEGY_CONFIG,
    type: nextType,
    initialCapital: current.initialCapital,
    commissionRate: current.commissionRate,
    slippageRate: current.slippageRate,
    stopLossPct: current.stopLossPct,
    takeProfitPct: current.takeProfitPct,
  };
  if (nextType === 'rsi_reversion') {
    return { ...base, fastPeriod: 14, thresholdLow: 30, thresholdHigh: 70 };
  }
  if (nextType === 'bollinger_breakout') {
    return { ...base, fastPeriod: 20, bbStdDev: 2.0 };
  }
  return { ...base, fastPeriod: 14, slowPeriod: 50 };
}

function formatFileLabel(fileName: string): string {
  const clean = fileName.replace(/\.csv$/i, '').toUpperCase();
  return clean.length > 20 ? `${clean.slice(0, 19)}…` : clean;
}

export default function App() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bootError, setBootError] = useState<string | null>(null);
  const [engineMode, setEngineMode] = useState<EngineMode>('wasm');

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mainView, setMainView] = useState<MainView>('chart');
  const [guideOpen, setGuideOpen] = useState(false);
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

  // Market Replay state (`replayCount === null` means full dataset view)
  const [replayCount, setReplayCount] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeed>(5);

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

  const totalBars = ohlcv?.timestamps.length ?? 0;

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
        setIsPlaying(false);
        setReplayCount(null);
        resetLatencyComparison();
        setDatasetVersion((v) => v + 1);

        let runConfig = strategyConfigRef.current;
        if (id === 'golden_fixture' && runConfig.type === 'ma_crossover' && runConfig.slowPeriod >= 40) {
          runConfig = { ...runConfig, fastPeriod: 5, slowPeriod: 15 };
          strategyConfigRef.current = runConfig;
          setStrategyConfig(runConfig);
        }

        await runCoalescedBacktest(runConfig, engineModeRef.current);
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
        await client.init();
        if (cancelled) return;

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

  // Frame-rate independent Market Replay animation loop (1x = 4 bars/s .. 100x = 400 bars/s).
  useEffect(() => {
    if (!isPlaying || totalBars < 2) return;

    let rafId = 0;
    let lastTime = performance.now();
    let carry = 0;
    const barsPerSec = replaySpeed * 4;

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      carry += dtSec * barsPerSec;

      if (carry >= 1) {
        const step = Math.floor(carry);
        carry -= step;
        setReplayCount((prev) => {
          const base = prev ?? Math.min(totalBars, 60);
          const next = Math.min(totalBars, base + step);
          if (next >= totalBars) {
            setIsPlaying(false);
          }
          return next;
        });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, replaySpeed, totalBars]);

  const handleSwitchMainView = useCallback(
    (nextView: MainView) => {
      if (nextView === mainView) return;
      if (nextView === 'heatmap') {
        setIsPlaying(false);
      }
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

  const handleTogglePlay = useCallback(() => {
    if (totalBars < 2) return;
    if (mainView !== 'chart') {
      setMainView('chart');
    }
    setIsPlaying((wasPlaying) => {
      if (wasPlaying) return false;
      setReplayCount((prev) => {
        if (prev === null || prev >= totalBars) {
          return Math.min(totalBars, Math.max(20, Math.min(60, Math.floor(totalBars * 0.05))));
        }
        return prev;
      });
      return true;
    });
  }, [totalBars, mainView]);

  const handleReplayStep = useCallback(
    (delta: number) => {
      if (totalBars < 2) return;
      setIsPlaying(false);
      if (mainView !== 'chart') setMainView('chart');
      setReplayCount((prev) => {
        const current = prev ?? totalBars;
        return Math.max(2, Math.min(totalBars, current + delta));
      });
    },
    [totalBars, mainView]
  );

  const handleReplaySeek = useCallback(
    (barCount: number) => {
      if (totalBars < 2) return;
      setIsPlaying(false);
      if (mainView !== 'chart') setMainView('chart');
      const clamped = Math.max(2, Math.min(totalBars, barCount));
      setReplayCount(clamped >= totalBars ? null : clamped);
    },
    [totalBars, mainView]
  );

  const handleJumpStart = useCallback(() => {
    if (totalBars < 2) return;
    setIsPlaying(false);
    if (mainView !== 'chart') setMainView('chart');
    setReplayCount(Math.min(totalBars, Math.max(20, Math.min(60, Math.floor(totalBars * 0.05)))));
  }, [totalBars, mainView]);

  const handleExitReplay = useCallback(() => {
    setIsPlaying(false);
    setReplayCount(null);
  }, []);

  // Global terminal keyboard shortcuts: Space, 1/2/3, H, E, Left/Right, ?, Esc.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        if (guideOpen) {
          setGuideOpen(false);
        } else if (replayCount !== null || isPlaying) {
          handleExitReplay();
        }
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setGuideOpen((prev) => !prev);
        return;
      }

      if (guideOpen || status !== 'ready') return;

      if (e.key === ' ') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === '1') {
        handleStrategyConfigChange(switchStrategyType(strategyConfigRef.current, 'ma_crossover'));
      } else if (e.key === '2') {
        handleStrategyConfigChange(switchStrategyType(strategyConfigRef.current, 'rsi_reversion'));
      } else if (e.key === '3') {
        handleStrategyConfigChange(
          switchStrategyType(strategyConfigRef.current, 'bollinger_breakout')
        );
      } else if (e.key === 'h' || e.key === 'H') {
        handleSwitchMainView(mainView === 'chart' ? 'heatmap' : 'chart');
      } else if (e.key === 'e' || e.key === 'E') {
        handleEngineModeChange(engineModeRef.current === 'wasm' ? 'js' : 'wasm');
      } else if (e.key === 'ArrowLeft' && !isPlaying && mainView === 'chart') {
        e.preventDefault();
        handleReplayStep(-1);
      } else if (e.key === 'ArrowRight' && !isPlaying && mainView === 'chart') {
        e.preventDefault();
        handleReplayStep(1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    status,
    guideOpen,
    replayCount,
    isPlaying,
    mainView,
    handleTogglePlay,
    handleExitReplay,
    handleReplayStep,
    handleStrategyConfigChange,
    handleSwitchMainView,
    handleEngineModeChange,
  ]);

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
      if (replayCount !== null && trade.exitIndex >= replayCount) {
        setIsPlaying(false);
        setReplayCount(null);
      }
      const range = priceChartRef.current?.focusTrade(trade.entryIndex, trade.exitIndex);
      if (range) {
        equityChartRef.current?.setVisibleLogicalRange(range);
      }
    },
    [mainView, replayCount]
  );

  const handleResetSelection = useCallback(() => {
    setSelectedTradeIdx(null);
    priceChartRef.current?.fitContent();
    equityChartRef.current?.fitContent();
  }, []);

  const metrics = result?.metrics ?? null;
  const trades = result?.trades ?? [];
  const effectiveVisibleCount = replayCount ?? totalBars;
  const isReplayActive = replayCount !== null && replayCount < totalBars;

  const visibleTrades = useMemo(() => {
    if (!isReplayActive) return trades;
    return trades.filter((tr) => tr.exitIndex < effectiveVisibleCount);
  }, [trades, isReplayActive, effectiveVisibleCount]);

  // Compute live mark-to-market KPIs up to the Replay cursor so top cards stay in sync with charts & ledger.
  const displayMetrics: PerformanceMetrics | null = useMemo(() => {
    if (!metrics) return null;
    if (!isReplayActive || !result || result.equityCurve.length === 0) return metrics;

    const n = Math.min(effectiveVisibleCount, result.equityCurve.length);
    if (n === 0) return metrics;

    const eqCurve = result.equityCurve;
    const cap = strategyConfig.initialCapital;
    let peak = Math.max(cap, eqCurve[0]);
    let maxDd = 0;
    let prevEq = cap;
    let retCount = 0;
    let retMean = 0;
    let retM2 = 0;

    for (let i = 0; i < n; i++) {
      const eq = eqCurve[i];
      if (eq > peak) {
        peak = eq;
      } else if (peak > 0) {
        const dd = (peak - eq) / peak;
        if (dd > maxDd) maxDd = dd;
      }
      if (i > 0 && prevEq > 0) {
        const barRet = (eq - prevEq) / prevEq;
        retCount++;
        const delta = barRet - retMean;
        retMean += delta / retCount;
        retM2 += delta * (barRet - retMean);
      }
      prevEq = eq;
    }

    const finalEquity = eqCurve[n - 1];
    const netReturnPct = cap > 0 ? ((finalEquity - cap) / cap) * 100 : 0;

    let wins = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    for (let i = 0; i < visibleTrades.length; i++) {
      const pnl = visibleTrades[i].pnl;
      if (pnl > 0) {
        wins++;
        grossProfit += pnl;
      } else if (pnl < 0) {
        grossLoss += -pnl;
      }
    }

    const totalTrades = visibleTrades.length;
    const winRatePct = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
    const profitFactor =
      grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 999.99 : 0;

    let sharpeRatio = 0;
    if (retCount >= 2 && ohlcv && ohlcv.timestamps.length >= 2) {
      const variance = retM2 / (retCount - 1);
      if (variance > 1e-24) {
        const ts = ohlcv.timestamps;
        const avgDt = (ts[ts.length - 1] - ts[0]) / (ts.length - 1);
        const periodsPerYear = avgDt > 0 ? (365.25 * 24 * 3600) / avgDt : 252;
        sharpeRatio = (retMean / Math.sqrt(variance)) * Math.sqrt(periodsPerYear);
      }
    }

    return {
      finalEquity,
      netReturnPct,
      maxDrawdownPct: maxDd * 100,
      sharpeRatio,
      winRatePct,
      profitFactor,
      totalTrades,
      computeTimeMs: metrics.computeTimeMs,
    };
  }, [metrics, isReplayActive, result, effectiveVisibleCount, strategyConfig.initialCapital, visibleTrades, ohlcv]);

  const currentBarIdx = Math.max(0, effectiveVisibleCount - 1);
  const currentTimestamp =
    ohlcv && currentBarIdx < ohlcv.timestamps.length ? ohlcv.timestamps[currentBarIdx] : null;
  const currentEquity =
    result && currentBarIdx < result.equityCurve.length
      ? result.equityCurve[currentBarIdx]
      : null;

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#090a0d] text-[#e5e7eb]">
      {/* Quick Guide & Shortcuts Modal */}
      <GuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />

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
                  title="Candlestick & Indicator Chart (H)"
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
                  title="2D Parameter Optimization Heatmap (H)"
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

        {/* Right Engine Switch, Live Latency Sparkline & Guide */}
        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
          {status === 'ready' ? (
            <>
              <EngineSwitch
                mode={engineMode}
                disabled={isLoadingData}
                history={latencyHistory}
                lastWasmMs={lastWasmMs}
                lastJsMs={lastJsMs}
                onChangeMode={handleEngineModeChange}
              />
              <button
                type="button"
                onClick={() => setGuideOpen(true)}
                className="border border-[#1e222b] bg-[#090a0d] px-2 py-0.5 text-[10px] tracking-wider text-[#9aa3b5] transition-colors hover:border-amber-500/50 hover:text-amber-300"
                title="Quick Guide & Keyboard Shortcuts (?)"
              >
                ? GUIDE
              </button>
            </>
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
          metrics={displayMetrics}
          initialCapital={strategyConfig.initialCapital}
          trades={visibleTrades}
          meta={meta}
          engineMode={engineMode}
          isReplayActive={isReplayActive}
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
                    visibleCount={replayCount ?? undefined}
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
                    visibleCount={replayCount ?? undefined}
                    onVisibleLogicalRangeChange={handleEquityRangeChange}
                  />
                </div>
                <div className="min-h-0 lg:col-span-5">
                  <TradeTable
                    trades={visibleTrades}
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

      {/* Bottom Market Replay Playback Toolbar */}
      {status === 'ready' && (
        <ReplayToolbar
          totalBars={totalBars}
          visibleCount={effectiveVisibleCount}
          isPlaying={isPlaying}
          isReplayActive={isReplayActive}
          speed={replaySpeed}
          currentTimestamp={currentTimestamp}
          currentEquity={currentEquity}
          disabled={isLoadingData}
          onTogglePlay={handleTogglePlay}
          onStep={handleReplayStep}
          onSeek={handleReplaySeek}
          onJumpStart={handleJumpStart}
          onExitReplay={handleExitReplay}
          onChangeSpeed={setReplaySpeed}
        />
      )}
    </div>
  );
}
