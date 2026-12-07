import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { JsReferenceEngine } from '../engines/jsEngine';
import {
  DEFAULT_STRATEGY_CONFIG,
  type GridSearchRequest,
  type PerformanceMetrics,
  type StrategyConfig,
  type StrategyType,
  type Trade,
} from '../types/engine';

const TOLERANCE = 1e-6;

interface WasmEnum {
  value: number;
}

interface WasmEngineInstance {
  loadCsv(csvText: string): { ok: boolean; barCount: number; errorMessage: string };
  runBacktest(cfg: Record<string, unknown>): {
    ok: boolean;
    errorMessage: string;
    metrics: PerformanceMetrics;
    trades: Trade[];
  };
  runGridSearch(
    baseConfig: Record<string, unknown>,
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
    validEvaluations: number;
    skippedEvaluations: number;
  };
  getTimestampsView(): Float64Array;
  getOpenView(): Float64Array;
  getHighView(): Float64Array;
  getLowView(): Float64Array;
  getCloseView(): Float64Array;
  getVolumeView(): Float64Array;
  getEquityCurveView(): Float64Array;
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const wasmModulePath = path.join(repoRoot, 'engine', 'build', 'wasm', 'chronotape.mjs');
const goldenCsv = fs.readFileSync(path.join(repoRoot, 'data', 'samples', 'golden_fixture.csv'), 'utf8');
const btcCsv = fs.readFileSync(path.join(repoRoot, 'data', 'samples', 'btc_usdt_1h.csv'), 'utf8');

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

function toWasmConfig(mod: WasmModule, cfg: StrategyConfig): Record<string, unknown> {
  return { ...cfg, type: toWasmStrategyType(mod, cfg.type) };
}

function expectClose(actual: number, expected: number, label: string): void {
  const diff = Math.abs(actual - expected);
  expect(diff, `${label}: JS=${actual} vs WASM=${expected} (diff=${diff})`).toBeLessThanOrEqual(
    TOLERANCE
  );
}

describe('C++20 (WASM) vs Pure JS Engine Parity (<= 1e-6)', () => {
  let mod: WasmModule;
  let wasmEngine: WasmEngineInstance;
  let jsEngine: JsReferenceEngine;

  beforeAll(async () => {
    if (!fs.existsSync(wasmModulePath)) {
      throw new Error(
        `Missing compiled WASM artifact at ${wasmModulePath}. Build engine/ with "cmake --preset wasm && cmake --build --preset wasm" first.`
      );
    }
    const factoryMod = (await import(
      /* @vite-ignore */ pathToFileURL(wasmModulePath).href
    )) as { default: () => Promise<WasmModule> };
    mod = await factoryMod.default();
    wasmEngine = new mod.ChronoTapeEngine();
    jsEngine = new JsReferenceEngine();
  });

  afterAll(() => {
    wasmEngine?.delete();
  });

  function loadBoth(csvText: string): void {
    const w = wasmEngine.loadCsv(csvText);
    expect(w.ok, w.errorMessage).toBe(true);
    const j = jsEngine.loadCsv(csvText);
    expect(j.meta.barCount).toBe(w.barCount);

    const wTs = wasmEngine.getTimestampsView();
    const wClose = wasmEngine.getCloseView();
    for (let i = 0; i < w.barCount; i++) {
      expect(j.ohlcv.timestamps[i]).toBe(wTs[i]);
      expectClose(j.ohlcv.close[i], wClose[i], `close[${i}]`);
    }
  }

  function assertBacktestParity(cfg: StrategyConfig, label: string): void {
    const w = wasmEngine.runBacktest(toWasmConfig(mod, cfg));
    expect(w.ok, `${label} WASM failed: ${w.errorMessage}`).toBe(true);
    const wEquity = wasmEngine.getEquityCurveView().slice();

    const j = jsEngine.runBacktest(cfg);

    expect(j.metrics.totalTrades, `${label} totalTrades`).toBe(w.metrics.totalTrades);
    expect(j.trades.length, `${label} trades.length`).toBe(w.trades.length);

    expectClose(j.metrics.finalEquity, w.metrics.finalEquity, `${label} finalEquity`);
    expectClose(j.metrics.netReturnPct, w.metrics.netReturnPct, `${label} netReturnPct`);
    expectClose(j.metrics.maxDrawdownPct, w.metrics.maxDrawdownPct, `${label} maxDrawdownPct`);
    expectClose(j.metrics.sharpeRatio, w.metrics.sharpeRatio, `${label} sharpeRatio`);
    expectClose(j.metrics.winRatePct, w.metrics.winRatePct, `${label} winRatePct`);
    expectClose(j.metrics.profitFactor, w.metrics.profitFactor, `${label} profitFactor`);

    for (let i = 0; i < w.trades.length; i++) {
      const wt = w.trades[i];
      const jt = j.trades[i];
      expect(jt.entryIndex, `${label} trade[${i}].entryIndex`).toBe(wt.entryIndex);
      expect(jt.exitIndex, `${label} trade[${i}].exitIndex`).toBe(wt.exitIndex);
      expect(jt.exitReason, `${label} trade[${i}].exitReason`).toBe(wt.exitReason);
      expectClose(jt.entryPrice, wt.entryPrice, `${label} trade[${i}].entryPrice`);
      expectClose(jt.exitPrice, wt.exitPrice, `${label} trade[${i}].exitPrice`);
      expectClose(jt.quantity, wt.quantity, `${label} trade[${i}].quantity`);
      expectClose(jt.pnl, wt.pnl, `${label} trade[${i}].pnl`);
      expectClose(jt.returnPct, wt.returnPct, `${label} trade[${i}].returnPct`);
    }

    expect(j.equityCurve.length).toBe(wEquity.length);
    for (let i = 0; i < wEquity.length; i++) {
      expectClose(j.equityCurve[i], wEquity[i], `${label} equity[${i}]`);
    }
  }

  it('matches on golden_fixture.csv across MA Crossover, RSI Reversion and Bollinger Breakout', () => {
    loadBoth(goldenCsv);

    assertBacktestParity(
      { ...DEFAULT_STRATEGY_CONFIG, type: 'ma_crossover', fastPeriod: 5, slowPeriod: 15 },
      'golden MA 5/15'
    );
    assertBacktestParity(
      {
        ...DEFAULT_STRATEGY_CONFIG,
        type: 'rsi_reversion',
        fastPeriod: 10,
        thresholdLow: 35,
        thresholdHigh: 65,
      },
      'golden RSI 10 (35/65)'
    );
    assertBacktestParity(
      { ...DEFAULT_STRATEGY_CONFIG, type: 'bollinger_breakout', fastPeriod: 20, bbStdDev: 2.0 },
      'golden BB(20, 2.0)'
    );
    assertBacktestParity(
      {
        ...DEFAULT_STRATEGY_CONFIG,
        type: 'ma_crossover',
        fastPeriod: 5,
        slowPeriod: 15,
        stopLossPct: 0.03,
        takeProfitPct: 0.08,
        commissionRate: 0.002,
        slippageRate: 0.001,
      },
      'golden MA with SL/TP + fees'
    );
  });

  it('matches on btc_usdt_1h.csv (2,000 bars) across all strategies and SL/TP controls', () => {
    loadBoth(btcCsv);

    assertBacktestParity(DEFAULT_STRATEGY_CONFIG, 'btc MA 14/50');
    assertBacktestParity(
      { ...DEFAULT_STRATEGY_CONFIG, stopLossPct: 0.04, takeProfitPct: 0.12 },
      'btc MA 14/50 SL/TP'
    );
    assertBacktestParity(
      {
        ...DEFAULT_STRATEGY_CONFIG,
        type: 'rsi_reversion',
        fastPeriod: 14,
        thresholdLow: 30,
        thresholdHigh: 70,
        stopLossPct: 0.05,
      },
      'btc RSI 14 SL 5%'
    );
    assertBacktestParity(
      {
        ...DEFAULT_STRATEGY_CONFIG,
        type: 'bollinger_breakout',
        fastPeriod: 20,
        bbStdDev: 2.0,
        stopLossPct: 0.03,
        takeProfitPct: 0.1,
      },
      'btc BB(20, 2.0) SL/TP'
    );
  });

  it('matches 2D Grid Search scores (including NaN invalid cells) across all metrics', () => {
    loadBoth(btcCsv);

    const xValues = [5, 10, 15, 20, 30];
    const yValues = [15, 25, 35, 50, 75];

    const metrics: Array<{
      jsMetric: GridSearchRequest['metric'];
      wasmMetric: WasmEnum;
    }> = [
      { jsMetric: 'netReturnPct', wasmMetric: mod.OptimizationMetric.NetReturnPct },
      { jsMetric: 'sharpeRatio', wasmMetric: mod.OptimizationMetric.SharpeRatio },
      { jsMetric: 'profitFactor', wasmMetric: mod.OptimizationMetric.ProfitFactor },
    ];

    for (const { jsMetric, wasmMetric } of metrics) {
      const wGrid = wasmEngine.runGridSearch(
        toWasmConfig(mod, DEFAULT_STRATEGY_CONFIG),
        mod.GridParam.FastPeriod,
        xValues,
        mod.GridParam.SlowPeriod,
        yValues,
        wasmMetric
      );
      expect(wGrid.ok, wGrid.errorMessage).toBe(true);
      const wScores = wasmEngine.getGridScoresView().slice();

      const jGrid = jsEngine.runGridSearch({
        baseConfig: DEFAULT_STRATEGY_CONFIG,
        xParam: 'fastPeriod',
        xValues,
        yParam: 'slowPeriod',
        yValues,
        metric: jsMetric,
      });

      expect(jGrid.rows).toBe(wGrid.rows);
      expect(jGrid.cols).toBe(wGrid.cols);
      expect(jGrid.validEvaluations).toBe(wGrid.validEvaluations);
      expect(jGrid.skippedEvaluations).toBe(wGrid.skippedEvaluations);
      expect(jGrid.hasBest).toBe(wGrid.hasBest);
      expect(jGrid.bestRow).toBe(wGrid.bestRow);
      expect(jGrid.bestCol).toBe(wGrid.bestCol);
      expectClose(jGrid.bestScore, wGrid.bestScore, `grid[${jsMetric}] bestScore`);

      expect(jGrid.scores.length).toBe(wScores.length);
      for (let i = 0; i < wScores.length; i++) {
        if (Number.isNaN(wScores[i])) {
          expect(Number.isNaN(jGrid.scores[i]), `grid[${jsMetric}] score[${i}] NaN`).toBe(true);
        } else {
          expectClose(jGrid.scores[i], wScores[i], `grid[${jsMetric}] score[${i}]`);
        }
      }
    }
  });
});
