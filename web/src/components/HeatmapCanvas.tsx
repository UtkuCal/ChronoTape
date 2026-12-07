import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';

import type {
  GridSearchResponse,
  OptimizationMetric,
  StrategyConfig,
} from '../types/engine';
import {
  applyGridParam,
  formatGridParamValue,
  formatMetricScore,
  getGridParamValue,
  metricLabel,
  scoreToHeatmapColor,
  type GridAxisMode,
  type GridAxisPreset,
  type GridResolution,
} from '../utils/gridPresets';

export interface HeatmapCanvasProps {
  preset: GridAxisPreset;
  result: GridSearchResponse | null;
  strategyConfig: StrategyConfig;
  metric: OptimizationMetric;
  axisMode: GridAxisMode;
  resolution: GridResolution;
  isRunning: boolean;
  error: string | null;
  onChangeMetric: (metric: OptimizationMetric) => void;
  onChangeAxisMode: (mode: GridAxisMode) => void;
  onChangeResolution: (res: GridResolution) => void;
  onRunSweep: () => void;
  onApplyConfig: (next: StrategyConfig) => void;
}

interface HoverCell {
  row: number;
  col: number;
  clientX: number;
  clientY: number;
}

const PAD_LEFT = 62;
const PAD_RIGHT = 18;
const PAD_TOP = 14;
const PAD_BOTTOM = 44;

const METRIC_OPTIONS: readonly { id: OptimizationMetric; label: string }[] = [
  { id: 'netReturnPct', label: 'NET RET %' },
  { id: 'sharpeRatio', label: 'SHARPE' },
  { id: 'profitFactor', label: 'PROFIT FACTOR' },
];

const RESOLUTIONS: readonly GridResolution[] = [10, 15, 20];

function findClosestIndex(values: number[], target: number): number | null {
  if (values.length === 0) return null;
  let bestIdx = 0;
  let bestDist = Math.abs(values[0] - target);
  for (let i = 1; i < values.length; i++) {
    const d = Math.abs(values[i] - target);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  // Only highlight active cell if current slider value actually matches a grid tick closely.
  const step = values.length > 1 ? Math.abs(values[1] - values[0]) : 1;
  return bestDist <= Math.max(1e-4, step * 0.25) ? bestIdx : null;
}

export function HeatmapCanvas({
  preset,
  result,
  strategyConfig,
  metric,
  axisMode,
  resolution,
  isRunning,
  error,
  onChangeMetric,
  onChangeAxisMode,
  onChangeResolution,
  onRunSweep,
  onApplyConfig,
}: HeatmapCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<HoverCell | null>(null);

  // Compute finite score bounds for diverging color ramp.
  const scoreBounds = useMemo(() => {
    if (!result || result.scores.length === 0) {
      return { min: -10, max: 10, hasFinite: false };
    }
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < result.scores.length; i++) {
      const v = result.scores[i];
      if (!Number.isFinite(v)) continue;
      // Clamp Profit Factor cap (999.99) softly when computing scale so normal cells retain contrast.
      const scaled = metric === 'profitFactor' ? Math.min(v, 10) : v;
      if (scaled < min) min = scaled;
      if (scaled > max) max = scaled;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return { min: -10, max: 10, hasFinite: false };
    }
    return { min, max, hasFinite: true };
  }, [result, metric]);

  const activeCoords = useMemo(() => {
    const xVal = getGridParamValue(strategyConfig, preset.xParam);
    const yVal = getGridParamValue(strategyConfig, preset.yParam);
    const col = findClosestIndex(preset.xValues, xVal);
    const row = findClosestIndex(preset.yValues, yVal);
    return col !== null && row !== null ? { row, col } : null;
  }, [strategyConfig, preset]);

  // Observe container dimensions for crisp HiDPI resizing (RAF-wrapped to prevent observer loops).
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    let rafId = 0;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      if (w <= 0 || h <= 0) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      });
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  // Render Canvas 2D heatmap matrix, axes, hatches, and highlights.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#090a0d';
    ctx.fillRect(0, 0, size.width, size.height);

    const plotW = size.width - PAD_LEFT - PAD_RIGHT;
    const plotH = size.height - PAD_TOP - PAD_BOTTOM;
    if (plotW <= 20 || plotH <= 20) return;

    const rows = result?.rows ?? preset.yValues.length;
    const cols = result?.cols ?? preset.xValues.length;
    if (rows === 0 || cols === 0) return;

    const cellW = plotW / cols;
    const cellH = plotH / rows;
    const gap = cellW > 14 && cellH > 12 ? 1 : 0;
    const showCellText = cellW >= 46 && cellH >= 20;

    // Draw outer plot border
    ctx.strokeStyle = '#1e222b';
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD_LEFT - 0.5, PAD_TOP - 0.5, plotW + 1, plotH + 1);

    // Draw cells (Cartesian: r = 0 at bottom, r = rows - 1 at top)
    for (let r = 0; r < rows; r++) {
      const y = PAD_TOP + (rows - 1 - r) * cellH;
      for (let c = 0; c < cols; c++) {
        const x = PAD_LEFT + c * cellW;
        const w = Math.max(1, cellW - gap);
        const h = Math.max(1, cellH - gap);

        const idx = r * cols + c;
        const score = result && idx < result.scores.length ? result.scores[idx] : Number.NaN;

        if (!Number.isFinite(score)) {
          ctx.fillStyle = '#0d0f14';
          ctx.fillRect(x, y, w, h);

          // Crisp diagonal hatch indicating invalid parameter combo (e.g. fast >= slow)
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();
          ctx.strokeStyle = '#1b1f29';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x - h, y + h);
          ctx.lineTo(x + w, y - w);
          ctx.moveTo(x, y + h);
          ctx.lineTo(x + w, y);
          ctx.stroke();
          ctx.restore();
          continue;
        }

        const scaledScore = metric === 'profitFactor' ? Math.min(score, 10) : score;
        ctx.fillStyle = scoreToHeatmapColor(
          scaledScore,
          scoreBounds.min,
          scoreBounds.max,
          metric
        );
        ctx.fillRect(x, y, w, h);

        if (showCellText) {
          ctx.fillStyle = 'rgba(229, 231, 235, 0.92)';
          ctx.font = "10px 'JetBrains Mono', Consolas, monospace";
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const shortTxt =
            metric === 'netReturnPct'
              ? `${score >= 0 ? '+' : ''}${score.toFixed(0)}%`
              : score >= 999.9
                ? '999+'
                : score.toFixed(1);
          ctx.fillText(shortTxt, x + w / 2, y + h / 2);
        }
      }
    }

    // Highlight active strategy cell (white crisp frame)
    if (activeCoords && activeCoords.row < rows && activeCoords.col < cols) {
      const ax = PAD_LEFT + activeCoords.col * cellW;
      const ay = PAD_TOP + (rows - 1 - activeCoords.row) * cellH;
      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(ax + 1, ay + 1, Math.max(1, cellW - gap - 2), Math.max(1, cellH - gap - 2));
    }

    // Highlight best cell (amber double accent frame + corner dot)
    if (result && result.hasBest && result.bestRow < rows && result.bestCol < cols) {
      const bx = PAD_LEFT + result.bestCol * cellW;
      const by = PAD_TOP + (rows - 1 - result.bestRow) * cellH;
      const bw = Math.max(1, cellW - gap);
      const bh = Math.max(1, cellH - gap);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx + 1, by + 1, Math.max(1, bw - 2), Math.max(1, bh - 2));
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(bx + bw - 5, by + 1, 4, 4);
    }

    // Highlight hovered cell
    if (hovered && hovered.row < rows && hovered.col < cols) {
      const hx = PAD_LEFT + hovered.col * cellW;
      const hy = PAD_TOP + (rows - 1 - hovered.row) * cellH;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(hx + 0.5, hy + 0.5, Math.max(1, cellW - gap - 1), Math.max(1, cellH - gap - 1));
    }

    // Draw X-axis tick labels
    ctx.font = "10px 'JetBrains Mono', Consolas, monospace";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xLabelEvery = Math.max(1, Math.ceil(38 / cellW));
    for (let c = 0; c < cols; c++) {
      const isHoveredCol = hovered?.col === c;
      if (!isHoveredCol && c % xLabelEvery !== 0 && c !== cols - 1) continue;
      const cx = PAD_LEFT + (c + 0.5) * cellW;
      ctx.fillStyle = isHoveredCol ? '#fbbf24' : '#8b93a6';
      ctx.fillText(
        formatGridParamValue(preset.xParam, preset.xValues[c] ?? 0),
        cx,
        PAD_TOP + plotH + 6
      );
    }

    // X-axis title
    ctx.fillStyle = '#9aa3b5';
    ctx.font = "600 10px 'JetBrains Mono', Consolas, monospace";
    ctx.textAlign = 'center';
    ctx.fillText(preset.xLabel, PAD_LEFT + plotW / 2, PAD_TOP + plotH + 24);

    // Draw Y-axis tick labels guaranteeing the top row renders cleanly without crowding neighbors.
    ctx.font = "10px 'JetBrains Mono', Consolas, monospace";
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const yLabelEvery = Math.max(1, Math.ceil(18 / cellH));
    const hoveredCy =
      hovered !== null ? PAD_TOP + (rows - 1 - hovered.row + 0.5) * cellH : Number.NaN;
    const topCy = PAD_TOP + 0.5 * cellH;
    let lastDrawnCy = Number.POSITIVE_INFINITY;

    for (let r = 0; r < rows; r++) {
      const isHoveredRow = hovered?.row === r;
      const isTopRow = r === rows - 1;
      const cy = PAD_TOP + (rows - 1 - r + 0.5) * cellH;
      if (!isHoveredRow) {
        if (!isTopRow) {
          if (r % yLabelEvery !== 0) continue;
          if (Math.abs(cy - lastDrawnCy) < 14) continue;
          // Reserve vertical clearance so the top-most tick (e.g. 40.0% / 183) always renders cleanly.
          if (Math.abs(cy - topCy) < 14) continue;
        }
        if (Number.isFinite(hoveredCy) && Math.abs(cy - hoveredCy) < 14) continue;
      }
      ctx.fillStyle = isHoveredRow ? '#fbbf24' : '#8b93a6';
      ctx.fillText(
        formatGridParamValue(preset.yParam, preset.yValues[r] ?? 0),
        PAD_LEFT - 8,
        cy
      );
      lastDrawnCy = cy;
    }

    // Y-axis rotated title
    ctx.save();
    ctx.translate(14, PAD_TOP + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#9aa3b5';
    ctx.font = "600 10px 'JetBrains Mono', Consolas, monospace";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(preset.yLabel, 0, 0);
    ctx.restore();
  }, [size, result, preset, metric, scoreBounds, activeCoords, hovered]);

  const hitTestCell = useCallback(
    (event: MouseEvent<HTMLCanvasElement>): HoverCell | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;

      const plotW = size.width - PAD_LEFT - PAD_RIGHT;
      const plotH = size.height - PAD_TOP - PAD_BOTTOM;
      if (px < PAD_LEFT || px > PAD_LEFT + plotW || py < PAD_TOP || py > PAD_TOP + plotH) {
        return null;
      }

      const rows = result?.rows ?? preset.yValues.length;
      const cols = result?.cols ?? preset.xValues.length;
      if (rows === 0 || cols === 0) return null;

      const col = Math.min(cols - 1, Math.max(0, Math.floor(((px - PAD_LEFT) / plotW) * cols)));
      const rowFromTop = Math.min(
        rows - 1,
        Math.max(0, Math.floor(((py - PAD_TOP) / plotH) * rows))
      );
      const row = rows - 1 - rowFromTop;

      return { row, col, clientX: px, clientY: py };
    },
    [size, result, preset]
  );

  const handleMouseMove = (event: MouseEvent<HTMLCanvasElement>) => {
    setHovered(hitTestCell(event));
  };

  const handleClick = (event: MouseEvent<HTMLCanvasElement>) => {
    if (!result) return;
    const hit = hitTestCell(event);
    if (!hit) return;

    const score = result.scores[hit.row * result.cols + hit.col];
    if (!Number.isFinite(score)) return;

    const xVal = preset.xValues[hit.col];
    const yVal = preset.yValues[hit.row];
    if (xVal === undefined || yVal === undefined) return;

    let next = applyGridParam(strategyConfig, preset.xParam, xVal);
    next = applyGridParam(next, preset.yParam, yVal);
    onApplyConfig(next);
  };

  const hoveredInfo = useMemo(() => {
    if (!hovered) return null;
    const xVal = preset.xValues[hovered.col];
    const yVal = preset.yValues[hovered.row];
    const score =
      result && hovered.row < result.rows && hovered.col < result.cols
        ? result.scores[hovered.row * result.cols + hovered.col]
        : Number.NaN;
    const isBest =
      result?.hasBest && hovered.row === result.bestRow && hovered.col === result.bestCol;
    return { xVal, yVal, score, isBest };
  }, [hovered, preset, result]);

  const evalThroughput =
    result && result.computeTimeMs > 0
      ? Math.round((result.validEvaluations / result.computeTimeMs) * 1000)
      : 0;

  return (
    <div className="flex h-full w-full flex-col bg-[#090a0d]">
      {/* Heatmap Control & Telemetry Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1e222b] bg-[#101217] px-3 py-1.5 font-mono text-[10px] tracking-wider">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-amber-400">2D GRID OPTIMIZER</span>

          {/* Axis Mode Toggle */}
          <div className="flex items-center border border-[#1e222b] bg-[#090a0d]">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => onChangeAxisMode('strategy')}
              className={`px-2 py-0.5 transition-colors ${
                axisMode === 'strategy'
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'text-[#8b93a6] hover:text-[#e5e7eb]'
              }`}
            >
              SIGNAL AXES
            </button>
            <button
              type="button"
              disabled={isRunning}
              onClick={() => onChangeAxisMode('risk')}
              className={`border-l border-[#1e222b] px-2 py-0.5 transition-colors ${
                axisMode === 'risk'
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'text-[#8b93a6] hover:text-[#e5e7eb]'
              }`}
            >
              SL × TP RISK
            </button>
          </div>

          {/* Target Metric Selector */}
          <div className="flex items-center border border-[#1e222b] bg-[#090a0d]">
            {METRIC_OPTIONS.map((opt, idx) => (
              <button
                key={opt.id}
                type="button"
                disabled={isRunning}
                onClick={() => onChangeMetric(opt.id)}
                className={`px-2 py-0.5 transition-colors ${idx > 0 ? 'border-l border-[#1e222b]' : ''} ${
                  metric === opt.id
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'text-[#8b93a6] hover:text-[#e5e7eb]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Grid Resolution Selector */}
          <div className="flex items-center border border-[#1e222b] bg-[#090a0d]">
            {RESOLUTIONS.map((res, idx) => (
              <button
                key={res}
                type="button"
                disabled={isRunning}
                onClick={() => onChangeResolution(res)}
                className={`px-1.5 py-0.5 transition-colors ${idx > 0 ? 'border-l border-[#1e222b]' : ''} ${
                  resolution === res
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'text-[#8b93a6] hover:text-[#e5e7eb]'
                }`}
              >
                {res}×{res}
              </button>
            ))}
          </div>
        </div>

        {/* Right Telemetry + Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {result && (
            <div className="hidden items-center gap-2 text-[#8b93a6] xl:flex">
              <span>
                EVALS{' '}
                <span className="text-[#e5e7eb]">
                  {result.validEvaluations}/{result.rows * result.cols}
                </span>
              </span>
              <span>
                TIME{' '}
                <span className="text-amber-400">{result.computeTimeMs.toFixed(1)} ms</span>
              </span>
              {evalThroughput > 0 && (
                <span className="text-[#737c91]">
                  ({evalThroughput.toLocaleString('en-US')} runs/s)
                </span>
              )}
              {result.hasBest && (
                <span>
                  BEST{' '}
                  <span className="text-emerald-400">
                    {formatMetricScore(metric, result.bestScore)}
                  </span>
                </span>
              )}
            </div>
          )}

          {result?.hasBest && (
            <button
              type="button"
              onClick={() => onApplyConfig(result.bestConfig)}
              className="border border-emerald-500/60 bg-emerald-500/12 px-2 py-0.5 font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
            >
              APPLY BEST
            </button>
          )}

          <button
            type="button"
            disabled={isRunning}
            onClick={onRunSweep}
            className="border border-amber-500/60 bg-amber-500/15 px-2.5 py-0.5 font-semibold text-amber-300 transition-colors hover:bg-amber-500/25 disabled:opacity-50"
          >
            {isRunning ? 'SWEEPING...' : 'RUN SWEEP'}
          </button>
        </div>
      </div>

      {error && (
        <div className="border-b border-rose-500/40 bg-rose-950/30 px-3 py-1.5 font-mono text-[11px] text-rose-200">
          [GRID ERROR] {error}
        </div>
      )}

      {/* Main Canvas Area */}
      <div ref={wrapperRef} className="relative min-h-0 flex-1 w-full select-none">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHovered(null)}
          onClick={handleClick}
          className="block h-full w-full cursor-crosshair"
        />

        {/* Floating Hover Tooltip */}
        {hovered && hoveredInfo && (
          <div
            className="pointer-events-none absolute z-20 border border-[#2c3240] bg-[#101217]/95 px-2.5 py-1.5 font-mono text-[10px] shadow-lg"
            style={{
              left:
                hovered.clientX + 190 > size.width
                  ? Math.max(8, hovered.clientX - 185)
                  : hovered.clientX + 14,
              top:
                hovered.clientY + 86 > size.height
                  ? Math.max(8, hovered.clientY - 78)
                  : hovered.clientY + 14,
            }}
          >
            <div className="flex items-center justify-between gap-4 text-[#8b93a6]">
              <span>{preset.xLabel}</span>
              <span className="text-[#e5e7eb]">
                {formatGridParamValue(preset.xParam, hoveredInfo.xVal ?? 0)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 text-[#8b93a6]">
              <span>{preset.yLabel}</span>
              <span className="text-[#e5e7eb]">
                {formatGridParamValue(preset.yParam, hoveredInfo.yVal ?? 0)}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-4 border-t border-[#1e222b] pt-1">
              <span className="text-[#8b93a6]">{metricLabel(metric)}</span>
              <span
                className={
                  !Number.isFinite(hoveredInfo.score)
                    ? 'text-[#737c91]'
                    : hoveredInfo.score >= (metric === 'profitFactor' ? 1 : 0)
                      ? 'font-semibold text-emerald-400'
                      : 'font-semibold text-rose-400'
                }
              >
                {formatMetricScore(metric, hoveredInfo.score)}
              </span>
            </div>
            <div className="mt-0.5 text-[9px] text-amber-400/90">
              {hoveredInfo.isBest
                ? '★ OPTIMAL CELL · CLICK TO APPLY'
                : Number.isFinite(hoveredInfo.score)
                  ? 'CLICK CELL TO APPLY PARAMS'
                  : 'SKIPPED (INVALID COMBINATION)'}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Color Scale Legend Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#1e222b] bg-[#101217] px-3 py-1 font-mono text-[10px] text-[#8b93a6]">
        <div className="flex items-center gap-2">
          <span>{formatMetricScore(metric, scoreBounds.min)}</span>
          <div
            className="h-2 w-36 border border-[#1e222b]"
            style={{
              background:
                'linear-gradient(90deg, #7f1d1d 0%, #dc2626 22%, #1e222b 48%, #065f46 68%, #10b981 86%, #f59e0b 100%)',
            }}
          />
          <span>{formatMetricScore(metric, scoreBounds.max)}</span>
        </div>

        <div className="flex items-center gap-4 text-[10px] text-[#737c91]">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 border border-amber-400 bg-transparent" />
            BEST
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 border border-[#e5e7eb] bg-transparent" />
            ACTIVE
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 border border-[#2c3240] bg-[#0d0f14]" />
            INVALID
          </span>
          <span className="hidden sm:inline">CLICK ANY VALID CELL TO APPLY TO LIVE CHARTS</span>
        </div>
      </div>
    </div>
  );
}
