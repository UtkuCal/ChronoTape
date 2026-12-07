import type {
  GridParam,
  OptimizationMetric,
  StrategyConfig,
  StrategyType,
} from '../types/engine';

export type GridAxisMode = 'strategy' | 'risk';
export type GridResolution = 10 | 15 | 20;

export interface GridAxisPreset {
  xParam: GridParam;
  xLabel: string;
  xValues: number[];
  yParam: GridParam;
  yLabel: string;
  yValues: number[];
}

function linspaceInt(min: number, max: number, count: number): number[] {
  if (count <= 1) return [Math.round(min)];
  const out: number[] = [];
  const step = (max - min) / (count - 1);
  for (let i = 0; i < count; i++) {
    const val = Math.round(min + step * i);
    if (out.length === 0 || out[out.length - 1] !== val) {
      out.push(val);
    }
  }
  return out;
}

function linspaceFloat(min: number, max: number, count: number, decimals: number): number[] {
  if (count <= 1) return [Number(min.toFixed(decimals))];
  const out: number[] = [];
  const step = (max - min) / (count - 1);
  for (let i = 0; i < count; i++) {
    out.push(Number((min + step * i).toFixed(decimals)));
  }
  return out;
}

export function buildGridPreset(
  strategyType: StrategyType,
  axisMode: GridAxisMode,
  resolution: GridResolution
): GridAxisPreset {
  if (axisMode === 'risk') {
    return {
      xParam: 'stopLossPct',
      xLabel: 'STOP-LOSS %',
      xValues: linspaceFloat(0.01, 0.2, resolution, 4),
      yParam: 'takeProfitPct',
      yLabel: 'TAKE-PROFIT %',
      yValues: linspaceFloat(0.02, 0.4, resolution, 4),
    };
  }

  switch (strategyType) {
    case 'ma_crossover':
      return {
        xParam: 'fastPeriod',
        xLabel: 'FAST SMA',
        xValues: linspaceInt(4, 61, resolution),
        yParam: 'slowPeriod',
        yLabel: 'SLOW SMA',
        yValues: linspaceInt(12, 183, resolution),
      };
    case 'rsi_reversion':
      return {
        xParam: 'thresholdLow',
        xLabel: 'OVERSOLD (BUY)',
        xValues: linspaceInt(10, 48, resolution),
        yParam: 'thresholdHigh',
        yLabel: 'OVERBOUGHT (SELL)',
        yValues: linspaceInt(52, 90, resolution),
      };
    case 'bollinger_breakout':
      return {
        xParam: 'fastPeriod',
        xLabel: 'BB PERIOD',
        xValues: linspaceInt(6, 63, resolution),
        yParam: 'bbStdDev',
        yLabel: 'STD DEV (σ)',
        yValues: linspaceFloat(0.8, 3.65, resolution, 2),
      };
  }
}

export function formatGridParamValue(param: GridParam, value: number): string {
  switch (param) {
    case 'fastPeriod':
    case 'slowPeriod':
    case 'thresholdLow':
    case 'thresholdHigh':
      return `${Math.round(value)}`;
    case 'bbStdDev':
      return `${value.toFixed(2)}σ`;
    case 'stopLossPct':
    case 'takeProfitPct':
      return `${(value * 100).toFixed(1)}%`;
  }
}

export function applyGridParam(
  cfg: StrategyConfig,
  param: GridParam,
  value: number
): StrategyConfig {
  switch (param) {
    case 'fastPeriod':
      return { ...cfg, fastPeriod: Math.round(value) };
    case 'slowPeriod':
      return { ...cfg, slowPeriod: Math.round(value) };
    case 'thresholdLow':
      return { ...cfg, thresholdLow: value };
    case 'thresholdHigh':
      return { ...cfg, thresholdHigh: value };
    case 'bbStdDev':
      return { ...cfg, bbStdDev: Math.round(value * 100) / 100 };
    case 'stopLossPct':
      return { ...cfg, stopLossPct: Math.round(value * 10000) / 10000 };
    case 'takeProfitPct':
      return { ...cfg, takeProfitPct: Math.round(value * 10000) / 10000 };
  }
}

export function getGridParamValue(cfg: StrategyConfig, param: GridParam): number {
  switch (param) {
    case 'fastPeriod':
      return cfg.fastPeriod;
    case 'slowPeriod':
      return cfg.slowPeriod;
    case 'thresholdLow':
      return cfg.thresholdLow;
    case 'thresholdHigh':
      return cfg.thresholdHigh;
    case 'bbStdDev':
      return cfg.bbStdDev;
    case 'stopLossPct':
      return cfg.stopLossPct;
    case 'takeProfitPct':
      return cfg.takeProfitPct;
  }
}

export function formatMetricScore(metric: OptimizationMetric, score: number): string {
  if (!Number.isFinite(score)) return 'INVALID';
  switch (metric) {
    case 'netReturnPct':
      return `${score >= 0 ? '+' : ''}${score.toFixed(2)}%`;
    case 'sharpeRatio':
      return score.toFixed(2);
    case 'profitFactor':
      return score >= 999.9 ? '999+' : score.toFixed(2);
  }
}

export function metricLabel(metric: OptimizationMetric): string {
  switch (metric) {
    case 'netReturnPct':
      return 'NET RETURN';
    case 'sharpeRatio':
      return 'SHARPE';
    case 'profitFactor':
      return 'PROFIT FACTOR';
  }
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

function lerpRgb(
  c1: readonly [number, number, number],
  c2: readonly [number, number, number],
  t: number
): string {
  const clamped = Math.max(0, Math.min(1, t));
  return `rgb(${lerpChannel(c1[0], c2[0], clamped)}, ${lerpChannel(c1[1], c2[1], clamped)}, ${lerpChannel(c1[2], c2[2], clamped)})`;
}

const C_DEEP_RED = [127, 29, 29] as const;
const C_MID_RED = [220, 38, 38] as const;
const C_NEUTRAL = [30, 34, 43] as const;
const C_DARK_GREEN = [6, 95, 70] as const;
const C_EMERALD = [16, 185, 129] as const;
const C_AMBER = [245, 158, 11] as const;

export function scoreToHeatmapColor(
  score: number,
  minVal: number,
  maxVal: number,
  metric: OptimizationMetric
): string {
  const pivot = metric === 'profitFactor' ? 1.0 : 0.0;

  if (score < pivot) {
    const negSpan = Math.max(1e-6, pivot - Math.min(minVal, pivot - 1e-6));
    const t = Math.max(0, Math.min(1, (pivot - score) / negSpan));
    return t < 0.55 ? lerpRgb(C_NEUTRAL, C_MID_RED, t / 0.55) : lerpRgb(C_MID_RED, C_DEEP_RED, (t - 0.55) / 0.45);
  }

  const posSpan = Math.max(1e-6, Math.max(maxVal, pivot + 1e-6) - pivot);
  const t = Math.max(0, Math.min(1, (score - pivot) / posSpan));
  if (t < 0.45) {
    return lerpRgb(C_NEUTRAL, C_DARK_GREEN, t / 0.45);
  }
  if (t < 0.84) {
    return lerpRgb(C_DARK_GREEN, C_EMERALD, (t - 0.45) / 0.39);
  }
  return lerpRgb(C_EMERALD, C_AMBER, (t - 0.84) / 0.16);
}
