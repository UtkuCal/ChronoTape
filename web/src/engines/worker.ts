/// <reference lib="webworker" />

import type {
  BacktestResponse,
  GridParam,
  GridSearchRequest,
  GridSearchResponse,
  LoadDatasetResponse,
  OptimizationMetric,
  PerformanceMetrics,
  StrategyConfig,
  StrategyType,
  Trade,
} from '../types/engine';

interface WasmEnum {
  value: number;
}

interface WasmStrategyConfig {
  type: WasmEnum;
  fastPeriod: number;
  slowPeriod: number;
  thresholdLow: number;
  thresholdHigh: number;
  bbStdDev: number;
  initialCapital: number;
  commissionRate: number;
  slippageRate: number;
  stopLossPct: number;
  takeProfitPct: number;
}

interface WasmEngineInstance {
  getVersion(): string;
  barCount(): number;
  loadCsv(csvText: string): {
    ok: boolean;
    errorLine: number;
    errorMessage: string;
    barCount: number;
    startTimestamp: number;
    endTimestamp: number;
    parseTimeMs: number;
    memoryBytes: number;
  };
  runBacktest(config: WasmStrategyConfig): {
    ok: boolean;
    errorMessage: string;
    metrics: PerformanceMetrics;
    trades: Trade[];
  };
  runGridSearch(
    baseConfig: WasmStrategyConfig,
    xParam: WasmEnum,
    xValues: number[],
    yParam: WasmEnum,
    yValues: number[],
    metric: WasmEnum
  ): {
    ok: boolean;
    errorMessage: string;
    rows: number;
    cols: number;
    hasBest: boolean;
    bestRow: number;
    bestCol: number;
    bestScore: number;
    bestConfig: WasmStrategyConfig;
    validEvaluations: number;
    skippedEvaluations: number;
    computeTimeMs: number;
  };
  getTimestampsView(): Float64Array;
  getOpenView(): Float64Array;
  getHighView(): Float64Array;
  getLowView(): Float64Array;
  getCloseView(): Float64Array;
  getVolumeView(): Float64Array;
  getEquityCurveView(): Float64Array;
  getIndicatorAView(): Float64Array;
  getIndicatorBView(): Float64Array;
  getBollingerUpperView(): Float64Array;
  getBollingerMiddleView(): Float64Array;
  getBollingerLowerView(): Float64Array;
  getGridScoresView(): Float64Array;
  delete(): void;
}

interface WasmModule {
  ChronoTapeEngine: new () => WasmEngineInstance;
  StrategyType: Record<'MaCrossover' | 'RsiReversion' | 'BollingerBreakout', WasmEnum>;
  GridParam: Record<
    | 'FastPeriod'
    | 'SlowPeriod'
    | 'ThresholdLow'
    | 'ThresholdHigh'
    | 'BbStdDev'
    | 'StopLossPct'
    | 'TakeProfitPct',
    WasmEnum
  >;
  OptimizationMetric: Record<'NetReturnPct' | 'SharpeRatio' | 'ProfitFactor', WasmEnum>;
}

type WorkerCommand =
  | { id: number; type: 'INIT'; baseUrl: string }
  | { id: number; type: 'LOAD_CSV'; csvText: string }
  | { id: number; type: 'RUN_BACKTEST'; config: StrategyConfig }
  | { id: number; type: 'RUN_GRID_SEARCH'; request: GridSearchRequest };

let wasmModule: WasmModule | null = null;
let engine: WasmEngineInstance | null = null;

function toWasmStrategyType(mod: WasmModule, type: StrategyType): WasmEnum {
  switch (type) {
    case 'ma_crossover':
      return mod.StrategyType.MaCrossover;
    case 'rsi_reversion':
      return mod.StrategyType.RsiReversion;
    case 'bollinger_breakout':
      return mod.StrategyType.BollingerBreakout;
  }
}

function fromWasmStrategyType(mod: WasmModule, val: WasmEnum): StrategyType {
  if (val.value === mod.StrategyType.RsiReversion.value) return 'rsi_reversion';
  if (val.value === mod.StrategyType.BollingerBreakout.value) return 'bollinger_breakout';
  return 'ma_crossover';
}

function toWasmGridParam(mod: WasmModule, param: GridParam): WasmEnum {
  const map: Record<GridParam, WasmEnum> = {
    fastPeriod: mod.GridParam.FastPeriod,
    slowPeriod: mod.GridParam.SlowPeriod,
    thresholdLow: mod.GridParam.ThresholdLow,
    thresholdHigh: mod.GridParam.ThresholdHigh,
    bbStdDev: mod.GridParam.BbStdDev,
    stopLossPct: mod.GridParam.StopLossPct,
    takeProfitPct: mod.GridParam.TakeProfitPct,
  };
  return map[param];
}

function toWasmMetric(mod: WasmModule, metric: OptimizationMetric): WasmEnum {
  const map: Record<OptimizationMetric, WasmEnum> = {
    netReturnPct: mod.OptimizationMetric.NetReturnPct,
    sharpeRatio: mod.OptimizationMetric.SharpeRatio,
    profitFactor: mod.OptimizationMetric.ProfitFactor,
  };
  return map[metric];
}

function toWasmConfig(mod: WasmModule, cfg: StrategyConfig): WasmStrategyConfig {
  return {
    ...cfg,
    type: toWasmStrategyType(mod, cfg.type),
  };
}

function fromWasmConfig(mod: WasmModule, cfg: WasmStrategyConfig): StrategyConfig {
  return {
    ...cfg,
    type: fromWasmStrategyType(mod, cfg.type),
  };
}

function requireEngine(): { mod: WasmModule; eng: WasmEngineInstance } {
  if (!wasmModule || !engine) {
    throw new Error('WASM engine is not initialized');
  }
  return { mod: wasmModule, eng: engine };
}

self.onmessage = async (event: MessageEvent<WorkerCommand>) => {
  const msg = event.data;
  try {
    if (msg.type === 'INIT') {
      const wasmJsUrl = new URL('wasm/chronotape.mjs', msg.baseUrl).href;
      const wasmBinUrl = new URL('wasm/chronotape.wasm', msg.baseUrl).href;
      const factoryMod = await import(/* @vite-ignore */ wasmJsUrl);
      const createModule = factoryMod.default as (opts: {
        locateFile: (file: string) => string;
      }) => Promise<WasmModule>;

      wasmModule = await createModule({
        locateFile: (file: string) => (file.endsWith('.wasm') ? wasmBinUrl : file),
      });
      engine = new wasmModule.ChronoTapeEngine();

      self.postMessage({
        id: msg.id,
        ok: true,
        payload: { version: engine.getVersion() },
      });
      return;
    }

    const { mod, eng } = requireEngine();

    if (msg.type === 'LOAD_CSV') {
      const res = eng.loadCsv(msg.csvText);
      if (!res.ok) {
        const prefix = res.errorLine > 0 ? `Line ${res.errorLine}: ` : '';
        throw new Error(`${prefix}${res.errorMessage}`);
      }

      // Copy out of WASM linear memory before transferring ArrayBuffers to main thread.
      const timestamps = eng.getTimestampsView().slice();
      const open = eng.getOpenView().slice();
      const high = eng.getHighView().slice();
      const low = eng.getLowView().slice();
      const close = eng.getCloseView().slice();
      const volume = eng.getVolumeView().slice();

      const payload: LoadDatasetResponse = {
        meta: {
          barCount: res.barCount,
          startTimestamp: res.startTimestamp,
          endTimestamp: res.endTimestamp,
          parseTimeMs: res.parseTimeMs,
          memoryBytes: res.memoryBytes,
        },
        ohlcv: { timestamps, open, high, low, close, volume },
      };

      self.postMessage({ id: msg.id, ok: true, payload }, [
        timestamps.buffer,
        open.buffer,
        high.buffer,
        low.buffer,
        close.buffer,
        volume.buffer,
      ]);
      return;
    }

    if (msg.type === 'RUN_BACKTEST') {
      const res = eng.runBacktest(toWasmConfig(mod, msg.config));
      if (!res.ok) {
        throw new Error(res.errorMessage);
      }

      const equityCurve = eng.getEquityCurveView().slice();
      const indicatorA = eng.getIndicatorAView().slice();
      const indicatorB = eng.getIndicatorBView().slice();
      const bollingerUpper = eng.getBollingerUpperView().slice();
      const bollingerMiddle = eng.getBollingerMiddleView().slice();
      const bollingerLower = eng.getBollingerLowerView().slice();

      const payload: BacktestResponse = {
        metrics: res.metrics,
        trades: res.trades,
        equityCurve,
        overlays: {
          indicatorA,
          indicatorB,
          bollingerUpper,
          bollingerMiddle,
          bollingerLower,
        },
      };

      self.postMessage({ id: msg.id, ok: true, payload }, [
        equityCurve.buffer,
        indicatorA.buffer,
        indicatorB.buffer,
        bollingerUpper.buffer,
        bollingerMiddle.buffer,
        bollingerLower.buffer,
      ]);
      return;
    }

    if (msg.type === 'RUN_GRID_SEARCH') {
      const req = msg.request;
      const res = eng.runGridSearch(
        toWasmConfig(mod, req.baseConfig),
        toWasmGridParam(mod, req.xParam),
        req.xValues,
        toWasmGridParam(mod, req.yParam),
        req.yValues,
        toWasmMetric(mod, req.metric)
      );
      if (!res.ok) {
        throw new Error(res.errorMessage);
      }

      const scores = eng.getGridScoresView().slice();
      const payload: GridSearchResponse = {
        rows: res.rows,
        cols: res.cols,
        scores,
        hasBest: res.hasBest,
        bestRow: res.bestRow,
        bestCol: res.bestCol,
        bestScore: res.bestScore,
        bestConfig: fromWasmConfig(mod, res.bestConfig),
        validEvaluations: res.validEvaluations,
        skippedEvaluations: res.skippedEvaluations,
        computeTimeMs: res.computeTimeMs,
      };

      self.postMessage({ id: msg.id, ok: true, payload }, [scores.buffer]);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id: msg.id, ok: false, error: message });
  }
};
