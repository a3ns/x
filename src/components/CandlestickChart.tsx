import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  MousePointerClick,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Radio,
} from 'lucide-react';
import type { Candle, PlotPoint, PlotSeriesData, Trade, TradeBox } from '../engine/types';
import { getTicksPerBarEstimate, isSecondsTimeframe, type TimeframeId } from '../engine/timeframe';
import { TimeframeSelector } from './TimeframeSelector';
import { TpSlBoxesPrimitive } from './tpSlPrimitive';

const MAX_STATIC_CHART_BARS = 60_000;
const REPLAY_CHART_WINDOW = 10_000;
const REPLAY_WINDOW_HYSTERESIS = 2_500;

export type ReplaySpeed =
  | 1
  | 2
  | 5
  | 10
  | 30
  | 60
  | 120
  | 300
  | 1000
  | 3000
  | 10000
  | 30000;
export type LiveStepMode = 'tick' | 'bar';

interface CandlestickChartProps {
  datasetKey: string;
  candles: Candle[];
  /** Optional cutoff bar count into `candles` during live mode (avoids O(N) array slicing per tick) */
  liveLimitCount?: number;
  /** Optional live-forming candle replacing index `liveLimitCount - 1` */
  liveFormingCandle?: Candle | null;
  totalBarsInTimeframe: number;
  precision: number;
  mintick: number;
  plots: PlotSeriesData[];
  trades: Trade[];
  tradeBoxes: TradeBox[];
  showTpSlBoxes: boolean;
  onToggleTpSlBoxes: () => void;
  datasetName: string;
  sourceTimeframe: TimeframeId;
  activeTimeframe: TimeframeId;
  onChangeTimeframe: (tf: TimeframeId) => void;
  canHydrateLive1s?: boolean;
  linkedSourceTimeframe?: TimeframeId;
  onHydrateLive1sWindow?: () => void;
  focusRange: { from: number; to: number; seq: number } | null;
  navTarget: { index: number; seq: number; mode?: 'bar' | 'end' } | null;
  replayEnabled: boolean;
  replayIndex: number | null;
  isReplayPlaying: boolean;
  replaySpeed: ReplaySpeed;
  liveStepMode: LiveStepMode;
  liveTickInfo: {
    currentSourceIdx: number;
    totalSourceBars: number;
    tickTime: number;
    isForming: boolean;
  } | null;
  isPickingReplayBar: boolean;
  onStartLiveFromFirst: () => void;
  onStartLiveAtDateTime: () => void;
  onToggleReplay: () => void;
  onTogglePlay: () => void;
  onStepReplay: (delta: number) => void;
  onJumpNextTrade?: () => void;
  hasNextTrade?: boolean;
  onChangeReplaySpeed: (speed: ReplaySpeed) => void;
  onChangeLiveStepMode: (mode: LiveStepMode) => void;
  onTogglePickReplayBar: () => void;
  onPickReplayTime: (unixTime: number) => void;
  jumpDate: string;
  minDate: string;
  maxDate: string;
  pickerMinDate?: string;
  pickerMaxDate?: string;
  onJumpDateChange: (dateStr: string) => void;
  onJumpToDate: (dateStr?: string) => void;
  onJumpToLastDay: () => void;
  dailyTime: string;
  onDailyTimeChange: (timeStr: string) => void;
  onStepDailyTime: (direction: 1 | -1) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

interface HoverReadout {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  plots: Array<{ title: string; value: number; color: string }>;
}

interface PrevSyncSnapshot {
  datasetKey: string;
  candles: Candle[];
  effectiveTotal: number;
  lastBarTime: number;
  lastBarHigh: number;
  lastBarLow: number;
  lastBarClose: number;
  startIdx: number;
  endIdx: number;
  precision: number;
  mintick: number;
  plots: PlotSeriesData[];
  trades: Trade[];
  tradeBoxes: TradeBox[];
  showTpSlBoxes: boolean;
  replayEnabled: boolean;
  replayCutoffTime: number | null;
}

function formatUtcTime(unixSec: number, showSeconds = false): string {
  const d = new Date(unixSec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  if (showSeconds) {
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return `${yyyy}.${mm}.${dd} ${hh}:${min}:${ss}`;
  }
  return `${yyyy}.${mm}.${dd} ${hh}:${min}`;
}

function findCandleIndexByTimeRange(
  candles: Candle[],
  targetTime: number,
  rangeStart = 0,
  rangeEnd = candles.length
): number {
  let lo = Math.max(0, rangeStart);
  let hi = Math.min(candles.length, rangeEnd) - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const t = candles[mid].time;
    if (t === targetTime) return mid;
    if (t < targetTime) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

function findNearestCandleIndex(candles: Candle[], targetTime: number, maxLen = candles.length): number {
  const n = Math.min(candles.length, maxLen);
  if (n === 0) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (candles[mid].time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function findPlotValueByTime(points: PlotPoint[], targetTime: number): number | undefined {
  if (points.length === 0) return undefined;
  let lo = 0;
  let hi = points.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const t = points[mid].time;
    if (t === targetTime) return points[mid].value;
    if (t < targetTime) lo = mid + 1;
    else hi = mid - 1;
  }
  // Nearest neighbor fallback when plot series was strided for >100k-bar datasets
  const right = lo < points.length ? points[lo] : null;
  const left = lo - 1 >= 0 ? points[lo - 1] : null;
  if (left && right) {
    return Math.abs(targetTime - left.time) <= Math.abs(right.time - targetTime)
      ? left.value
      : right.value;
  }
  return left?.value ?? right?.value;
}

const MAX_VISIBLE_MARKERS = 3000;

interface MarkerSliceResult {
  markers: SeriesMarker<Time>[];
  fromTime: number;
  toTime: number;
  isClipped: boolean;
}

function buildAllWindowMarkers(
  trades: Trade[],
  minTime: number,
  maxTime: number
): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  if (maxTime < minTime) return markers;
  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    if (t.entryTime >= minTime && t.entryTime <= maxTime) {
      markers.push({
        time: t.entryTime as Time,
        position: t.side === 'long' ? 'belowBar' : 'aboveBar',
        color: t.side === 'long' ? '#26a69a' : '#ef5350',
        shape: t.side === 'long' ? 'arrowUp' : 'arrowDown',
        text: `${t.side === 'long' ? 'L' : 'S'} #${t.id}`,
      });
    }
    if (
      t.exitReason !== 'Open' &&
      t.exitTime >= minTime &&
      t.exitTime <= maxTime
    ) {
      markers.push({
        time: t.exitTime as Time,
        position: t.side === 'long' ? 'aboveBar' : 'belowBar',
        color: t.pnl >= 0 ? '#26a69a' : '#ef5350',
        shape: 'circle',
        text: t.exitReason === 'TP Hit' ? 'TP' : t.exitReason === 'SL Hit' ? 'SL' : 'X',
      });
    }
  }
  markers.sort((a, b) => Number(a.time) - Number(b.time));
  return markers;
}

function sliceMarkersForMidTime(
  allMarkers: SeriesMarker<Time>[],
  midTime: number | null
): MarkerSliceResult {
  if (allMarkers.length <= MAX_VISIBLE_MARKERS) {
    return {
      markers: allMarkers,
      fromTime: -Infinity,
      toTime: Infinity,
      isClipped: false,
    };
  }

  let sliceStart: number;
  if (midTime !== null) {
    let lo = 0;
    let hi = allMarkers.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (Number(allMarkers[mid].time) < midTime) lo = mid + 1;
      else hi = mid;
    }
    sliceStart = Math.max(
      0,
      Math.min(allMarkers.length - MAX_VISIBLE_MARKERS, lo - Math.floor(MAX_VISIBLE_MARKERS / 2))
    );
  } else {
    sliceStart = allMarkers.length - MAX_VISIBLE_MARKERS;
  }

  const sliced = allMarkers.slice(sliceStart, sliceStart + MAX_VISIBLE_MARKERS);
  return {
    markers: sliced,
    fromTime: sliceStart === 0 ? -Infinity : Number(sliced[0].time),
    toTime:
      sliceStart + MAX_VISIBLE_MARKERS >= allMarkers.length
        ? Infinity
        : Number(sliced[sliced.length - 1].time),
    isClipped: true,
  };
}

function buildVisibleBoxes(
  tradeBoxes: TradeBox[],
  minTime: number,
  maxTime: number,
  replayCutoffTime: number | null
): TradeBox[] {
  if (maxTime < minTime) return [];
  const out: TradeBox[] = [];
  for (let i = 0; i < tradeBoxes.length; i++) {
    const b = tradeBoxes[i];
    if (b.entryTime > maxTime) continue;
    if (b.exitTime < minTime) continue;

    const clampedEntry = b.entryTime < minTime ? minTime : b.entryTime;
    const rawExit =
      replayCutoffTime !== null && b.exitTime > replayCutoffTime ? replayCutoffTime : b.exitTime;
    const clampedExit = rawExit > maxTime ? maxTime : rawExit;
    if (clampedExit < clampedEntry) continue;
    const clippedDuringReplay = replayCutoffTime !== null && b.exitTime > replayCutoffTime;

    if (clampedEntry !== b.entryTime || clampedExit !== b.exitTime || clippedDuringReplay) {
      out.push({
        ...b,
        entryTime: clampedEntry,
        exitTime: clampedExit,
        slHit: clippedDuringReplay ? false : b.slHit,
        tpHit: clippedDuringReplay ? false : b.tpHit,
        isOpen: clippedDuringReplay ? true : b.isOpen,
      });
    } else {
      out.push(b);
    }
  }
  return out;
}

export function CandlestickChart({
  datasetKey,
  candles,
  liveLimitCount,
  liveFormingCandle,
  totalBarsInTimeframe,
  precision,
  mintick,
  plots,
  trades,
  tradeBoxes,
  showTpSlBoxes,
  onToggleTpSlBoxes,
  datasetName,
  sourceTimeframe,
  activeTimeframe,
  onChangeTimeframe,
  canHydrateLive1s = false,
  linkedSourceTimeframe,
  onHydrateLive1sWindow,
  focusRange,
  navTarget,
  replayEnabled,
  replayIndex,
  isReplayPlaying,
  replaySpeed,
  liveStepMode,
  liveTickInfo,
  isPickingReplayBar,
  onStartLiveFromFirst,
  onStartLiveAtDateTime,
  onToggleReplay,
  onTogglePlay,
  onStepReplay,
  onJumpNextTrade,
  hasNextTrade,
  onChangeReplaySpeed,
  onChangeLiveStepMode,
  onTogglePickReplayBar,
  onPickReplayTime,
  jumpDate,
  minDate,
  maxDate,
  pickerMinDate,
  pickerMaxDate,
  onJumpDateChange,
  onJumpToDate,
  onJumpToLastDay,
  dailyTime,
  onDailyTimeChange,
  onStepDailyTime,
  isFullscreen,
  onToggleFullscreen,
}: CandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const lineSeriesMapRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map());
  const boxPrimitiveRef = useRef<TpSlBoxesPrimitive | null>(null);
  const [hoverData, setHoverData] = useState<HoverReadout | null>(null);

  const visibleCandlesRef = useRef<Candle[]>([]);
  const visibleSliceBoundsRef = useRef<{
    startIdx: number;
    endIdx: number;
    isWindowed: boolean;
    effectiveTotal: number;
  }>({ startIdx: 0, endIdx: 0, isWindowed: false, effectiveTotal: 0 });
  const liveFormingRef = useRef<Candle | null>(null);
  liveFormingRef.current = liveFormingCandle ?? null;
  const isReplayPlayingRef = useRef<boolean>(isReplayPlaying);
  isReplayPlayingRef.current = isReplayPlaying;

  const plotsLookupRef = useRef<Array<{ title: string; color: string; data: PlotPoint[] }>>([]);
  const prevSyncRef = useRef<PrevSyncSnapshot | null>(null);
  const lastCandleTimeRef = useRef<number | null>(null);
  const lastPlotTimeByIdRef = useRef<Map<string, number>>(new Map());
  const lastPlotLenByIdRef = useRef<Map<string, number>>(new Map());
  const prevMarkersSigRef = useRef<string>('');
  const prevBoxesSigRef = useRef<string>('');
  const handledNavSeqRef = useRef<number>(0);
  const handledFocusSeqRef = useRef<number>(0);
  const allMarkersRef = useRef<SeriesMarker<Time>[]>([]);
  const activeMarkerSpanRef = useRef<{ fromTime: number; toTime: number; isClipped: boolean }>({
    fromTime: -Infinity,
    toTime: Infinity,
    isClipped: false,
  });

  const onPickClickRef = useRef<(param: MouseEventParams<Time>) => void>(() => {});
  onPickClickRef.current = (param) => {
    if (!isPickingReplayBar) return;
    let pickedTime: number | null = typeof param.time === 'number' ? param.time : null;
    if (pickedTime === null && param.point && chartRef.current) {
      const coordTime = chartRef.current.timeScale().coordinateToTime(param.point.x);
      if (typeof coordTime === 'number') {
        pickedTime = coordTime;
      }
    }
    if (pickedTime !== null) {
      onPickReplayTime(pickedTime);
    }
  };

  // Strictly clamped visible bar count (no full-array slice needed!)
  const effectiveTotal =
    liveLimitCount !== undefined
      ? Math.max(0, Math.min(candles.length, liveLimitCount))
      : candles.length;

  const lastEffectiveCandle =
    effectiveTotal > 0
      ? liveFormingCandle ?? candles[effectiveTotal - 1]
      : null;

  const replayCutoffTime =
    replayEnabled && effectiveTotal > 0
      ? liveTickInfo?.tickTime ?? lastEffectiveCandle?.time ?? null
      : null;

  const showSecondsInFormat =
    isSecondsTimeframe(activeTimeframe) ||
    (replayEnabled && sourceTimeframe !== activeTimeframe && liveStepMode === 'tick');

  const windowBarCap = replayEnabled ? REPLAY_CHART_WINDOW : MAX_STATIC_CHART_BARS;
  const isWindowedDataset = effectiveTotal > windowBarCap;
  const focusMidTime = focusRange
    ? Math.floor((focusRange.from + focusRange.to) * 0.5)
    : !replayEnabled && navTarget && navTarget.index >= 0 && navTarget.index < effectiveTotal
      ? candles[navTarget.index].time
      : null;
  const activeFocusMid = isWindowedDataset ? focusMidTime : null;

  // Keep a sliding window with hysteresis during replay so `startIdx` stays locked for 2,500+ ticks
  const displayWindow = useMemo(() => {
    if (effectiveTotal === 0) {
      return {
        isWindowed: false,
        startIdx: 0,
        endIdx: 0,
        startTime: 0,
        endTime: 0,
      };
    }
    if (!isWindowedDataset) {
      return {
        isWindowed: false,
        startIdx: 0,
        endIdx: effectiveTotal,
        startTime: candles[0].time,
        endTime: candles[effectiveTotal - 1].time,
      };
    }

    let startIdx: number;
    let endIdx: number;

    if (activeFocusMid !== null) {
      const centerIdx = Math.min(
        effectiveTotal - 1,
        findNearestCandleIndex(candles, activeFocusMid, effectiveTotal)
      );
      const half = Math.floor(windowBarCap * 0.5);
      startIdx = Math.max(0, centerIdx - half);
      endIdx = Math.min(effectiveTotal, startIdx + windowBarCap);
      if (endIdx - startIdx < windowBarCap) {
        startIdx = Math.max(0, endIdx - windowBarCap);
      }
    } else {
      const stepBucket = replayEnabled ? REPLAY_WINDOW_HYSTERESIS : 5000;
      startIdx = Math.max(
        0,
        Math.floor((effectiveTotal - windowBarCap) / stepBucket) * stepBucket
      );
      endIdx = effectiveTotal;
    }

    return {
      isWindowed: true,
      startIdx,
      endIdx,
      startTime: candles[startIdx].time,
      endTime: candles[endIdx - 1].time,
    };
  }, [candles, isWindowedDataset, activeFocusMid, effectiveTotal, windowBarCap, replayEnabled]);

  const effectiveEndIdx = displayWindow.endIdx;
  const effectiveEndTime = lastEffectiveCandle ? lastEffectiveCandle.time : displayWindow.endTime;

  // Initialize chart instance once with institutional configuration
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      width: Math.max(1, container.clientWidth),
      height: Math.max(1, container.clientHeight),
      layout: {
        background: { type: ColorType.Solid, color: '#131722' },
        textColor: '#d1d4dc',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#2b2b43' },
        horzLines: { color: '#2b2b43' },
      },
      crosshair: {
        mode: 1,
        vertLine: { color: '#758696', style: 1 },
        horzLine: { color: '#758696', style: 1 },
      },
      timeScale: {
        borderColor: '#2b2b43',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 2,
      },
      rightPriceScale: {
        borderColor: '#2b2b43',
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#131722',
      downColor: '#2962FF',
      borderVisible: true,
      wickUpColor: '#d1d4dc',
      wickDownColor: '#2962FF',
      borderUpColor: '#d1d4dc',
      borderDownColor: '#2962FF',
    });

    const boxPrimitive = new TpSlBoxesPrimitive();
    candleSeries.attachPrimitive(boxPrimitive);
    const markersPlugin = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    boxPrimitiveRef.current = boxPrimitive;
    markersPluginRef.current = markersPlugin;

    const lineSeriesMap = lineSeriesMapRef.current;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({
            width: Math.floor(width),
            height: Math.floor(height),
          });
        }
      }
    });
    ro.observe(container);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHoverData(null);
        return;
      }
      const bounds = visibleSliceBoundsRef.current;
      const arr = visibleCandlesRef.current;
      const idx = findCandleIndexByTimeRange(arr, param.time, bounds.startIdx, bounds.endIdx);
      if (idx === -1) {
        setHoverData(null);
        return;
      }
      const isTailForming =
        liveFormingRef.current !== null && idx === bounds.effectiveTotal - 1;
      const c = isTailForming ? liveFormingRef.current! : arr[idx];
      const pVals: Array<{ title: string; value: number; color: string }> = [];
      for (const p of plotsLookupRef.current) {
        const v = findPlotValueByTime(p.data, param.time);
        if (v !== undefined) {
          pVals.push({ title: p.title, value: v, color: p.color });
        }
      }

      setHoverData({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        plots: pVals,
      });
    });

    const handleChartClick = (param: MouseEventParams<Time>) => {
      onPickClickRef.current(param);
    };
    chart.subscribeClick(handleChartClick);

    const handleVisibleTimeRangeChange = (vr: { from: Time; to: Time } | null) => {
      if (!vr || !activeMarkerSpanRef.current.isClipped || !markersPluginRef.current) return;
      if (typeof vr.from !== 'number' || typeof vr.to !== 'number') return;
      const span = activeMarkerSpanRef.current;
      if (vr.from < span.fromTime || vr.to > span.toTime) {
        const mid = Math.floor((vr.from + vr.to) * 0.5);
        const sliced = sliceMarkersForMidTime(allMarkersRef.current, mid);
        activeMarkerSpanRef.current = {
          fromTime: sliced.fromTime,
          toTime: sliced.toTime,
          isClipped: sliced.isClipped,
        };
        markersPluginRef.current.setMarkers(sliced.markers);
      }
    };
    chart.timeScale().subscribeVisibleTimeRangeChange(handleVisibleTimeRangeChange);

    return () => {
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(handleVisibleTimeRangeChange);
      chart.unsubscribeClick(handleChartClick);
      markersPlugin.detach();
      lineSeriesMap.clear();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      boxPrimitiveRef.current = null;
      markersPluginRef.current = null;
      prevSyncRef.current = null;
      lastCandleTimeRef.current = null;
      lastPlotTimeByIdRef.current.clear();
      lastPlotLenByIdRef.current.clear();
      prevMarkersSigRef.current = '';
      prevBoxesSigRef.current = '';
    };
  }, []);

  // Adjust rightOffset & secondsVisible dynamically for Replay Mode and seconds timeframes
  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({
      rightOffset: replayEnabled ? 12 : 2,
      secondsVisible: isSecondsTimeframe(activeTimeframe) || showSecondsInFormat,
    });
  }, [replayEnabled, activeTimeframe, showSecondsInFormat]);

  // Update candle series, price format, overlay plots, markers, and TP/SL boxes
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const markersPlugin = markersPluginRef.current;
    const boxPrimitive = boxPrimitiveRef.current;
    if (!chart || !candleSeries || !markersPlugin || !boxPrimitive) return;

    const { isWindowed, startIdx, endIdx, startTime } = displayWindow;
    const localCount = Math.max(0, endIdx - startIdx);
    const endTime = effectiveEndTime;

    const getLocalBar = (localIdx: number): Candle | null => {
      if (localIdx < 0 || localIdx >= localCount) return null;
      const absIdx = startIdx + localIdx;
      if (liveFormingCandle && absIdx === effectiveTotal - 1) {
        return liveFormingCandle;
      }
      return candles[absIdx] ?? null;
    };

    const prev = prevSyncRef.current;
    const lastBar = localCount > 0 ? getLocalBar(localCount - 1) : null;

    const isSameDatasetLive =
      prev !== null &&
      replayEnabled &&
      prev.replayEnabled &&
      prev.datasetKey === datasetKey &&
      prev.candles === candles &&
      prev.startIdx === startIdx &&
      prev.precision === precision &&
      prev.mintick === mintick &&
      lastBar !== null;

    const barDelta = prev !== null ? effectiveTotal - prev.effectiveTotal : 0;
    const isForwardBarLiveStep =
      isSameDatasetLive &&
      barDelta >= 1 &&
      barDelta <= 128 &&
      lastBar.time >= prev.lastBarTime;

    const isFormingTickLiveStep =
      isSameDatasetLive &&
      barDelta === 0 &&
      lastBar.time === prev.lastBarTime;

    let incrementalSucceeded = false;

    if (isForwardBarLiveStep || isFormingTickLiveStep) {
      let candleOk = true;
      try {
        const updateFromAbs = isForwardBarLiveStep
          ? Math.max(startIdx, prev.effectiveTotal - 1)
          : endIdx - 1;
        for (let absIdx = updateFromAbs; absIdx < endIdx; absIdx++) {
          const bar = getLocalBar(absIdx - startIdx);
          if (
            !bar ||
            !Number.isFinite(bar.time) ||
            !Number.isFinite(bar.open) ||
            !Number.isFinite(bar.high) ||
            !Number.isFinite(bar.low) ||
            !Number.isFinite(bar.close)
          ) {
            continue;
          }
          if (lastCandleTimeRef.current !== null && bar.time < lastCandleTimeRef.current) {
            candleOk = false;
            break;
          }
          candleSeries.update({
            time: bar.time as Time,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
          });
          lastCandleTimeRef.current = bar.time;
        }
      } catch {
        candleOk = false;
      }

      if (candleOk) {
        visibleCandlesRef.current = candles;
        visibleSliceBoundsRef.current = {
          startIdx,
          endIdx,
          isWindowed,
          effectiveTotal,
        };

        const lwFirstTime = candles[startIdx]?.time ?? startTime;
        const lwLastTime = lastCandleTimeRef.current ?? lastBar.time;
        const hardMaxTime =
          replayCutoffTime !== null ? Math.min(lwLastTime, replayCutoffTime) : lwLastTime;

        // Incremental O(1) overlay plot updates (works cleanly in both static and windowed replay modes)
        const overlayPlots = plots.filter((p) => p.overlay);
        const activeIds = new Set(overlayPlots.map((p) => p.id));
        for (const [id, series] of lineSeriesMapRef.current.entries()) {
          if (!activeIds.has(id)) {
            chart.removeSeries(series);
            lineSeriesMapRef.current.delete(id);
            lastPlotTimeByIdRef.current.delete(id);
            lastPlotLenByIdRef.current.delete(id);
          }
        }

        const lookups: Array<{ title: string; color: string; data: PlotPoint[] }> = [];
        for (let pi = 0; pi < overlayPlots.length; pi++) {
          const p = overlayPlots[pi];
          let lineSeries = lineSeriesMapRef.current.get(p.id);
          if (!lineSeries) {
            lineSeries = chart.addSeries(LineSeries, {
              color: p.color,
              lineWidth: 2,
              priceLineVisible: false,
              lastValueVisible: true,
            });
            lineSeriesMapRef.current.set(p.id, lineSeries);
          }

          const prevLen = lastPlotLenByIdRef.current.get(p.id) ?? -1;
          let prevLastPlotTime = lastPlotTimeByIdRef.current.get(p.id);
          const pLen = p.data.length;

          if (
            prevLen >= 0 &&
            pLen === prevLen &&
            (prevLastPlotTime === undefined || prevLastPlotTime <= hardMaxTime)
          ) {
            lookups.push(
              plotsLookupRef.current[pi] ?? { title: p.title, color: p.color, data: p.data }
            );
            continue;
          }

          if (
            prevLen >= 0 &&
            pLen > prevLen &&
            pLen - prevLen <= 128 &&
            (prevLastPlotTime === undefined ||
              (prevLen > 0 && p.data[prevLen - 1]?.time <= hardMaxTime))
          ) {
            let plotStepOk = true;
            for (let k = prevLen; k < pLen; k++) {
              const pt = p.data[k];
              if (!pt || !Number.isFinite(pt.value) || !Number.isFinite(pt.time)) continue;
              if (pt.time < lwFirstTime) continue;
              if (pt.time > hardMaxTime) {
                plotStepOk = false;
                break;
              }
              if (prevLastPlotTime !== undefined && pt.time <= prevLastPlotTime) {
                if (pt.time < prevLastPlotTime) {
                  plotStepOk = false;
                  break;
                }
                continue;
              }
              try {
                lineSeries.update({ time: pt.time as Time, value: pt.value });
                prevLastPlotTime = pt.time;
              } catch {
                plotStepOk = false;
                break;
              }
            }
            if (plotStepOk) {
              if (prevLastPlotTime !== undefined) {
                lastPlotTimeByIdRef.current.set(p.id, prevLastPlotTime);
              }
              lastPlotLenByIdRef.current.set(p.id, pLen);
              lookups.push({ title: p.title, color: p.color, data: p.data });
              continue;
            }
          }

          const filteredPoints: PlotPoint[] = [];
          const lineData: Array<{ time: Time; value: number }> = [];
          let prevAddedTime = -Infinity;
          let scannedCount = 0;
          for (let i = 0; i < pLen; i++) {
            const pt = p.data[i];
            if (!Number.isFinite(pt.value) || !Number.isFinite(pt.time)) {
              scannedCount = i + 1;
              continue;
            }
            if (pt.time > hardMaxTime) break;
            scannedCount = i + 1;
            if (pt.time < lwFirstTime) continue;
            if (pt.time <= prevAddedTime) continue;
            prevAddedTime = pt.time;
            filteredPoints.push(pt);
            lineData.push({ time: pt.time as Time, value: pt.value });
          }
          lineSeries.setData(lineData);
          lastPlotLenByIdRef.current.set(p.id, scannedCount);
          if (filteredPoints.length > 0) {
            lastPlotTimeByIdRef.current.set(
              p.id,
              filteredPoints[filteredPoints.length - 1].time
            );
          } else {
            lastPlotTimeByIdRef.current.delete(p.id);
          }
          lookups.push({ title: p.title, color: p.color, data: filteredPoints });
        }
        plotsLookupRef.current = lookups;

        const lastTr = trades.length > 0 ? trades[trades.length - 1] : null;
        const markersSig = `${replayEnabled}|${lwFirstTime}|${hardMaxTime}|${trades.length}|${
          lastTr ? `${lastTr.id}:${lastTr.exitReason}:${lastTr.exitTime}` : ''
        }`;

        if (markersSig !== prevMarkersSigRef.current) {
          prevMarkersSigRef.current = markersSig;
          const allMarkers = buildAllWindowMarkers(trades, lwFirstTime, hardMaxTime);
          allMarkersRef.current = allMarkers;
          const slicedMarkers = sliceMarkersForMidTime(allMarkers, hardMaxTime);
          activeMarkerSpanRef.current = {
            fromTime: slicedMarkers.fromTime,
            toTime: slicedMarkers.toTime,
            isClipped: slicedMarkers.isClipped,
          };
          markersPlugin.setMarkers(slicedMarkers.markers);
        }

        const lastBx = tradeBoxes.length > 0 ? tradeBoxes[tradeBoxes.length - 1] : null;
        const boxesSig = `${showTpSlBoxes}|${replayEnabled}|${lwFirstTime}|${hardMaxTime}|${
          tradeBoxes.length
        }|${lastBx ? `${lastBx.id}:${lastBx.exitTime}:${lastBx.isOpen}` : ''}`;

        if (boxesSig !== prevBoxesSigRef.current) {
          prevBoxesSigRef.current = boxesSig;
          boxPrimitive.setBoxes(
            buildVisibleBoxes(tradeBoxes, lwFirstTime, hardMaxTime, replayCutoffTime),
            showTpSlBoxes
          );
        }

        const vr = chart.timeScale().getVisibleRange();
        if (vr && typeof vr.to === 'number' && lastBar.time > vr.to) {
          chart.timeScale().scrollToPosition(12, false);
        }

        prevSyncRef.current = {
          datasetKey,
          candles,
          effectiveTotal,
          lastBarTime: lastBar.time,
          lastBarHigh: lastBar.high,
          lastBarLow: lastBar.low,
          lastBarClose: lastBar.close,
          startIdx,
          endIdx: effectiveEndIdx,
          precision,
          mintick,
          plots,
          trades,
          tradeBoxes,
          showTpSlBoxes,
          replayEnabled,
          replayCutoffTime,
        };
        incrementalSucceeded = true;
      }
    }

    if (incrementalSucceeded) {
      return;
    }

    candleSeries.applyOptions({
      priceFormat: {
        type: 'price',
        precision,
        minMove: mintick,
      },
    });

    const lwCandles: Array<{
      time: Time;
      open: number;
      high: number;
      low: number;
      close: number;
    }> = new Array(localCount);
    let writeCount = 0;
    let prevCandleTime = -Infinity;
    for (let i = 0; i < localCount; i++) {
      const c = getLocalBar(i);
      if (
        !c ||
        !Number.isFinite(c.time) ||
        !Number.isFinite(c.open) ||
        !Number.isFinite(c.high) ||
        !Number.isFinite(c.low) ||
        !Number.isFinite(c.close)
      ) {
        continue;
      }
      if (c.time > prevCandleTime) {
        prevCandleTime = c.time;
        lwCandles[writeCount++] = {
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        };
      } else if (c.time === prevCandleTime && writeCount > 0) {
        lwCandles[writeCount - 1] = {
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        };
      }
    }
    lwCandles.length = writeCount;

    visibleCandlesRef.current = candles;
    visibleSliceBoundsRef.current = {
      startIdx,
      endIdx,
      isWindowed,
      effectiveTotal,
    };
    candleSeries.setData(lwCandles);
    const lwFirstTime = writeCount > 0 ? Number(lwCandles[0].time) : startTime;
    const lwLastTime = writeCount > 0 ? Number(lwCandles[writeCount - 1].time) : endTime;
    lastCandleTimeRef.current = writeCount > 0 ? lwLastTime : null;

    const hardMaxTime =
      replayCutoffTime !== null ? Math.min(lwLastTime, replayCutoffTime) : lwLastTime;

    // Synchronize overlay plot LineSeries strictly within [lwFirstTime, hardMaxTime]
    const overlayPlots = plots.filter((p) => p.overlay);
    const activeIds = new Set(overlayPlots.map((p) => p.id));

    for (const [id, series] of lineSeriesMapRef.current.entries()) {
      if (!activeIds.has(id)) {
        chart.removeSeries(series);
        lineSeriesMapRef.current.delete(id);
        lastPlotTimeByIdRef.current.delete(id);
        lastPlotLenByIdRef.current.delete(id);
      }
    }

    const lookups: Array<{ title: string; color: string; data: PlotPoint[] }> = [];
    for (const p of overlayPlots) {
      let lineSeries = lineSeriesMapRef.current.get(p.id);
      if (!lineSeries) {
        lineSeries = chart.addSeries(LineSeries, {
          color: p.color,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
        });
        lineSeriesMapRef.current.set(p.id, lineSeries);
      } else {
        lineSeries.applyOptions({ color: p.color });
      }

      const filteredPoints: PlotPoint[] = [];
      const lineData: Array<{ time: Time; value: number }> = [];
      let prevLineTime = -Infinity;
      let scannedCount = 0;
      for (let i = 0; i < p.data.length; i++) {
        const pt = p.data[i];
        if (!Number.isFinite(pt.value) || !Number.isFinite(pt.time)) {
          scannedCount = i + 1;
          continue;
        }
        if (pt.time > hardMaxTime) break;
        scannedCount = i + 1;
        if (pt.time < lwFirstTime) continue;
        if (pt.time <= prevLineTime) continue;
        prevLineTime = pt.time;
        filteredPoints.push(pt);
        lineData.push({ time: pt.time as Time, value: pt.value });
      }

      lineSeries.setData(lineData);
      lastPlotLenByIdRef.current.set(p.id, scannedCount);
      if (filteredPoints.length > 0) {
        lastPlotTimeByIdRef.current.set(p.id, filteredPoints[filteredPoints.length - 1].time);
      } else {
        lastPlotTimeByIdRef.current.delete(p.id);
      }
      lookups.push({ title: p.title, color: p.color, data: filteredPoints });
    }
    plotsLookupRef.current = lookups;

    const allMarkers = buildAllWindowMarkers(trades, lwFirstTime, hardMaxTime);
    allMarkersRef.current = allMarkers;
    const slicedMarkers = sliceMarkersForMidTime(
      allMarkers,
      replayEnabled ? hardMaxTime : focusMidTime
    );
    activeMarkerSpanRef.current = {
      fromTime: slicedMarkers.fromTime,
      toTime: slicedMarkers.toTime,
      isClipped: slicedMarkers.isClipped,
    };
    markersPlugin.setMarkers(slicedMarkers.markers);
    const lastTr = trades.length > 0 ? trades[trades.length - 1] : null;
    prevMarkersSigRef.current = `${replayEnabled}|${lwFirstTime}|${hardMaxTime}|${
      trades.length
    }|${lastTr ? `${lastTr.id}:${lastTr.exitReason}:${lastTr.exitTime}` : ''}`;

    boxPrimitive.setBoxes(
      buildVisibleBoxes(tradeBoxes, lwFirstTime, hardMaxTime, replayCutoffTime),
      showTpSlBoxes
    );
    const lastBx = tradeBoxes.length > 0 ? tradeBoxes[tradeBoxes.length - 1] : null;
    prevBoxesSigRef.current = `${showTpSlBoxes}|${replayEnabled}|${lwFirstTime}|${hardMaxTime}|${
      tradeBoxes.length
    }|${lastBx ? `${lastBx.id}:${lastBx.exitTime}:${lastBx.isOpen}` : ''}`;

    const sameDatasetAndMode =
      prev !== null && prev.datasetKey === datasetKey && prev.replayEnabled === replayEnabled;

    // Frame viewport nicely when switching datasets, entering/exiting replay, or jumping
    if (!sameDatasetAndMode || (navTarget && navTarget.seq !== handledNavSeqRef.current)) {
      if (navTarget && navTarget.seq !== handledNavSeqRef.current && lwCandles.length >= 2) {
        handledNavSeqRef.current = navTarget.seq;
        const clampedNav = Math.max(startIdx, Math.min(endIdx - 1, navTarget.index));
        const idx = Math.max(0, Math.min(lwCandles.length - 1, clampedNav - startIdx));
        const isEndJump = navTarget.mode === 'end';
        const fromIdx = isEndJump
          ? Math.max(0, idx - (replayEnabled ? 140 : 240))
          : replayEnabled
            ? Math.max(0, idx - 120)
            : Math.max(0, idx - 80);
        const toIdx = isEndJump
          ? idx + (replayEnabled ? 12 : 2)
          : replayEnabled
            ? idx + 12
            : Math.min(lwCandles.length - 1 + 2, idx + 45);
        try {
          chart.timeScale().setVisibleLogicalRange({ from: fromIdx, to: toIdx });
        } catch {
          chart.timeScale().fitContent();
        }
      } else if (lwCandles.length >= 2) {
        const visibleCount = Math.min(lwCandles.length, replayEnabled ? 150 : 280);
        const fromIdx = Math.max(0, lwCandles.length - visibleCount);
        const toIdx = lwCandles.length - 1 + (replayEnabled ? 12 : 2);
        try {
          chart.timeScale().setVisibleLogicalRange({ from: fromIdx, to: toIdx });
        } catch {
          chart.timeScale().fitContent();
        }
      } else if (lwCandles.length === 1) {
        try {
          chart.timeScale().setVisibleLogicalRange({ from: -10, to: 12 });
        } catch {
          chart.timeScale().fitContent();
        }
      }
    } else if (replayEnabled && isReplayPlayingRef.current && lwCandles.length >= 2) {
      const vr = chart.timeScale().getVisibleRange();
      if (vr && typeof vr.to === 'number' && lwLastTime > vr.to) {
        chart.timeScale().scrollToPosition(12, false);
      }
    }

    prevSyncRef.current = {
      datasetKey,
      candles,
      effectiveTotal,
      lastBarTime: lastBar ? lastBar.time : 0,
      lastBarHigh: lastBar ? lastBar.high : 0,
      lastBarLow: lastBar ? lastBar.low : 0,
      lastBarClose: lastBar ? lastBar.close : 0,
      startIdx,
      endIdx: effectiveEndIdx,
      precision,
      mintick,
      plots,
      trades,
      tradeBoxes,
      showTpSlBoxes,
      replayEnabled,
      replayCutoffTime,
    };
  }, [
    datasetKey,
    candles,
    liveFormingCandle,
    displayWindow,
    effectiveTotal,
    effectiveEndIdx,
    effectiveEndTime,
    replayCutoffTime,
    replayEnabled,
    precision,
    mintick,
    plots,
    trades,
    tradeBoxes,
    showTpSlBoxes,
    focusMidTime,
    navTarget,
  ]);

  // Center chart viewport when Go to Date / Daily Session Time is triggered without rebuilding candles
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !navTarget || navTarget.seq === handledNavSeqRef.current) return;
    const { startIdx, endIdx } = displayWindow;
    const localCount = Math.max(0, endIdx - startIdx);
    if (localCount === 0) return;

    handledNavSeqRef.current = navTarget.seq;
    const clampedNav = Math.max(startIdx, Math.min(endIdx - 1, navTarget.index));
    const localIdx = Math.max(0, Math.min(localCount - 1, clampedNav - startIdx));

    if (localCount === 1) {
      chart.timeScale().fitContent();
      return;
    }

    const isEndJump = navTarget.mode === 'end';
    const fromIdx = isEndJump
      ? Math.max(0, localIdx - (replayEnabled ? 140 : 240))
      : replayEnabled
        ? Math.max(0, localIdx - 120)
        : Math.max(0, localIdx - 80);
    const toIdx = isEndJump
      ? localIdx + (replayEnabled ? 12 : 2)
      : replayEnabled
        ? localIdx + 12
        : Math.min(localCount - 1 + 2, localIdx + 45);
    try {
      chart.timeScale().setVisibleLogicalRange({ from: fromIdx, to: toIdx });
    } catch {
      chart.timeScale().fitContent();
    }
  }, [navTarget, candles, displayWindow, effectiveTotal, replayEnabled]);

  // Scroll/zoom to specific trade when clicked in Trade Ledger
  useEffect(() => {
    const chart = chartRef.current;
    if (
      !chart ||
      !focusRange ||
      focusRange.seq === handledFocusSeqRef.current ||
      effectiveTotal < 2
    ) {
      return;
    }
    handledFocusSeqRef.current = focusRange.seq;
    const padSeconds = Math.max(300, Math.floor((focusRange.to - focusRange.from) * 1.4));
    const fromVal = Math.max(displayWindow.startTime, focusRange.from - padSeconds);
    const toVal = Math.min(effectiveEndTime, focusRange.to + padSeconds);
    if (fromVal < toVal) {
      try {
        chart.timeScale().setVisibleRange({
          from: fromVal as Time,
          to: toVal as Time,
        });
      } catch {
        chart.timeScale().fitContent();
      }
    }
  }, [focusRange, displayWindow, effectiveTotal, effectiveEndTime]);

  const activeCandle =
    replayEnabled && effectiveTotal > 0
      ? lastEffectiveCandle
      : navTarget && navTarget.index >= 0 && navTarget.index < candles.length
        ? candles[navTarget.index]
        : lastEffectiveCandle;

  const displayCandle =
    hoverData ??
    (activeCandle
      ? {
          ...activeCandle,
          plots: plotsLookupRef.current
            .map((p) => {
              const v = findPlotValueByTime(p.data, activeCandle.time);
              return v !== undefined ? { title: p.title, value: v, color: p.color } : null;
            })
            .filter((x): x is { title: string; value: number; color: string } => x !== null),
        }
      : null);

  const handleFitContent = () => {
    chartRef.current?.timeScale().fitContent();
  };

  const hasCandles = effectiveTotal > 0 || totalBarsInTimeframe > 0;
  const canLiveTicks = sourceTimeframe !== activeTimeframe;
  const ticksPerBar = getTicksPerBarEstimate(sourceTimeframe, activeTimeframe);
  const atReplayStart = replayEnabled && (
    liveTickInfo ? liveTickInfo.currentSourceIdx <= 0 : (replayIndex ?? 0) <= 0
  );
  const atReplayEnd = replayEnabled && (
    liveTickInfo
      ? liveTickInfo.currentSourceIdx >= liveTickInfo.totalSourceBars - 1
      : (replayIndex ?? 0) >= totalBarsInTimeframe - 1
  );

  const effectiveMinPickerDate = pickerMinDate ?? minDate;
  const effectiveMaxPickerDate = pickerMaxDate ?? maxDate;

  return (
    <div
      className="flex flex-col flex-1 min-h-[360px] lg:min-h-0 bg-[#131722] border border-[#2b2b43] rounded-xl shadow-2xl overflow-hidden"
      data-testid="main-candlestick-chart"
    >
      {/* Integrated Timeframe, Live Market Replay, Date + Time Jump & Focus Toolbar */}
      <div
        data-testid="chart-toolbar"
        className="shrink-0 border-b border-[#2b2b43] bg-[#0E1015]/80 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5"
      >
        {/* Left: Timeframe Selector + Live Market Simulation & Bar Replay Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <TimeframeSelector
            value={activeTimeframe}
            sourceTimeframe={sourceTimeframe}
            minTimeframe={linkedSourceTimeframe}
            onChange={onChangeTimeframe}
            disabled={!hasCandles}
          />

          {canHydrateLive1s && onHydrateLive1sWindow && (
            <button
              type="button"
              onClick={onHydrateLive1sWindow}
              data-testid="hydrate-live-window-btn"
              title={`Load a 30-day ${linkedSourceTimeframe ?? '1s'} live tick window around ${jumpDate || 'selected date'} so ${activeTimeframe} candles move live`}
              className="flex items-center gap-1 px-2 py-1 rounded-md border border-[#26a69a]/70 bg-[#26a69a]/12 hover:bg-[#26a69a]/22 text-[10px] font-mono-tabular font-semibold text-[#26a69a] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Load {linkedSourceTimeframe ?? '1s'} Live</span>
            </button>
          )}

          <span className="text-[#2b2b43]" aria-hidden="true">
            |
          </span>

          <button
            type="button"
            onClick={onStartLiveFromFirst}
            disabled={!hasCandles}
            data-testid="live-market-start-btn"
            title="Start Live Market simulation from the first candle forward (no future candles exist)"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border bg-[#131722] border-[#2b2b43] hover:border-[#26a69a] text-[11px] font-medium text-[#d1d4dc] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Radio className="w-3 h-3 text-[#26a69a]" />
            <span>Live Sim</span>
          </button>

          <button
            type="button"
            onClick={onToggleReplay}
            disabled={!hasCandles}
            aria-pressed={replayEnabled}
            data-testid="replay-toggle-btn"
            title={replayEnabled ? 'Exit Live Simulation / Replay' : 'Toggle Bar Replay'}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              replayEnabled
                ? 'bg-[#2962FF] border-[#2962FF] text-white'
                : 'bg-[#131722] border-[#2b2b43] text-[#d1d4dc] hover:text-white hover:border-[#758696]'
            }`}
          >
            {replayEnabled ? (
              <RotateCcw className="w-3 h-3" />
            ) : (
              <Play className="w-3 h-3 text-[#2962FF]" />
            )}
            <span>{replayEnabled ? 'Exit Live' : 'Replay'}</span>
          </button>

          <button
            type="button"
            onClick={onTogglePickReplayBar}
            disabled={!hasCandles}
            aria-pressed={isPickingReplayBar}
            data-testid="replay-pick-btn"
            title="Click a candle on the chart to start Live Replay from that bar"
            className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              isPickingReplayBar
                ? 'bg-[#26a69a]/20 border-[#26a69a] text-[#26a69a]'
                : 'bg-[#131722] border-[#2b2b43] text-[#d1d4dc] hover:text-white hover:border-[#758696]'
            }`}
          >
            <MousePointerClick className="w-3 h-3" />
            <span>{isPickingReplayBar ? 'Click Bar...' : 'Select Bar'}</span>
          </button>

          {replayEnabled && (
            <>
              <span className="text-[#2b2b43]" aria-hidden="true">
                |
              </span>

              {canLiveTicks && (
                <div className="flex items-center rounded-md border border-[#2b2b43] bg-[#131722] overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => onChangeLiveStepMode('tick')}
                    title={`Step every ${sourceTimeframe} live tick so ${activeTimeframe} candles move live`}
                    className={`px-2 py-1 text-[10px] font-mono-tabular transition-colors cursor-pointer ${
                      liveStepMode === 'tick'
                        ? 'bg-[#2962FF] text-white font-semibold'
                        : 'text-[#758696] hover:text-white'
                    }`}
                  >
                    {sourceTimeframe} Live
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeLiveStepMode('bar')}
                    title={`Step 1 completed ${activeTimeframe} bar at a time`}
                    className={`px-2 py-1 text-[10px] font-mono-tabular transition-colors cursor-pointer ${
                      liveStepMode === 'bar'
                        ? 'bg-[#2962FF] text-white font-semibold'
                        : 'text-[#758696] hover:text-white'
                    }`}
                  >
                    {activeTimeframe} Bar
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => onStepReplay(-1)}
                disabled={atReplayStart}
                aria-label="Step back"
                title="Step back (Left Arrow)"
                data-testid="replay-step-back-btn"
                className="flex items-center gap-0.5 px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-mono-tabular text-[#d1d4dc] hover:text-white hover:border-[#758696] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <SkipBack className="w-3 h-3" />
                <span>-1</span>
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                disabled={atReplayEnd && !isReplayPlaying}
                aria-label={isReplayPlaying ? 'Pause Live Market' : 'Play Live Market'}
                title={isReplayPlaying ? 'Pause (Space)' : 'Play (Space)'}
                data-testid="replay-play-btn"
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                  isReplayPlaying
                    ? 'bg-[#26a69a]/20 border-[#26a69a] text-[#26a69a]'
                    : 'bg-[#131722] border-[#2b2b43] text-white hover:border-[#2962FF]'
                }`}
              >
                {isReplayPlaying ? (
                  <Pause className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
                <span>{isReplayPlaying ? 'Pause' : 'Play'}</span>
              </button>

              <button
                type="button"
                onClick={() => onStepReplay(1)}
                disabled={atReplayEnd}
                aria-label="Step forward"
                title="Step forward (Right Arrow)"
                data-testid="replay-step-fwd-btn"
                className="flex items-center gap-0.5 px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-mono-tabular text-[#d1d4dc] hover:text-white hover:border-[#758696] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>+1</span>
                <SkipForward className="w-3 h-3" />
              </button>

              {onJumpNextTrade && (
                <button
                  type="button"
                  onClick={onJumpNextTrade}
                  disabled={atReplayEnd || !hasNextTrade}
                  aria-label="Jump to next trade"
                  title="Jump directly to next trade entry or exit"
                  data-testid="replay-next-trade-btn"
                  className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-medium text-[#d1d4dc] hover:text-white hover:border-[#26a69a] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Next Trade</span>
                  <SkipForward className="w-3 h-3 text-[#26a69a]" />
                </button>
              )}

              <select
                value={replaySpeed}
                onChange={(e) => onChangeReplaySpeed(Number(e.target.value) as ReplaySpeed)}
                aria-label="Replay speed"
                data-testid="replay-speed-select"
                className="px-1.5 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-mono-tabular text-[#d1d4dc] focus:outline-none focus:border-[#2962FF] cursor-pointer"
              >
                <option value={1}>1x</option>
                <option value={2}>2x</option>
                <option value={5}>5x</option>
                <option value={10}>10x</option>
                <option value={30}>30x</option>
                <option value={60}>60x</option>
                <option value={120}>120x</option>
                <option value={300}>300x</option>
                <option value={1000}>1,000x</option>
                <option value={3000}>3,000x</option>
                <option value={10000}>10,000x</option>
                <option value={30000}>30,000x</option>
              </select>

              {replayCutoffTime !== null && (
                <span
                  data-testid="replay-bar-readout"
                  className="text-[11px] font-mono-tabular text-[#d1d4dc] whitespace-nowrap pl-1"
                >
                  {formatUtcTime(replayCutoffTime, showSecondsInFormat)}{' '}
                  <span className="text-[#758696]">
                    · {effectiveTotal.toLocaleString()}/{totalBarsInTimeframe.toLocaleString()} {activeTimeframe}
                    {liveTickInfo && canLiveTicks && (liveTickInfo.isForming || liveStepMode === 'tick')
                      ? ` (${sourceTimeframe} ${(liveTickInfo.currentSourceIdx + 1).toLocaleString()}/${liveTickInfo.totalSourceBars.toLocaleString()})`
                      : ''}
                  </span>
                </span>
              )}
            </>
          )}
        </div>

        {/* Center: Date + Exact Time (UTC) Jump, Start Live @ Date & Time, & Day Stepping */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 shrink-0">
            <Calendar className="w-3.5 h-3.5 text-[#758696] shrink-0" />
            <input
              type="date"
              value={jumpDate}
              min={effectiveMinPickerDate}
              max={effectiveMaxPickerDate}
              disabled={!hasCandles}
              aria-label="Go to UTC date"
              data-testid="goto-date-input"
              onChange={(e) => onJumpDateChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onJumpToDate(jumpDate);
                }
              }}
              className="px-2 py-0.5 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-mono-tabular text-[#d1d4dc] focus:outline-none focus:border-[#2962FF] disabled:opacity-50"
            />
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <Clock className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />
            <input
              type="time"
              step="1"
              value={dailyTime}
              disabled={!hasCandles}
              aria-label="Start time UTC"
              data-testid="daily-time-input"
              onChange={(e) => onDailyTimeChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onStartLiveAtDateTime();
                }
              }}
              className="px-1.5 py-0.5 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-mono-tabular text-[#d1d4dc] focus:outline-none focus:border-[#2962FF] disabled:opacity-50"
            />
            <span className="text-[10px] font-mono-tabular text-[#758696]">UTC</span>
          </div>

          <button
            type="button"
            disabled={!hasCandles || !jumpDate}
            onClick={() => onJumpToDate(jumpDate)}
            data-testid="goto-date-btn"
            title={`Jump chart to ${jumpDate || 'selected date'} at ${dailyTime || '00:00'} UTC`}
            className="px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-medium text-[#d1d4dc] hover:text-white hover:border-[#758696] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Go
          </button>

          <button
            type="button"
            disabled={!hasCandles || !jumpDate}
            onClick={onStartLiveAtDateTime}
            data-testid="live-at-date-btn"
            title={`Start Live Backtest directly from ${jumpDate || 'selected date'} at ${dailyTime || '00:00'} UTC`}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#131722] border border-[#26a69a]/70 text-[11px] font-semibold text-[#26a69a] hover:bg-[#26a69a]/15 hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-2.5 h-2.5 fill-current" />
            <span>Live @ Date &amp; Time</span>
          </button>

          <button
            type="button"
            disabled={!hasCandles}
            onClick={onJumpToLastDay}
            data-testid="goto-last-day-btn"
            title={`Jump back to the last day in the data file (${maxDate || 'end'})`}
            className="px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-medium text-[#d1d4dc] hover:text-white hover:border-[#2962FF] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Last Day
          </button>

          <button
            type="button"
            disabled={!hasCandles}
            onClick={() => onStepDailyTime(-1)}
            data-testid="prev-day-time-btn"
            title={`Jump to previous trading day at ${dailyTime} UTC`}
            aria-label={`Previous day at ${dailyTime} UTC`}
            className="flex items-center gap-0.5 px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-medium text-[#d1d4dc] hover:text-white hover:border-[#758696] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ChevronLeft className="w-3 h-3" />
            <span>Prev</span>
          </button>

          <button
            type="button"
            disabled={!hasCandles}
            onClick={() => onStepDailyTime(1)}
            data-testid="next-day-time-btn"
            title={`Jump to next trading day at ${dailyTime} UTC`}
            aria-label={`Next day at ${dailyTime} UTC`}
            className="flex items-center gap-0.5 px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] font-medium text-[#d1d4dc] hover:text-white hover:border-[#2962FF] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Next Day</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>

        {/* Right: Boxes, Fit, Fullscreen Focus Mode */}
        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          <button
            type="button"
            onClick={onToggleTpSlBoxes}
            aria-pressed={showTpSlBoxes}
            data-testid="chart-boxes-btn"
            title={showTpSlBoxes ? 'Hide TP/SL Boxes' : 'Show TP/SL Boxes'}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] text-[#d1d4dc] hover:text-white hover:border-[#758696] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showTpSlBoxes ? (
              <Eye className="w-3 h-3 text-[#26a69a]" />
            ) : (
              <EyeOff className="w-3 h-3 text-[#758696]" />
            )}
            <span>Boxes</span>
          </button>

          <button
            type="button"
            onClick={handleFitContent}
            title="Fit all bars in view"
            aria-label="Fit all bars in view"
            data-testid="chart-fit-btn"
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#131722] border border-[#2b2b43] text-[11px] text-[#d1d4dc] hover:text-white hover:border-[#758696] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Fit</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Chart'}
            title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Expand Chart Fullscreen'}
            data-testid="chart-fullscreen-btn"
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isFullscreen
                ? 'bg-[#2962FF] border-[#2962FF] text-white'
                : 'bg-[#131722] border-[#2b2b43] text-[#d1d4dc] hover:text-white hover:border-[#758696]'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3 h-3" />
            ) : (
              <Maximize2 className="w-3 h-3 text-[#2962FF]" />
            )}
            <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
          </button>
        </div>
      </div>

      {/* Chart Canvas Area */}
      <div className="relative flex-1 min-h-0">
        {/* Top-left OHLCV & Indicator Legend Overlay */}
        <div className="pointer-events-none absolute top-2 left-2.5 right-[84px] z-10 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 bg-[#131722]/85 px-2 py-1 rounded-md border border-[#2b2b43]/60">
            <span className="font-semibold text-white tracking-tight">{datasetName}</span>
            <span className="text-[#758696]" aria-hidden="true">
              ·
            </span>
            <span className="text-[#d1d4dc] font-mono-tabular">
              {activeTimeframe}
              {ticksPerBar !== null
                ? ` (${ticksPerBar.toLocaleString()}× ${sourceTimeframe}/bar)`
                : sourceTimeframe !== activeTimeframe
                ? ` (from ${sourceTimeframe})`
                : ''}
            </span>

            {displayWindow.isWindowed && (
              <>
                <span className="text-[#758696]" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#758696] text-[11px] font-mono-tabular">
                  Showing {(displayWindow.endIdx - displayWindow.startIdx).toLocaleString()} of{' '}
                  {totalBarsInTimeframe.toLocaleString()} bars
                </span>
              </>
            )}

            {displayCandle && (
              <div
                data-testid="chart-ohlcv-legend"
                className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono-tabular text-[11px]"
              >
                <span className="text-[#758696]">
                  {formatUtcTime(displayCandle.time, showSecondsInFormat)}
                </span>
                <span>
                  <span className="text-[#758696] mr-1">O</span>
                  <span className="text-[#d1d4dc]">{displayCandle.open.toFixed(precision)}</span>
                </span>
                <span>
                  <span className="text-[#758696] mr-1">H</span>
                  <span className="text-[#d1d4dc]">{displayCandle.high.toFixed(precision)}</span>
                </span>
                <span>
                  <span className="text-[#758696] mr-1">L</span>
                  <span className="text-[#d1d4dc]">{displayCandle.low.toFixed(precision)}</span>
                </span>
                <span>
                  <span className="text-[#758696] mr-1">C</span>
                  <span
                    className={
                      displayCandle.close >= displayCandle.open
                        ? 'text-[#26a69a]'
                        : 'text-[#2962FF]'
                    }
                  >
                    {displayCandle.close.toFixed(precision)}
                  </span>
                </span>
                <span>
                  <span className="text-[#758696] mr-1">V</span>
                  <span className="text-[#d1d4dc]">{displayCandle.volume.toFixed(2)}</span>
                </span>
              </div>
            )}

            {displayCandle?.plots.map((p) => (
              <div key={p.title} className="flex items-center gap-1 font-mono-tabular text-[11px]">
                <span className="text-[#758696]">{p.title}:</span>
                <span style={{ color: p.color }}>{p.value.toFixed(precision)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Pick-bar guidance banner */}
        {isPickingReplayBar && (
          <div className="pointer-events-none absolute bottom-9 left-1/2 -translate-x-1/2 z-20 bg-[#0E1015]/95 border border-[#26a69a]/70 rounded-md px-3 py-1 text-[11px] text-[#d1d4dc] shadow-lg whitespace-nowrap">
            Click any candle on the chart to set Replay start bar · Esc to cancel
          </div>
        )}

        {/* Lightweight Charts Canvas Mount */}
        <div
          ref={containerRef}
          className={`w-full h-full ${isPickingReplayBar ? 'cursor-crosshair' : ''}`}
        />

        {effectiveTotal === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#131722] text-[#758696] text-xs">
            <Crosshair className="w-5 h-5" />
            <span>Upload a candle CSV file to render chart data.</span>
          </div>
        )}
      </div>
    </div>
  );
}
