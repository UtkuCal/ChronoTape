import type {
  BacktestResponse,
  DatasetMeta,
  ExitReason,
  GridParam,
  GridSearchRequest,
  GridSearchResponse,
  LoadDatasetResponse,
  OhlcvColumns,
  OptimizationMetric,
  PerformanceMetrics,
  StrategyConfig,
  Trade,
} from '../types/engine';

const SECONDS_PER_YEAR = 365.25 * 24.0 * 3600.0;
const PROFIT_FACTOR_CAP = 999.99;
const MAX_CSV_ROWS = 2_000_000;
const MAX_GRID_CELLS = 10_000;

export interface JsStrategyScratch {
  indicatorA: Float64Array;
  indicatorB: Float64Array;
  bollingerUpper: Float64Array;
  bollingerMiddle: Float64Array;
  bollingerLower: Float64Array;
  signals: Int8Array;
}

function createScratch(n: number): JsStrategyScratch {
  return {
    indicatorA: new Float64Array(n),
    indicatorB: new Float64Array(n),
    bollingerUpper: new Float64Array(n),
    bollingerMiddle: new Float64Array(n),
    bollingerLower: new Float64Array(n),
    signals: new Int8Array(n),
  };
}

function ensureScratchCapacity(scratch: JsStrategyScratch, n: number): void {
  if (scratch.signals.length !== n) {
    scratch.indicatorA = new Float64Array(n);
    scratch.indicatorB = new Float64Array(n);
    scratch.bollingerUpper = new Float64Array(n);
    scratch.bollingerMiddle = new Float64Array(n);
    scratch.bollingerLower = new Float64Array(n);
    scratch.signals = new Int8Array(n);
  }
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function parseStrictInt(field: string): number {
  const s = field.trim();
  if (s.length === 0) return Number.NaN;
  const n = Number(s);
  if (!Number.isSafeInteger(n)) return Number.NaN;
  // Reject non-integer syntax like "1e3" or "12.0"
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (i === 0 && (ch === 45 || ch === 43)) continue;
    if (ch < 48 || ch > 57) return Number.NaN;
  }
  return n;
}

function parseStrictDouble(field: string): number {
  const s = field.trim();
  if (s.length === 0) return Number.NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : Number.NaN;
}

export function parseCsvJs(csvText: string): LoadDatasetResponse {
  const tStart = nowMs();

  const text = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText;
  const lines = text.split('\n');

  const tsArr: number[] = [];
  const openArr: number[] = [];
  const highArr: number[] = [];
  const lowArr: number[] = [];
  const closeArr: number[] = [];
  const volArr: number[] = [];

  let skippedHeader = false;
  let prevTs = Number.NEGATIVE_INFINITY;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1;
    const rawLine = lines[idx];
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.trim().length === 0) continue;

    if (!skippedHeader) {
      skippedHeader = true;
      continue;
    }

    if (tsArr.length >= MAX_CSV_ROWS) {
      throw new Error(`Line ${lineNo}: CSV exceeds maximum row limit (${MAX_CSV_ROWS})`);
    }

    const parts = line.split(',');
    if (parts.length !== 6) {
      throw new Error(`Line ${lineNo}: Expected 6 columns, got ${parts.length}`);
    }

    const ts = parseStrictInt(parts[0]);
    const open = parseStrictDouble(parts[1]);
    const high = parseStrictDouble(parts[2]);
    const low = parseStrictDouble(parts[3]);
    const close = parseStrictDouble(parts[4]);
    const volume = parseStrictDouble(parts[5]);

    if (
      !Number.isFinite(ts) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(volume)
    ) {
      throw new Error(`Line ${lineNo}: Invalid numeric field in OHLCV row`);
    }

    if (volume < 0 || high < low || open < low || open > high || close < low || close > high) {
      throw new Error(`Line ${lineNo}: OHLCV invariant violation`);
    }

    if (ts <= prevTs) {
      throw new Error(`Line ${lineNo}: Timestamps must be strictly increasing`);
    }
    prevTs = ts;

    tsArr.push(ts);
    openArr.push(open);
    highArr.push(high);
    lowArr.push(low);
    closeArr.push(close);
    volArr.push(volume);
  }

  if (tsArr.length === 0) {
    throw new Error('CSV contains no data rows');
  }

  const timestamps = Float64Array.from(tsArr);
  const open = Float64Array.from(openArr);
  const high = Float64Array.from(highArr);
  const low = Float64Array.from(lowArr);
  const close = Float64Array.from(closeArr);
  const volume = Float64Array.from(volArr);

  const parseTimeMs = nowMs() - tStart;
  const meta: DatasetMeta = {
    barCount: timestamps.length,
    startTimestamp: timestamps[0],
    endTimestamp: timestamps[timestamps.length - 1],
    parseTimeMs,
    memoryBytes: timestamps.length * 48,
  };

  return {
    meta,
    ohlcv: { timestamps, open, high, low, close, volume },
  };
}

export function computeSmaJs(prices: Float64Array, period: number, out: Float64Array): void {
  const n = prices.length;
  if (n === 0) return;

  if (period === 0 || period > n) {
    out.fill(Number.NaN);
    return;
  }

  const warmup = period - 1;
  out.fill(Number.NaN, 0, warmup);

  let windowSum = 0.0;
  for (let i = 0; i < period; i++) {
    windowSum += prices[i];
  }

  const invPeriod = 1.0 / period;
  out[warmup] = windowSum * invPeriod;

  for (let i = period; i < n; i++) {
    windowSum += prices[i] - prices[i - period];
    out[i] = windowSum * invPeriod;
  }
}

export function computeEmaJs(prices: Float64Array, period: number, out: Float64Array): void {
  const n = prices.length;
  if (n === 0) return;

  if (period === 0 || period > n) {
    out.fill(Number.NaN);
    return;
  }

  const warmup = period - 1;
  out.fill(Number.NaN, 0, warmup);

  let seedSum = 0.0;
  for (let i = 0; i < period; i++) {
    seedSum += prices[i];
  }

  let ema = seedSum / period;
  out[warmup] = ema;

  const alpha = 2.0 / (period + 1);
  for (let i = period; i < n; i++) {
    ema += alpha * (prices[i] - ema);
    out[i] = ema;
  }
}

function rsiFromAverages(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0.0) {
    return avgGain === 0.0 ? 50.0 : 100.0;
  }
  const rs = avgGain / avgLoss;
  return 100.0 - 100.0 / (1.0 + rs);
}

export function computeRsiJs(prices: Float64Array, period: number, out: Float64Array): void {
  const n = prices.length;
  if (n === 0) return;

  if (period === 0 || period >= n) {
    out.fill(Number.NaN);
    return;
  }

  out.fill(Number.NaN, 0, period);

  let gainSum = 0.0;
  let lossSum = 0.0;
  for (let i = 1; i <= period; i++) {
    const delta = prices[i] - prices[i - 1];
    if (delta > 0.0) {
      gainSum += delta;
    } else if (delta < 0.0) {
      lossSum -= delta;
    }
  }

  const invPeriod = 1.0 / period;
  const decay = period - 1;
  let avgGain = gainSum * invPeriod;
  let avgLoss = lossSum * invPeriod;
  out[period] = rsiFromAverages(avgGain, avgLoss);

  for (let i = period + 1; i < n; i++) {
    const delta = prices[i] - prices[i - 1];
    const gain = delta > 0.0 ? delta : 0.0;
    const loss = delta < 0.0 ? -delta : 0.0;

    avgGain = (avgGain * decay + gain) * invPeriod;
    avgLoss = (avgLoss * decay + loss) * invPeriod;
    out[i] = rsiFromAverages(avgGain, avgLoss);
  }
}

export function computeBollingerBandsJs(
  prices: Float64Array,
  period: number,
  stdMultiplier: number,
  upper: Float64Array,
  middle: Float64Array,
  lower: Float64Array
): void {
  const n = prices.length;
  if (n === 0) return;

  if (period === 0 || period > n || !Number.isFinite(stdMultiplier) || stdMultiplier < 0.0) {
    upper.fill(Number.NaN);
    middle.fill(Number.NaN);
    lower.fill(Number.NaN);
    return;
  }

  const warmup = period - 1;
  upper.fill(Number.NaN, 0, warmup);
  middle.fill(Number.NaN, 0, warmup);
  lower.fill(Number.NaN, 0, warmup);

  const base = prices[0];
  const invPeriod = 1.0 / period;

  let sumD = 0.0;
  let sumD2 = 0.0;
  for (let i = 0; i < period; i++) {
    const d = prices[i] - base;
    sumD += d;
    sumD2 += d * d;
  }

  const writeBand = (idx: number) => {
    const meanD = sumD * invPeriod;
    const mid = base + meanD;
    const variance = Math.max(0.0, sumD2 * invPeriod - meanD * meanD);
    const halfWidth = stdMultiplier * Math.sqrt(variance);
    middle[idx] = mid;
    upper[idx] = mid + halfWidth;
    lower[idx] = mid - halfWidth;
  };

  writeBand(warmup);

  for (let i = period; i < n; i++) {
    const dAdd = prices[i] - base;
    const dRem = prices[i - period] - base;
    sumD += dAdd - dRem;
    sumD2 += dAdd * dAdd - dRem * dRem;
    writeBand(i);
  }
}

export function validateStrategyConfigJs(config: StrategyConfig): string {
  if (!Number.isFinite(config.initialCapital) || config.initialCapital <= 0.0) {
    return 'initial_capital must be a positive finite number';
  }
  if (
    !Number.isFinite(config.commissionRate) ||
    config.commissionRate < 0.0 ||
    config.commissionRate >= 1.0
  ) {
    return 'commission_rate must be in [0, 1)';
  }
  if (
    !Number.isFinite(config.slippageRate) ||
    config.slippageRate < 0.0 ||
    config.slippageRate >= 1.0
  ) {
    return 'slippage_rate must be in [0, 1)';
  }
  if (
    !Number.isFinite(config.stopLossPct) ||
    config.stopLossPct < 0.0 ||
    config.stopLossPct >= 1.0
  ) {
    return 'stop_loss_pct must be in [0, 1)';
  }
  if (!Number.isFinite(config.takeProfitPct) || config.takeProfitPct < 0.0) {
    return 'take_profit_pct must be >= 0';
  }

  switch (config.type) {
    case 'ma_crossover':
      if (config.fastPeriod < 1 || config.slowPeriod <= config.fastPeriod) {
        return 'MaCrossover requires 1 <= fast_period < slow_period';
      }
      break;
    case 'rsi_reversion':
      if (config.fastPeriod < 1) {
        return 'RsiReversion requires fast_period (RSI period) >= 1';
      }
      if (
        !Number.isFinite(config.thresholdLow) ||
        !Number.isFinite(config.thresholdHigh) ||
        config.thresholdLow < 0.0 ||
        config.thresholdHigh > 100.0 ||
        config.thresholdLow >= config.thresholdHigh
      ) {
        return 'RsiReversion requires 0 <= threshold_low < threshold_high <= 100';
      }
      break;
    case 'bollinger_breakout':
      if (config.fastPeriod < 2) {
        return 'BollingerBreakout requires fast_period (BB period) >= 2';
      }
      if (!Number.isFinite(config.bbStdDev) || config.bbStdDev <= 0.0) {
        return 'BollingerBreakout requires bb_std_dev > 0';
      }
      break;
  }

  return '';
}

function generateSignalsJs(
  ohlcv: OhlcvColumns,
  config: StrategyConfig,
  scratch: JsStrategyScratch
): void {
  const n = ohlcv.close.length;
  scratch.signals.fill(0);
  if (n === 0) return;

  const closes = ohlcv.close;
  const signals = scratch.signals;

  if (config.type === 'ma_crossover') {
    computeSmaJs(closes, config.fastPeriod, scratch.indicatorA);
    computeSmaJs(closes, config.slowPeriod, scratch.indicatorB);
    const fast = scratch.indicatorA;
    const slow = scratch.indicatorB;

    for (let i = 1; i < n; i++) {
      const fPrev = fast[i - 1];
      const sPrev = slow[i - 1];
      const fCurr = fast[i];
      const sCurr = slow[i];
      if (Number.isNaN(fPrev) || Number.isNaN(sPrev) || Number.isNaN(fCurr) || Number.isNaN(sCurr)) {
        continue;
      }
      if (fPrev <= sPrev && fCurr > sCurr) {
        signals[i] = 1;
      } else if (fPrev >= sPrev && fCurr < sCurr) {
        signals[i] = -1;
      }
    }
  } else if (config.type === 'rsi_reversion') {
    computeRsiJs(closes, config.fastPeriod, scratch.indicatorA);
    const rsi = scratch.indicatorA;
    for (let i = 0; i < n; i++) {
      const r = rsi[i];
      if (Number.isNaN(r)) continue;
      if (r <= config.thresholdLow) {
        signals[i] = 1;
      } else if (r >= config.thresholdHigh) {
        signals[i] = -1;
      }
    }
  } else {
    computeBollingerBandsJs(
      closes,
      config.fastPeriod,
      config.bbStdDev,
      scratch.bollingerUpper,
      scratch.bollingerMiddle,
      scratch.bollingerLower
    );
    const upper = scratch.bollingerUpper;
    const lower = scratch.bollingerLower;
    for (let i = 0; i < n; i++) {
      const u = upper[i];
      const l = lower[i];
      if (Number.isNaN(u) || Number.isNaN(l)) continue;
      if (closes[i] > u) {
        signals[i] = 1;
      } else if (closes[i] < l) {
        signals[i] = -1;
      }
    }
  }
}

function estimatePeriodsPerYear(timestamps: Float64Array): number {
  const n = timestamps.length;
  if (n < 2) return 252.0;
  const totalSpan = timestamps[n - 1] - timestamps[0];
  const avgDt = totalSpan / (n - 1);
  if (avgDt <= 0.0) return 252.0;
  return SECONDS_PER_YEAR / avgDt;
}

interface InternalBacktestResult {
  metrics: PerformanceMetrics;
  trades: Trade[];
  equityCurve: Float64Array;
}

function runBacktestInternal(
  ohlcv: OhlcvColumns,
  config: StrategyConfig,
  scratch: JsStrategyScratch,
  recordEquityCurve: boolean
): InternalBacktestResult {
  const tStart = nowMs();

  const err = validateStrategyConfigJs(config);
  if (err) {
    throw new Error(err);
  }

  const n = ohlcv.close.length;
  if (n < 2) {
    throw new Error('TimeSeries must contain at least 2 bars to run a backtest');
  }

  ensureScratchCapacity(scratch, n);
  generateSignalsJs(ohlcv, config, scratch);

  const equityCurve = recordEquityCurve ? new Float64Array(n) : new Float64Array(0);
  const trades: Trade[] = [];

  const opens = ohlcv.open;
  const highs = ohlcv.high;
  const lows = ohlcv.low;
  const closes = ohlcv.close;
  const signals = scratch.signals;

  const buySlip = 1.0 + config.slippageRate;
  const sellSlip = 1.0 - config.slippageRate;
  const feeRate = config.commissionRate;
  const hasSl = config.stopLossPct > 0.0;
  const hasTp = config.takeProfitPct > 0.0;

  let cash = config.initialCapital;
  let inPosition = false;
  let quantity = 0.0;
  let entryPrice = 0.0;
  let entryCost = 0.0;
  let entryIndex = 0;
  let slPrice = 0.0;
  let tpPrice = 0.0;

  let peakEquity = config.initialCapital;
  let maxDrawdown = 0.0;
  let prevEquity = config.initialCapital;
  let returnCount = 0;
  let returnMean = 0.0;
  let returnM2 = 0.0;

  let winningTrades = 0;
  let grossProfit = 0.0;
  let grossLoss = 0.0;

  const closePosition = (exitIdx: number, rawExitPrice: number, reason: ExitReason) => {
    const execExit = rawExitPrice * sellSlip;
    const grossProceeds = quantity * execExit;
    const netProceeds = grossProceeds * (1.0 - feeRate);
    const pnl = netProceeds - entryCost;
    const returnPct = entryCost > 0.0 ? (pnl / entryCost) * 100.0 : 0.0;

    if (pnl > 0.0) {
      winningTrades++;
      grossProfit += pnl;
    } else if (pnl < 0.0) {
      grossLoss += -pnl;
    }

    trades.push({
      entryIndex,
      exitIndex: exitIdx,
      entryPrice,
      exitPrice: execExit,
      quantity,
      pnl,
      returnPct,
      exitReason: reason,
    });

    cash = netProceeds;
    quantity = 0.0;
    entryPrice = 0.0;
    entryCost = 0.0;
    inPosition = false;
  };

  for (let i = 0; i < n; i++) {
    // 1. Execute signal generated at bar (i - 1) close on bar i open (no look-ahead bias).
    if (i > 0) {
      const prevSignal = signals[i - 1];
      if (!inPosition && prevSignal === 1 && cash > 0.0) {
        const execEntry = opens[i] * buySlip;
        if (execEntry > 0.0) {
          quantity = cash / (execEntry * (1.0 + feeRate));
          entryPrice = execEntry;
          entryCost = cash;
          entryIndex = i;
          cash = 0.0;
          inPosition = true;
          slPrice = hasSl ? entryPrice * (1.0 - config.stopLossPct) : 0.0;
          tpPrice = hasTp ? entryPrice * (1.0 + config.takeProfitPct) : 0.0;
        }
      } else if (inPosition && prevSignal === -1) {
        closePosition(i, opens[i], 0);
      }
    }

    // 2. Intra-bar Stop-Loss / Take-Profit check (conservative priority: Stop-Loss first).
    if (inPosition) {
      const hitSl = hasSl && lows[i] <= slPrice;
      const hitTp = hasTp && highs[i] >= tpPrice;

      if (hitSl) {
        closePosition(i, Math.min(opens[i], slPrice), 1);
      } else if (hitTp) {
        closePosition(i, Math.max(opens[i], tpPrice), 2);
      }
    }

    // 3. Force-close any open position on the final bar close.
    if (i === n - 1 && inPosition) {
      closePosition(i, closes[i], 3);
    }

    // 4. Mark-to-market equity, drawdown, and Welford online return stats.
    const equity = inPosition ? cash + quantity * closes[i] : cash;
    if (recordEquityCurve) {
      equityCurve[i] = equity;
    }

    if (equity > peakEquity) {
      peakEquity = equity;
    } else if (peakEquity > 0.0) {
      const dd = (peakEquity - equity) / peakEquity;
      if (dd > maxDrawdown) {
        maxDrawdown = dd;
      }
    }

    if (i > 0 && prevEquity > 0.0) {
      const barRet = (equity - prevEquity) / prevEquity;
      returnCount++;
      const delta = barRet - returnMean;
      returnMean += delta / returnCount;
      returnM2 += delta * (barRet - returnMean);
    }
    prevEquity = equity;
  }

  const totalTrades = trades.length;
  let winRatePct = 0.0;
  let profitFactor = 0.0;
  if (totalTrades > 0) {
    winRatePct = (winningTrades / totalTrades) * 100.0;
    if (grossLoss > 0.0) {
      profitFactor = grossProfit / grossLoss;
    } else if (grossProfit > 0.0) {
      profitFactor = PROFIT_FACTOR_CAP;
    }
  }

  let sharpeRatio = 0.0;
  if (returnCount >= 2) {
    const variance = returnM2 / (returnCount - 1);
    if (variance > 1e-24) {
      const periodsPerYear = estimatePeriodsPerYear(ohlcv.timestamps);
      sharpeRatio = (returnMean / Math.sqrt(variance)) * Math.sqrt(periodsPerYear);
    }
  }

  const metrics: PerformanceMetrics = {
    finalEquity: cash,
    netReturnPct: ((cash - config.initialCapital) / config.initialCapital) * 100.0,
    maxDrawdownPct: maxDrawdown * 100.0,
    sharpeRatio,
    winRatePct,
    profitFactor,
    totalTrades,
    computeTimeMs: nowMs() - tStart,
  };

  return { metrics, trades, equityCurve };
}

function applyGridParamMut(cfg: StrategyConfig, param: GridParam, value: number): void {
  switch (param) {
    case 'fastPeriod':
      cfg.fastPeriod = Math.round(value);
      break;
    case 'slowPeriod':
      cfg.slowPeriod = Math.round(value);
      break;
    case 'thresholdLow':
      cfg.thresholdLow = value;
      break;
    case 'thresholdHigh':
      cfg.thresholdHigh = value;
      break;
    case 'bbStdDev':
      cfg.bbStdDev = value;
      break;
    case 'stopLossPct':
      cfg.stopLossPct = value;
      break;
    case 'takeProfitPct':
      cfg.takeProfitPct = value;
      break;
  }
}

function extractMetric(metrics: PerformanceMetrics, metric: OptimizationMetric): number {
  switch (metric) {
    case 'netReturnPct':
      return metrics.netReturnPct;
    case 'sharpeRatio':
      return metrics.sharpeRatio;
    case 'profitFactor':
      return metrics.profitFactor;
  }
}

export class JsReferenceEngine {
  private ohlcv: OhlcvColumns | null = null;
  private scratch: JsStrategyScratch = createScratch(0);

  loadCsv(csvText: string): LoadDatasetResponse {
    const parsed = parseCsvJs(csvText);
    this.ohlcv = parsed.ohlcv;
    ensureScratchCapacity(this.scratch, parsed.ohlcv.close.length);
    return parsed;
  }

  setOhlcv(ohlcv: OhlcvColumns): void {
    this.ohlcv = ohlcv;
    ensureScratchCapacity(this.scratch, ohlcv.close.length);
  }

  hasData(): boolean {
    return this.ohlcv !== null && this.ohlcv.close.length > 0;
  }

  runBacktest(config: StrategyConfig): BacktestResponse {
    if (!this.ohlcv) {
      throw new Error('No dataset loaded in Pure JS engine');
    }

    const res = runBacktestInternal(this.ohlcv, config, this.scratch, true);
    return {
      metrics: res.metrics,
      trades: res.trades,
      equityCurve: res.equityCurve,
      overlays: {
        indicatorA: this.scratch.indicatorA.slice(),
        indicatorB: this.scratch.indicatorB.slice(),
        bollingerUpper: this.scratch.bollingerUpper.slice(),
        bollingerMiddle: this.scratch.bollingerMiddle.slice(),
        bollingerLower: this.scratch.bollingerLower.slice(),
      },
    };
  }

  runGridSearch(request: GridSearchRequest): GridSearchResponse {
    const tStart = nowMs();

    if (!this.ohlcv || this.ohlcv.close.length < 2) {
      throw new Error('TimeSeries must contain at least 2 bars for grid search');
    }
    if (request.xValues.length === 0 || request.yValues.length === 0) {
      throw new Error('Grid search axes must be non-empty');
    }
    if (request.xParam === request.yParam) {
      throw new Error('Grid search x_param and y_param must be distinct');
    }

    const rows = request.yValues.length;
    const cols = request.xValues.length;
    if (rows * cols > MAX_GRID_CELLS) {
      throw new Error('Grid search exceeds maximum allowed cell count (10,000)');
    }

    ensureScratchCapacity(this.scratch, this.ohlcv.close.length);

    const scores = new Float64Array(rows * cols);
    scores.fill(Number.NaN);

    let hasBest = false;
    let bestRow = 0;
    let bestCol = 0;
    let bestScore = 0.0;
    let bestConfig: StrategyConfig = { ...request.baseConfig };
    let validEvaluations = 0;
    let skippedEvaluations = 0;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cellCfg: StrategyConfig = { ...request.baseConfig };
        applyGridParamMut(cellCfg, request.yParam, request.yValues[r]);
        applyGridParamMut(cellCfg, request.xParam, request.xValues[c]);

        if (validateStrategyConfigJs(cellCfg).length > 0) {
          skippedEvaluations++;
          continue;
        }

        const cellRes = runBacktestInternal(this.ohlcv, cellCfg, this.scratch, false);
        const score = extractMetric(cellRes.metrics, request.metric);
        scores[r * cols + c] = score;
        validEvaluations++;

        if (Number.isFinite(score) && (!hasBest || score > bestScore)) {
          hasBest = true;
          bestRow = r;
          bestCol = c;
          bestScore = score;
          bestConfig = cellCfg;
        }
      }
    }

    return {
      rows,
      cols,
      scores,
      hasBest,
      bestRow,
      bestCol,
      bestScore,
      bestConfig,
      validEvaluations,
      skippedEvaluations,
      computeTimeMs: nowMs() - tStart,
    };
  }
}
