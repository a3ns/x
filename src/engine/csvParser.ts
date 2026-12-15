import type { Candle, ParsedDataset } from './types';

export interface CsvParseResult {
  dataset: ParsedDataset | null;
  error: string | null;
  warnings: string[];
}

/**
 * Fast ASCII integer parsing helper; returns NaN if non-digit found.
 */
function parseDigits(s: string, start: number, end: number): number {
  if (start >= end) return NaN;
  let val = 0;
  for (let i = start; i < end; i++) {
    const c = s.charCodeAt(i) - 48;
    if (c < 0 || c > 9) return NaN;
    val = val * 10 + c;
  }
  return val;
}

/**
 * Parses timestamps from formats like:
 * - "2015.01.01 22:00:00"
 * - "2015-01-01 22:00:00"
 * - "2015-01-01T22:00:00Z"
 * - "2015/01/01 22:00:00"
 * - Unix seconds (10 digits) or Unix milliseconds (13 digits)
 */
export function parseUtcTimestamp(raw: string): number | null {
  let start = 0;
  let end = raw.length;
  while (start < end && (raw.charCodeAt(start) <= 32 || raw.charCodeAt(start) === 34)) start++;
  while (end > start && (raw.charCodeAt(end - 1) <= 32 || raw.charCodeAt(end - 1) === 34)) end--;
  const len = end - start;
  if (len === 0) return null;

  // Fast-path: exact 19-char "YYYY.MM.DD HH:mm:ss" / "YYYY-MM-DD HH:mm:ss" / "YYYY/MM/DDTHH:mm:ss"
  if (len === 19 || (len === 20 && (raw.charCodeAt(end - 1) === 90 || raw.charCodeAt(end - 1) === 122))) {
    const s4 = raw.charCodeAt(start + 4);
    const s7 = raw.charCodeAt(start + 7);
    const s10 = raw.charCodeAt(start + 10);
    const s13 = raw.charCodeAt(start + 13);
    const s16 = raw.charCodeAt(start + 16);
    if (
      (s4 === 46 || s4 === 45 || s4 === 47) &&
      (s7 === 46 || s7 === 45 || s7 === 47) &&
      (s10 === 32 || s10 === 84 || s10 === 116) &&
      s13 === 58 &&
      s16 === 58
    ) {
      const year = parseDigits(raw, start, start + 4);
      const month = parseDigits(raw, start + 5, start + 7);
      const day = parseDigits(raw, start + 8, start + 10);
      const hour = parseDigits(raw, start + 11, start + 13);
      const minute = parseDigits(raw, start + 14, start + 16);
      const second = parseDigits(raw, start + 17, start + 19);
      if (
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
        return Math.floor(Date.UTC(year, month - 1, day, hour, minute, second) / 1000);
      }
    }
  }

  // Fast-path: 16-char "YYYY.MM.DD HH:mm"
  if (len === 16) {
    const s4 = raw.charCodeAt(start + 4);
    const s7 = raw.charCodeAt(start + 7);
    const s10 = raw.charCodeAt(start + 10);
    const s13 = raw.charCodeAt(start + 13);
    if (
      (s4 === 46 || s4 === 45 || s4 === 47) &&
      (s7 === 46 || s7 === 45 || s7 === 47) &&
      (s10 === 32 || s10 === 84 || s10 === 116) &&
      s13 === 58
    ) {
      const year = parseDigits(raw, start, start + 4);
      const month = parseDigits(raw, start + 5, start + 7);
      const day = parseDigits(raw, start + 8, start + 10);
      const hour = parseDigits(raw, start + 11, start + 13);
      const minute = parseDigits(raw, start + 14, start + 16);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return Math.floor(Date.UTC(year, month - 1, day, hour, minute, 0) / 1000);
      }
    }
  }

  const s = start === 0 && end === raw.length ? raw : raw.slice(start, end);

  // Numeric unix timestamp
  if (/^\d+(\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (!Number.isFinite(num)) return null;
    // Heuristic: > 1e11 means milliseconds
    return num > 1e11 ? Math.floor(num / 1000) : Math.floor(num);
  }

  // General YYYY.MM.DD / YYYY-MM-DD regex fallback (with optional fractional seconds / TZ)
  const ymdMatch = s.match(
    /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    const hour = Number(ymdMatch[4] ?? '0');
    const minute = Number(ymdMatch[5] ?? '0');
    const second = Number(ymdMatch[6] ?? '0');
    if (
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
      return Math.floor(Date.UTC(year, month - 1, day, hour, minute, second) / 1000);
    }
  }

  // Fallback to Date.parse for DD.MM.YYYY / MM/DD/YYYY / RFC strings
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    return Math.floor(parsed / 1000);
  }

  return null;
}

function detectDelimiter(headerLine: string): string {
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

export function inferTimeframeLabel(candles: Candle[]): string {
  if (candles.length < 2) return 'Custom';
  const diffs: number[] = [];
  const sampleLimit = Math.min(candles.length - 1, 50);
  for (let i = 1; i <= sampleLimit; i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 'Custom';
  diffs.sort((a, b) => a - b);
  const median = diffs[Math.floor(diffs.length / 2)];
  if (median < 60) return `${median}s`;
  if (median < 3600) return `${Math.round(median / 60)}m`;
  if (median < 86400) return `${Math.round(median / 3600)}h`;
  if (median < 604800) return `${Math.round(median / 86400)}D`;
  return `${Math.round(median / 604800)}W`;
}

export function inferPrecisionAndMintick(candles: Candle[]): { precision: number; mintick: number } {
  let maxDecimals = 0;
  const limit = Math.min(candles.length, 200);
  for (let i = 0; i < limit; i++) {
    const c = candles[i];
    const vals = [c.open, c.high, c.low, c.close];
    for (let k = 0; k < 4; k++) {
      const str = vals[k].toString();
      const dotIdx = str.indexOf('.');
      if (dotIdx !== -1) {
        const dec = str.length - dotIdx - 1;
        if (dec > maxDecimals && dec <= 8) {
          maxDecimals = dec;
        }
      }
    }
  }
  const precision = Math.max(2, Math.min(maxDecimals, 6));
  const mintick = Number((1 / Math.pow(10, precision)).toFixed(precision));
  return { precision, mintick };
}

function parseCellNumber(line: string, start: number, end: number): number {
  while (start < end && (line.charCodeAt(start) <= 32 || line.charCodeAt(start) === 34)) start++;
  while (end > start && (line.charCodeAt(end - 1) <= 32 || line.charCodeAt(end - 1) === 34)) end--;
  if (start >= end) return NaN;
  return Number(line.slice(start, end));
}

interface ColumnLayout {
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

function detectColumnLayout(firstLine: string, warnings: string[]): ColumnLayout | { error: string } {
  const cleanFirst = firstLine.charCodeAt(0) === 0xfeff ? firstLine.slice(1) : firstLine;
  const delimiter = detectDelimiter(cleanFirst);
  const delimiterCode = delimiter.charCodeAt(0);
  const rawHeaderCols = cleanFirst.split(delimiter);
  const headerCols = rawHeaderCols.map((col) =>
    col.trim().replace(/^"|"$/g, '').toLowerCase()
  );

  const findCol = (patterns: RegExp[]): number =>
    headerCols.findIndex((col) => patterns.some((re) => re.test(col)));

  let timeIdx = findCol([/^time/, /^date/, /^timestamp/, /^utc/, /^datetime/]);
  let openIdx = findCol([/^open$/, /^o$/, /^bid\s*open/]);
  let highIdx = findCol([/^high$/, /^h$/, /^bid\s*high/]);
  let lowIdx = findCol([/^low$/, /^l$/, /^bid\s*low/]);
  let closeIdx = findCol([/^close$/, /^c$/, /^bid\s*close/]);
  let volumeIdx = findCol([/^vol/, /^v$/, /^tick/, /^tickvol/]);
  let headerWasData = false;

  // Support headerless CSVs if first row starts with a valid timestamp + 4 numbers
  if (timeIdx === -1 && openIdx === -1 && headerCols.length >= 5) {
    const firstTs = parseUtcTimestamp(rawHeaderCols[0] ?? '');
    const testOpen = Number((rawHeaderCols[1] ?? '').trim());
    if (firstTs !== null && Number.isFinite(testOpen)) {
      timeIdx = 0;
      openIdx = 1;
      highIdx = 2;
      lowIdx = 3;
      closeIdx = 4;
      volumeIdx = headerCols.length >= 6 ? 5 : -1;
      headerWasData = true;
      warnings.push('No header row detected; inferred Time, Open, High, Low, Close, Volume order.');
    }
  }

  if (timeIdx === -1 || openIdx === -1 || highIdx === -1 || lowIdx === -1 || closeIdx === -1) {
    return {
      error:
        'Missing required OHLC columns. Expected header like: Time (UTC),Open,High,Low,Close,Volume',
    };
  }

  const maxRequiredIdx = Math.max(timeIdx, openIdx, highIdx, lowIdx, closeIdx);
  return {
    delimiterCode,
    timeIdx,
    openIdx,
    highIdx,
    lowIdx,
    closeIdx,
    volumeIdx,
    maxRequiredIdx,
    headerWasData,
  };
}

class IncrementalCsvBuilder {
  private fileName: string;
  private warnings: string[] = [];
  private layout: ColumnLayout | null = null;
  private fatalError: string | null = null;
  private candles: Candle[] = [];
  private lastTime = -Infinity;
  private hasDuplicates = false;
  private hasOutOfOrder = false;
  private skippedRows = 0;

  // Reusable column boundary buffers (zero allocation per row)
  private colStarts = new Int32Array(32);
  private colEnds = new Int32Array(32);

  constructor(fileName: string) {
    this.fileName = fileName;
  }

  private parseRow(line: string, start: number, end: number): void {
    // Trim leading/trailing whitespace & \r
    while (start < end && line.charCodeAt(start) <= 32) start++;
    while (end > start && line.charCodeAt(end - 1) <= 32) end--;
    if (start >= end) return;

    if (!this.layout) {
      const firstLine = line.slice(start, end);
      const detected = detectColumnLayout(firstLine, this.warnings);
      if ('error' in detected) {
        this.fatalError = detected.error;
        return;
      }
      this.layout = detected;
      if (!detected.headerWasData) {
        return;
      }
    }

    const layout = this.layout;
    const delim = layout.delimiterCode;

    // Split row boundaries without creating string arrays
    let colCount = 0;
    let cellStart = start;
    let inQuotes = false;
    for (let i = start; i < end; i++) {
      const ch = line.charCodeAt(i);
      if (ch === 34) {
        inQuotes = !inQuotes;
      } else if (ch === delim && !inQuotes) {
        if (colCount < 32) {
          this.colStarts[colCount] = cellStart;
          this.colEnds[colCount] = i;
          colCount++;
        }
        cellStart = i + 1;
      }
    }
    if (colCount < 32) {
      this.colStarts[colCount] = cellStart;
      this.colEnds[colCount] = end;
      colCount++;
    }

    if (colCount <= layout.maxRequiredIdx || colCount < 5) {
      this.skippedRows++;
      return;
    }

    const time = parseUtcTimestamp(
      line.slice(this.colStarts[layout.timeIdx], this.colEnds[layout.timeIdx])
    );
    if (time === null) {
      this.skippedRows++;
      return;
    }

    const open = parseCellNumber(line, this.colStarts[layout.openIdx], this.colEnds[layout.openIdx]);
    const high = parseCellNumber(line, this.colStarts[layout.highIdx], this.colEnds[layout.highIdx]);
    const low = parseCellNumber(line, this.colStarts[layout.lowIdx], this.colEnds[layout.lowIdx]);
    const close = parseCellNumber(
      line,
      this.colStarts[layout.closeIdx],
      this.colEnds[layout.closeIdx]
    );

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      this.skippedRows++;
      return;
    }

    let volume = 0;
    if (layout.volumeIdx !== -1 && layout.volumeIdx < colCount) {
      const v = parseCellNumber(
        line,
        this.colStarts[layout.volumeIdx],
        this.colEnds[layout.volumeIdx]
      );
      if (Number.isFinite(v)) volume = v;
    }

    const candle: Candle = {
      time,
      open,
      high: high >= open && high >= close ? high : Math.max(high, open, close),
      low: low <= open && low <= close ? low : Math.min(low, open, close),
      close,
      volume,
    };

    if (time > this.lastTime) {
      this.lastTime = time;
    } else if (time === this.lastTime) {
      this.hasDuplicates = true;
    } else {
      this.hasOutOfOrder = true;
    }
    this.candles.push(candle);
  }

  feedText(text: string): boolean {
    if (this.fatalError) return false;
    let lineStart = 0;
    const len = text.length;
    while (lineStart < len) {
      let nl = text.indexOf('\n', lineStart);
      if (nl === -1) {
        const cr = text.indexOf('\r', lineStart);
        nl = cr !== -1 ? cr : len;
      }
      this.parseRow(text, lineStart, nl);
      if (this.fatalError) return false;
      lineStart = nl + 1;
    }
    return true;
  }

  finalize(): CsvParseResult {
    if (this.fatalError) {
      return {
        dataset: null,
        error: this.fatalError,
        warnings: this.warnings,
      };
    }

    if (!this.layout || this.candles.length === 0) {
      return {
        dataset: null,
        error:
          this.layout === null
            ? 'CSV file must contain a header row and at least one candle row.'
            : 'No valid candle rows could be parsed from the CSV file.',
        warnings: this.warnings,
      };
    }

    const finalCandles = this.candles;
    if (this.hasOutOfOrder) {
      finalCandles.sort((a, b) => a.time - b.time);
    }
    if (this.hasDuplicates || this.hasOutOfOrder) {
      let writeIdx = 0;
      for (let i = 0; i < finalCandles.length; i++) {
        const c = finalCandles[i];
        if (writeIdx === 0 || c.time !== finalCandles[writeIdx - 1].time) {
          finalCandles[writeIdx++] = c;
        } else {
          // Keep latest row for duplicate timestamp
          finalCandles[writeIdx - 1] = c;
        }
      }
      finalCandles.length = writeIdx;
    }

    if (this.skippedRows > 0) {
      this.warnings.push(
        `Skipped ${this.skippedRows.toLocaleString()} malformed row${this.skippedRows === 1 ? '' : 's'}.`
      );
    }

    const { precision, mintick } = inferPrecisionAndMintick(finalCandles);
    const timeframeLabel = inferTimeframeLabel(finalCandles);

    return {
      dataset: {
        name: this.fileName,
        candles: finalCandles,
        mintick,
        precision,
        startTime: finalCandles[0].time,
        endTime: finalCandles[finalCandles.length - 1].time,
        timeframeLabel,
      },
      error: null,
      warnings: this.warnings,
    };
  }
}

export function parseCandleCsv(csvText: string, fileName = 'Uploaded CSV'): CsvParseResult {
  const builder = new IncrementalCsvBuilder(fileName);
  builder.feedText(csvText);
  return builder.finalize();
}

/**
 * Streams a browser File in chunks so even multi-hundred-MB CSV files parse
 * without hitting string-length limits or exhausting memory.
 */
export async function parseCandleFile(
  file: File,
  onProgress?: (pct: number) => void
): Promise<CsvParseResult> {
  const builder = new IncrementalCsvBuilder(file.name);
  const totalBytes = Math.max(file.size, 1);

  if (typeof file.stream === 'function') {
    const reader = file.stream().getReader();
    const decoder = new TextDecoder('utf-8');
    let leftover = '';
    let bytesRead = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      const chunkText = leftover + decoder.decode(value, { stream: true });
      const lastNl = chunkText.lastIndexOf('\n');
      if (lastNl !== -1) {
        const ok = builder.feedText(chunkText.slice(0, lastNl + 1));
        leftover = chunkText.slice(lastNl + 1);
        if (!ok) {
          await reader.cancel().catch(() => {});
          return builder.finalize();
        }
      } else {
        leftover = chunkText;
      }
      if (onProgress) {
        onProgress(Math.min(99, Math.round((bytesRead / totalBytes) * 100)));
      }
    }

    const tail = leftover + decoder.decode();
    if (tail.length > 0) {
      builder.feedText(tail);
    }
  } else {
    const text = await file.text();
    builder.feedText(text);
  }

  if (onProgress) onProgress(100);
  return builder.finalize();
}

/**
 * Generates deterministic, realistic 5m OHLCV candles in 2024 (USD/JPY style ~145.000)
 * with trending swings & RSI pullbacks so the default strategy runs immediately and produces trades.
 */
export function generateDemoDataset(barCount = 1200): ParsedDataset {
  const candles: Candle[] = [];
  const startUnix = Math.floor(Date.UTC(2024, 0, 2, 0, 0, 0) / 1000);
  const stepSec = 300; // 5m bars

  let price = 144.85;
  // Deterministic PRNG (Mulberry32)
  let seed = 42197;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = 0; i < barCount; i++) {
    // Multi-wave macro trend + sharper mean-reverting pullback oscillations
    const macroWave = Math.sin(i / 85) * 0.022 + Math.cos(i / 170) * 0.015;
    const pullbackWave = Math.sin(i / 13) * 0.045;
    const noise = (rand() - 0.5) * 0.075;

    const open = Number(price.toFixed(3));
    const delta = macroWave + pullbackWave + noise;
    const close = Number((open + delta).toFixed(3));

    const wickUp = Math.abs(rand() * 0.042);
    const wickDown = Math.abs(rand() * 0.042);
    const high = Number((Math.max(open, close) + wickUp).toFixed(3));
    const low = Number((Math.min(open, close) - wickDown).toFixed(3));
    const volume = Number((8 + Math.abs(delta) * 180 + rand() * 25).toFixed(2));

    candles.push({
      time: startUnix + i * stepSec,
      open,
      high,
      low,
      close,
      volume,
    });

    price = close;
  }

  return {
    name: 'USDJPY_5m_Sample.csv',
    candles,
    mintick: 0.001,
    precision: 3,
    startTime: candles[0].time,
    endTime: candles[candles.length - 1].time,
    timeframeLabel: '5m',
  };
}

export const SAMPLE_2015_CSV = `Time (UTC),Open,High,Low,Close,Volume 
2015.01.01 22:00:00,119.746,119.746,119.743,119.744,4.5
2015.01.01 22:01:00,119.747,119.747,119.701,119.701,7.5
2015.01.01 22:02:00,119.706,119.706,119.704,119.704,3.75
2015.01.01 22:03:00,119.705,119.705,119.705,119.705,0.75
2015.01.01 22:04:00,119.705,119.706,119.703,119.706,5.94
2015.01.01 22:05:00,119.706,119.707,119.706,119.707,10.49`;
