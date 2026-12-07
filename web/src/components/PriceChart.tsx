import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type Logical,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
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

import type {
  ExitReason,
  IndicatorOverlays,
  OhlcvColumns,
  StrategyConfig,
  Trade,
} from '../types/engine';

export interface PriceChartHandle {
  focusBar: (barIndex: number, spanBars?: number) => void;
  focusTrade: (entryIndex: number, exitIndex: number) => LogicalRange | null;
  setVisibleLogicalRange: (range: LogicalRange) => void;
  fitContent: () => void;
}

export interface PriceChartProps {
  ohlcv: OhlcvColumns | null;
  strategyConfig: StrategyConfig;
  overlays: IndicatorOverlays | null;
  trades: Trade[];
  datasetLabel?: string;
  visibleCount?: number;
  onVisibleLogicalRangeChange?: (range: LogicalRange | null) => void;
}

interface CrosshairReadout {
  index: number;
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  changePct: number;
}

function exitMarkerTag(reason: ExitReason): { label: string; color: string } {
  switch (reason) {
    case 0:
      return { label: 'SELL', color: '#f43f5e' };
    case 1:
      return { label: 'SL', color: '#ef4444' };
    case 2:
      return { label: 'TP', color: '#f59e0b' };
    case 3:
      return { label: 'EOD', color: '#94a3b8' };
  }
}

function formatUtcTimestamp(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

function formatPrice(val: number): string {
  if (!Number.isFinite(val)) return '—';
  if (Math.abs(val) >= 1000) {
    return val.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  if (Math.abs(val) >= 1) {
    return val.toFixed(4);
  }
  return val.toFixed(6);
}

function formatVolume(val: number): string {
  if (!Number.isFinite(val)) return '—';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(2)}K`;
  return val.toFixed(2);
}

function buildLineSeriesData(
  timestamps: Float64Array,
  values: Float64Array,
  limit?: number
): LineData<Time>[] {
  const maxLen = Math.min(timestamps.length, values.length);
  const len = limit !== undefined ? Math.min(maxLen, limit) : maxLen;
  const out: LineData<Time>[] = [];
  for (let i = 0; i < len; i++) {
    const v = values[i];
    if (Number.isFinite(v)) {
      out.push({ time: timestamps[i] as UTCTimestamp, value: v });
    }
  }
  return out;
}

export const PriceChart = forwardRef<PriceChartHandle, PriceChartProps>(function PriceChart(
  {
    ohlcv,
    strategyConfig,
    overlays,
    trades,
    datasetLabel = 'OHLCV',
    visibleCount,
    onVisibleLogicalRangeChange,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const lineARef = useRef<ISeriesApi<'Line'> | null>(null);
  const lineBRef = useRef<ISeriesApi<'Line'> | null>(null);
  const lineCRef = useRef<ISeriesApi<'Line'> | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const rsiLowLineRef = useRef<IPriceLine | null>(null);
  const rsiHighLineRef = useRef<IPriceLine | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

  const ohlcvRef = useRef<OhlcvColumns | null>(ohlcv);
  const timeToIndexRef = useRef<Map<number, number>>(new Map());
  const fullCandlesRef = useRef<CandlestickData<Time>[]>([]);
  const fullVolumesRef = useRef<HistogramData<Time>[]>([]);
  const renderedBarCountRef = useRef(0);
  const prevOhlcvForBarsRef = useRef<OhlcvColumns | null>(null);
  const renderedOverlayCountRef = useRef(0);
  const prevOverlayDepsRef = useRef<{
    ohlcv: OhlcvColumns | null;
    overlays: IndicatorOverlays | null;
    type: StrategyConfig['type'];
    low: number;
    high: number;
    show: boolean;
  } | null>(null);
  const prevMarkerSourceRef = useRef<{
    ohlcv: OhlcvColumns | null;
    trades: Trade[];
    showMarkers: boolean;
    markerCount: number;
  } | null>(null);
  const isExternalSyncRef = useRef(false);
  const onRangeChangeRef = useRef(onVisibleLogicalRangeChange);
  onRangeChangeRef.current = onVisibleLogicalRangeChange;

  const [showIndicators, setShowIndicators] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [hoveredBar, setHoveredBar] = useState<CrosshairReadout | null>(null);

  ohlcvRef.current = ohlcv;

  const readoutFromIndex = useCallback(
    (data: OhlcvColumns, index: number): CrosshairReadout | null => {
      if (index < 0 || index >= data.timestamps.length) return null;
      const open = data.open[index];
      const close = data.close[index];
      const changePct = open > 0 ? ((close - open) / open) * 100 : 0;
      return {
        index,
        time: data.timestamps[index],
        open,
        high: data.high[index],
        low: data.low[index],
        close,
        volume: data.volume[index],
        changePct,
      };
    },
    []
  );

  const fitContent = useCallback(() => {
    chartRef.current?.timeScale().fitContent();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focusBar(barIndex: number, spanBars = 90) {
        const chart = chartRef.current;
        const data = ohlcvRef.current;
        if (!chart || !data || data.timestamps.length === 0) return;

        const maxIdx = data.timestamps.length - 1;
        const clamped = Math.max(0, Math.min(maxIdx, barIndex));
        const half = Math.max(10, Math.floor(spanBars / 2));
        const from = Math.max(0, clamped - half);
        const to = Math.min(maxIdx, clamped + half);
        chart.timeScale().setVisibleLogicalRange({ from, to });
      },
      focusTrade(entryIndex: number, exitIndex: number): LogicalRange | null {
        const chart = chartRef.current;
        const data = ohlcvRef.current;
        if (!chart || !data || data.timestamps.length === 0) return null;

        const maxIdx = data.timestamps.length - 1;
        const lo = Math.max(0, Math.min(entryIndex, exitIndex));
        const hi = Math.min(maxIdx, Math.max(entryIndex, exitIndex));
        const span = Math.max(1, hi - lo + 1);
        const pad = Math.max(15, Math.round(span * 0.2));
        const range: LogicalRange = {
          from: Math.max(-4, lo - pad) as Logical,
          to: Math.min(maxIdx + 6, hi + pad) as Logical,
        };

        isExternalSyncRef.current = true;
        try {
          chart.timeScale().setVisibleLogicalRange(range);
        } finally {
          isExternalSyncRef.current = false;
        }
        return range;
      },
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

  // Initialize TradingView chart once on mount.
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
        fontSize: 11,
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
          color: '#f59e0b66',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1e222b',
        },
        horzLine: {
          color: '#f59e0b66',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1e222b',
        },
      },
      rightPriceScale: {
        borderColor: '#1e222b',
        scaleMargins: {
          top: 0.08,
          bottom: 0.22,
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
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.82,
        bottom: 0,
      },
    });

    const lineA = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
    });

    const lineB = chart.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
    });

    const lineC = chart.addSeries(LineSeries, {
      color: '#60a5fa',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 2,
    });

    const rsiSeries = chart.addSeries(LineSeries, {
      priceScaleId: 'rsi',
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 2,
      autoscaleInfoProvider: () => ({
        priceRange: { minValue: 0, maxValue: 100 },
      }),
    });
    rsiSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.78,
        bottom: 0.02,
      },
    });

    const markersPlugin = createSeriesMarkers(candleSeries, []);

    const onCrosshairMove = (param: MouseEventParams<Time>) => {
      const data = ohlcvRef.current;
      if (!data || data.timestamps.length === 0) return;

      if (param.time !== undefined && typeof param.time === 'number') {
        const idx = timeToIndexRef.current.get(param.time);
        if (idx !== undefined) {
          setHoveredBar(readoutFromIndex(data, idx));
          return;
        }
      }
      setHoveredBar(null);
    };

    const onRangeChange = (range: LogicalRange | null) => {
      if (isExternalSyncRef.current) return;
      onRangeChangeRef.current?.(range);
    };

    chart.subscribeCrosshairMove(onCrosshairMove);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    lineARef.current = lineA;
    lineBRef.current = lineB;
    lineCRef.current = lineC;
    rsiSeriesRef.current = rsiSeries;
    markersPluginRef.current = markersPlugin;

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
      markersPlugin.detach();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      lineARef.current = null;
      lineBRef.current = null;
      lineCRef.current = null;
      rsiSeriesRef.current = null;
      rsiLowLineRef.current = null;
      rsiHighLineRef.current = null;
      markersPluginRef.current = null;
      // Reset render-cache refs so React StrictMode remounts repopulate all series cleanly.
      prevOhlcvForBarsRef.current = null;
      renderedBarCountRef.current = 0;
      prevOverlayDepsRef.current = null;
      renderedOverlayCountRef.current = 0;
      prevMarkerSourceRef.current = null;
    };
  }, [readoutFromIndex]);

  // Populate candlestick & volume series (O(1) incremental update during forward Replay).
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!candleSeries || !volumeSeries) return;

    const datasetChanged = prevOhlcvForBarsRef.current !== ohlcv;
    if (datasetChanged) {
      prevOhlcvForBarsRef.current = ohlcv;
      renderedBarCountRef.current = 0;

      const lookup = new Map<number, number>();
      if (!ohlcv || ohlcv.timestamps.length === 0) {
        timeToIndexRef.current = lookup;
        fullCandlesRef.current = [];
        fullVolumesRef.current = [];
        candleSeries.setData([]);
        volumeSeries.setData([]);
        setHoveredBar(null);
        return;
      }

      const n = ohlcv.timestamps.length;
      const candles: CandlestickData<Time>[] = new Array(n);
      const volumes: HistogramData<Time>[] = new Array(n);

      for (let i = 0; i < n; i++) {
        const ts = ohlcv.timestamps[i];
        const time = ts as UTCTimestamp;
        const open = ohlcv.open[i];
        const high = ohlcv.high[i];
        const low = ohlcv.low[i];
        const close = ohlcv.close[i];
        const volume = ohlcv.volume[i];
        const isUp = close >= open;

        lookup.set(ts, i);
        candles[i] = { time, open, high, low, close };
        volumes[i] = {
          time,
          value: volume,
          color: isUp ? 'rgba(16, 185, 129, 0.20)' : 'rgba(239, 68, 68, 0.20)',
        };
      }

      timeToIndexRef.current = lookup;
      fullCandlesRef.current = candles;
      fullVolumesRef.current = volumes;
    }

    const fullCandles = fullCandlesRef.current;
    const fullVolumes = fullVolumesRef.current;
    const n = fullCandles.length;
    if (n === 0) return;

    const targetCount =
      visibleCount !== undefined ? Math.max(0, Math.min(n, visibleCount)) : n;
    const prevCount = renderedBarCountRef.current;

    if (!datasetChanged && prevCount > 0 && targetCount > prevCount && targetCount - prevCount <= 40) {
      for (let i = prevCount; i < targetCount; i++) {
        candleSeries.update(fullCandles[i]);
        volumeSeries.update(fullVolumes[i]);
      }
      renderedBarCountRef.current = targetCount;
      return;
    }

    if (prevCount !== targetCount || datasetChanged) {
      candleSeries.setData(targetCount === n ? fullCandles : fullCandles.slice(0, targetCount));
      volumeSeries.setData(targetCount === n ? fullVolumes : fullVolumes.slice(0, targetCount));
      renderedBarCountRef.current = targetCount;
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
  }, [ohlcv, visibleCount]);

  // Update strategy indicator overlay lines & RSI sub-band (O(1) incremental forward Replay).
  useEffect(() => {
    const lineA = lineARef.current;
    const lineB = lineBRef.current;
    const lineC = lineCRef.current;
    const rsiSeries = rsiSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!lineA || !lineB || !lineC || !rsiSeries || !volumeSeries) return;

    const n = ohlcv?.timestamps.length ?? 0;
    const targetCount =
      visibleCount !== undefined ? Math.max(0, Math.min(n, visibleCount)) : n;

    const prevDeps = prevOverlayDepsRef.current;
    const depsUnchanged =
      prevDeps !== null &&
      prevDeps.ohlcv === ohlcv &&
      prevDeps.overlays === overlays &&
      prevDeps.type === strategyConfig.type &&
      prevDeps.low === strategyConfig.thresholdLow &&
      prevDeps.high === strategyConfig.thresholdHigh &&
      prevDeps.show === showIndicators;

    const prevCount = renderedOverlayCountRef.current;

    if (
      depsUnchanged &&
      showIndicators &&
      ohlcv &&
      overlays &&
      prevCount > 0 &&
      targetCount > prevCount &&
      targetCount - prevCount <= 40
    ) {
      const ts = ohlcv.timestamps;
      if (strategyConfig.type === 'ma_crossover') {
        for (let i = prevCount; i < targetCount; i++) {
          const time = ts[i] as UTCTimestamp;
          if (Number.isFinite(overlays.indicatorA[i])) {
            lineA.update({ time, value: overlays.indicatorA[i] });
          }
          if (Number.isFinite(overlays.indicatorB[i])) {
            lineB.update({ time, value: overlays.indicatorB[i] });
          }
        }
      } else if (strategyConfig.type === 'bollinger_breakout') {
        for (let i = prevCount; i < targetCount; i++) {
          const time = ts[i] as UTCTimestamp;
          if (Number.isFinite(overlays.bollingerMiddle[i])) {
            lineA.update({ time, value: overlays.bollingerMiddle[i] });
          }
          if (Number.isFinite(overlays.bollingerUpper[i])) {
            lineB.update({ time, value: overlays.bollingerUpper[i] });
          }
          if (Number.isFinite(overlays.bollingerLower[i])) {
            lineC.update({ time, value: overlays.bollingerLower[i] });
          }
        }
      } else {
        for (let i = prevCount; i < targetCount; i++) {
          const time = ts[i] as UTCTimestamp;
          if (Number.isFinite(overlays.indicatorA[i])) {
            rsiSeries.update({ time, value: overlays.indicatorA[i] });
          }
        }
      }
      renderedOverlayCountRef.current = targetCount;
      return;
    }

    prevOverlayDepsRef.current = {
      ohlcv,
      overlays,
      type: strategyConfig.type,
      low: strategyConfig.thresholdLow,
      high: strategyConfig.thresholdHigh,
      show: showIndicators,
    };
    renderedOverlayCountRef.current = targetCount;

    if (rsiLowLineRef.current) {
      rsiSeries.removePriceLine(rsiLowLineRef.current);
      rsiLowLineRef.current = null;
    }
    if (rsiHighLineRef.current) {
      rsiSeries.removePriceLine(rsiHighLineRef.current);
      rsiHighLineRef.current = null;
    }

    if (!showIndicators || !ohlcv || !overlays || n === 0 || targetCount === 0) {
      lineA.setData([]);
      lineB.setData([]);
      lineC.setData([]);
      rsiSeries.setData([]);
      volumeSeries.applyOptions({ visible: true });
      return;
    }

    if (strategyConfig.type === 'ma_crossover') {
      lineA.applyOptions({
        color: '#f59e0b',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
      });
      lineB.applyOptions({
        color: '#38bdf8',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
      });
      lineA.setData(buildLineSeriesData(ohlcv.timestamps, overlays.indicatorA, targetCount));
      lineB.setData(buildLineSeriesData(ohlcv.timestamps, overlays.indicatorB, targetCount));
      lineC.setData([]);
      rsiSeries.setData([]);
      volumeSeries.applyOptions({ visible: true });
    } else if (strategyConfig.type === 'bollinger_breakout') {
      lineA.applyOptions({
        color: '#f59e0b',
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
      });
      lineB.applyOptions({
        color: '#60a5fa',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
      });
      lineC.applyOptions({
        color: '#60a5fa',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
      });
      lineA.setData(buildLineSeriesData(ohlcv.timestamps, overlays.bollingerMiddle, targetCount));
      lineB.setData(buildLineSeriesData(ohlcv.timestamps, overlays.bollingerUpper, targetCount));
      lineC.setData(buildLineSeriesData(ohlcv.timestamps, overlays.bollingerLower, targetCount));
      rsiSeries.setData([]);
      volumeSeries.applyOptions({ visible: true });
    } else {
      lineA.setData([]);
      lineB.setData([]);
      lineC.setData([]);
      volumeSeries.applyOptions({ visible: false });
      rsiSeries.setData(buildLineSeriesData(ohlcv.timestamps, overlays.indicatorA, targetCount));
      rsiLowLineRef.current = rsiSeries.createPriceLine({
        price: strategyConfig.thresholdLow,
        color: 'rgba(16, 185, 129, 0.55)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: `RSI ${strategyConfig.thresholdLow}`,
      });
      rsiHighLineRef.current = rsiSeries.createPriceLine({
        price: strategyConfig.thresholdHigh,
        color: 'rgba(244, 63, 94, 0.55)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: `RSI ${strategyConfig.thresholdHigh}`,
      });
    }
  }, [
    ohlcv,
    overlays,
    strategyConfig.type,
    strategyConfig.thresholdLow,
    strategyConfig.thresholdHigh,
    showIndicators,
    visibleCount,
  ]);

  // Update BUY / SELL / SL / TP trade markers (always re-syncs when `trades` ref changes; skips no-op Replay ticks).
  useEffect(() => {
    const plugin = markersPluginRef.current;
    if (!plugin) return;

    if (!showMarkers || !ohlcv || ohlcv.timestamps.length === 0 || trades.length === 0) {
      const prev = prevMarkerSourceRef.current;
      if (!prev || prev.markerCount !== 0 || prev.showMarkers !== showMarkers) {
        prevMarkerSourceRef.current = { ohlcv, trades, showMarkers, markerCount: 0 };
        plugin.setMarkers([]);
      }
      return;
    }

    const n = ohlcv.timestamps.length;
    const limit = visibleCount !== undefined ? Math.max(0, Math.min(n, visibleCount)) : n;
    const rawMarkers: Array<{ sortOrder: number; marker: SeriesMarker<Time> }> = [];

    for (let i = 0; i < trades.length; i++) {
      const tr = trades[i];
      if (tr.entryIndex < limit) {
        const entryTime = ohlcv.timestamps[tr.entryIndex] as UTCTimestamp;
        rawMarkers.push({
          sortOrder: tr.entryIndex * 2,
          marker: {
            time: entryTime,
            position: 'belowBar',
            shape: 'arrowUp',
            color: '#10b981',
            text: `BUY #${i + 1}`,
          },
        });
      }

      if (tr.exitIndex < limit) {
        const exitTime = ohlcv.timestamps[tr.exitIndex] as UTCTimestamp;
        const { label, color } = exitMarkerTag(tr.exitReason);
        rawMarkers.push({
          sortOrder: tr.exitIndex * 2 + 1,
          marker: {
            time: exitTime,
            position: 'aboveBar',
            shape: 'arrowDown',
            color,
            text: `${label} #${i + 1}`,
          },
        });
      }
    }

    const prev = prevMarkerSourceRef.current;
    if (
      prev !== null &&
      prev.ohlcv === ohlcv &&
      prev.trades === trades &&
      prev.showMarkers === showMarkers &&
      prev.markerCount === rawMarkers.length
    ) {
      return;
    }

    prevMarkerSourceRef.current = {
      ohlcv,
      trades,
      showMarkers,
      markerCount: rawMarkers.length,
    };

    rawMarkers.sort((a, b) => a.sortOrder - b.sortOrder);
    plugin.setMarkers(rawMarkers.map((item) => item.marker));
  }, [ohlcv, trades, showMarkers, visibleCount]);

  const visibleTradeCount = useMemo(() => {
    if (!ohlcv || visibleCount === undefined || visibleCount >= ohlcv.timestamps.length) {
      return trades.length;
    }
    let count = 0;
    for (let i = 0; i < trades.length; i++) {
      if (trades[i].exitIndex < visibleCount) count++;
    }
    return count;
  }, [ohlcv, trades, visibleCount]);

  const activeReadout = useMemo(() => {
    if (hoveredBar) return hoveredBar;
    if (!ohlcv || ohlcv.timestamps.length === 0) return null;
    const limit =
      visibleCount !== undefined
        ? Math.max(1, Math.min(ohlcv.timestamps.length, visibleCount))
        : ohlcv.timestamps.length;
    return readoutFromIndex(ohlcv, limit - 1);
  }, [hoveredBar, ohlcv, visibleCount, readoutFromIndex]);

  const indicatorReadout = useMemo(() => {
    if (!activeReadout || !overlays) return null;
    const idx = activeReadout.index;
    if (strategyConfig.type === 'ma_crossover') {
      return [
        {
          label: `SMA(${strategyConfig.fastPeriod})`,
          value: overlays.indicatorA[idx],
          color: 'text-amber-400',
        },
        {
          label: `SMA(${strategyConfig.slowPeriod})`,
          value: overlays.indicatorB[idx],
          color: 'text-sky-400',
        },
      ];
    }
    if (strategyConfig.type === 'bollinger_breakout') {
      return [
        {
          label: `BB(${strategyConfig.fastPeriod}) MID`,
          value: overlays.bollingerMiddle[idx],
          color: 'text-amber-400',
        },
        {
          label: 'UP',
          value: overlays.bollingerUpper[idx],
          color: 'text-blue-400',
        },
        {
          label: 'LO',
          value: overlays.bollingerLower[idx],
          color: 'text-blue-400',
        },
      ];
    }
    return [
      {
        label: `RSI(${strategyConfig.fastPeriod})`,
        value: overlays.indicatorA[idx],
        color: 'text-amber-400',
      },
    ];
  }, [activeReadout, overlays, strategyConfig]);

  return (
    <div className="relative flex h-full w-full flex-col bg-[#090a0d]">
      {/* Chart Sub-header & Crosshair Telemetry Bar (single-row on 1280px+) */}
      <div className="flex flex-nowrap items-center justify-between gap-2 border-b border-[#1e222b] bg-[#101217] px-3 py-1.5 text-[11px] font-mono">
        <div className="flex min-w-0 flex-1 items-center gap-x-2.5 overflow-hidden whitespace-nowrap">
          <span className="shrink-0 font-semibold tracking-wider text-amber-400">
            {datasetLabel}
          </span>

          {activeReadout ? (
            <>
              <span className="hidden shrink-0 text-[#737c91] xl:inline">
                {formatUtcTimestamp(activeReadout.time)}
              </span>
              <div className="flex shrink-0 items-center gap-2 text-[#8b93a6]">
                <span>
                  O <span className="text-[#e5e7eb]">{formatPrice(activeReadout.open)}</span>
                </span>
                <span>
                  H <span className="text-[#e5e7eb]">{formatPrice(activeReadout.high)}</span>
                </span>
                <span>
                  L <span className="text-[#e5e7eb]">{formatPrice(activeReadout.low)}</span>
                </span>
                <span>
                  C{' '}
                  <span
                    className={
                      activeReadout.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    {formatPrice(activeReadout.close)}
                  </span>
                </span>
                <span
                  className={
                    activeReadout.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  ({activeReadout.changePct >= 0 ? '+' : ''}
                  {activeReadout.changePct.toFixed(2)}%)
                </span>
                <span className="hidden 2xl:inline">
                  V <span className="text-[#e5e7eb]">{formatVolume(activeReadout.volume)}</span>
                </span>
              </div>

              {showIndicators && indicatorReadout && (
                <div className="hidden min-w-0 items-center gap-2 truncate border-l border-[#1e222b] pl-2.5 lg:flex">
                  {indicatorReadout.map((item) => (
                    <span key={item.label} className="shrink-0 text-[#8b93a6]">
                      {item.label}{' '}
                      <span className={item.color}>
                        {strategyConfig.type === 'rsi_reversion'
                          ? Number.isFinite(item.value)
                            ? item.value.toFixed(2)
                            : '—'
                          : formatPrice(item.value)}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </>
          ) : (
            <span className="text-[#555d70]">No bar data loaded</span>
          )}
        </div>

        {/* Chart View Controls */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowIndicators((prev) => !prev)}
            className={`border px-2 py-0.5 text-[10px] tracking-wider transition-colors ${
              showIndicators
                ? 'border-amber-500/50 bg-amber-500/12 text-amber-300'
                : 'border-[#1e222b] bg-[#090a0d] text-[#555d70] hover:text-[#8b93a6]'
            }`}
          >
            IND
          </button>
          <button
            type="button"
            onClick={() => setShowMarkers((prev) => !prev)}
            className={`border px-2 py-0.5 text-[10px] tracking-wider transition-colors ${
              showMarkers
                ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-300'
                : 'border-[#1e222b] bg-[#090a0d] text-[#555d70] hover:text-[#8b93a6]'
            }`}
          >
            TRADES ({visibleTradeCount})
          </button>
          <button
            type="button"
            onClick={fitContent}
            className="border border-[#1e222b] bg-[#090a0d] px-2 py-0.5 text-[10px] tracking-wider text-[#8b93a6] transition-colors hover:border-[#2c3240] hover:text-[#e5e7eb]"
          >
            FIT
          </button>
        </div>
      </div>

      {/* TradingView Lightweight Charts Canvas */}
      <div ref={containerRef} className="relative min-h-0 flex-1 w-full" />
    </div>
  );
});
