import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createChronoTapeModule from '../build/wasm/chronotape.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const csvPath = path.resolve(__dirname, '../../data/samples/btc_usdt_1h.csv');
const csvText = fs.readFileSync(csvPath, 'utf8');

const Module = await createChronoTapeModule();
const engine = new Module.ChronoTapeEngine();

try {
  const ver = engine.getVersion();
  if (!ver) throw new Error('Empty engine version');

  const load = engine.loadCsv(csvText);
  if (!load.ok || load.barCount !== 2000) {
    throw new Error(`loadCsv failed: ${load.errorMessage} (bars=${load.barCount})`);
  }

  const closes = engine.getCloseView();
  if (closes.length !== 2000) {
    throw new Error(`Expected 2000 closes, got ${closes.length}`);
  }

  const cfg = {
    type: Module.StrategyType.MaCrossover,
    fastPeriod: 14,
    slowPeriod: 50,
    thresholdLow: 30.0,
    thresholdHigh: 70.0,
    bbStdDev: 2.0,
    initialCapital: 10000.0,
    commissionRate: 0.001,
    slippageRate: 0.0005,
    stopLossPct: 0.0,
    takeProfitPct: 0.0,
  };

  const bt = engine.runBacktest(cfg);
  if (!bt.ok || bt.metrics.totalTrades !== 7) {
    throw new Error(`runBacktest failed: ${bt.errorMessage} (trades=${bt.metrics.totalTrades})`);
  }

  const equity = engine.getEquityCurveView();
  if (equity.length !== 2000) {
    throw new Error(`Expected 2000 equity points, got ${equity.length}`);
  }

  const grid = engine.runGridSearch(
    cfg,
    Module.GridParam.FastPeriod,
    [5, 10, 15, 20, 30],
    Module.GridParam.SlowPeriod,
    [15, 25, 35, 50, 75],
    Module.OptimizationMetric.NetReturnPct
  );
  if (!grid.ok || !grid.hasBest) {
    throw new Error(`runGridSearch failed: ${grid.errorMessage}`);
  }

  const scores = engine.getGridScoresView();
  if (scores.length !== 25) {
    throw new Error(`Expected 25 grid scores, got ${scores.length}`);
  }

  console.log(
    `[WASM Smoke Test PASSED] v${ver} | bars=${load.barCount} (${load.parseTimeMs.toFixed(2)} ms) | ` +
      `backtest=${bt.metrics.computeTimeMs.toFixed(3)} ms (trades=${bt.metrics.totalTrades}, ` +
      `return=+${bt.metrics.netReturnPct.toFixed(2)}%) | ` +
      `grid=${grid.validEvaluations}/${grid.rows * grid.cols} (${grid.computeTimeMs.toFixed(2)} ms)`
  );
} finally {
  engine.delete();
}
