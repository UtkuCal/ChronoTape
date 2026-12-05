export type EngineMode = 'wasm' | 'js';

export type StrategyType = 'ma_crossover' | 'rsi_reversion' | 'bollinger_breakout';

export type ExitReason = 0 | 1 | 2 | 3; // 0: Signal, 1: StopLoss, 2: TakeProfit, 3: EndOfData

export type GridParam =
  | 'fastPeriod'
  | 'slowPeriod'
  | 'thresholdLow'
  | 'thresholdHigh'
  | 'bbStdDev'
  | 'stopLossPct'
  | 'takeProfitPct';

export type OptimizationMetric = 'netReturnPct' | 'sharpeRatio' | 'profitFactor';

export interface StrategyConfig {
  type: StrategyType;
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

export interface Trade {
  entryIndex: number;
  exitIndex: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  pnl: number;
  returnPct: number;
  exitReason: ExitReason;
}

export interface PerformanceMetrics {
  finalEquity: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  winRatePct: number;
  profitFactor: number;
  totalTrades: number;
  computeTimeMs: number;
}

export interface DatasetMeta {
  barCount: number;
  startTimestamp: number;
  endTimestamp: number;
  parseTimeMs: number;
  memoryBytes: number;
}

export interface OhlcvColumns {
  timestamps: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

export interface LoadDatasetResponse {
  meta: DatasetMeta;
  ohlcv: OhlcvColumns;
}

export interface IndicatorOverlays {
  indicatorA: Float64Array;
  indicatorB: Float64Array;
  bollingerUpper: Float64Array;
  bollingerMiddle: Float64Array;
  bollingerLower: Float64Array;
}

export interface BacktestResponse {
  metrics: PerformanceMetrics;
  trades: Trade[];
  equityCurve: Float64Array;
  overlays: IndicatorOverlays;
}

export interface GridSearchRequest {
  baseConfig: StrategyConfig;
  xParam: GridParam;
  xValues: number[];
  yParam: GridParam;
  yValues: number[];
  metric: OptimizationMetric;
}

export interface GridSearchResponse {
  rows: number;
  cols: number;
  scores: Float64Array;
  hasBest: boolean;
  bestRow: number;
  bestCol: number;
  bestScore: number;
  bestConfig: StrategyConfig;
  validEvaluations: number;
  skippedEvaluations: number;
  computeTimeMs: number;
}

export const DEFAULT_STRATEGY_CONFIG: StrategyConfig = {
  type: 'ma_crossover',
  fastPeriod: 14,
  slowPeriod: 50,
  thresholdLow: 30,
  thresholdHigh: 70,
  bbStdDev: 2.0,
  initialCapital: 10000,
  commissionRate: 0.001,
  slippageRate: 0.0005,
  stopLossPct: 0.0,
  takeProfitPct: 0.0,
};

export function exitReasonLabel(reason: ExitReason): string {
  switch (reason) {
    case 0:
      return 'Signal';
    case 1:
      return 'Stop-Loss';
    case 2:
      return 'Take-Profit';
    case 3:
      return 'End of Data';
  }
}
