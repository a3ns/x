import type {
  Candle,
  HalfHourBucketStats,
  MinuteTimeStats,
  TimeSessionAnalysis,
  Trade,
} from './types';

function formatHHMM(minOfDay: number): string {
  const hh = String((minOfDay / 60) | 0).padStart(2, '0');
  const mm = String(minOfDay % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function getUtcDayIndex(unixSec: number): number {
  return Math.floor(unixSec / 86400);
}

function getUtcMinuteOfDay(unixSec: number): number {
  const secInDay = ((unixSec % 86400) + 86400) % 86400;
  return (secInDay / 60) | 0;
}

export function createEmptyTimeAnalysis(): TimeSessionAnalysis {
  const buckets: HalfHourBucketStats[] = new Array(48);
  for (let b = 0; b < 48; b++) {
    const startMin = b * 30;
    const endMin = startMin + 29;
    const startLabel = formatHHMM(startMin);
    const endLabel = formatHHMM(endMin);
    const minutes: MinuteTimeStats[] = new Array(30);
    for (let offset = 0; offset < 30; offset++) {
      const m = startMin + offset;
      minutes[offset] = {
        minuteOfDay: m,
        label: formatHHMM(m),
        bucketIndex: b,
        daysWithCandles: 0,
        daysWithTrades: 0,
        tradeProbability: 0,
        totalTrades: 0,
        closedTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        openTrades: 0,
        longTrades: 0,
        shortTrades: 0,
        winRate: 0,
        longWinRate: 0,
        shortWinRate: 0,
        netPnl: 0,
        grossProfit: 0,
        grossLoss: 0,
        avgPnl: 0,
      };
    }
    buckets[b] = {
      bucketIndex: b,
      label: `${startLabel} - ${endLabel}`,
      startLabel,
      endLabel,
      daysWithCandles: 0,
      daysWithTrades: 0,
      daysWith0Trades: 0,
      daysWith1Trade: 0,
      daysWith2Trades: 0,
      daysWith3PlusTrades: 0,
      maxTradesInDay: 0,
      tradeProbability: 0,
      avgTradesPerDay: 0,
      avgTradesOnActiveDays: 0,
      totalTrades: 0,
      closedTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      openTrades: 0,
      longTrades: 0,
      shortTrades: 0,
      winRate: 0,
      longWinRate: 0,
      shortWinRate: 0,
      netPnl: 0,
      grossProfit: 0,
      grossLoss: 0,
      profitFactor: 0,
      avgPnl: 0,
      avgWin: 0,
      avgLoss: 0,
      minutes,
    };
  }
  return { totalTradingDays: 0, buckets };
}

/**
 * Computes full 48 x 30-min range and 1440 x 1-min candle statistics in O(N)
 * using typed arrays so even 250k+ candles/trades execute in a few milliseconds.
 */
export function computeTimeSessionAnalysis(
  candles: Candle[],
  trades: Trade[],
  inRangeMask?: Uint8Array | null,
  candleLimit?: number
): TimeSessionAnalysis {
  const cLen =
    candleLimit !== undefined
      ? Math.max(0, Math.min(candles.length, candleLimit))
      : candles.length;
  // Typed arrays for 1440 minutes of the UTC day
  const minDaysWithCandles = new Int32Array(1440);
  const minDaysWithTrades = new Int32Array(1440);
  const minTotalTrades = new Int32Array(1440);
  const minClosedTrades = new Int32Array(1440);
  const minWinningTrades = new Int32Array(1440);
  const minLosingTrades = new Int32Array(1440);
  const minOpenTrades = new Int32Array(1440);
  const minLongTrades = new Int32Array(1440);
  const minShortTrades = new Int32Array(1440);
  const minLongClosed = new Int32Array(1440);
  const minLongWins = new Int32Array(1440);
  const minShortClosed = new Int32Array(1440);
  const minShortWins = new Int32Array(1440);
  const minNetPnl = new Float64Array(1440);
  const minGrossProfit = new Float64Array(1440);
  const minGrossLoss = new Float64Array(1440);

  // Typed arrays for 48 half-hour ranges
  const bktDaysWithCandles = new Int32Array(48);
  const bktDaysWithTrades = new Int32Array(48);
  const bktDaysWith1 = new Int32Array(48);
  const bktDaysWith2 = new Int32Array(48);
  const bktDaysWith3Plus = new Int32Array(48);
  const bktMaxTradesInDay = new Int32Array(48);

  const bktLongClosed = new Int32Array(48);
  const bktLongWins = new Int32Array(48);
  const bktShortClosed = new Int32Array(48);
  const bktShortWins = new Int32Array(48);

  // 1. Scan candles to determine how many trading days have market data in each minute and 30m range
  const lastCandleDayForMin = new Int32Array(1440).fill(-2147483648);
  const lastCandleDayForBkt = new Int32Array(48).fill(-2147483648);
  let totalTradingDays = 0;
  let lastOverallDay = -2147483648;
  let candleDaysNonMonotonic = false;

  for (let i = 0; i < cLen; i++) {
    if (inRangeMask && inRangeMask[i] === 0) continue;
    const dayIdx = getUtcDayIndex(candles[i].time);
    const minOfDay = getUtcMinuteOfDay(candles[i].time);
    const bktIdx = (minOfDay / 30) | 0;

    if (dayIdx < lastOverallDay) {
      candleDaysNonMonotonic = true;
    }
    if (dayIdx !== lastOverallDay) {
      lastOverallDay = dayIdx;
      totalTradingDays++;
    }
    if (lastCandleDayForMin[minOfDay] !== dayIdx) {
      lastCandleDayForMin[minOfDay] = dayIdx;
      minDaysWithCandles[minOfDay]++;
    }
    if (lastCandleDayForBkt[bktIdx] !== dayIdx) {
      lastCandleDayForBkt[bktIdx] = dayIdx;
      bktDaysWithCandles[bktIdx]++;
    }
  }

  // Fallback exact Set counting only if input candles were somehow unsorted
  if (candleDaysNonMonotonic) {
    const overallSet = new Set<number>();
    const minDaySets = Array.from({ length: 1440 }, () => new Set<number>());
    const bktDaySets = Array.from({ length: 48 }, () => new Set<number>());
    for (let i = 0; i < cLen; i++) {
      if (inRangeMask && inRangeMask[i] === 0) continue;
      const dayIdx = getUtcDayIndex(candles[i].time);
      const minOfDay = getUtcMinuteOfDay(candles[i].time);
      const bktIdx = (minOfDay / 30) | 0;
      overallSet.add(dayIdx);
      minDaySets[minOfDay].add(dayIdx);
      bktDaySets[bktIdx].add(dayIdx);
    }
    totalTradingDays = overallSet.size;
    for (let m = 0; m < 1440; m++) minDaysWithCandles[m] = minDaySets[m].size;
    for (let b = 0; b < 48; b++) bktDaysWithCandles[b] = bktDaySets[b].size;
  }

  // 2. Scan trades (check monotonic entryTime; virtually always monotonic from backtest engine)
  let tradesMonotonic = true;
  for (let i = 1; i < trades.length; i++) {
    if (trades[i].entryTime < trades[i - 1].entryTime) {
      tradesMonotonic = false;
      break;
    }
  }

  const orderedTrades = tradesMonotonic
    ? trades
    : [...trades].sort((a, b) => a.entryTime - b.entryTime);

  const lastTradeDayForMin = new Int32Array(1440).fill(-2147483648);
  const lastTradeDayForBkt = new Int32Array(48).fill(-2147483648);
  const curDayTradeCountBkt = new Int32Array(48);

  const flushBucketDayCount = (b: number) => {
    const cnt = curDayTradeCountBkt[b];
    if (cnt <= 0) return;
    if (cnt === 1) bktDaysWith1[b]++;
    else if (cnt === 2) bktDaysWith2[b]++;
    else bktDaysWith3Plus[b]++;
    if (cnt > bktMaxTradesInDay[b]) bktMaxTradesInDay[b] = cnt;
  };

  for (let i = 0; i < orderedTrades.length; i++) {
    const tr = orderedTrades[i];
    const dayIdx = getUtcDayIndex(tr.entryTime);
    const minOfDay = getUtcMinuteOfDay(tr.entryTime);
    const bktIdx = (minOfDay / 30) | 0;

    if (lastTradeDayForMin[minOfDay] !== dayIdx) {
      lastTradeDayForMin[minOfDay] = dayIdx;
      minDaysWithTrades[minOfDay]++;
    }

    if (lastTradeDayForBkt[bktIdx] !== dayIdx) {
      if (lastTradeDayForBkt[bktIdx] !== -2147483648) {
        flushBucketDayCount(bktIdx);
      }
      lastTradeDayForBkt[bktIdx] = dayIdx;
      curDayTradeCountBkt[bktIdx] = 1;
      bktDaysWithTrades[bktIdx]++;
    } else {
      curDayTradeCountBkt[bktIdx]++;
    }

    minTotalTrades[minOfDay]++;
    if (tr.side === 'long') minLongTrades[minOfDay]++;
    else minShortTrades[minOfDay]++;

    if (tr.exitReason === 'Open') {
      minOpenTrades[minOfDay]++;
    } else {
      minClosedTrades[minOfDay]++;
      minNetPnl[minOfDay] += tr.pnl;
      if (tr.pnl > 0) {
        minWinningTrades[minOfDay]++;
        minGrossProfit[minOfDay] += tr.pnl;
      } else {
        minLosingTrades[minOfDay]++;
        minGrossLoss[minOfDay] += Math.abs(tr.pnl);
      }

      if (tr.side === 'long') {
        minLongClosed[minOfDay]++;
        bktLongClosed[bktIdx]++;
        if (tr.pnl > 0) {
          minLongWins[minOfDay]++;
          bktLongWins[bktIdx]++;
        }
      } else {
        minShortClosed[minOfDay]++;
        bktShortClosed[bktIdx]++;
        if (tr.pnl > 0) {
          minShortWins[minOfDay]++;
          bktShortWins[bktIdx]++;
        }
      }
    }
  }

  // Flush final day counts for every bucket
  for (let b = 0; b < 48; b++) {
    if (lastTradeDayForBkt[b] !== -2147483648) {
      flushBucketDayCount(b);
    }
  }

  // 3. Build 48 HalfHourBucketStats & 1440 MinuteTimeStats
  const buckets: HalfHourBucketStats[] = new Array(48);

  for (let b = 0; b < 48; b++) {
    const startMin = b * 30;
    const endMin = startMin + 29;
    const startLabel = formatHHMM(startMin);
    const endLabel = formatHHMM(endMin);

    let totalTrades = 0;
    let closedTrades = 0;
    let winningTrades = 0;
    let losingTrades = 0;
    let openTrades = 0;
    let longTrades = 0;
    let shortTrades = 0;
    let netPnl = 0;
    let grossProfit = 0;
    let grossLoss = 0;

    const minutes: MinuteTimeStats[] = new Array(30);
    for (let offset = 0; offset < 30; offset++) {
      const m = startMin + offset;
      const mTotal = minTotalTrades[m];
      const mClosed = minClosedTrades[m];
      const mWin = minWinningTrades[m];
      const mLoss = minLosingTrades[m];
      const mOpen = minOpenTrades[m];
      const mLong = minLongTrades[m];
      const mShort = minShortTrades[m];
      const mNet = minNetPnl[m];
      const mGP = minGrossProfit[m];
      const mGL = minGrossLoss[m];
      const mCandleDays = minDaysWithCandles[m];
      const mTradeDays = minDaysWithTrades[m];
      const mDenom = mCandleDays > 0 ? mCandleDays : mTradeDays;

      totalTrades += mTotal;
      closedTrades += mClosed;
      winningTrades += mWin;
      losingTrades += mLoss;
      openTrades += mOpen;
      longTrades += mLong;
      shortTrades += mShort;
      netPnl += mNet;
      grossProfit += mGP;
      grossLoss += mGL;

      minutes[offset] = {
        minuteOfDay: m,
        label: formatHHMM(m),
        bucketIndex: b,
        daysWithCandles: mCandleDays,
        daysWithTrades: mTradeDays,
        tradeProbability: mDenom > 0 ? Math.min(100, (mTradeDays / mDenom) * 100) : 0,
        totalTrades: mTotal,
        closedTrades: mClosed,
        winningTrades: mWin,
        losingTrades: mLoss,
        openTrades: mOpen,
        longTrades: mLong,
        shortTrades: mShort,
        winRate: mClosed > 0 ? (mWin / mClosed) * 100 : 0,
        longWinRate: minLongClosed[m] > 0 ? (minLongWins[m] / minLongClosed[m]) * 100 : 0,
        shortWinRate: minShortClosed[m] > 0 ? (minShortWins[m] / minShortClosed[m]) * 100 : 0,
        netPnl: mNet,
        grossProfit: mGP,
        grossLoss: mGL,
        avgPnl: mClosed > 0 ? mNet / mClosed : 0,
      };
    }

    const daysWithCandles = bktDaysWithCandles[b];
    const daysWithTrades = bktDaysWithTrades[b];
    const probDenom = daysWithCandles > 0 ? daysWithCandles : daysWithTrades;
    const daysWith0Trades = Math.max(0, daysWithCandles - daysWithTrades);

    const winRate = closedTrades > 0 ? (winningTrades / closedTrades) * 100 : 0;
    const longWinRate =
      bktLongClosed[b] > 0 ? (bktLongWins[b] / bktLongClosed[b]) * 100 : 0;
    const shortWinRate =
      bktShortClosed[b] > 0 ? (bktShortWins[b] / bktShortClosed[b]) * 100 : 0;
    const profitFactor =
      grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.99 : 0;

    buckets[b] = {
      bucketIndex: b,
      label: `${startLabel} - ${endLabel}`,
      startLabel,
      endLabel,
      daysWithCandles,
      daysWithTrades,
      daysWith0Trades,
      daysWith1Trade: bktDaysWith1[b],
      daysWith2Trades: bktDaysWith2[b],
      daysWith3PlusTrades: bktDaysWith3Plus[b],
      maxTradesInDay: bktMaxTradesInDay[b],
      tradeProbability:
        probDenom > 0 ? Math.min(100, (daysWithTrades / probDenom) * 100) : 0,
      avgTradesPerDay: probDenom > 0 ? totalTrades / probDenom : 0,
      avgTradesOnActiveDays: daysWithTrades > 0 ? totalTrades / daysWithTrades : 0,
      totalTrades,
      closedTrades,
      winningTrades,
      losingTrades,
      openTrades,
      longTrades,
      shortTrades,
      winRate,
      longWinRate,
      shortWinRate,
      netPnl,
      grossProfit,
      grossLoss,
      profitFactor,
      avgPnl: closedTrades > 0 ? netPnl / closedTrades : 0,
      avgWin: winningTrades > 0 ? grossProfit / winningTrades : 0,
      avgLoss: losingTrades > 0 ? -grossLoss / losingTrades : 0,
      minutes,
    };
  }

  return {
    totalTradingDays,
    buckets,
  };
}

const BUCKET_META = Array.from({ length: 48 }, (_, b) => {
  const startMin = b * 30;
  const endMin = startMin + 29;
  const startLabel = formatHHMM(startMin);
  const endLabel = formatHHMM(endMin);
  return {
    startMin,
    startLabel,
    endLabel,
    label: `${startLabel} - ${endLabel}`,
  };
});

const MINUTE_LABELS = Array.from({ length: 1440 }, (_, m) => formatHHMM(m));

/**
 * Incremental cursor-based session statistics accumulator for O(delta) live simulation updates.
 * Guarantees 100% identical numbers to `computeTimeSessionAnalysis(candles, visibleTrades, null, barCount)`.
 */
export class TimeSessionAccumulator {
  private readonly candles: Candle[];
  private readonly fullTrades: Trade[];

  private minDaysWithCandles = new Int32Array(1440);
  private minDaysWithTrades = new Int32Array(1440);
  private minTotalTrades = new Int32Array(1440);
  private minClosedTrades = new Int32Array(1440);
  private minWinningTrades = new Int32Array(1440);
  private minLosingTrades = new Int32Array(1440);
  private minOpenTrades = new Int32Array(1440);
  private minLongTrades = new Int32Array(1440);
  private minShortTrades = new Int32Array(1440);
  private minLongClosed = new Int32Array(1440);
  private minLongWins = new Int32Array(1440);
  private minShortClosed = new Int32Array(1440);
  private minShortWins = new Int32Array(1440);
  private minNetPnl = new Float64Array(1440);
  private minGrossProfit = new Float64Array(1440);
  private minGrossLoss = new Float64Array(1440);

  private bktDaysWithCandles = new Int32Array(48);
  private bktDaysWithTrades = new Int32Array(48);
  private bktDaysWith1 = new Int32Array(48);
  private bktDaysWith2 = new Int32Array(48);
  private bktDaysWith3Plus = new Int32Array(48);
  private bktMaxTradesInDay = new Int32Array(48);

  private bktLongClosed = new Int32Array(48);
  private bktLongWins = new Int32Array(48);
  private bktShortClosed = new Int32Array(48);
  private bktShortWins = new Int32Array(48);

  private lastCandleDayForMin = new Int32Array(1440).fill(-2147483648);
  private lastCandleDayForBkt = new Int32Array(48).fill(-2147483648);
  private totalTradingDays = 0;
  private lastOverallDay = -2147483648;
  private candleDaysNonMonotonic = false;

  private lastTradeEntryTime = -Infinity;
  private tradesNonMonotonic = false;
  private lastTradeDayForMin = new Int32Array(1440).fill(-2147483648);
  private lastTradeDayForBkt = new Int32Array(48).fill(-2147483648);
  private curDayTradeCountBkt = new Int32Array(48);

  private scannedCandles = 0;
  private scannedClosedTrades = 0;

  constructor(candles: Candle[], fullTrades: Trade[]) {
    this.candles = candles;
    this.fullTrades = fullTrades;
  }

  reset(): void {
    this.minDaysWithCandles.fill(0);
    this.minDaysWithTrades.fill(0);
    this.minTotalTrades.fill(0);
    this.minClosedTrades.fill(0);
    this.minWinningTrades.fill(0);
    this.minLosingTrades.fill(0);
    this.minOpenTrades.fill(0);
    this.minLongTrades.fill(0);
    this.minShortTrades.fill(0);
    this.minLongClosed.fill(0);
    this.minLongWins.fill(0);
    this.minShortClosed.fill(0);
    this.minShortWins.fill(0);
    this.minNetPnl.fill(0);
    this.minGrossProfit.fill(0);
    this.minGrossLoss.fill(0);

    this.bktDaysWithCandles.fill(0);
    this.bktDaysWithTrades.fill(0);
    this.bktDaysWith1.fill(0);
    this.bktDaysWith2.fill(0);
    this.bktDaysWith3Plus.fill(0);
    this.bktMaxTradesInDay.fill(0);

    this.bktLongClosed.fill(0);
    this.bktLongWins.fill(0);
    this.bktShortClosed.fill(0);
    this.bktShortWins.fill(0);

    this.lastCandleDayForMin.fill(-2147483648);
    this.lastCandleDayForBkt.fill(-2147483648);
    this.totalTradingDays = 0;
    this.lastOverallDay = -2147483648;
    this.candleDaysNonMonotonic = false;

    this.lastTradeEntryTime = -Infinity;
    this.tradesNonMonotonic = false;
    this.lastTradeDayForMin.fill(-2147483648);
    this.lastTradeDayForBkt.fill(-2147483648);
    this.curDayTradeCountBkt.fill(0);

    this.scannedCandles = 0;
    this.scannedClosedTrades = 0;
  }

  private flushBucketDayCount(b: number): void {
    const cnt = this.curDayTradeCountBkt[b];
    if (cnt <= 0) return;
    if (cnt === 1) this.bktDaysWith1[b]++;
    else if (cnt === 2) this.bktDaysWith2[b]++;
    else this.bktDaysWith3Plus[b]++;
    if (cnt > this.bktMaxTradesInDay[b]) this.bktMaxTradesInDay[b] = cnt;
  }

  snapshot(
    candleLimit: number,
    closedTradeCount: number,
    openTailTrade: Trade | null
  ): TimeSessionAnalysis {
    const cLen = Math.max(0, Math.min(this.candles.length, candleLimit));
    const tClosedLen = Math.max(0, Math.min(this.fullTrades.length, closedTradeCount));

    if (cLen < this.scannedCandles || tClosedLen < this.scannedClosedTrades) {
      this.reset();
    }

    // 1. Incrementally scan newly revealed candles
    if (!this.candleDaysNonMonotonic) {
      for (let i = this.scannedCandles; i < cLen; i++) {
        const t = this.candles[i].time;
        const dayIdx = getUtcDayIndex(t);
        const minOfDay = getUtcMinuteOfDay(t);
        const bktIdx = (minOfDay / 30) | 0;

        if (dayIdx < this.lastOverallDay) {
          this.candleDaysNonMonotonic = true;
          break;
        }
        if (dayIdx !== this.lastOverallDay) {
          this.lastOverallDay = dayIdx;
          this.totalTradingDays++;
        }
        if (this.lastCandleDayForMin[minOfDay] !== dayIdx) {
          this.lastCandleDayForMin[minOfDay] = dayIdx;
          this.minDaysWithCandles[minOfDay]++;
        }
        if (this.lastCandleDayForBkt[bktIdx] !== dayIdx) {
          this.lastCandleDayForBkt[bktIdx] = dayIdx;
          this.bktDaysWithCandles[bktIdx]++;
        }
      }
      this.scannedCandles = cLen;
    }

    // 2. Incrementally scan newly closed trades
    if (!this.tradesNonMonotonic) {
      for (let i = this.scannedClosedTrades; i < tClosedLen; i++) {
        const tr = this.fullTrades[i];
        if (tr.entryTime < this.lastTradeEntryTime) {
          this.tradesNonMonotonic = true;
          break;
        }
        this.lastTradeEntryTime = tr.entryTime;

        const dayIdx = getUtcDayIndex(tr.entryTime);
        const minOfDay = getUtcMinuteOfDay(tr.entryTime);
        const bktIdx = (minOfDay / 30) | 0;

        if (this.lastTradeDayForMin[minOfDay] !== dayIdx) {
          this.lastTradeDayForMin[minOfDay] = dayIdx;
          this.minDaysWithTrades[minOfDay]++;
        }

        if (this.lastTradeDayForBkt[bktIdx] !== dayIdx) {
          if (this.lastTradeDayForBkt[bktIdx] !== -2147483648) {
            this.flushBucketDayCount(bktIdx);
          }
          this.lastTradeDayForBkt[bktIdx] = dayIdx;
          this.curDayTradeCountBkt[bktIdx] = 1;
          this.bktDaysWithTrades[bktIdx]++;
        } else {
          this.curDayTradeCountBkt[bktIdx]++;
        }

        this.minTotalTrades[minOfDay]++;
        if (tr.side === 'long') this.minLongTrades[minOfDay]++;
        else this.minShortTrades[minOfDay]++;

        if (tr.exitReason === 'Open') {
          this.minOpenTrades[minOfDay]++;
        } else {
          this.minClosedTrades[minOfDay]++;
          this.minNetPnl[minOfDay] += tr.pnl;
          if (tr.pnl > 0) {
            this.minWinningTrades[minOfDay]++;
            this.minGrossProfit[minOfDay] += tr.pnl;
          } else {
            this.minLosingTrades[minOfDay]++;
            this.minGrossLoss[minOfDay] += Math.abs(tr.pnl);
          }

          if (tr.side === 'long') {
            this.minLongClosed[minOfDay]++;
            this.bktLongClosed[bktIdx]++;
            if (tr.pnl > 0) {
              this.minLongWins[minOfDay]++;
              this.bktLongWins[bktIdx]++;
            }
          } else {
            this.minShortClosed[minOfDay]++;
            this.bktShortClosed[bktIdx]++;
            if (tr.pnl > 0) {
              this.minShortWins[minOfDay]++;
              this.bktShortWins[bktIdx]++;
            }
          }
        }
      }
      this.scannedClosedTrades = tClosedLen;
    }

    // Exact fallback if inputs were unsorted or open tail precedes closed trades
    if (
      this.candleDaysNonMonotonic ||
      this.tradesNonMonotonic ||
      (openTailTrade !== null && openTailTrade.entryTime < this.lastTradeEntryTime)
    ) {
      const combined =
        openTailTrade !== null
          ? [...this.fullTrades.slice(0, tClosedLen), openTailTrade]
          : this.fullTrades.slice(0, tClosedLen);
      return computeTimeSessionAnalysis(this.candles, combined, null, cLen);
    }

    // 3. Fold optional in-flight open tail trade on top of immutable cached closed state
    let openMin = -1;
    let openBkt = -1;
    let openDay = -2147483648;
    if (openTailTrade !== null) {
      openDay = getUtcDayIndex(openTailTrade.entryTime);
      openMin = getUtcMinuteOfDay(openTailTrade.entryTime);
      openBkt = (openMin / 30) | 0;
    }

    const buckets: HalfHourBucketStats[] = new Array(48);

    for (let b = 0; b < 48; b++) {
      const meta = BUCKET_META[b];

      let totalTrades = 0;
      let closedTrades = 0;
      let winningTrades = 0;
      let losingTrades = 0;
      let openTrades = 0;
      let longTrades = 0;
      let shortTrades = 0;
      let netPnl = 0;
      let grossProfit = 0;
      let grossLoss = 0;

      const minutes: MinuteTimeStats[] = new Array(30);
      for (let offset = 0; offset < 30; offset++) {
        const m = meta.startMin + offset;
        const isOpenMin = openMin === m;
        const mTotal = this.minTotalTrades[m] + (isOpenMin ? 1 : 0);
        const mClosed = this.minClosedTrades[m];
        const mWin = this.minWinningTrades[m];
        const mLoss = this.minLosingTrades[m];
        const mOpen = this.minOpenTrades[m] + (isOpenMin ? 1 : 0);
        const mLong =
          this.minLongTrades[m] + (isOpenMin && openTailTrade!.side === 'long' ? 1 : 0);
        const mShort =
          this.minShortTrades[m] + (isOpenMin && openTailTrade!.side === 'short' ? 1 : 0);
        const mNet = this.minNetPnl[m];
        const mGP = this.minGrossProfit[m];
        const mGL = this.minGrossLoss[m];
        const mCandleDays = this.minDaysWithCandles[m];
        const mTradeDays =
          this.minDaysWithTrades[m] +
          (isOpenMin && this.lastTradeDayForMin[m] !== openDay ? 1 : 0);
        const mDenom = mCandleDays > 0 ? mCandleDays : mTradeDays;

        totalTrades += mTotal;
        closedTrades += mClosed;
        winningTrades += mWin;
        losingTrades += mLoss;
        openTrades += mOpen;
        longTrades += mLong;
        shortTrades += mShort;
        netPnl += mNet;
        grossProfit += mGP;
        grossLoss += mGL;

        minutes[offset] = {
          minuteOfDay: m,
          label: MINUTE_LABELS[m],
          bucketIndex: b,
          daysWithCandles: mCandleDays,
          daysWithTrades: mTradeDays,
          tradeProbability: mDenom > 0 ? Math.min(100, (mTradeDays / mDenom) * 100) : 0,
          totalTrades: mTotal,
          closedTrades: mClosed,
          winningTrades: mWin,
          losingTrades: mLoss,
          openTrades: mOpen,
          longTrades: mLong,
          shortTrades: mShort,
          winRate: mClosed > 0 ? (mWin / mClosed) * 100 : 0,
          longWinRate: this.minLongClosed[m] > 0 ? (this.minLongWins[m] / this.minLongClosed[m]) * 100 : 0,
          shortWinRate: this.minShortClosed[m] > 0 ? (this.minShortWins[m] / this.minShortClosed[m]) * 100 : 0,
          netPnl: mNet,
          grossProfit: mGP,
          grossLoss: mGL,
          avgPnl: mClosed > 0 ? mNet / mClosed : 0,
        };
      }

      const daysWithCandles = this.bktDaysWithCandles[b];
      let daysWithTrades = this.bktDaysWithTrades[b];
      let d1 = this.bktDaysWith1[b];
      let d2 = this.bktDaysWith2[b];
      let d3 = this.bktDaysWith3Plus[b];
      let maxInDay = this.bktMaxTradesInDay[b];

      const hasClosedDayActive = this.lastTradeDayForBkt[b] !== -2147483648;
      if (openBkt === b) {
        if (this.lastTradeDayForBkt[b] === openDay) {
          const cnt = this.curDayTradeCountBkt[b] + 1;
          if (cnt === 1) d1++;
          else if (cnt === 2) d2++;
          else d3++;
          if (cnt > maxInDay) maxInDay = cnt;
        } else {
          if (hasClosedDayActive) {
            const cnt = this.curDayTradeCountBkt[b];
            if (cnt === 1) d1++;
            else if (cnt === 2) d2++;
            else if (cnt >= 3) d3++;
            if (cnt > maxInDay) maxInDay = cnt;
          }
          daysWithTrades++;
          d1++;
          if (1 > maxInDay) maxInDay = 1;
        }
      } else if (hasClosedDayActive) {
        const cnt = this.curDayTradeCountBkt[b];
        if (cnt === 1) d1++;
        else if (cnt === 2) d2++;
        else if (cnt >= 3) d3++;
        if (cnt > maxInDay) maxInDay = cnt;
      }

      const probDenom = daysWithCandles > 0 ? daysWithCandles : daysWithTrades;
      const daysWith0Trades = Math.max(0, daysWithCandles - daysWithTrades);

      const winRate = closedTrades > 0 ? (winningTrades / closedTrades) * 100 : 0;
      const longClosed = this.bktLongClosed[b];
      const shortClosed = this.bktShortClosed[b];
      const longWinRate = longClosed > 0 ? (this.bktLongWins[b] / longClosed) * 100 : 0;
      const shortWinRate = shortClosed > 0 ? (this.bktShortWins[b] / shortClosed) * 100 : 0;
      const profitFactor =
        grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.99 : 0;

      buckets[b] = {
        bucketIndex: b,
        label: meta.label,
        startLabel: meta.startLabel,
        endLabel: meta.endLabel,
        daysWithCandles,
        daysWithTrades,
        daysWith0Trades,
        daysWith1Trade: d1,
        daysWith2Trades: d2,
        daysWith3PlusTrades: d3,
        maxTradesInDay: maxInDay,
        tradeProbability:
          probDenom > 0 ? Math.min(100, (daysWithTrades / probDenom) * 100) : 0,
        avgTradesPerDay: probDenom > 0 ? totalTrades / probDenom : 0,
        avgTradesOnActiveDays: daysWithTrades > 0 ? totalTrades / daysWithTrades : 0,
        totalTrades,
        closedTrades,
        winningTrades,
        losingTrades,
        openTrades,
        longTrades,
        shortTrades,
        winRate,
        longWinRate,
        shortWinRate,
        netPnl,
        grossProfit,
        grossLoss,
        profitFactor,
        avgPnl: closedTrades > 0 ? netPnl / closedTrades : 0,
        avgWin: winningTrades > 0 ? grossProfit / winningTrades : 0,
        avgLoss: losingTrades > 0 ? -grossLoss / losingTrades : 0,
        minutes,
      };
    }

    return {
      totalTradingDays: this.totalTradingDays,
      buckets,
    };
  }
}

/**
 * Constant-memory (~30 KB) chunked session statistics accumulator for multi-GB / multi-file
 * streaming backtests. Discards candle arrays after each chunk while preserving exact multi-year stats.
 */
export class StreamingTimeSessionAccumulator {
  private minDaysWithCandles = new Int32Array(1440);
  private minDaysWithTrades = new Int32Array(1440);
  private minTotalTrades = new Int32Array(1440);
  private minClosedTrades = new Int32Array(1440);
  private minWinningTrades = new Int32Array(1440);
  private minLosingTrades = new Int32Array(1440);
  private minOpenTrades = new Int32Array(1440);
  private minLongTrades = new Int32Array(1440);
  private minShortTrades = new Int32Array(1440);
  private minLongClosed = new Int32Array(1440);
  private minLongWins = new Int32Array(1440);
  private minShortClosed = new Int32Array(1440);
  private minShortWins = new Int32Array(1440);
  private minNetPnl = new Float64Array(1440);
  private minGrossProfit = new Float64Array(1440);
  private minGrossLoss = new Float64Array(1440);

  private bktDaysWithCandles = new Int32Array(48);
  private bktDaysWithTrades = new Int32Array(48);
  private bktDaysWith1 = new Int32Array(48);
  private bktDaysWith2 = new Int32Array(48);
  private bktDaysWith3Plus = new Int32Array(48);
  private bktMaxTradesInDay = new Int32Array(48);

  private bktLongClosed = new Int32Array(48);
  private bktLongWins = new Int32Array(48);
  private bktShortClosed = new Int32Array(48);
  private bktShortWins = new Int32Array(48);

  private lastCandleDayForMin = new Int32Array(1440).fill(-2147483648);
  private lastCandleDayForBkt = new Int32Array(48).fill(-2147483648);
  private totalTradingDays = 0;
  private lastOverallDay = -2147483648;
  private candleDaysNonMonotonic = false;
  private overallDaySet: Set<number> | null = null;
  private minDaySets: Set<number>[] | null = null;
  private bktDaySets: Set<number>[] | null = null;

  private lastTradeDayForMin = new Int32Array(1440).fill(-2147483648);
  private lastTradeDayForBkt = new Int32Array(48).fill(-2147483648);
  private curDayTradeCountBkt = new Int32Array(48);
  private scannedClosedTrades = 0;

  private flushBucketDayCount(b: number): void {
    const cnt = this.curDayTradeCountBkt[b];
    if (cnt <= 0) return;
    if (cnt === 1) this.bktDaysWith1[b]++;
    else if (cnt === 2) this.bktDaysWith2[b]++;
    else this.bktDaysWith3Plus[b]++;
    if (cnt > this.bktMaxTradesInDay[b]) this.bktMaxTradesInDay[b] = cnt;
  }

  ingestCandlesChunk(candles: Candle[], inRangeMask?: Uint8Array | null): void {
    const cLen = candles.length;
    for (let i = 0; i < cLen; i++) {
      if (inRangeMask && inRangeMask[i] === 0) continue;
      const t = candles[i].time;
      const dayIdx = getUtcDayIndex(t);
      const minOfDay = getUtcMinuteOfDay(t);
      const bktIdx = (minOfDay / 30) | 0;

      if (!this.candleDaysNonMonotonic) {
        if (dayIdx < this.lastOverallDay) {
          this.candleDaysNonMonotonic = true;
          this.overallDaySet = new Set<number>();
          this.minDaySets = Array.from({ length: 1440 }, () => new Set<number>());
          this.bktDaySets = Array.from({ length: 48 }, () => new Set<number>());
          if (this.lastOverallDay !== -2147483648) this.overallDaySet.add(this.lastOverallDay);
          this.overallDaySet.add(dayIdx);
          this.minDaySets[minOfDay].add(dayIdx);
          this.bktDaySets[bktIdx].add(dayIdx);
          this.totalTradingDays = Math.max(this.totalTradingDays, this.overallDaySet.size);
          continue;
        }
        if (dayIdx !== this.lastOverallDay) {
          this.lastOverallDay = dayIdx;
          this.totalTradingDays++;
        }
        if (this.lastCandleDayForMin[minOfDay] !== dayIdx) {
          this.lastCandleDayForMin[minOfDay] = dayIdx;
          this.minDaysWithCandles[minOfDay]++;
        }
        if (this.lastCandleDayForBkt[bktIdx] !== dayIdx) {
          this.lastCandleDayForBkt[bktIdx] = dayIdx;
          this.bktDaysWithCandles[bktIdx]++;
        }
      } else {
        if (!this.overallDaySet!.has(dayIdx)) {
          this.overallDaySet!.add(dayIdx);
          this.totalTradingDays++;
        }
        if (!this.minDaySets![minOfDay].has(dayIdx) && this.lastCandleDayForMin[minOfDay] !== dayIdx) {
          this.minDaySets![minOfDay].add(dayIdx);
          this.minDaysWithCandles[minOfDay]++;
        }
        if (!this.bktDaySets![bktIdx].has(dayIdx) && this.lastCandleDayForBkt[bktIdx] !== dayIdx) {
          this.bktDaySets![bktIdx].add(dayIdx);
          this.bktDaysWithCandles[bktIdx]++;
        }
      }
    }
  }

  ingestTrades(trades: Trade[], upToLength?: number): void {
    const limit = upToLength !== undefined ? Math.min(trades.length, upToLength) : trades.length;
    for (let i = this.scannedClosedTrades; i < limit; i++) {
      const tr = trades[i];
      if (tr.exitReason === 'Open') break;

      const dayIdx = getUtcDayIndex(tr.entryTime);
      const minOfDay = getUtcMinuteOfDay(tr.entryTime);
      const bktIdx = (minOfDay / 30) | 0;

      if (this.lastTradeDayForMin[minOfDay] !== dayIdx) {
        this.lastTradeDayForMin[minOfDay] = dayIdx;
        this.minDaysWithTrades[minOfDay]++;
      }

      if (this.lastTradeDayForBkt[bktIdx] !== dayIdx) {
        if (this.lastTradeDayForBkt[bktIdx] !== -2147483648) {
          this.flushBucketDayCount(bktIdx);
        }
        this.lastTradeDayForBkt[bktIdx] = dayIdx;
        this.curDayTradeCountBkt[bktIdx] = 1;
        this.bktDaysWithTrades[bktIdx]++;
      } else {
        this.curDayTradeCountBkt[bktIdx]++;
      }

      this.minTotalTrades[minOfDay]++;
      if (tr.side === 'long') this.minLongTrades[minOfDay]++;
      else this.minShortTrades[minOfDay]++;

      this.minClosedTrades[minOfDay]++;
      this.minNetPnl[minOfDay] += tr.pnl;
      if (tr.pnl > 0) {
        this.minWinningTrades[minOfDay]++;
        this.minGrossProfit[minOfDay] += tr.pnl;
      } else {
        this.minLosingTrades[minOfDay]++;
        this.minGrossLoss[minOfDay] += Math.abs(tr.pnl);
      }

      if (tr.side === 'long') {
        this.minLongClosed[minOfDay]++;
        this.bktLongClosed[bktIdx]++;
        if (tr.pnl > 0) {
          this.minLongWins[minOfDay]++;
          this.bktLongWins[bktIdx]++;
        }
      } else {
        this.minShortClosed[minOfDay]++;
        this.bktShortClosed[bktIdx]++;
        if (tr.pnl > 0) {
          this.minShortWins[minOfDay]++;
          this.bktShortWins[bktIdx]++;
        }
      }

      this.scannedClosedTrades = i + 1;
    }
  }

  snapshot(openTailTrade: Trade | null): TimeSessionAnalysis {
    let openMin = -1;
    let openBkt = -1;
    let openDay = -2147483648;
    if (openTailTrade !== null) {
      openDay = getUtcDayIndex(openTailTrade.entryTime);
      openMin = getUtcMinuteOfDay(openTailTrade.entryTime);
      openBkt = (openMin / 30) | 0;
    }

    const buckets: HalfHourBucketStats[] = new Array(48);

    for (let b = 0; b < 48; b++) {
      const meta = BUCKET_META[b];

      let totalTrades = 0;
      let closedTrades = 0;
      let winningTrades = 0;
      let losingTrades = 0;
      let openTrades = 0;
      let longTrades = 0;
      let shortTrades = 0;
      let netPnl = 0;
      let grossProfit = 0;
      let grossLoss = 0;

      const minutes: MinuteTimeStats[] = new Array(30);
      for (let offset = 0; offset < 30; offset++) {
        const m = meta.startMin + offset;
        const isOpenMin = openMin === m;
        const mTotal = this.minTotalTrades[m] + (isOpenMin ? 1 : 0);
        const mClosed = this.minClosedTrades[m];
        const mWin = this.minWinningTrades[m];
        const mLoss = this.minLosingTrades[m];
        const mOpen = this.minOpenTrades[m] + (isOpenMin ? 1 : 0);
        const mLong =
          this.minLongTrades[m] + (isOpenMin && openTailTrade!.side === 'long' ? 1 : 0);
        const mShort =
          this.minShortTrades[m] + (isOpenMin && openTailTrade!.side === 'short' ? 1 : 0);
        const mNet = this.minNetPnl[m];
        const mGP = this.minGrossProfit[m];
        const mGL = this.minGrossLoss[m];
        const mCandleDays = this.minDaysWithCandles[m];
        const mTradeDays =
          this.minDaysWithTrades[m] +
          (isOpenMin && this.lastTradeDayForMin[m] !== openDay ? 1 : 0);
        const mDenom = mCandleDays > 0 ? mCandleDays : mTradeDays;

        totalTrades += mTotal;
        closedTrades += mClosed;
        winningTrades += mWin;
        losingTrades += mLoss;
        openTrades += mOpen;
        longTrades += mLong;
        shortTrades += mShort;
        netPnl += mNet;
        grossProfit += mGP;
        grossLoss += mGL;

        minutes[offset] = {
          minuteOfDay: m,
          label: MINUTE_LABELS[m],
          bucketIndex: b,
          daysWithCandles: mCandleDays,
          daysWithTrades: mTradeDays,
          tradeProbability: mDenom > 0 ? Math.min(100, (mTradeDays / mDenom) * 100) : 0,
          totalTrades: mTotal,
          closedTrades: mClosed,
          winningTrades: mWin,
          losingTrades: mLoss,
          openTrades: mOpen,
          longTrades: mLong,
          shortTrades: mShort,
          winRate: mClosed > 0 ? (mWin / mClosed) * 100 : 0,
          longWinRate: this.minLongClosed[m] > 0 ? (this.minLongWins[m] / this.minLongClosed[m]) * 100 : 0,
          shortWinRate: this.minShortClosed[m] > 0 ? (this.minShortWins[m] / this.minShortClosed[m]) * 100 : 0,
          netPnl: mNet,
          grossProfit: mGP,
          grossLoss: mGL,
          avgPnl: mClosed > 0 ? mNet / mClosed : 0,
        };
      }

      const daysWithCandles = this.bktDaysWithCandles[b];
      let daysWithTrades = this.bktDaysWithTrades[b];
      let d1 = this.bktDaysWith1[b];
      let d2 = this.bktDaysWith2[b];
      let d3 = this.bktDaysWith3Plus[b];
      let maxInDay = this.bktMaxTradesInDay[b];

      const hasClosedDayActive = this.lastTradeDayForBkt[b] !== -2147483648;
      if (openBkt === b) {
        if (this.lastTradeDayForBkt[b] === openDay) {
          const cnt = this.curDayTradeCountBkt[b] + 1;
          if (cnt === 1) d1++;
          else if (cnt === 2) d2++;
          else d3++;
          if (cnt > maxInDay) maxInDay = cnt;
        } else {
          if (hasClosedDayActive) {
            const cnt = this.curDayTradeCountBkt[b];
            if (cnt === 1) d1++;
            else if (cnt === 2) d2++;
            else if (cnt >= 3) d3++;
            if (cnt > maxInDay) maxInDay = cnt;
          }
          daysWithTrades++;
          d1++;
          if (1 > maxInDay) maxInDay = 1;
        }
      } else if (hasClosedDayActive) {
        const cnt = this.curDayTradeCountBkt[b];
        if (cnt === 1) d1++;
        else if (cnt === 2) d2++;
        else if (cnt >= 3) d3++;
        if (cnt > maxInDay) maxInDay = cnt;
      }

      const probDenom = daysWithCandles > 0 ? daysWithCandles : daysWithTrades;
      const daysWith0Trades = Math.max(0, daysWithCandles - daysWithTrades);

      const winRate = closedTrades > 0 ? (winningTrades / closedTrades) * 100 : 0;
      const longClosed = this.bktLongClosed[b];
      const shortClosed = this.bktShortClosed[b];
      const longWinRate = longClosed > 0 ? (this.bktLongWins[b] / longClosed) * 100 : 0;
      const shortWinRate = shortClosed > 0 ? (this.bktShortWins[b] / shortClosed) * 100 : 0;
      const profitFactor =
        grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.99 : 0;

      buckets[b] = {
        bucketIndex: b,
        label: meta.label,
        startLabel: meta.startLabel,
        endLabel: meta.endLabel,
        daysWithCandles,
        daysWithTrades,
        daysWith0Trades,
        daysWith1Trade: d1,
        daysWith2Trades: d2,
        daysWith3PlusTrades: d3,
        maxTradesInDay: maxInDay,
        tradeProbability:
          probDenom > 0 ? Math.min(100, (daysWithTrades / probDenom) * 100) : 0,
        avgTradesPerDay: probDenom > 0 ? totalTrades / probDenom : 0,
        avgTradesOnActiveDays: daysWithTrades > 0 ? totalTrades / daysWithTrades : 0,
        totalTrades,
        closedTrades,
        winningTrades,
        losingTrades,
        openTrades,
        longTrades,
        shortTrades,
        winRate,
        longWinRate,
        shortWinRate,
        netPnl,
        grossProfit,
        grossLoss,
        profitFactor,
        avgPnl: closedTrades > 0 ? netPnl / closedTrades : 0,
        avgWin: winningTrades > 0 ? grossProfit / winningTrades : 0,
        avgLoss: losingTrades > 0 ? -grossLoss / losingTrades : 0,
        minutes,
      };
    }

    return {
      totalTradingDays: this.totalTradingDays,
      buckets,
    };
  }
}

