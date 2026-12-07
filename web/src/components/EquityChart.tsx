import {
  AreaSeries,
  BaselineSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type AreaData,
  type AutoscaleInfo,
  type BaselineData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';

export interface EquityChartHandle {
  setVisibleLogicalRange: (range: LogicalRange) => void;
  fitContent: () => void;
}

export interface EquityChartProps {
  timestamps: Float64Array | null;
  equityCurve: Float64Array | null;
  initialCapital: number;
  visibleCount?: number;
  onVisibleLogicalRangeChange?: (range: LogicalRange | null) => void;
}

type ViewMode = 'both' | 'equity' | 'drawdown';

interface EquityReadout {
  index: number;
  time: number;
  equity: number;
  returnPct: number;
  drawdownPct: number;
}

function formatUtcShort(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function formatEquity(val: number): string {
  if (!Number.isFinite(val)) return '—';
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const EquityChart = forwardRef<EquityChartHandle, EquityChartProps>(function EquityChart(
  { timestamps, equityCurve, initialCapital, visibleCount, onVisibleLogicalRangeChange },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const equitySeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const drawdownSeriesRef = useRef<ISeriesApi<'Baseline'> | null>(null);
  const baselinePriceLineRef = useRef<IPriceLine | null>(null);

  const isExternalSyncRef = useRef(false);
  const onRangeChangeRef = useRef(onVisibleLogicalRangeChange);
  onRangeChangeRef.current = onVisibleLogicalRangeChange;

  const timeToIndexRef = useRef<Map<number, number>>(new Map());
  const drawdownsRef = useRef<Float64Array>(new Float64Array(0));
  const fullEquityDataRef = useRef<AreaData<Time>[]>([]);
  const fullDrawdownDataRef = useRef<BaselineData<Time>[]>([]);
  const renderedCountRef = useRef(0);
  const prevSourceRef = useRef<{
    timestamps: Float64Array | null;
    equityCurve: Float64Array | null;
    initialCapital: number;
  } | null>(null);
  const timestampsRef = useRef<Float64Array | null>(timestamps);
  const equityRef = useRef<Float64Array | null>(equityCurve);
  const initialCapitalRef = useRef(initialCapital);

  timestampsRef.current = timestamps;
  equityRef.current = equityCurve;
  initialCapitalRef.current = initialCapital;

  const [viewMode, setViewMode] = useState<ViewMode>('both');
  const [hovered, setHovered] = useState<EquityReadout | null>(null);

  const readoutFromIndex = useCallback((index: number): EquityReadout | null => {
    const ts = timestampsRef.current;
    const eq = equityRef.current;
    const dd = drawdownsRef.current;
    const cap = initialCapitalRef.current;
    if (!ts || !eq || index < 0 || index >= Math.min(ts.length, eq.length)) return null;

    const equity = eq[index];
    const returnPct = cap > 0 ? ((equity - cap) / cap) * 100 : 0;
    const drawdownPct = index < dd.length ? dd[index] : 0;
    return {
      index,
      time: ts[index],
      equity,
      returnPct,
      drawdownPct,
    };
  }, []);

  const fitContent = useCallback(() => {
    chartRef.current?.timeScale().fitContent();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      setVisibleLogicalRange(range: LogicalRange) {
        const chart = chartRef.current;
        if (!chart) return;
        isExternalSyncRef.current = true;
        try {
          chart.timeScale().setVisibleLogicalRange(range);
        } finally {
          isExternalSyncRef.current = false;
        }
      },
      fitContent,
    }),
    [fitContent]
  );

  // Initialize Equity / Drawdown chart once on mount.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#090a0d' },
        textColor: '#8b93a6',
        fontFamily:
          "'JetBrains Mono', 'Cascadia Mono', 'SFMono-Regular', Consolas, monospace",
        fontSize: 10,
        attributionLogo: false,
      },
      localization: {
        locale: 'en-US',
      },
      grid: {
        vertLines: { color: '#141720' },
        horzLines: { color: '#141720' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#f59e0b55',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1e222b',
        },
        horzLine: {
          color: '#f59e0b55',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1e222b',
        },
      },
      rightPriceScale: {
        visible: true,
        borderColor: '#1e222b',
        scaleMargins: {
          top: 0.18,
          bottom: 0.30,
        },
      },
      leftPriceScale: {
        visible: true,
        borderColor: '#1e222b',
        scaleMargins: {
          top: 0.65,
          bottom: 0.12,
        },
      },
      timeScale: {
        borderColor: '#1e222b',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 2,
        barSpacing: 7,
        minBarSpacing: 0.01,
      },
    });

    const drawdownSeries = chart.addSeries(BaselineSeries, {
      priceScaleId: 'left',
      baseValue: { type: 'price', price: 0 },
      topLineColor: 'rgba(244, 63, 94, 0)',
      topFillColor1: 'rgba(244, 63, 94, 0)',
      topFillColor2: 'rgba(244, 63, 94, 0)',
      bottomLineColor: '#f43f5e',
      bottomFillColor1: 'rgba(244, 63, 94, 0.06)',
      bottomFillColor2: 'rgba(244, 63, 94, 0.34)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 2,
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const res = original();
        if (!res || !res.priceRange) return null;
        return {
          ...res,
          priceRange: {
            minValue: Math.min(res.priceRange.minValue, -1),
            maxValue: 0,
          },
        };
      },
      priceFormat: {
        type: 'custom',
        minMove: 0.01,
        formatter: (price: number) => (price > 0.001 ? '' : `${price.toFixed(1)}%`),
      },
    });

    const equitySeries = chart.addSeries(AreaSeries, {
      priceScaleId: 'right',
      lineColor: '#f59e0b',
      lineWidth: 2,
      topColor: 'rgba(245, 158, 11, 0.22)',
      bottomColor: 'rgba(245, 158, 11, 0.01)',
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerRadius: 3,
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const res = original();
        if (!res || !res.priceRange) return null;
        const { minValue, maxValue } = res.priceRange;
        // Prevent duplicate rounded `$10,000` axis ticks when equity is completely flat (e.g. early Replay).
        if (maxValue - minValue < 10) {
          const pad = Math.max(250, Math.abs(maxValue) * 0.03);
          return {
            ...res,
            priceRange: {
              minValue: Math.max(0, minValue - pad),
              maxValue: maxValue + pad,
            },
          };
        }
        return res;
      },
      priceFormat: {
        type: 'custom',
        minMove: 1,
        formatter: (price: number) =>
          `$${price.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
      },
    });

    const onCrosshairMove = (param: MouseEventParams<Time>) => {
      if (param.time !== undefined && typeof param.time === 'number') {
        const idx = timeToIndexRef.current.get(param.time);
        if (idx !== undefined) {
          setHovered(readoutFromIndex(idx));
          return;
        }
      }
      setHovered(null);
    };

    const onRangeChange = (range: LogicalRange | null) => {
      if (isExternalSyncRef.current) return;
      onRangeChangeRef.current?.(range);
    };

    chart.subscribeCrosshairMove(onCrosshairMove);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange);

    chartRef.current = chart;
    equitySeriesRef.current = equitySeries;
    drawdownSeriesRef.current = drawdownSeries;

    let resizeRaf = 0;
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      if (w <= 0 || h <= 0) return;
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        chart.applyOptions({ width: w, height: h });
      });
    });
    resizeObserver.observe(el);

    return () => {
      cancelAnimationFrame(resizeRaf);
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeChange);
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      equitySeriesRef.current = null;
      drawdownSeriesRef.current = null;
      baselinePriceLineRef.current = null;
      // Reset render-cache refs so React StrictMode remounts repopulate Equity/Drawdown cleanly.
      prevSourceRef.current = null;
      renderedCountRef.current = 0;
    };
  }, [readoutFromIndex]);

  // Apply visibility & scale margins for BOTH / EQUITY / DRAWDOWN view modes.
  useEffect(() => {
    const chart = chartRef.current;
    const eqSeries = equitySeriesRef.current;
    const ddSeries = drawdownSeriesRef.current;
    if (!chart || !eqSeries || !ddSeries) return;

    const showEq = viewMode === 'both' || viewMode === 'equity';
    const showDd = viewMode === 'both' || viewMode === 'drawdown';

    eqSeries.applyOptions({ visible: showEq });
    ddSeries.applyOptions({ visible: showDd });

    chart.applyOptions({
      rightPriceScale: {
        visible: showEq,
        scaleMargins:
          viewMode === 'both' ? { top: 0.18, bottom: 0.32 } : { top: 0.16, bottom: 0.10 },
      },
      leftPriceScale: {
        visible: showDd,
        scaleMargins:
          viewMode === 'both' ? { top: 0.66, bottom: 0.12 } : { top: 0.08, bottom: 0.14 },
      },
    });
  }, [viewMode]);

  // Populate Equity Curve and Underwater Drawdown data (O(1) incremental forward Replay).
  useEffect(() => {
    const eqSeries = equitySeriesRef.current;
    const ddSeries = drawdownSeriesRef.current;
    if (!eqSeries || !ddSeries) return;

    const prevSource = prevSourceRef.current;
    const sourceChanged =
      prevSource === null ||
      prevSource.timestamps !== timestamps ||
      prevSource.equityCurve !== equityCurve ||
      prevSource.initialCapital !== initialCapital;

    if (sourceChanged) {
      prevSourceRef.current = { timestamps, equityCurve, initialCapital };
      renderedCountRef.current = 0;

      if (baselinePriceLineRef.current) {
        eqSeries.removePriceLine(baselinePriceLineRef.current);
        baselinePriceLineRef.current = null;
      }

      const lookup = new Map<number, number>();
      if (!timestamps || !equityCurve || timestamps.length === 0 || equityCurve.length === 0) {
        timeToIndexRef.current = lookup;
        drawdownsRef.current = new Float64Array(0);
        fullEquityDataRef.current = [];
        fullDrawdownDataRef.current = [];
        eqSeries.setData([]);
        ddSeries.setData([]);
        setHovered(null);
        return;
      }

      const n = Math.min(timestamps.length, equityCurve.length);
      const eqData: AreaData<Time>[] = new Array(n);
      const ddData: BaselineData<Time>[] = new Array(n);
      const ddArray = new Float64Array(n);

      let peak = Math.max(initialCapital, equityCurve[0]);
      for (let i = 0; i < n; i++) {
        const ts = timestamps[i];
        const time = ts as UTCTimestamp;
        const eq = equityCurve[i];
        if (eq > peak) {
          peak = eq;
        }
        const ddPct = peak > 0 ? -((peak - eq) / peak) * 100 : 0;

        lookup.set(ts, i);
        ddArray[i] = ddPct;
        eqData[i] = { time, value: eq };
        ddData[i] = { time, value: ddPct };
      }

      timeToIndexRef.current = lookup;
      drawdownsRef.current = ddArray;
      fullEquityDataRef.current = eqData;
      fullDrawdownDataRef.current = ddData;

      const finalEq = equityCurve[n - 1];
      const isProfitable = finalEq >= initialCapital;
      eqSeries.applyOptions({
        lineColor: isProfitable ? '#f59e0b' : '#ef4444',
        topColor: isProfitable ? 'rgba(245, 158, 11, 0.22)' : 'rgba(239, 68, 68, 0.22)',
        bottomColor: isProfitable ? 'rgba(245, 158, 11, 0.01)' : 'rgba(239, 68, 68, 0.01)',
      });

      if (initialCapital > 0) {
        baselinePriceLineRef.current = eqSeries.createPriceLine({
          price: initialCapital,
          color: '#646d82',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: `INIT $${initialCapital.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
        });
      }
    }

    const eqData = fullEquityDataRef.current;
    const ddData = fullDrawdownDataRef.current;
    const n = eqData.length;
    if (n === 0) return;

    const targetCount =
      visibleCount !== undefined ? Math.max(0, Math.min(n, visibleCount)) : n;
    const prevCount = renderedCountRef.current;

    if (!sourceChanged && prevCount > 0 && targetCount > prevCount && targetCount - prevCount <= 40) {
      for (let i = prevCount; i < targetCount; i++) {
        eqSeries.update(eqData[i]);
        ddSeries.update(ddData[i]);
      }
      renderedCountRef.current = targetCount;
      return;
    }

    if (prevCount !== targetCount || sourceChanged) {
      eqSeries.setData(targetCount === n ? eqData : eqData.slice(0, targetCount));
      ddSeries.setData(targetCount === n ? ddData : ddData.slice(0, targetCount));
      renderedCountRef.current = targetCount;
      if (targetCount === n) {
        requestAnimationFrame(() => {
          const ch = chartRef.current;
          if (!ch) return;
          isExternalSyncRef.current = true;
          try {
            ch.timeScale().fitContent();
          } finally {
            isExternalSyncRef.current = false;
          }
        });
      }
    }
  }, [timestamps, equityCurve, initialCapital, visibleCount]);

  const activeReadout = useMemo(() => {
    if (hovered) return hovered;
    if (!timestamps || !equityCurve) return null;
    const total = Math.min(timestamps.length, equityCurve.length);
    if (total === 0) return null;
    const n = visibleCount !== undefined ? Math.max(1, Math.min(total, visibleCount)) : total;

    // Recompute final-bar readout safely without depending on ref initialization order.
    let peak = Math.max(initialCapital, equityCurve[0]);
    for (let i = 0; i < n; i++) {
      if (equityCurve[i] > peak) peak = equityCurve[i];
    }
    const lastIdx = n - 1;
    const lastEq = equityCurve[lastIdx];
    const ddPct = peak > 0 ? -((peak - lastEq) / peak) * 100 : 0;
    const returnPct = initialCapital > 0 ? ((lastEq - initialCapital) / initialCapital) * 100 : 0;
    return {
      index: lastIdx,
      time: timestamps[lastIdx],
      equity: lastEq,
      returnPct,
      drawdownPct: ddPct,
    };
  }, [hovered, timestamps, equityCurve, initialCapital, visibleCount]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#090a0d]">
      {/* Sub-header & Crosshair Readout */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1e222b] bg-[#101217] px-3 py-1.5 font-mono text-[10px] tracking-wider">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span className="font-semibold text-[#e5e7eb]">EQUITY &amp; DRAWDOWN</span>
          {activeReadout && (
            <>
              <span className="text-[#737c91]">{formatUtcShort(activeReadout.time)}</span>
              <span className="text-[#8b93a6]">
                EQ <span className="text-amber-400">{formatEquity(activeReadout.equity)}</span>
              </span>
              <span className="text-[#8b93a6]">
                RET{' '}
                <span
                  className={
                    activeReadout.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  {activeReadout.returnPct >= 0 ? '+' : ''}
                  {activeReadout.returnPct.toFixed(2)}%
                </span>
              </span>
              <span className="text-[#8b93a6]">
                DD <span className="text-rose-400">{activeReadout.drawdownPct.toFixed(2)}%</span>
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1">
          {(['both', 'equity', 'drawdown'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={`border px-1.5 py-0.5 uppercase transition-colors ${
                viewMode === mode
                  ? 'border-amber-500/50 bg-amber-500/12 text-amber-300'
                  : 'border-[#1e222b] bg-[#090a0d] text-[#555d70] hover:text-[#8b93a6]'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {/* Chart Canvas */}
      <div ref={containerRef} className="relative min-h-0 flex-1 w-full" />
    </div>
  );
});
