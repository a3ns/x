import type { Candle, ParsedDataset } from './types';

export type TimeframeId =
  | '1s'
  | '2s'
  | '3s'
  | '5s'
  | '10s'
  | '15s'
  | '30s'
  | '45s'
  | '1m'
  | '2m'
  | '3m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '45m'
  | '1h'
  | '2h'
  | '3h'
  | '4h'
  | '6h'
  | '8h'
  | '12h'
  | '1D'
  | '2D'
  | '3D'
  | '1W'
  | '2W'
  | '1M'
  | '2M'
  | '3M'
  | '4M'
  | '6M'
  | '12M';

export type TimeframeGroup = 'Seconds' | 'Minutes' | 'Hours' | 'Days / Weeks / Months';

export interface TimeframeDef {
  id: TimeframeId;
  label: string;
  shortLabel: string;
  group: TimeframeGroup;
  approxSeconds: number;
  isMonthBased?: boolean;
  monthCount?: number;
  isWeekBased?: boolean;
  weekCount?: number;
}

export const TIMEFRAME_OPTIONS: TimeframeDef[] = [
  // Seconds
  { id: '1s', label: '1 Second', shortLabel: '1s', group: 'Seconds', approxSeconds: 1 },
  { id: '2s', label: '2 Seconds', shortLabel: '2s', group: 'Seconds', approxSeconds: 2 },
  { id: '3s', label: '3 Seconds', shortLabel: '3s', group: 'Seconds', approxSeconds: 3 },
  { id: '5s', label: '5 Seconds', shortLabel: '5s', group: 'Seconds', approxSeconds: 5 },
  { id: '10s', label: '10 Seconds', shortLabel: '10s', group: 'Seconds', approxSeconds: 10 },
  { id: '15s', label: '15 Seconds', shortLabel: '15s', group: 'Seconds', approxSeconds: 15 },
  { id: '30s', label: '30 Seconds', shortLabel: '30s', group: 'Seconds', approxSeconds: 30 },
  { id: '45s', label: '45 Seconds', shortLabel: '45s', group: 'Seconds', approxSeconds: 45 },

  // Minutes
  { id: '1m', label: '1 Minute', shortLabel: '1m', group: 'Minutes', approxSeconds: 60 },
  { id: '2m', label: '2 Minutes', shortLabel: '2m', group: 'Minutes', approxSeconds: 120 },
  { id: '3m', label: '3 Minutes', shortLabel: '3m', group: 'Minutes', approxSeconds: 180 },
  { id: '5m', label: '5 Minutes', shortLabel: '5m', group: 'Minutes', approxSeconds: 300 },
  { id: '10m', label: '10 Minutes', shortLabel: '10m', group: 'Minutes', approxSeconds: 600 },
  { id: '15m', label: '15 Minutes', shortLabel: '15m', group: 'Minutes', approxSeconds: 900 },
  { id: '30m', label: '30 Minutes', shortLabel: '30m', group: 'Minutes', approxSeconds: 1800 },
  { id: '45m', label: '45 Minutes', shortLabel: '45m', group: 'Minutes', approxSeconds: 2700 },

  // Hours
  { id: '1h', label: '1 Hour', shortLabel: '1h', group: 'Hours', approxSeconds: 3600 },
  { id: '2h', label: '2 Hours', shortLabel: '2h', group: 'Hours', approxSeconds: 7200 },
  { id: '3h', label: '3 Hours', shortLabel: '3h', group: 'Hours', approxSeconds: 10800 },
  { id: '4h', label: '4 Hours', shortLabel: '4h', group: 'Hours', approxSeconds: 14400 },
  { id: '6h', label: '6 Hours', shortLabel: '6h', group: 'Hours', approxSeconds: 21600 },
  { id: '8h', label: '8 Hours', shortLabel: '8h', group: 'Hours', approxSeconds: 28800 },
  { id: '12h', label: '12 Hours', shortLabel: '12h', group: 'Hours', approxSeconds: 43200 },

  // Days / Weeks / Months
  { id: '1D', label: '1 Day', shortLabel: '1D', group: 'Days / Weeks / Months', approxSeconds: 86400 },
  { id: '2D', label: '2 Days', shortLabel: '2D', group: 'Days / Weeks / Months', approxSeconds: 172800 },
  { id: '3D', label: '3 Days', shortLabel: '3D', group: 'Days / Weeks / Months', approxSeconds: 259200 },
  {
    id: '1W',
    label: '1 Week',
    shortLabel: '1W',
    group: 'Days / Weeks / Months',
    approxSeconds: 604800,
    isWeekBased: true,
    weekCount: 1,
  },
  {
    id: '2W',
    label: '2 Weeks',
    shortLabel: '2W',
    group: 'Days / Weeks / Months',
    approxSeconds: 1209600,
    isWeekBased: true,
    weekCount: 2,
  },
  {
    id: '1M',
    label: '1 Month',
    shortLabel: '1M',
    group: 'Days / Weeks / Months',
    approxSeconds: 2592000,
    isMonthBased: true,
    monthCount: 1,
  },
  {
    id: '2M',
    label: '2 Months',
    shortLabel: '2M',
    group: 'Days / Weeks / Months',
    approxSeconds: 5184000,
    isMonthBased: true,
    monthCount: 2,
  },
  {
    id: '3M',
    label: '3 Months',
    shortLabel: '3M',
    group: 'Days / Weeks / Months',
    approxSeconds: 7776000,
    isMonthBased: true,
    monthCount: 3,
  },
  {
    id: '4M',
    label: '4 Months',
    shortLabel: '4M',
    group: 'Days / Weeks / Months',
    approxSeconds: 10368000,
    isMonthBased: true,
    monthCount: 4,
  },
  {
    id: '6M',
    label: '6 Months',
    shortLabel: '6M',
    group: 'Days / Weeks / Months',
    approxSeconds: 15552000,
    isMonthBased: true,
    monthCount: 6,
  },
  {
    id: '12M',
    label: '12 Months',
    shortLabel: '12M',
    group: 'Days / Weeks / Months',
    approxSeconds: 31536000,
    isMonthBased: true,
    monthCount: 12,
  },
];

const TIMEFRAME_MAP = new Map<TimeframeId, TimeframeDef>(
  TIMEFRAME_OPTIONS.map((t) => [t.id, t])
);

export function getTimeframeDef(tf: TimeframeId): TimeframeDef {
  return TIMEFRAME_MAP.get(tf) ?? TIMEFRAME_OPTIONS[0];
}

export function isSecondsTimeframe(tf: TimeframeId): boolean {
  return getTimeframeDef(tf).approxSeconds < 60;
}

export function normalizeTimeframe(rawLabel: string | undefined | null): TimeframeId {
  if (!rawLabel) return '1m';
  const trimmed = rawLabel.trim();
  if (TIMEFRAME_MAP.has(trimmed as TimeframeId)) {
    return trimmed as TimeframeId;
  }

  const lower = trimmed.toLowerCase();
  const direct = TIMEFRAME_OPTIONS.find((t) => t.id.toLowerCase() === lower);
  if (direct) return direct.id;

  // Numeric minutes fallback (e.g. "60" -> "1h")
  const match = lower.match(/^(\d+)\s*(s|sec|m|min|h|hr|d|day|w|wk|mo|mon|month|y|yr)?$/);
  if (!match) return '1m';
  const qty = Number(match[1]);
  const unit = match[2] ?? 'm';

  let seconds = qty * 60;
  if (unit.startsWith('s')) seconds = qty;
  else if (unit.startsWith('m') && !unit.startsWith('mo')) seconds = qty * 60;
  else if (unit.startsWith('h')) seconds = qty * 3600;
  else if (unit.startsWith('d')) seconds = qty * 86400;
  else if (unit.startsWith('w')) seconds = qty * 604800;
  else if (unit.startsWith('mo')) seconds = qty * 2592000;
  else if (unit.startsWith('y')) seconds = qty * 31536000;

  let best = TIMEFRAME_OPTIONS[0];
  let bestDiff = Infinity;
  for (const opt of TIMEFRAME_OPTIONS) {
    const diff = Math.abs(opt.approxSeconds - seconds);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = opt;
    }
  }
  return best.id;
}

export function compareTimeframes(a: TimeframeId, b: TimeframeId): number {
  return getTimeframeDef(a).approxSeconds - getTimeframeDef(b).approxSeconds;
}

export function canAggregateTo(sourceTf: TimeframeId, targetTf: TimeframeId): boolean {
  return compareTimeframes(targetTf, sourceTf) >= 0;
}

/**
 * Returns the approximate number of low-timeframe ticks inside one higher-timeframe candle
 * (e.g. 1s -> 1m returns 60; returns null when targetTf <= sourceTf).
 */
export function getTicksPerBarEstimate(
  sourceTf: TimeframeId,
  targetTf: TimeframeId
): number | null {
  const srcSec = getTimeframeDef(sourceTf).approxSeconds;
  const dstSec = getTimeframeDef(targetTf).approxSeconds;
  if (dstSec <= srcSec || srcSec <= 0) return null;
  return Math.max(2, Math.round(dstSec / srcSec));
}

/**
 * Returns the UTC-aligned bucket start timestamp (in Unix seconds) for a candle time.
 */
export function getTimeframeBucketStart(unixSec: number, tf: TimeframeId): number {
  const def = getTimeframeDef(tf);

  if (def.isMonthBased && def.monthCount) {
    const d = new Date(unixSec * 1000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const alignedMonth = Math.floor(m / def.monthCount) * def.monthCount;
    return Math.floor(Date.UTC(y, alignedMonth, 1, 0, 0, 0) / 1000);
  }

  if (def.isWeekBased && def.weekCount) {
    // UTC Monday-aligned weeks: 1970-01-01 was Thursday (index 3 from Monday)
    const dayIdx = Math.floor(unixSec / 86400);
    const dowMon0 = (((dayIdx + 3) % 7) + 7) % 7;
    const mondayDayIdx = dayIdx - dowMon0;
    if (def.weekCount === 1) {
      return mondayDayIdx * 86400;
    }
    const weekNumber = Math.floor(mondayDayIdx / 7);
    const alignedWeek = Math.floor(weekNumber / def.weekCount) * def.weekCount;
    return (alignedWeek * 7 - 3) * 86400;
  }

  const sec = def.approxSeconds;
  return Math.floor(unixSec / sec) * sec;
}

export interface FormingCandleCache {
  sourceIdx: number;
  aggIdx: number;
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface PreparedTimeframeData {
  sourceTf: TimeframeId;
  targetTf: TimeframeId;
  isAggregated: boolean;
  sourceCandles: Candle[];
  dataset: ParsedDataset;
  /** Maps every source candle index (0..S-1) -> aggregated candle index (0..A-1) */
  sourceToAggIdx: Int32Array;
  /** First source candle index inside each aggregated bar */
  aggStartSourceIdx: Int32Array;
  /** Last source candle index inside each aggregated bar */
  aggEndSourceIdx: Int32Array;
  /** O(1) incremental cache for sequential live forming candle updates */
  _formingCache?: FormingCandleCache | null;
}

/**
 * Aggregates source candles into `targetTf` in a single O(N) pass without
 * allocating redundant per-tick Float64Array prefix buffers.
 */
export function prepareTimeframeDataset(
  source: ParsedDataset,
  sourceTf: TimeframeId,
  targetTf: TimeframeId
): PreparedTimeframeData {
  const src = source.candles;
  const n = src.length;

  const isSame = sourceTf === targetTf || compareTimeframes(targetTf, sourceTf) <= 0;

  if (n === 0) {
    return {
      sourceTf,
      targetTf,
      isAggregated: !isSame,
      sourceCandles: src,
      dataset: {
        ...source,
        timeframeLabel: isSame ? sourceTf : targetTf,
      },
      sourceToAggIdx: new Int32Array(0),
      aggStartSourceIdx: new Int32Array(0),
      aggEndSourceIdx: new Int32Array(0),
      _formingCache: null,
    };
  }

  const sourceToAggIdx = new Int32Array(n);

  if (isSame) {
    const aggStartSourceIdx = new Int32Array(n);
    const aggEndSourceIdx = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      sourceToAggIdx[i] = i;
      aggStartSourceIdx[i] = i;
      aggEndSourceIdx[i] = i;
    }
    return {
      sourceTf,
      targetTf: sourceTf,
      isAggregated: false,
      sourceCandles: src,
      dataset:
        source.timeframeLabel === sourceTf
          ? source
          : { ...source, timeframeLabel: sourceTf },
      sourceToAggIdx,
      aggStartSourceIdx,
      aggEndSourceIdx,
      _formingCache: null,
    };
  }

  const aggCandles: Candle[] = [];
  const startList: number[] = [];
  const endList: number[] = [];

  let curBucketTime = -Infinity;
  let curOpen = 0;
  let curHigh = -Infinity;
  let curLow = Infinity;
  let curClose = 0;
  let curVol = 0;
  let curStartIdx = 0;
  let aggIdx = -1;

  for (let i = 0; i < n; i++) {
    const c = src[i];
    const bTime = getTimeframeBucketStart(c.time, targetTf);

    if (bTime !== curBucketTime) {
      if (aggIdx >= 0) {
        aggCandles.push({
          time: curBucketTime,
          open: curOpen,
          high: curHigh,
          low: curLow,
          close: curClose,
          volume: curVol,
        });
        startList.push(curStartIdx);
        endList.push(i - 1);
      }
      aggIdx++;
      curBucketTime = bTime;
      curStartIdx = i;
      curOpen = c.open;
      curHigh = c.high;
      curLow = c.low;
      curClose = c.close;
      curVol = c.volume;
    } else {
      if (c.high > curHigh) curHigh = c.high;
      if (c.low < curLow) curLow = c.low;
      curClose = c.close;
      curVol += c.volume;
    }

    sourceToAggIdx[i] = aggIdx;
  }

  if (aggIdx >= 0) {
    aggCandles.push({
      time: curBucketTime,
      open: curOpen,
      high: curHigh,
      low: curLow,
      close: curClose,
      volume: curVol,
    });
    startList.push(curStartIdx);
    endList.push(n - 1);
  }

  const aggStartSourceIdx = Int32Array.from(startList);
  const aggEndSourceIdx = Int32Array.from(endList);

  const aggDataset: ParsedDataset = {
    name: source.name,
    candles: aggCandles,
    mintick: source.mintick,
    precision: source.precision,
    startTime: aggCandles[0].time,
    endTime: aggCandles[aggCandles.length - 1].time,
    timeframeLabel: targetTf,
  };

  return {
    sourceTf,
    targetTf,
    isAggregated: true,
    sourceCandles: src,
    dataset: aggDataset,
    sourceToAggIdx,
    aggStartSourceIdx,
    aggEndSourceIdx,
    _formingCache: null,
  };
}

/**
 * Returns the exact partially-formed HTF candle at `sourceIdx` using ONLY ticks <= `sourceIdx`.
 * Uses O(1) incremental updates when advancing sequentially and fast bucket-prefix scan on jumps.
 */
export function getFormingCandleAtSourceIdx(
  prepared: PreparedTimeframeData,
  sourceIdx: number
): Candle | null {
  const n = prepared.sourceCandles.length;
  if (n === 0 || sourceIdx < 0) return null;
  const idx = Math.min(n - 1, sourceIdx);
  const aggIdx = prepared.sourceToAggIdx[idx];
  const aggBar = prepared.dataset.candles[aggIdx];
  const srcBar = prepared.sourceCandles[idx];
  if (!aggBar || !srcBar) return null;

  if (!prepared.isAggregated) {
    return srcBar;
  }

  const aggEnd = prepared.aggEndSourceIdx[aggIdx];
  if (idx >= aggEnd) {
    return aggBar;
  }

  const cache = prepared._formingCache;
  if (cache && cache.aggIdx === aggIdx) {
    if (cache.sourceIdx === idx) {
      return {
        time: cache.time,
        open: cache.open,
        high: cache.high,
        low: cache.low,
        close: cache.close,
        volume: cache.volume,
      };
    }
    if (idx > cache.sourceIdx) {
      let hi = cache.high;
      let lo = cache.low;
      let vol = cache.volume;
      for (let k = cache.sourceIdx + 1; k <= idx; k++) {
        const c = prepared.sourceCandles[k];
        if (c.high > hi) hi = c.high;
        if (c.low < lo) lo = c.low;
        vol += c.volume;
      }
      const nextCache: FormingCandleCache = {
        sourceIdx: idx,
        aggIdx,
        time: aggBar.time,
        open: cache.open,
        high: hi,
        low: lo,
        close: srcBar.close,
        volume: vol,
      };
      prepared._formingCache = nextCache;
      return {
        time: nextCache.time,
        open: nextCache.open,
        high: nextCache.high,
        low: nextCache.low,
        close: nextCache.close,
        volume: nextCache.volume,
      };
    }
  }

  const aggStart = prepared.aggStartSourceIdx[aggIdx];
  const first = prepared.sourceCandles[aggStart];
  let hi = first.high;
  let lo = first.low;
  let vol = first.volume;
  for (let k = aggStart + 1; k <= idx; k++) {
    const c = prepared.sourceCandles[k];
    if (c.high > hi) hi = c.high;
    if (c.low < lo) lo = c.low;
    vol += c.volume;
  }

  const fresh: FormingCandleCache = {
    sourceIdx: idx,
    aggIdx,
    time: aggBar.time,
    open: first.open,
    high: hi,
    low: lo,
    close: srcBar.close,
    volume: vol,
  };
  prepared._formingCache = fresh;

  return {
    time: fresh.time,
    open: fresh.open,
    high: fresh.high,
    low: fresh.low,
    close: fresh.close,
    volume: fresh.volume,
  };
}

/**
 * Builds the visible chart candles up to `sourceIdx` with the active bar forming live
 * from base candles <= `sourceIdx` (zero future candles).
 */
export function buildLiveCandlesUpToSourceIdx(
  prepared: PreparedTimeframeData,
  sourceIdx: number
): Candle[] {
  const n = prepared.sourceCandles.length;
  if (n === 0 || sourceIdx < 0) return [];
  const idx = Math.min(n - 1, sourceIdx);
  const aggIdx = prepared.sourceToAggIdx[idx];
  const completed = prepared.dataset.candles.slice(0, aggIdx);
  const forming = getFormingCandleAtSourceIdx(prepared, idx);
  if (forming) {
    completed.push(forming);
  }
  return completed;
}
