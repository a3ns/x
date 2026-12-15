import type { Candle } from './types';

export function smaSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  let sum = 0;
  let validCount = 0;
  for (let i = 0; i < n; i++) {
    const val = source[i];
    if (Number.isFinite(val)) {
      sum += val;
      validCount++;
    }
    if (i >= len) {
      const old = source[i - len];
      if (Number.isFinite(old)) {
        sum -= old;
        validCount--;
      }
    }
    if (i >= len - 1 && validCount === len) {
      out[i] = sum / len;
    }
  }
  return out;
}

export function sumSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  let sum = 0;
  let validCount = 0;
  for (let i = 0; i < n; i++) {
    const val = source[i];
    if (Number.isFinite(val)) {
      sum += val;
      validCount++;
    }
    if (i >= len) {
      const old = source[i - len];
      if (Number.isFinite(old)) {
        sum -= old;
        validCount--;
      }
    }
    if (i >= len - 1 && validCount === len) {
      out[i] = sum;
    }
  }
  return out;
}

export function emaSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  const alpha = 2 / (len + 1);
  const oneMinusAlpha = 1 - alpha;
  let ema = NaN;
  let seedSum = 0;
  let seedCount = 0;

  for (let i = 0; i < n; i++) {
    const val = source[i];
    if (!Number.isFinite(val)) continue;

    if (Number.isNaN(ema)) {
      seedSum += val;
      seedCount++;
      if (seedCount === len) {
        ema = seedSum / len;
        out[i] = ema;
      }
    } else {
      ema = alpha * val + oneMinusAlpha * ema;
      out[i] = ema;
    }
  }
  return out;
}

/**
 * Wilder's Moving Average (RMA), matching Pine Script ta.rma(source, length)
 */
export function rmaSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  const alpha = 1 / len;
  const oneMinusAlpha = 1 - alpha;
  let rma = NaN;
  let seedSum = 0;
  let seedCount = 0;

  for (let i = 0; i < n; i++) {
    const val = source[i];
    if (!Number.isFinite(val)) continue;

    if (Number.isNaN(rma)) {
      seedSum += val;
      seedCount++;
      if (seedCount === len) {
        rma = seedSum / len;
        out[i] = rma;
      }
    } else {
      rma = alpha * val + oneMinusAlpha * rma;
      out[i] = rma;
    }
  }
  return out;
}

export function wmaSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < n; i++) {
    let norm = 0;
    let valid = true;
    for (let j = 0; j < len; j++) {
      const v = source[i - j];
      if (!Number.isFinite(v)) {
        valid = false;
        break;
      }
      norm += v * (len - j);
    }
    if (valid) out[i] = norm / denom;
  }
  return out;
}

export function vwmaSeries(
  source: ArrayLike<number>,
  volume: ArrayLike<number>,
  length: number
): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = len - 1; i < n; i++) {
    let pv = 0;
    let volSum = 0;
    let valid = true;
    for (let j = 0; j < len; j++) {
      const s = source[i - j];
      const v = volume[i - j];
      if (!Number.isFinite(s) || !Number.isFinite(v)) {
        valid = false;
        break;
      }
      pv += s * v;
      volSum += v;
    }
    if (valid && volSum !== 0) out[i] = pv / volSum;
  }
  return out;
}

export function hmaSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const halfLen = Math.max(1, Math.floor(len / 2));
  const sqrtLen = Math.max(1, Math.round(Math.sqrt(len)));
  const wmaHalf = wmaSeries(source, halfLen);
  const wmaFull = wmaSeries(source, len);
  const diff = new Array<number>(source.length).fill(NaN);
  for (let i = 0; i < source.length; i++) {
    if (Number.isFinite(wmaHalf[i]) && Number.isFinite(wmaFull[i])) {
      diff[i] = 2 * wmaHalf[i] - wmaFull[i];
    }
  }
  return wmaSeries(diff, sqrtLen);
}

/**
 * Relative Strength Index matching Pine Script ta.rsi(source, length)
 */
export function rsiSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const gains = new Array<number>(n).fill(NaN);
  const losses = new Array<number>(n).fill(NaN);

  for (let i = 1; i < n; i++) {
    if (Number.isFinite(source[i]) && Number.isFinite(source[i - 1])) {
      const change = source[i] - source[i - 1];
      gains[i] = change > 0 ? change : 0;
      losses[i] = change < 0 ? -change : 0;
    }
  }

  const avgGain = rmaSeries(gains, len);
  const avgLoss = rmaSeries(losses, len);
  const out = new Array<number>(n).fill(NaN);

  for (let i = 0; i < n; i++) {
    const g = avgGain[i];
    const l = avgLoss[i];
    if (!Number.isFinite(g) || !Number.isFinite(l)) continue;
    if (l === 0) {
      out[i] = g === 0 ? 50 : 100;
    } else if (g === 0) {
      out[i] = 0;
    } else {
      const rs = g / l;
      out[i] = 100 - 100 / (1 + rs);
    }
  }
  return out;
}

export function trueRangeSeries(candles: Candle[]): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) {
      out[i] = c.high - c.low;
    } else {
      const prevClose = candles[i - 1].close;
      out[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
    }
  }
  return out;
}

/**
 * Average True Range matching Pine Script ta.atr(length)
 */
export function atrSeries(candles: Candle[], length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const tr = trueRangeSeries(candles);
  return rmaSeries(tr, len);
}

export function highestSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  if (n === 0) return out;

  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let lastInvalidIdx = -1;

  for (let i = 0; i < n; i++) {
    const v = source[i];
    if (!Number.isFinite(v)) {
      lastInvalidIdx = i;
      head = tail;
      continue;
    }

    const minIdx = i - len;
    while (head < tail && deque[head] <= minIdx) {
      head++;
    }
    while (head < tail && source[deque[tail - 1]] <= v) {
      tail--;
    }
    deque[tail++] = i;

    if (i >= len - 1 && lastInvalidIdx <= minIdx) {
      out[i] = source[deque[head]];
    }
  }
  return out;
}

export function lowestSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  if (n === 0) return out;

  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let lastInvalidIdx = -1;

  for (let i = 0; i < n; i++) {
    const v = source[i];
    if (!Number.isFinite(v)) {
      lastInvalidIdx = i;
      head = tail;
      continue;
    }

    const minIdx = i - len;
    while (head < tail && deque[head] <= minIdx) {
      head++;
    }
    while (head < tail && source[deque[tail - 1]] >= v) {
      tail--;
    }
    deque[tail++] = i;

    if (i >= len - 1 && lastInvalidIdx <= minIdx) {
      out[i] = source[deque[head]];
    }
  }
  return out;
}

export function stdevSeries(source: ArrayLike<number>, length: number): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const sma = smaSeries(source, len);
  const out = new Array<number>(n).fill(NaN);
  for (let i = len - 1; i < n; i++) {
    const mean = sma[i];
    if (!Number.isFinite(mean)) continue;
    let sumSq = 0;
    let valid = true;
    for (let j = 0; j < len; j++) {
      const v = source[i - j];
      if (!Number.isFinite(v)) {
        valid = false;
        break;
      }
      const d = v - mean;
      sumSq += d * d;
    }
    if (valid) out[i] = Math.sqrt(sumSq / len);
  }
  return out;
}

export function changeSeries(source: ArrayLike<number>, length = 1): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = len; i < n; i++) {
    const a = source[i];
    const b = source[i - len];
    if (Number.isFinite(a) && Number.isFinite(b)) {
      out[i] = a - b;
    }
  }
  return out;
}

export function rocSeries(source: ArrayLike<number>, length = 1): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = len; i < n; i++) {
    const a = source[i];
    const b = source[i - len];
    if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) {
      out[i] = ((a - b) / b) * 100;
    }
  }
  return out;
}

export function cumSeries(source: ArrayLike<number>): number[] {
  const n = source.length;
  const out = new Array<number>(n).fill(NaN);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const v = source[i];
    if (Number.isFinite(v)) acc += v;
    out[i] = acc;
  }
  return out;
}

export function macdSeries(
  source: ArrayLike<number>,
  fastLen: number,
  slowLen: number,
  sigLen: number
): [number[], number[], number[]] {
  const n = source.length;
  const fast = emaSeries(source, fastLen);
  const slow = emaSeries(source, slowLen);
  const macdLine = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(fast[i]) && Number.isFinite(slow[i])) {
      macdLine[i] = fast[i] - slow[i];
    }
  }
  const signalLine = emaSeries(macdLine, sigLen);
  const histLine = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(macdLine[i]) && Number.isFinite(signalLine[i])) {
      histLine[i] = macdLine[i] - signalLine[i];
    }
  }
  return [macdLine, signalLine, histLine];
}

export function bbSeries(
  source: ArrayLike<number>,
  length: number,
  mult: number
): [number[], number[], number[]] {
  const n = source.length;
  const basis = smaSeries(source, length);
  const dev = stdevSeries(source, length);
  const upper = new Array<number>(n).fill(NaN);
  const lower = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(basis[i]) && Number.isFinite(dev[i])) {
      const offset = dev[i] * mult;
      upper[i] = basis[i] + offset;
      lower[i] = basis[i] - offset;
    }
  }
  return [basis, upper, lower];
}

export function stochSeries(
  source: ArrayLike<number>,
  high: ArrayLike<number>,
  low: ArrayLike<number>,
  length: number
): number[] {
  const n = source.length;
  const hi = highestSeries(high, length);
  const lo = lowestSeries(low, length);
  const out = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(source[i]) && Number.isFinite(hi[i]) && Number.isFinite(lo[i])) {
      const denom = hi[i] - lo[i];
      out[i] = denom === 0 ? 50 : ((source[i] - lo[i]) / denom) * 100;
    }
  }
  return out;
}

export function supertrendSeries(
  candles: Candle[],
  factor: number,
  atrPeriod: number
): [number[], number[]] {
  const n = candles.length;
  const atr = atrSeries(candles, atrPeriod);
  const st = new Array<number>(n).fill(NaN);
  const dir = new Array<number>(n).fill(1);

  let prevUpper = NaN;
  let prevLower = NaN;
  let prevDir = 1;

  for (let i = 0; i < n; i++) {
    const a = atr[i];
    if (!Number.isFinite(a)) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const rawUpper = hl2 + factor * a;
    const rawLower = hl2 - factor * a;

    const prevClose = i > 0 ? candles[i - 1].close : candles[i].close;
    const upper =
      Number.isFinite(prevUpper) && (rawUpper < prevUpper || prevClose > prevUpper)
        ? rawUpper
        : Number.isFinite(prevUpper)
          ? prevUpper
          : rawUpper;
    const lower =
      Number.isFinite(prevLower) && (rawLower > prevLower || prevClose < prevLower)
        ? rawLower
        : Number.isFinite(prevLower)
          ? prevLower
          : rawLower;

    let curDir = prevDir;
    if (curDir === -1 && candles[i].close < lower) curDir = 1;
    else if (curDir === 1 && candles[i].close > upper) curDir = -1;

    st[i] = curDir === -1 ? lower : upper;
    dir[i] = curDir;

    prevUpper = upper;
    prevLower = lower;
    prevDir = curDir;
  }
  return [st, dir];
}

export function crossoverAt(
  a: ArrayLike<number>,
  b: ArrayLike<number> | number,
  barIdx: number
): boolean {
  if (barIdx <= 0) return false;
  const curA = a[barIdx];
  const prevA = a[barIdx - 1];
  const curB = typeof b === 'number' ? b : b[barIdx];
  const prevB = typeof b === 'number' ? b : b[barIdx - 1];
  if (
    !Number.isFinite(curA) ||
    !Number.isFinite(prevA) ||
    !Number.isFinite(curB) ||
    !Number.isFinite(prevB)
  ) {
    return false;
  }
  return prevA <= prevB && curA > curB;
}

export function crossunderAt(
  a: ArrayLike<number>,
  b: ArrayLike<number> | number,
  barIdx: number
): boolean {
  if (barIdx <= 0) return false;
  const curA = a[barIdx];
  const prevA = a[barIdx - 1];
  const curB = typeof b === 'number' ? b : b[barIdx];
  const prevB = typeof b === 'number' ? b : b[barIdx - 1];
  if (
    !Number.isFinite(curA) ||
    !Number.isFinite(prevA) ||
    !Number.isFinite(curB) ||
    !Number.isFinite(prevB)
  ) {
    return false;
  }
  return prevA >= prevB && curA < curB;
}

export function crossAt(
  a: ArrayLike<number>,
  b: ArrayLike<number> | number,
  barIdx: number
): boolean {
  return crossoverAt(a, b, barIdx) || crossunderAt(a, b, barIdx);
}

// =============================================================================
// CHUNK-RESUMABLE STATEFUL INDICATORS (100% BIT-FOR-BIT PARITY WITH FULL SERIES)
// =============================================================================

export interface EmaRmaCursor {
  val: number;
  seedSum: number;
  seedCount: number;
}

export function createEmaRmaCursor(): EmaRmaCursor {
  return { val: NaN, seedSum: 0, seedCount: 0 };
}

function stepEmaRmaSeries(
  source: ArrayLike<number>,
  startIdx: number,
  length: number,
  isRma: boolean,
  cursor: EmaRmaCursor,
  outBuffer?: number[]
): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = outBuffer && outBuffer.length === n ? outBuffer : new Array<number>(n).fill(NaN);
  const alpha = isRma ? 1 / len : 2 / (len + 1);
  const oneMinusAlpha = 1 - alpha;

  for (let i = startIdx; i < n; i++) {
    const val = source[i];
    if (!Number.isFinite(val)) {
      out[i] = NaN;
      continue;
    }
    if (Number.isNaN(cursor.val)) {
      cursor.seedSum += val;
      cursor.seedCount++;
      if (cursor.seedCount === len) {
        cursor.val = cursor.seedSum / len;
        out[i] = cursor.val;
      } else {
        out[i] = NaN;
      }
    } else {
      cursor.val = alpha * val + oneMinusAlpha * cursor.val;
      out[i] = cursor.val;
    }
  }
  return out;
}

export function emaChunk(
  source: ArrayLike<number>,
  startIdx: number,
  length: number,
  cursor: EmaRmaCursor,
  outBuffer?: number[]
): number[] {
  return stepEmaRmaSeries(source, startIdx, length, false, cursor, outBuffer);
}

export function rmaChunk(
  source: ArrayLike<number>,
  startIdx: number,
  length: number,
  cursor: EmaRmaCursor,
  outBuffer?: number[]
): number[] {
  return stepEmaRmaSeries(source, startIdx, length, true, cursor, outBuffer);
}

export interface AtrCursor {
  hasPrev: boolean;
  prevClose: number;
  rma: EmaRmaCursor;
}

export function createAtrCursor(): AtrCursor {
  return { hasPrev: false, prevClose: NaN, rma: createEmaRmaCursor() };
}

export function trueRangeChunk(
  candles: Candle[],
  startIdx: number,
  state: { hasPrev: boolean; prevClose: number },
  outBuffer?: number[]
): number[] {
  const n = candles.length;
  const out = outBuffer && outBuffer.length === n ? outBuffer : new Array<number>(n).fill(NaN);
  for (let i = startIdx; i < n; i++) {
    const c = candles[i];
    if (!state.hasPrev) {
      out[i] = c.high - c.low;
      state.hasPrev = true;
    } else {
      const pc = state.prevClose;
      out[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    }
    state.prevClose = c.close;
  }
  return out;
}

export function atrChunk(
  candles: Candle[],
  startIdx: number,
  length: number,
  cursor: AtrCursor,
  outBuffer?: number[]
): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = candles.length;
  const out = outBuffer && outBuffer.length === n ? outBuffer : new Array<number>(n).fill(NaN);
  const alpha = 1 / len;
  const oneMinusAlpha = 1 - alpha;
  const rma = cursor.rma;

  for (let i = startIdx; i < n; i++) {
    const c = candles[i];
    let tr: number;
    if (!cursor.hasPrev) {
      tr = c.high - c.low;
      cursor.hasPrev = true;
    } else {
      const pc = cursor.prevClose;
      tr = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    }
    cursor.prevClose = c.close;

    if (!Number.isFinite(tr)) {
      out[i] = NaN;
      continue;
    }
    if (Number.isNaN(rma.val)) {
      rma.seedSum += tr;
      rma.seedCount++;
      if (rma.seedCount === len) {
        rma.val = rma.seedSum / len;
        out[i] = rma.val;
      } else {
        out[i] = NaN;
      }
    } else {
      rma.val = alpha * tr + oneMinusAlpha * rma.val;
      out[i] = rma.val;
    }
  }
  return out;
}

export interface RsiCursor {
  hasPrev: boolean;
  prevVal: number;
  gainRma: EmaRmaCursor;
  lossRma: EmaRmaCursor;
}

export function createRsiCursor(): RsiCursor {
  return {
    hasPrev: false,
    prevVal: NaN,
    gainRma: createEmaRmaCursor(),
    lossRma: createEmaRmaCursor(),
  };
}

export function rsiChunk(
  source: ArrayLike<number>,
  startIdx: number,
  length: number,
  cursor: RsiCursor,
  outBuffer?: number[]
): number[] {
  const len = Math.max(1, Math.floor(length));
  const n = source.length;
  const out = outBuffer && outBuffer.length === n ? outBuffer : new Array<number>(n).fill(NaN);
  const alpha = 1 / len;
  const oneMinusAlpha = 1 - alpha;
  const gRma = cursor.gainRma;
  const lRma = cursor.lossRma;

  for (let i = startIdx; i < n; i++) {
    const val = source[i];
    let gVal = NaN;
    let lVal = NaN;
    if (cursor.hasPrev && Number.isFinite(val) && Number.isFinite(cursor.prevVal)) {
      const ch = val - cursor.prevVal;
      const g = ch > 0 ? ch : 0;
      const l = ch < 0 ? -ch : 0;

      if (Number.isNaN(gRma.val)) {
        gRma.seedSum += g;
        gRma.seedCount++;
        if (gRma.seedCount === len) {
          gRma.val = gRma.seedSum / len;
          gVal = gRma.val;
        }
      } else {
        gRma.val = alpha * g + oneMinusAlpha * gRma.val;
        gVal = gRma.val;
      }

      if (Number.isNaN(lRma.val)) {
        lRma.seedSum += l;
        lRma.seedCount++;
        if (lRma.seedCount === len) {
          lRma.val = lRma.seedSum / len;
          lVal = lRma.val;
        }
      } else {
        lRma.val = alpha * l + oneMinusAlpha * lRma.val;
        lVal = lRma.val;
      }
    }
    cursor.prevVal = val;
    cursor.hasPrev = true;

    if (!Number.isFinite(gVal) || !Number.isFinite(lVal)) {
      out[i] = NaN;
    } else if (lVal === 0) {
      out[i] = gVal === 0 ? 50 : 100;
    } else if (gVal === 0) {
      out[i] = 0;
    } else {
      out[i] = 100 - 100 / (1 + gVal / lVal);
    }
  }
  return out;
}

export interface MacdCursor {
  fast: EmaRmaCursor;
  slow: EmaRmaCursor;
  sig: EmaRmaCursor;
}

export function createMacdCursor(): MacdCursor {
  return {
    fast: createEmaRmaCursor(),
    slow: createEmaRmaCursor(),
    sig: createEmaRmaCursor(),
  };
}

export function macdChunk(
  source: ArrayLike<number>,
  startIdx: number,
  fastLen: number,
  slowLen: number,
  sigLen: number,
  cursor: MacdCursor,
  outBuffers?: [number[], number[], number[]]
): [number[], number[], number[]] {
  const n = source.length;
  const macdLine =
    outBuffers && outBuffers[0].length === n ? outBuffers[0] : new Array<number>(n).fill(NaN);
  const signalLine =
    outBuffers && outBuffers[1].length === n ? outBuffers[1] : new Array<number>(n).fill(NaN);
  const histLine =
    outBuffers && outBuffers[2].length === n ? outBuffers[2] : new Array<number>(n).fill(NaN);

  const fLen = Math.max(1, Math.floor(fastLen));
  const sLen = Math.max(1, Math.floor(slowLen));
  const gLen = Math.max(1, Math.floor(sigLen));

  const fAlpha = 2 / (fLen + 1);
  const fOneMinus = 1 - fAlpha;
  const sAlpha = 2 / (sLen + 1);
  const sOneMinus = 1 - sAlpha;
  const gAlpha = 2 / (gLen + 1);
  const gOneMinus = 1 - gAlpha;

  for (let i = startIdx; i < n; i++) {
    const val = source[i];
    let fVal = NaN;
    let sVal = NaN;
    if (Number.isFinite(val)) {
      if (Number.isNaN(cursor.fast.val)) {
        cursor.fast.seedSum += val;
        cursor.fast.seedCount++;
        if (cursor.fast.seedCount === fLen) {
          cursor.fast.val = cursor.fast.seedSum / fLen;
          fVal = cursor.fast.val;
        }
      } else {
        cursor.fast.val = fAlpha * val + fOneMinus * cursor.fast.val;
        fVal = cursor.fast.val;
      }

      if (Number.isNaN(cursor.slow.val)) {
        cursor.slow.seedSum += val;
        cursor.slow.seedCount++;
        if (cursor.slow.seedCount === sLen) {
          cursor.slow.val = cursor.slow.seedSum / sLen;
          sVal = cursor.slow.val;
        }
      } else {
        cursor.slow.val = sAlpha * val + sOneMinus * cursor.slow.val;
        sVal = cursor.slow.val;
      }
    }

    const mVal = Number.isFinite(fVal) && Number.isFinite(sVal) ? fVal - sVal : NaN;
    macdLine[i] = mVal;

    let sigVal = NaN;
    if (Number.isFinite(mVal)) {
      if (Number.isNaN(cursor.sig.val)) {
        cursor.sig.seedSum += mVal;
        cursor.sig.seedCount++;
        if (cursor.sig.seedCount === gLen) {
          cursor.sig.val = cursor.sig.seedSum / gLen;
          sigVal = cursor.sig.val;
        }
      } else {
        cursor.sig.val = gAlpha * mVal + gOneMinus * cursor.sig.val;
        sigVal = cursor.sig.val;
      }
    }
    signalLine[i] = sigVal;
    histLine[i] = Number.isFinite(mVal) && Number.isFinite(sigVal) ? mVal - sigVal : NaN;
  }

  return [macdLine, signalLine, histLine];
}

export interface SupertrendCursor {
  atr: AtrCursor;
  hasPrevCandle: boolean;
  prevClose: number;
  prevUpper: number;
  prevLower: number;
  prevDir: number;
}

export function createSupertrendCursor(): SupertrendCursor {
  return {
    atr: createAtrCursor(),
    hasPrevCandle: false,
    prevClose: NaN,
    prevUpper: NaN,
    prevLower: NaN,
    prevDir: 1,
  };
}

export function supertrendChunk(
  candles: Candle[],
  startIdx: number,
  factor: number,
  atrPeriod: number,
  cursor: SupertrendCursor,
  outBuffers?: [number[], number[]]
): [number[], number[]] {
  const n = candles.length;
  const st = outBuffers && outBuffers[0].length === n ? outBuffers[0] : new Array<number>(n).fill(NaN);
  const dir = outBuffers && outBuffers[1].length === n ? outBuffers[1] : new Array<number>(n).fill(1);
  const atrArr = atrChunk(candles, startIdx, atrPeriod, cursor.atr);

  for (let i = startIdx; i < n; i++) {
    const c = candles[i];
    const prevClose = cursor.hasPrevCandle ? cursor.prevClose : c.close;
    cursor.prevClose = c.close;
    cursor.hasPrevCandle = true;

    const a = atrArr[i];
    if (!Number.isFinite(a)) {
      st[i] = NaN;
      dir[i] = 1;
      continue;
    }

    const hl2 = (c.high + c.low) * 0.5;
    const rawUpper = hl2 + factor * a;
    const rawLower = hl2 - factor * a;

    const upper =
      Number.isFinite(cursor.prevUpper) && (rawUpper < cursor.prevUpper || prevClose > cursor.prevUpper)
        ? rawUpper
        : Number.isFinite(cursor.prevUpper)
          ? cursor.prevUpper
          : rawUpper;
    const lower =
      Number.isFinite(cursor.prevLower) && (rawLower > cursor.prevLower || prevClose < cursor.prevLower)
        ? rawLower
        : Number.isFinite(cursor.prevLower)
          ? cursor.prevLower
          : rawLower;

    let curDir = cursor.prevDir;
    if (curDir === -1 && c.close < lower) curDir = 1;
    else if (curDir === 1 && c.close > upper) curDir = -1;

    st[i] = curDir === -1 ? lower : upper;
    dir[i] = curDir;

    cursor.prevUpper = upper;
    cursor.prevLower = lower;
    cursor.prevDir = curDir;
  }

  return [st, dir];
}

export interface CumCursor {
  acc: number;
}

export function createCumCursor(): CumCursor {
  return { acc: 0 };
}

export function cumChunk(
  source: ArrayLike<number>,
  startIdx: number,
  cursor: CumCursor,
  outBuffer?: number[]
): number[] {
  const n = source.length;
  const out = outBuffer && outBuffer.length === n ? outBuffer : new Array<number>(n).fill(NaN);
  for (let i = startIdx; i < n; i++) {
    const v = source[i];
    if (Number.isFinite(v)) cursor.acc += v;
    out[i] = cursor.acc;
  }
  return out;
}

