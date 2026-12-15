import { inferPrecisionAndMintick, inferTimeframeLabel } from './csvParser';
import {
  getTimeframeBucketStart,
  getTimeframeDef,
  normalizeTimeframe,
  type TimeframeId,
} from './timeframe';
import type { Candle, ParsedDataset } from './types';

/** Minimal byte-range readable source satisfied by File, Blob, and HTTP slice adapters */
export interface ByteReadableSource {
  readonly size: number;
  readonly name?: string;
  slice(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/**
 * Combines 1 or more local `ByteReadableSource`s (e.g. every CSV inside a picked folder)
 * into a single continuous byte-addressable stream with virtual `\n` separators between files.
 */
export function createMultiFileByteSource(
  folderName: string,
  sources: ByteReadableSource[]
): ByteReadableSource {
  if (sources.length === 1) {
    return {
      name: folderName,
      size: sources[0].size,
      slice: (start, end) => sources[0].slice(start, end),
    };
  }

  interface Span {
    source: ByteReadableSource;
    start: number;
    rawEnd: number;
    end: number;
    hasSep: boolean;
  }

  const spans: Span[] = [];
  let cursor = 0;
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    if (src.size <= 0) continue;
    const hasSep = i < sources.length - 1;
    const start = cursor;
    const rawEnd = start + src.size;
    const end = rawEnd + (hasSep ? 1 : 0);
    spans.push({ source: src, start, rawEnd, end, hasSep });
    cursor = end;
  }

  const totalSize = cursor;
  return {
    name: folderName,
    size: totalSize,
    slice(start = 0, end = totalSize) {
      const safeStart = Math.max(0, Math.min(totalSize, Math.floor(start)));
      const safeEnd = Math.max(safeStart, Math.min(totalSize, Math.floor(end)));
      return {
        async arrayBuffer(): Promise<ArrayBuffer> {
          const length = safeEnd - safeStart;
          if (length <= 0) return new ArrayBuffer(0);
          const out = new Uint8Array(length);
          let outPos = 0;

          for (const sp of spans) {
            if (sp.end <= safeStart) continue;
            if (sp.start >= safeEnd) break;

            const rawS = Math.max(sp.start, safeStart);
            const rawE = Math.min(sp.rawEnd, safeEnd);
            if (rawE > rawS) {
              const ab = await sp.source
                .slice(rawS - sp.start, rawE - sp.start)
                .arrayBuffer();
              const bytes = new Uint8Array(ab);
              out.set(bytes, outPos);
              outPos += bytes.byteLength;
            }
            if (sp.hasSep && safeStart <= sp.rawEnd && safeEnd > sp.rawEnd) {
              out[outPos++] = 10;
            }
          }

          return outPos === length ? out.buffer : out.slice(0, outPos).buffer;
        },
      };
    },
  };
}

/** Files >= 150 MB trigger zero-RAM streaming probe & smart import dialog */
export const LARGE_CSV_THRESHOLD_BYTES = 150 * 1024 * 1024;

/** Default streaming candle buffer budget for browser worker RAM */
export const MAX_SAFE_LOADED_BARS = 20_000_000;

const STREAM_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB per disk read chunk
const PROBE_BYTES = 64 * 1024; // 64 KB head + tail probe

export interface CsvColumnLayout {
  delimiterCode: number;
  timeIdx: number;
  openIdx: number;
  highIdx: number;
  lowIdx: number;
  closeIdx: number;
  volumeIdx: number;
  maxRequiredIdx: number;
  headerWasData: boolean;
}

export interface CsvFileProbe {
  fileName: string;
  fileSize: number;
  startTime: number;
  endTime: number;
  detectedTimeframe: TimeframeId;
  precision: number;
  mintick: number;
  estimatedRows: number;
  avgRowBytes: number;
  headerEndOffset: number;
  isTimeOrdered: boolean;
  layout: CsvColumnLayout;
}

export interface CsvDiskSeekIndex {
  times: Float64Array;
  offsets: Float64Array;
}

export interface LargeStreamOptions {
  mode: 'full_aggregated' | 'date_window';
  sourceTimeframe: TimeframeId;
  targetTimeframe: TimeframeId;
  startTimeSec?: number;
  endTimeSec?: number;
  maxOutputBars?: number;
  probe?: CsvFileProbe;
  diskIndex?: CsvDiskSeekIndex | null;
  signal?: AbortSignal;
}

export interface LargeStreamProgress {
  pct: number;
  bytesRead: number;
  totalBytes: number;
  rowsParsed: number;
  outputBars: number;
  speedBytesPerSec: number;
}

export interface LargeStreamResult {
  dataset: ParsedDataset | null;
  error: string | null;
  warnings: string[];
  rowsParsed: number;
  cancelled?: boolean;
  diskIndex?: CsvDiskSeekIndex | null;
}

const textDecoder = new TextDecoder('utf-8');

/**
 * Cached UTC midnight unix seconds per (year * 512 + month * 32 + day)
 * so parsing 100M+ rows calls Date.UTC at most ~1,500 times total.
 */
const dayMidnightCache = new Map<number, number>();

function getCachedDayMidnightUnix(year: number, month: number, day: number): number {
  const key = year * 512 + month * 32 + day;
  let cached = dayMidnightCache.get(key);
  if (cached === undefined) {
    cached = Math.floor(Date.UTC(year, month - 1, day, 0, 0, 0) / 1000);
    if (dayMidnightCache.size > 20000) {
      dayMidnightCache.clear();
    }
    dayMidnightCache.set(key, cached);
  }
  return cached;
}

function parseAsciiDigitsBytes(bytes: Uint8Array, start: number, end: number): number {
  if (start >= end) return -1;
  let val = 0;
  for (let i = start; i < end; i++) {
    const c = bytes[i] - 48;
    if (c < 0 || c > 9) return -1;
    val = val * 10 + c;
  }
  return val;
}

/**
 * Zero-string UTF-8 byte parser for timestamps ("YYYY.MM.DD HH:mm:ss", ISO-8601, Unix sec/ms).
 */
export function parseUtcTimestampBytes(bytes: Uint8Array, rawStart: number, rawEnd: number): number | null {
  let start = rawStart;
  let end = rawEnd;
  while (start < end && (bytes[start] <= 32 || bytes[start] === 34)) start++;
  while (end > start && (bytes[end - 1] <= 32 || bytes[end - 1] === 34)) end--;
  const len = end - start;
  if (len === 0) return null;

  // Fast-path: "YYYY.MM.DD HH:mm:ss" / "YYYY-MM-DD HH:mm:ss" / "YYYY/MM/DDTHH:mm:ss" (+ optional Z or .mmm)
  if (
    len === 19 ||
    (len === 20 && (bytes[end - 1] === 90 || bytes[end - 1] === 122)) ||
    (len >= 21 && len <= 24 && bytes[start + 19] === 46)
  ) {
    const s4 = bytes[start + 4];
    const s7 = bytes[start + 7];
    const s10 = bytes[start + 10];
    const s13 = bytes[start + 13];
    const s16 = bytes[start + 16];
    if (
      (s4 === 46 || s4 === 45 || s4 === 47) &&
      (s7 === 46 || s7 === 45 || s7 === 47) &&
      (s10 === 32 || s10 === 84 || s10 === 116) &&
      s13 === 58 &&
      s16 === 58
    ) {
      const year = parseAsciiDigitsBytes(bytes, start, start + 4);
      const month = parseAsciiDigitsBytes(bytes, start + 5, start + 7);
      const day = parseAsciiDigitsBytes(bytes, start + 8, start + 10);
      const hour = parseAsciiDigitsBytes(bytes, start + 11, start + 13);
      const minute = parseAsciiDigitsBytes(bytes, start + 14, start + 16);
      const second = parseAsciiDigitsBytes(bytes, start + 17, start + 19);
      if (
        year >= 1900 &&
        month >= 1 &&
        month <= 12 &&
        day >= 1 &&
        day <= 31 &&
        hour >= 0 &&
        hour <= 23 &&
        minute >= 0 &&
        minute <= 59 &&
        second >= 0 &&
        second <= 59
      ) {
        return getCachedDayMidnightUnix(year, month, day) + hour * 3600 + minute * 60 + second;
      }
    }
  }

  // Fast-path: 16-char "YYYY.MM.DD HH:mm"
  if (len === 16) {
    const s4 = bytes[start + 4];
    const s7 = bytes[start + 7];
    const s10 = bytes[start + 10];
    const s13 = bytes[start + 13];
    if (
      (s4 === 46 || s4 === 45 || s4 === 47) &&
      (s7 === 46 || s7 === 45 || s7 === 47) &&
      (s10 === 32 || s10 === 84 || s10 === 116) &&
      s13 === 58
    ) {
      const year = parseAsciiDigitsBytes(bytes, start, start + 4);
      const month = parseAsciiDigitsBytes(bytes, start + 5, start + 7);
      const day = parseAsciiDigitsBytes(bytes, start + 8, start + 10);
      const hour = parseAsciiDigitsBytes(bytes, start + 11, start + 13);
      const minute = parseAsciiDigitsBytes(bytes, start + 14, start + 16);
      if (
        year >= 1900 &&
        month >= 1 &&
        month <= 12 &&
        day >= 1 &&
        day <= 31 &&
        hour >= 0 &&
        hour <= 23 &&
        minute >= 0 &&
        minute <= 59
      ) {
        return getCachedDayMidnightUnix(year, month, day) + hour * 3600 + minute * 60;
      }
    }
  }

  // Fast-path: integer unix seconds (9..10 digits) or ms (12..13 digits)
  if (len >= 9 && len <= 13) {
    let allDigits = true;
    let num = 0;
    for (let i = start; i < end; i++) {
      const d = bytes[i] - 48;
      if (d < 0 || d > 9) {
        allDigits = false;
        break;
      }
      num = num * 10 + d;
    }
    if (allDigits) {
      return num > 1e11 ? Math.floor(num / 1000) : num;
    }
  }

  // General fallback for uncommon date formats
  const str = textDecoder.decode(bytes.subarray(start, end));
  if (/^\d+(\.\d+)?$/.test(str)) {
    const num = Number(str);
    if (!Number.isFinite(num)) return null;
    return num > 1e11 ? Math.floor(num / 1000) : Math.floor(num);
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

const POW10 = [
  1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000, 10000000000,
];

/**
 * Zero-string ASCII floating point parser for standard decimal OHLCV cells.
 * Falls back to TextDecoder + Number only if scientific notation ('e'/'E') appears.
 */
export function parseAsciiFloatBytes(bytes: Uint8Array, rawStart: number, rawEnd: number): number {
  let start = rawStart;
  let end = rawEnd;
  while (start < end && (bytes[start] <= 32 || bytes[start] === 34)) start++;
  while (end > start && (bytes[end - 1] <= 32 || bytes[end - 1] === 34)) end--;
  if (start >= end) return NaN;

  let sign = 1;
  let i = start;
  const first = bytes[i];
  if (first === 45) {
    sign = -1;
    i++;
  } else if (first === 43) {
    i++;
  }
  if (i >= end) return NaN;

  let intPart = 0;
  let fracPart = 0;
  let fracDigits = 0;
  let seenDot = false;
  let hasDigit = false;

  for (; i < end; i++) {
    const b = bytes[i];
    if (b >= 48 && b <= 57) {
      hasDigit = true;
      const d = b - 48;
      if (!seenDot) {
        intPart = intPart * 10 + d;
      } else if (fracDigits < 10) {
        fracPart = fracPart * 10 + d;
        fracDigits++;
      } else {
        // Fallback for >10 fractional digits
        return Number(textDecoder.decode(bytes.subarray(start, end)));
      }
    } else if (b === 46 && !seenDot) {
      seenDot = true;
    } else {
      // Scientific notation or unusual characters
      return Number(textDecoder.decode(bytes.subarray(start, end)));
    }
  }

  if (!hasDigit) return NaN;
  const val = fracDigits > 0 ? intPart + fracPart / POW10[fracDigits] : intPart;
  return sign * val;
}

function detectDelimiterFromString(headerLine: string): string {
  let comma = 0;
  let semi = 0;
  let tab = 0;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine.charCodeAt(i);
    if (ch === 44) comma++;
    else if (ch === 59) semi++;
    else if (ch === 9) tab++;
  }
  if (tab > comma && tab > semi) return '\t';
  if (semi > comma && semi > tab) return ';';
  return ',';
}

function detectLayoutFromHeaderLine(firstLine: string): CsvColumnLayout | { error: string } {
  const cleanFirst = firstLine.charCodeAt(0) === 0xfeff ? firstLine.slice(1) : firstLine;
  const delimiter = detectDelimiterFromString(cleanFirst);
  const delimiterCode = delimiter.charCodeAt(0);
  const rawCols = cleanFirst.split(delimiter);
  const cols = rawCols.map((c) => c.trim().replace(/^"|"$/g, '').toLowerCase());

  const findCol = (patterns: RegExp[]): number =>
    cols.findIndex((col) => patterns.some((re) => re.test(col)));

  let timeIdx = findCol([/^time/, /^date/, /^timestamp/, /^utc/, /^datetime/]);
  let openIdx = findCol([/^open$/, /^o$/, /^bid\s*open/]);
  let highIdx = findCol([/^high$/, /^h$/, /^bid\s*high/]);
  let lowIdx = findCol([/^low$/, /^l$/, /^bid\s*low/]);
  let closeIdx = findCol([/^close$/, /^c$/, /^bid\s*close/]);
  let volumeIdx = findCol([/^vol/, /^v$/, /^tick/, /^tickvol/]);
  let headerWasData = false;

  if (timeIdx === -1 && openIdx === -1 && cols.length >= 5) {
    const firstBytes = new TextEncoder().encode(rawCols[0] ?? '');
    const firstTs = parseUtcTimestampBytes(firstBytes, 0, firstBytes.length);
    const testOpen = Number((rawCols[1] ?? '').trim());
    if (firstTs !== null && Number.isFinite(testOpen)) {
      timeIdx = 0;
      openIdx = 1;
      highIdx = 2;
      lowIdx = 3;
      closeIdx = 4;
      volumeIdx = cols.length >= 6 ? 5 : -1;
      headerWasData = true;
    }
  }

  if (timeIdx === -1 || openIdx === -1 || highIdx === -1 || lowIdx === -1 || closeIdx === -1) {
    return {
      error:
        'Missing required OHLC columns. Expected header like: Time (UTC),Open,High,Low,Close,Volume',
    };
  }

  return {
    delimiterCode,
    timeIdx,
    openIdx,
    highIdx,
    lowIdx,
    closeIdx,
    volumeIdx,
    maxRequiredIdx: Math.max(timeIdx, openIdx, highIdx, lowIdx, closeIdx),
    headerWasData,
  };
}

export function parseRowFromBytes(
  bytes: Uint8Array,
  rawStart: number,
  rawEnd: number,
  layout: CsvColumnLayout,
  colStarts: Int32Array,
  colEnds: Int32Array
): Candle | null {
  let start = rawStart;
  let end = rawEnd;
  while (start < end && bytes[start] <= 32) start++;
  while (end > start && bytes[end - 1] <= 32) end--;
  if (start >= end) return null;

  const delim = layout.delimiterCode;
  let colCount = 0;
  let cellStart = start;
  let inQuotes = false;

  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b === 34) {
      inQuotes = !inQuotes;
    } else if (b === delim && !inQuotes) {
      if (colCount < 32) {
        colStarts[colCount] = cellStart;
        colEnds[colCount] = i;
        colCount++;
      }
      cellStart = i + 1;
    }
  }
  if (colCount < 32) {
    colStarts[colCount] = cellStart;
    colEnds[colCount] = end;
    colCount++;
  }

  if (colCount <= layout.maxRequiredIdx || colCount < 5) return null;

  const time = parseUtcTimestampBytes(bytes, colStarts[layout.timeIdx], colEnds[layout.timeIdx]);
  if (time === null) return null;

  const open = parseAsciiFloatBytes(bytes, colStarts[layout.openIdx], colEnds[layout.openIdx]);
  const high = parseAsciiFloatBytes(bytes, colStarts[layout.highIdx], colEnds[layout.highIdx]);
  const low = parseAsciiFloatBytes(bytes, colStarts[layout.lowIdx], colEnds[layout.lowIdx]);
  const close = parseAsciiFloatBytes(bytes, colStarts[layout.closeIdx], colEnds[layout.closeIdx]);
  if (
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close)
  ) {
    return null;
  }

  let volume = 0;
  if (layout.volumeIdx !== -1 && layout.volumeIdx < colCount) {
    const v = parseAsciiFloatBytes(bytes, colStarts[layout.volumeIdx], colEnds[layout.volumeIdx]);
    if (Number.isFinite(v)) volume = v;
  }

  return {
    time,
    open,
    high: high >= open && high >= close ? high : Math.max(high, open, close),
    low: low <= open && low <= close ? low : Math.min(low, open, close),
    close,
    volume,
  };
}

export function isLikelyCsvHeaderLine(bytes: Uint8Array, rawStart: number, rawEnd: number): boolean {
  let start = rawStart;
  while (start < rawEnd && (bytes[start] <= 32 || bytes[start] === 34)) start++;
  // Skip UTF-8 BOM if a concatenated file starts with one
  if (
    start + 2 < rawEnd &&
    bytes[start] === 0xef &&
    bytes[start + 1] === 0xbb &&
    bytes[start + 2] === 0xbf
  ) {
    start += 3;
    while (start < rawEnd && (bytes[start] <= 32 || bytes[start] === 34)) start++;
  }
  if (start >= rawEnd) return false;
  const ch = bytes[start];
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
}

/**
 * Probes any multi-GB CSV file in ~10-30ms by reading only the first 64 KB & last 64 KB.
 * Never loads the full file into memory.
 */
export async function probeLargeCsvFile(
  file: ByteReadableSource,
  fileName?: string
): Promise<CsvFileProbe> {
  const resolvedName =
    fileName ?? (typeof file.name === 'string' && file.name ? file.name : 'Large_Candles.csv');
  const fileSize = file.size;

  const headBuf = await file.slice(0, Math.min(fileSize, PROBE_BYTES)).arrayBuffer();
  const headBytes = new Uint8Array(headBuf);

  // Extract first non-empty line for header
  let lineStart = 0;
  while (lineStart < headBytes.length && headBytes[lineStart] <= 32) lineStart++;
  let firstNl = headBytes.indexOf(10, lineStart);
  if (firstNl === -1) firstNl = headBytes.length;

  const headerLine = textDecoder.decode(headBytes.subarray(lineStart, firstNl)).replace(/\r$/, '');
  const detected = detectLayoutFromHeaderLine(headerLine);
  if ('error' in detected) {
    throw new Error(detected.error);
  }

  const headerEndOffset = detected.headerWasData ? lineStart : Math.min(headBytes.length, firstNl + 1);
  const colStarts = new Int32Array(32);
  const colEnds = new Int32Array(32);
  const headCandles: Candle[] = [];

  let pos = headerEndOffset;
  let parsedHeadBytes = 0;
  const maxHeadRows = 80;
  while (pos < headBytes.length && headCandles.length < maxHeadRows) {
    let nl = headBytes.indexOf(10, pos);
    if (nl === -1) {
      if (headBytes.length < fileSize) break; // truncated line at 64KB edge
      nl = headBytes.length;
    }
    const candle = parseRowFromBytes(headBytes, pos, nl, detected, colStarts, colEnds);
    if (candle) {
      headCandles.push(candle);
      parsedHeadBytes = nl + 1 - headerEndOffset;
    }
    pos = nl + 1;
  }

  if (headCandles.length === 0) {
    throw new Error('No valid candle rows detected in the beginning of this CSV file.');
  }

  // Probe last 64 KB for true end timestamp
  let tailStart = Math.max(headerEndOffset, fileSize - PROBE_BYTES);
  const tailBuf = await file.slice(tailStart, fileSize).arrayBuffer();
  const tailBytes = new Uint8Array(tailBuf);

  let tailPos = tailStart > headerEndOffset ? tailBytes.indexOf(10) + 1 : 0;
  if (tailPos <= 0 && tailStart > headerEndOffset) tailPos = 0;

  let lastCandle: Candle | null = null;
  let prevTailTime = -Infinity;
  let tailOrdered = true;
  while (tailPos < tailBytes.length) {
    let nl = tailBytes.indexOf(10, tailPos);
    if (nl === -1) nl = tailBytes.length;
    const candle = parseRowFromBytes(tailBytes, tailPos, nl, detected, colStarts, colEnds);
    if (candle) {
      if (candle.time < prevTailTime) tailOrdered = false;
      prevTailTime = candle.time;
      lastCandle = candle;
    }
    tailPos = nl + 1;
  }

  let headOrdered = true;
  for (let i = 1; i < headCandles.length; i++) {
    if (headCandles[i].time < headCandles[i - 1].time) {
      headOrdered = false;
      break;
    }
  }

  const startTime = headCandles[0].time;
  const endTime = lastCandle ? Math.max(startTime, lastCandle.time) : headCandles[headCandles.length - 1].time;
  const avgRowBytes =
    parsedHeadBytes > 0
      ? Math.max(12, parsedHeadBytes / headCandles.length)
      : 60;
  const dataBytes = Math.max(0, fileSize - headerEndOffset);
  const estimatedRows = Math.max(headCandles.length, Math.round(dataBytes / avgRowBytes));

  const detectedTfRaw = inferTimeframeLabel(headCandles);
  const detectedTimeframe = normalizeTimeframe(detectedTfRaw === 'Custom' ? '1s' : detectedTfRaw);
  const { precision, mintick } = inferPrecisionAndMintick(headCandles);

  return {
    fileName: resolvedName,
    fileSize,
    startTime,
    endTime,
    detectedTimeframe,
    precision,
    mintick,
    estimatedRows,
    avgRowBytes,
    headerEndOffset,
    isTimeOrdered: headOrdered && tailOrdered && endTime >= startTime,
    layout: detected,
  };
}

/**
 * Estimates how many output bars a stream configuration will produce.
 */
export function estimateOutputBars(
  probe: CsvFileProbe,
  mode: 'full_aggregated' | 'date_window',
  sourceTf: TimeframeId,
  targetTf: TimeframeId,
  startTimeSec?: number,
  endTimeSec?: number
): number {
  const totalSpan = Math.max(1, probe.endTime - probe.startTime);
  let fraction = 1;
  if (mode === 'date_window' && startTimeSec !== undefined && endTimeSec !== undefined) {
    const s = Math.max(probe.startTime, startTimeSec);
    const e = Math.min(probe.endTime, endTimeSec);
    if (e < s) return 0;
    fraction = Math.min(1, Math.max(0.0001, (e - s + 86400) / (totalSpan + 86400)));
  }

  const rawRowsInSelection = probe.estimatedRows * fraction;
  const srcSec = Math.max(1, getTimeframeDef(sourceTf).approxSeconds);
  const dstSec = Math.max(srcSec, getTimeframeDef(targetTf).approxSeconds);
  const ratio = Math.max(1, dstSec / srcSec);
  return Math.max(1, Math.round(rawRowsInSelection / ratio));
}

/**
 * Picks a safe default aggregation timeframe for a multi-GB file so output stays fast in browser RAM (~<= 6M bars).
 */
export function suggestSafeAggregationTimeframe(
  probe: CsvFileProbe,
  sourceTf: TimeframeId
): TimeframeId {
  const candidates: TimeframeId[] = ['1s', '5s', '15s', '30s', '1m', '5m', '15m', '30m', '1h', '4h', '1D'];
  const srcSec = getTimeframeDef(sourceTf).approxSeconds;
  for (const tf of candidates) {
    if (getTimeframeDef(tf).approxSeconds < srcSec) continue;
    const est = estimateOutputBars(probe, 'full_aggregated', sourceTf, tf);
    if (est <= 8_000_000) return tf;
  }
  return '1D';
}

/**
 * Looks up safe `[startByte, endByte]` disk offsets covering `[startUnix, endUnix]` in O(log K).
 */
export function lookupDiskIndexRange(
  index: CsvDiskSeekIndex,
  startUnix: number,
  endUnix: number,
  headerEndOffset: number,
  fileSize: number
): { startByte: number; endByte: number } {
  const times = index.times;
  const offsets = index.offsets;
  const len = times.length;
  if (len === 0) {
    return { startByte: headerEndOffset, endByte: fileSize };
  }

  // Largest index k where times[k] < startUnix
  let lo = 0;
  let hi = len - 1;
  let startIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] < startUnix) {
      startIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const startByte =
    startIdx >= 0 ? Math.max(headerEndOffset, offsets[startIdx]) : headerEndOffset;

  // First index m where times[m] > endUnix
  lo = 0;
  hi = len - 1;
  let endIdx = len;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] > endUnix) {
      endIdx = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  const endByte = endIdx < len ? Math.min(fileSize, offsets[endIdx]) : fileSize;

  return {
    startByte,
    endByte: Math.max(startByte, endByte),
  };
}

/**
 * Binary-seeks a sorted multi-GB CSV Blob on disk to find a safe byte offset slightly before `targetUnixSec`.
 * Reads ~250 KB total regardless of whether the file is 500 MB or 50 GB.
 */
export async function binarySeekCsvOffsetForTime(
  file: ByteReadableSource,
  probe: CsvFileProbe,
  targetUnixSec: number
): Promise<number> {
  if (!probe.isTimeOrdered || targetUnixSec <= probe.startTime) {
    return probe.headerEndOffset;
  }
  if (targetUnixSec > probe.endTime) {
    return file.size;
  }

  let lo = probe.headerEndOffset;
  let hi = file.size;
  const colStarts = new Int32Array(32);
  const colEnds = new Int32Array(32);
  let lastTestedMidTime: number | null = null;

  for (let iter = 0; iter < 36 && hi - lo > 256 * 1024; iter++) {
    const mid = Math.floor((lo + hi) * 0.5);
    const slice = await file.slice(mid, Math.min(file.size, mid + 8192)).arrayBuffer();
    const bytes = new Uint8Array(slice);

    const firstNl = bytes.indexOf(10);
    if (firstNl === -1) {
      hi = mid;
      continue;
    }
    const rowStart = firstNl + 1;
    let rowEnd = bytes.indexOf(10, rowStart);
    if (rowEnd === -1) rowEnd = bytes.length;

    const candle = parseRowFromBytes(bytes, rowStart, rowEnd, probe.layout, colStarts, colEnds);
    if (!candle) {
      lo = mid + rowStart;
      continue;
    }

    if (lastTestedMidTime !== null && candle.time < probe.startTime) {
      // Unsorted fallback
      return probe.headerEndOffset;
    }
    lastTestedMidTime = candle.time;

    if (candle.time < targetUnixSec) {
      lo = mid;
    } else {
      hi = mid + rowStart;
    }
  }

  // Step back 128 KB from lo for total boundary safety before exact timestamp check
  return Math.max(probe.headerEndOffset, lo - 128 * 1024);
}

/**
 * Streams a multi-GB local CSV file in 8 MB chunks with zero per-row string allocation.
 * Supports on-the-fly timeframe aggregation AND O(log N) binary-seek date-window extraction.
 */
export async function streamLargeCsvFile(
  file: ByteReadableSource,
  options: LargeStreamOptions,
  onProgress?: (progress: LargeStreamProgress) => void,
  fileName?: string
): Promise<LargeStreamResult> {
  const probe =
    options.probe ?? (await probeLargeCsvFile(file, fileName));

  const maxOutputBars = Math.max(1000, options.maxOutputBars ?? MAX_SAFE_LOADED_BARS);
  const warnings: string[] = [];

  const isDateWindow =
    options.mode === 'date_window' &&
    options.startTimeSec !== undefined &&
    options.endTimeSec !== undefined;

  const filterStart = isDateWindow ? options.startTimeSec! : -Infinity;
  const filterEnd = isDateWindow ? options.endTimeSec! : Infinity;

  const isAggregating =
    getTimeframeDef(options.targetTimeframe).approxSeconds >
    getTimeframeDef(options.sourceTimeframe).approxSeconds;

  let startOffset = probe.headerEndOffset;
  if (isDateWindow && probe.isTimeOrdered) {
    if (options.diskIndex && options.diskIndex.times.length > 0) {
      startOffset = lookupDiskIndexRange(
        options.diskIndex,
        filterStart,
        filterEnd,
        probe.headerEndOffset,
        file.size
      ).startByte;
    } else {
      startOffset = await binarySeekCsvOffsetForTime(file, probe, filterStart);
    }
  }

  const totalToRead = Math.max(1, file.size - startOffset);
  const colStarts = new Int32Array(32);
  const colEnds = new Int32Array(32);

  const candles: Candle[] = [];
  let aggBucketTime = -Infinity;
  let aggOpen = 0;
  let aggHigh = -Infinity;
  let aggLow = Infinity;
  let aggClose = 0;
  let aggVol = 0;
  let hasActiveBucket = false;

  const flushBucket = () => {
    if (!hasActiveBucket) return;
    if (candles.length >= maxOutputBars) return;
    candles.push({
      time: aggBucketTime,
      open: aggOpen,
      high: aggHigh,
      low: aggLow,
      close: aggClose,
      volume: aggVol,
    });
    hasActiveBucket = false;
  };

  let leftover: Uint8Array = new Uint8Array(0);
  let offset = startOffset;
  let bytesRead = 0;
  let rowsParsed = 0;
  let skippedRows = 0;
  let prevRawTime = -Infinity;
  let hasDuplicates = false;
  let hasOutOfOrder = false;
  let stoppedEarlyByEndTime = false;
  let truncatedByCap = false;
  let consecutivePastEnd = 0;

  const startedAt = performance.now();
  let lastProgressAt = startedAt;

  // When seeking mid-file, discard partial first line prior to first newline
  let discardFirstPartialLine = startOffset > probe.headerEndOffset;

  // Build sparse byte-offset seek index when streaming full history so 1s intrabar exits resolve in ~ms later
  const shouldBuildDiskIndex = !isDateWindow && probe.isTimeOrdered;
  const idxTimes: number[] = [];
  const idxOffsets: number[] = [];
  let lastIdxOffset = -Infinity;
  let lastIdxTime = -Infinity;

  while (offset < file.size) {
    if (options.signal?.aborted) {
      return {
        dataset: null,
        error: 'Large file import cancelled.',
        warnings,
        rowsParsed,
        cancelled: true,
      };
    }

    const prevOffset = offset;
    const chunkBaseFileOffset = prevOffset - leftover.length;
    const end = Math.min(file.size, offset + STREAM_CHUNK_BYTES);
    const buf = await file.slice(offset, end).arrayBuffer();
    const rawChunk = new Uint8Array(buf);
    offset = end;
    bytesRead += rawChunk.byteLength;

    let work: Uint8Array;
    if (leftover.length > 0) {
      work = new Uint8Array(leftover.length + rawChunk.length);
      work.set(leftover, 0);
      work.set(rawChunk, leftover.length);
    } else {
      work = rawChunk;
    }

    let pos = 0;
    if (discardFirstPartialLine) {
      const nl = work.indexOf(10);
      if (nl === -1) {
        leftover = work;
        continue;
      }
      pos = nl + 1;
      discardFirstPartialLine = false;
    }

    const lastNl = work.lastIndexOf(10);
    let parseEnd: number;
    if (lastNl !== -1) {
      parseEnd = lastNl + 1;
      leftover = work.slice(parseEnd);
    } else if (offset >= file.size) {
      parseEnd = work.length;
      leftover = new Uint8Array(0);
    } else {
      leftover = work;
      continue;
    }

    while (pos < parseEnd) {
      let nl = work.indexOf(10, pos);
      if (nl === -1 || nl >= parseEnd) nl = parseEnd;

      const rowStartPos = pos;
      const rowLen = nl - pos;
      const c = parseRowFromBytes(work, pos, nl, probe.layout, colStarts, colEnds);
      pos = nl + 1;

      if (!c) {
        if (rowLen > 2 && !(!probe.layout.headerWasData && isLikelyCsvHeaderLine(work, rowStartPos, nl))) {
          skippedRows++;
        }
        continue;
      }

      rowsParsed++;

      if (shouldBuildDiskIndex && !hasOutOfOrder) {
        const rowFileOffset = chunkBaseFileOffset + rowStartPos;
        if (
          idxTimes.length === 0 ||
          (rowFileOffset - lastIdxOffset >= 128 * 1024 && c.time > lastIdxTime)
        ) {
          idxTimes.push(c.time);
          idxOffsets.push(rowFileOffset);
          lastIdxOffset = rowFileOffset;
          lastIdxTime = c.time;
        }
      }

      if (isDateWindow) {
        if (c.time < filterStart) continue;
        if (c.time > filterEnd) {
          if (probe.isTimeOrdered) {
            consecutivePastEnd++;
            if (consecutivePastEnd >= 128) {
              stoppedEarlyByEndTime = true;
              break;
            }
          }
          continue;
        }
        consecutivePastEnd = 0;
      }

      if (c.time > prevRawTime) {
        prevRawTime = c.time;
      } else if (c.time === prevRawTime) {
        hasDuplicates = true;
      } else {
        hasOutOfOrder = true;
      }

      if (!isAggregating) {
        if (candles.length >= maxOutputBars) {
          truncatedByCap = true;
          break;
        }
        candles.push(c);
      } else {
        const bTime = getTimeframeBucketStart(c.time, options.targetTimeframe);
        if (!hasActiveBucket) {
          aggBucketTime = bTime;
          aggOpen = c.open;
          aggHigh = c.high;
          aggLow = c.low;
          aggClose = c.close;
          aggVol = c.volume;
          hasActiveBucket = true;
        } else if (bTime === aggBucketTime) {
          if (c.high > aggHigh) aggHigh = c.high;
          if (c.low < aggLow) aggLow = c.low;
          aggClose = c.close;
          aggVol += c.volume;
        } else {
          if (bTime < aggBucketTime) {
            hasOutOfOrder = true;
          }
          flushBucket();
          if (candles.length >= maxOutputBars) {
            truncatedByCap = true;
            break;
          }
          aggBucketTime = bTime;
          aggOpen = c.open;
          aggHigh = c.high;
          aggLow = c.low;
          aggClose = c.close;
          aggVol = c.volume;
          hasActiveBucket = true;
        }
      }
    }

    const now = performance.now();
    if (onProgress && (now - lastProgressAt >= 120 || offset >= file.size || stoppedEarlyByEndTime || truncatedByCap)) {
      lastProgressAt = now;
      const elapsedSec = Math.max(0.01, (now - startedAt) / 1000);
      const pct = stoppedEarlyByEndTime
        ? 99
        : Math.min(99, Math.round((bytesRead / totalToRead) * 100));
      onProgress({
        pct,
        bytesRead,
        totalBytes: totalToRead,
        rowsParsed,
        outputBars: candles.length + (hasActiveBucket ? 1 : 0),
        speedBytesPerSec: bytesRead / elapsedSec,
      });
    }

    if (stoppedEarlyByEndTime || truncatedByCap) {
      break;
    }
  }

  // Final leftover line if file reached EOF without trailing newline
  if (!stoppedEarlyByEndTime && !truncatedByCap && leftover.length > 0) {
    const c = parseRowFromBytes(leftover, 0, leftover.length, probe.layout, colStarts, colEnds);
    if (c && (!isDateWindow || (c.time >= filterStart && c.time <= filterEnd))) {
      rowsParsed++;
      if (!isAggregating) {
        if (candles.length < maxOutputBars) candles.push(c);
      } else {
        const bTime = getTimeframeBucketStart(c.time, options.targetTimeframe);
        if (!hasActiveBucket) {
          aggBucketTime = bTime;
          aggOpen = c.open;
          aggHigh = c.high;
          aggLow = c.low;
          aggClose = c.close;
          aggVol = c.volume;
          hasActiveBucket = true;
        } else if (bTime === aggBucketTime) {
          if (c.high > aggHigh) aggHigh = c.high;
          if (c.low < aggLow) aggLow = c.low;
          aggClose = c.close;
          aggVol += c.volume;
        } else {
          flushBucket();
          if (candles.length < maxOutputBars) {
            aggBucketTime = bTime;
            aggOpen = c.open;
            aggHigh = c.high;
            aggLow = c.low;
            aggClose = c.close;
            aggVol = c.volume;
            hasActiveBucket = true;
          }
        }
      }
    }
  }

  flushBucket();

  if (candles.length === 0) {
    return {
      dataset: null,
      error: isDateWindow
        ? 'No candles matched the selected UTC date range inside the CSV file.'
        : 'No valid candle rows were found in this CSV file.',
      warnings,
      rowsParsed,
    };
  }

  if (hasOutOfOrder) {
    candles.sort((a, b) => a.time - b.time);
  }
  if (hasDuplicates || hasOutOfOrder) {
    let writeIdx = 0;
    for (let i = 0; i < candles.length; i++) {
      const cur = candles[i];
      if (writeIdx === 0 || cur.time !== candles[writeIdx - 1].time) {
        candles[writeIdx++] = cur;
      } else {
        // Merge duplicate bucket if aggregated, otherwise keep latest row
        if (isAggregating) {
          const prev = candles[writeIdx - 1];
          prev.high = Math.max(prev.high, cur.high);
          prev.low = Math.min(prev.low, cur.low);
          prev.close = cur.close;
          prev.volume += cur.volume;
        } else {
          candles[writeIdx - 1] = cur;
        }
      }
    }
    candles.length = writeIdx;
  }

  if (truncatedByCap) {
    warnings.push(
      `Stopped at browser safety limit of ${maxOutputBars.toLocaleString()} bars. Choose a narrower date window or higher import timeframe to load all dates.`
    );
  }
  if (skippedRows > 0) {
    warnings.push(`Skipped ${skippedRows.toLocaleString()} malformed rows.`);
  }
  if (isAggregating) {
    warnings.push(
      `Streamed ${rowsParsed.toLocaleString()} raw ${options.sourceTimeframe} rows directly into ${candles.length.toLocaleString()} ${options.targetTimeframe} bars.`
    );
  } else if (isDateWindow) {
    warnings.push(
      `Extracted ${candles.length.toLocaleString()} ${options.targetTimeframe} bars from ${probe.fileName} via binary-seek streaming.`
    );
  }

  const { precision, mintick } = inferPrecisionAndMintick(candles);
  const loadedTf = isAggregating ? options.targetTimeframe : options.sourceTimeframe;

  if (onProgress) {
    onProgress({
      pct: 100,
      bytesRead,
      totalBytes: totalToRead,
      rowsParsed,
      outputBars: candles.length,
      speedBytesPerSec: bytesRead / Math.max(0.01, (performance.now() - startedAt) / 1000),
    });
  }

  const builtDiskIndex: CsvDiskSeekIndex | null =
    shouldBuildDiskIndex && !hasOutOfOrder && idxTimes.length > 0
      ? {
          times: Float64Array.from(idxTimes),
          offsets: Float64Array.from(idxOffsets),
        }
      : null;

  return {
    dataset: {
      name: isDateWindow ? `${probe.fileName} (${loadedTf} slice)` : probe.fileName,
      candles,
      mintick,
      precision,
      startTime: candles[0].time,
      endTime: candles[candles.length - 1].time,
      timeframeLabel: loadedTf,
    },
    error: null,
    warnings,
    rowsParsed,
    diskIndex: builtDiskIndex,
  };
}

/**
 * Fetches exact raw low-timeframe candles from disk for only the requested higher-timeframe bars
 * using the sparse `CsvDiskSeekIndex`. Coalesces adjacent disk ranges to keep I/O fast and RAM tiny.
 */
export async function hydrateDiskIntrabarSlices(
  file: ByteReadableSource,
  probe: CsvFileProbe,
  diskIndex: CsvDiskSeekIndex,
  aggCandles: Candle[],
  targetTimeframe: TimeframeId,
  barIndices: number[],
  cache: Map<number, Candle[]>
): Promise<void> {
  if (barIndices.length === 0 || aggCandles.length === 0 || !probe.isTimeOrdered) return;

  const uniqueSorted: number[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < barIndices.length; i++) {
    const idx = barIndices[i];
    if (idx < 0 || idx >= aggCandles.length || cache.has(idx) || seen.has(idx)) continue;
    seen.add(idx);
    uniqueSorted.push(idx);
  }
  if (uniqueSorted.length === 0) return;
  uniqueSorted.sort((a, b) => a - b);

  const tfDef = getTimeframeDef(targetTimeframe);
  const isCalendar = Boolean(tfDef.isMonthBased || tfDef.isWeekBased);

  interface BarSpan {
    barIdx: number;
    barStart: number;
    barEnd: number;
    startByte: number;
    endByte: number;
  }

  const spans: BarSpan[] = new Array(uniqueSorted.length);
  for (let i = 0; i < uniqueSorted.length; i++) {
    const barIdx = uniqueSorted[i];
    const barStart = aggCandles[barIdx].time;
    const barEnd = isCalendar
      ? barIdx + 1 < aggCandles.length
        ? aggCandles[barIdx + 1].time - 1
        : barStart + tfDef.approxSeconds
      : barStart + tfDef.approxSeconds - 1;
    const { startByte, endByte } = lookupDiskIndexRange(
      diskIndex,
      barStart,
      barEnd,
      probe.headerEndOffset,
      file.size
    );
    spans[i] = { barIdx, barStart, barEnd, startByte, endByte };
  }

  interface ReadJob {
    minByte: number;
    maxByte: number;
    bars: BarSpan[];
  }

  const jobs: ReadJob[] = [];
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    const last = jobs.length > 0 ? jobs[jobs.length - 1] : null;
    if (last && sp.startByte <= last.maxByte + 256 * 1024 && last.maxByte - last.minByte < 16 * 1024 * 1024) {
      last.maxByte = Math.max(last.maxByte, sp.endByte);
      last.bars.push(sp);
    } else {
      jobs.push({
        minByte: sp.startByte,
        maxByte: sp.endByte,
        bars: [sp],
      });
    }
  }

  const colStarts = new Int32Array(32);
  const colEnds = new Int32Array(32);
  const SUB_CHUNK_BYTES = 4 * 1024 * 1024;

  for (let ji = 0; ji < jobs.length; ji++) {
    const job = jobs[ji];
    const buckets: Candle[][] = job.bars.map(() => []);
    let bCursor = 0;
    const jobMaxEnd = job.bars[job.bars.length - 1].barEnd;

    let offset = job.minByte;
    let leftover: Uint8Array = new Uint8Array(0);
    let discardFirstPartialLine = job.minByte > probe.headerEndOffset;
    let doneJob = false;

    while (offset < job.maxByte && !doneJob) {
      const end = Math.min(job.maxByte, offset + SUB_CHUNK_BYTES);
      const buf = await file.slice(offset, end).arrayBuffer();
      const rawChunk = new Uint8Array(buf);
      offset = end;

      let work: Uint8Array;
      if (leftover.length > 0) {
        work = new Uint8Array(leftover.length + rawChunk.length);
        work.set(leftover, 0);
        work.set(rawChunk, leftover.length);
      } else {
        work = rawChunk;
      }

      let pos = 0;
      if (discardFirstPartialLine) {
        const nl = work.indexOf(10);
        if (nl === -1) {
          leftover = work;
          continue;
        }
        pos = nl + 1;
        discardFirstPartialLine = false;
      }

      const lastNl = work.lastIndexOf(10);
      let parseEnd: number;
      if (lastNl !== -1) {
        parseEnd = lastNl + 1;
        leftover = work.slice(parseEnd);
      } else if (offset >= job.maxByte) {
        parseEnd = work.length;
        leftover = new Uint8Array(0);
      } else {
        leftover = work;
        continue;
      }

      while (pos < parseEnd) {
        let nl = work.indexOf(10, pos);
        if (nl === -1 || nl >= parseEnd) nl = parseEnd;
        const c = parseRowFromBytes(work, pos, nl, probe.layout, colStarts, colEnds);
        pos = nl + 1;
        if (!c) continue;

        if (c.time > jobMaxEnd) {
          doneJob = true;
          break;
        }
        while (bCursor < job.bars.length && c.time > job.bars[bCursor].barEnd) {
          bCursor++;
        }
        if (bCursor >= job.bars.length) {
          doneJob = true;
          break;
        }
        if (c.time >= job.bars[bCursor].barStart) {
          buckets[bCursor].push(c);
        }
      }
    }

    if (!doneJob && leftover.length > 0) {
      const c = parseRowFromBytes(leftover, 0, leftover.length, probe.layout, colStarts, colEnds);
      if (c && c.time <= jobMaxEnd) {
        while (bCursor < job.bars.length && c.time > job.bars[bCursor].barEnd) {
          bCursor++;
        }
        if (bCursor < job.bars.length && c.time >= job.bars[bCursor].barStart) {
          buckets[bCursor].push(c);
        }
      }
    }

    for (let k = 0; k < job.bars.length; k++) {
      cache.set(job.bars[k].barIdx, buckets[k]);
    }
  }

  // Keep intrabar slice cache bounded in memory
  if (cache.size > 40_000) {
    const excess = cache.size - 30_000;
    let deleted = 0;
    for (const k of cache.keys()) {
      cache.delete(k);
      if (++deleted >= excess) break;
    }
  }
}
