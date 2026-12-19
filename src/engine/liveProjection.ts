import { computeTimeSessionAnalysis, TimeSessionAccumulator } from './timeAnalysis';
import type {
  BacktestMetrics,
  BacktestResult,
  Candle,
  EquityPoint,
  PlotPoint,
  PlotSeriesData,
  TimeSessionAnalysis,
  Trade,
  TradeBox,
} from './types';

interface BacktestPrefixIndex {
  tradeSignalTimes: Float64Array;
  boxSignalTimes: Float64Array;
  eqTimes: Float64Array;
  plotTimes: Float64Array[];

  // Prefix stats across trades[0 .. k-1] (length = trades.length + 1)
  prefixCashEquity: Float64Array;
  prefixClosedCount: Int32Array;
  prefixWinsCount: Int32Array;
  prefixLossesCount: Int32Array;
  prefixLongTrades: Int32Array;
  prefixShortTrades: Int32Array;
  prefixLongWins: Int32Array;
  prefixLongLosses: Int32Array;
  prefixShortWins: Int32Array;
  prefixShortLosses: Int32Array;
  prefixGrossProfit: Float64Array;
  prefixGrossLossAbs: Float64Array;
  prefixClosedNetSum: Float64Array;
  prefixTotalCommission: Float64Array;
  prefixLargestWin: Float64Array;
  prefixLargestLoss: Float64Array;
  prefixMaxWinStreak: Int32Array;
  prefixMaxLossStreak: Int32Array;
  prefixSumRetSq: Float64Array;
  prefixDownsideSqSum: Float64Array;
  prefixDownsideCount: Int32Array;

  // Prefix stats across equityCurve[0 .. k-1] (length = equityCurve.length + 1)
  prefixPeakEq: Float64Array;
  prefixMaxDdAmt: Float64Array;
  prefixMaxDdPct: Float64Array;

  // Intrabar slice cache: when plotCutoff hasn't crossed a new plot point, reuse the slice ref (zero copy)
  lastPlotCounts: Int32Array;
  lastPlotSlices: (PlotPoint[] | null)[];

  // Incremental O(delta) time-session accumulator anchored to the live candle array
  timeAccCandles: Candle[] | null;
  timeAccumulator: TimeSessionAccumulator | null;
}

const prefixIndexCache = new WeakMap<BacktestResult, BacktestPrefixIndex>();

function getOrBuildPrefixIndex(fullResult: BacktestResult): BacktestPrefixIndex {
  const cached = prefixIndexCache.get(fullResult);
  if (cached) return cached;

  const initialCapital = fullResult.metrics.initialCapital;
  const capBase = Math.max(initialCapital, 1);
  const trades = fullResult.trades;
  const tLen = trades.length;

  const tradeSignalTimes = new Float64Array(tLen);
  const prefixCashEquity = new Float64Array(tLen + 1);
  const prefixClosedCount = new Int32Array(tLen + 1);
  const prefixWinsCount = new Int32Array(tLen + 1);
  const prefixLossesCount = new Int32Array(tLen + 1);
  const prefixLongTrades = new Int32Array(tLen + 1);
  const prefixShortTrades = new Int32Array(tLen + 1);
  const prefixLongWins = new Int32Array(tLen + 1);
  const prefixLongLosses = new Int32Array(tLen + 1);
  const prefixShortWins = new Int32Array(tLen + 1);
  const prefixShortLosses = new Int32Array(tLen + 1);
  const prefixGrossProfit = new Float64Array(tLen + 1);
  const prefixGrossLossAbs = new Float64Array(tLen + 1);
  const prefixClosedNetSum = new Float64Array(tLen + 1);
  const prefixTotalCommission = new Float64Array(tLen + 1);
  const prefixLargestWin = new Float64Array(tLen + 1);
  const prefixLargestLoss = new Float64Array(tLen + 1);
  const prefixMaxWinStreak = new Int32Array(tLen + 1);
  const prefixMaxLossStreak = new Int32Array(tLen + 1);
  const prefixSumRetSq = new Float64Array(tLen + 1);
  const prefixDownsideSqSum = new Float64Array(tLen + 1);
  const prefixDownsideCount = new Int32Array(tLen + 1);

  prefixCashEquity[0] = initialCapital;

  let cashEq = initialCapital;
  let closed = 0;
  let wins = 0;
  let losses = 0;
  let longTotal = 0;
  let shortTotal = 0;
  let longWins = 0;
  let longLosses = 0;
  let shortWins = 0;
  let shortLosses = 0;
  let gp = 0;
  let gl = 0;
  let netSum = 0;
  let comm = 0;
  let lWin = 0;
  let lLoss = 0;
  let curWinStreak = 0;
  let maxWinStreak = 0;
  let curLossStreak = 0;
  let maxLossStreak = 0;
  let sumRetSq = 0;
  let downSq = 0;
  let downCnt = 0;

  for (let i = 0; i < tLen; i++) {
    const t = trades[i];
    const isLong = t.side === 'long';
    if (isLong) longTotal++;
    else shortTotal++;
    tradeSignalTimes[i] = t.signalTime ?? t.entryTime;
    if (t.exitReason !== 'Open') {
      closed++;
      netSum += t.pnl;
      comm += t.commission;
      cashEq = t.cumulativeEquity;
      const r = t.pnl / capBase;
      sumRetSq += r * r;
      if (r < 0) {
        downSq += r * r;
        downCnt++;
      }
      if (t.pnl > 0) {
        wins++;
        if (isLong) longWins++;
        else shortWins++;
        gp += t.pnl;
        if (t.pnl > lWin) lWin = t.pnl;
        curWinStreak++;
        curLossStreak = 0;
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
      } else {
        losses++;
        if (isLong) longLosses++;
        else shortLosses++;
        gl += Math.abs(t.pnl);
        if (t.pnl < lLoss) lLoss = t.pnl;
        curLossStreak++;
        curWinStreak = 0;
        if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
      }
    }

    const p = i + 1;
    prefixCashEquity[p] = cashEq;
    prefixClosedCount[p] = closed;
    prefixWinsCount[p] = wins;
    prefixLossesCount[p] = losses;
    prefixLongTrades[p] = longTotal;
    prefixShortTrades[p] = shortTotal;
    prefixLongWins[p] = longWins;
    prefixLongLosses[p] = longLosses;
    prefixShortWins[p] = shortWins;
    prefixShortLosses[p] = shortLosses;
    prefixGrossProfit[p] = gp;
    prefixGrossLossAbs[p] = gl;
    prefixClosedNetSum[p] = netSum;
    prefixTotalCommission[p] = comm;
    prefixLargestWin[p] = lWin;
    prefixLargestLoss[p] = lLoss;
    prefixMaxWinStreak[p] = maxWinStreak;
    prefixMaxLossStreak[p] = maxLossStreak;
    prefixSumRetSq[p] = sumRetSq;
    prefixDownsideSqSum[p] = downSq;
    prefixDownsideCount[p] = downCnt;
  }

  const boxes = fullResult.tradeBoxes;
  const bLen = boxes.length;
  const boxSignalTimes = new Float64Array(bLen);
  for (let i = 0; i < bLen; i++) {
    boxSignalTimes[i] = boxes[i].signalTime ?? boxes[i].entryTime;
  }

  const eq = fullResult.equityCurve;
  const eLen = eq.length;
  const eqTimes = new Float64Array(eLen);
  const prefixPeakEq = new Float64Array(eLen + 1);
  const prefixMaxDdAmt = new Float64Array(eLen + 1);
  const prefixMaxDdPct = new Float64Array(eLen + 1);

  let peakEq = initialCapital;
  let maxDdAmt = 0;
  let maxDdPct = 0;
  prefixPeakEq[0] = initialCapital;

  for (let i = 0; i < eLen; i++) {
    const pt = eq[i];
    eqTimes[i] = pt.time;
    if (pt.equity > peakEq) peakEq = pt.equity;
    if (pt.drawdownAmount > maxDdAmt) maxDdAmt = pt.drawdownAmount;
    if (pt.drawdownPercent > maxDdPct) maxDdPct = pt.drawdownPercent;
    const p = i + 1;
    prefixPeakEq[p] = peakEq;
    prefixMaxDdAmt[p] = maxDdAmt;
    prefixMaxDdPct[p] = maxDdPct;
  }

  const plotTimes = fullResult.plots.map((p) => {
    const arr = new Float64Array(p.data.length);
    for (let i = 0; i < p.data.length; i++) {
      arr[i] = p.data[i].time;
    }
    return arr;
  });

  const built: BacktestPrefixIndex = {
    tradeSignalTimes,
    boxSignalTimes,
    eqTimes,
    plotTimes,
    prefixCashEquity,
    prefixClosedCount,
    prefixWinsCount,
    prefixLossesCount,
    prefixLongTrades,
    prefixShortTrades,
    prefixLongWins,
    prefixLongLosses,
    prefixShortWins,
    prefixShortLosses,
    prefixGrossProfit,
    prefixGrossLossAbs,
    prefixClosedNetSum,
    prefixTotalCommission,
    prefixLargestWin,
    prefixLargestLoss,
    prefixMaxWinStreak,
    prefixMaxLossStreak,
    prefixSumRetSq,
    prefixDownsideSqSum,
    prefixDownsideCount,
    prefixPeakEq,
    prefixMaxDdAmt,
    prefixMaxDdPct,
    lastPlotCounts: new Int32Array(fullResult.plots.length).fill(-1),
    lastPlotSlices: new Array<PlotPoint[] | null>(fullResult.plots.length).fill(null),
    timeAccCandles: null,
    timeAccumulator: null,
  };
  prefixIndexCache.set(fullResult, built);
  return built;
}

/** Returns count of elements in sorted array `arr` with `arr[i] <= target`. */
function upperBoundFloat64(arr: Float64Array, target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface ProjectCausalOptions {
  /** Number of visible candles in `liveCandles` when passing full immutable candle array */
  visibleBarCount?: number;
  /** Optional stricter cutoff for indicator plot points (prevents forming HTF bar indicator leakage) */
  plotCutoffTime?: number;
  /** Live bar timestamp (chart candle time) for clamping open trade boxes */
  liveBarTime?: number;
  /** Reuse cached TimeSessionAnalysis during rapid 1s playback ticks when no new trade closed */
  reuseTimeAnalysis?: TimeSessionAnalysis;
}

/**
 * Projects a strictly-causal full BacktestResult onto a live-simulation cutoff timestamp
 * in O(log N) time with zero future candles, future plot points, future trade exits, or future metrics.
 */
export function projectCausalBacktestAtCutoff(
  fullResult: BacktestResult,
  liveCandles: Candle[],
  cutoffTime: number,
  liveClose: number,
  options?: ProjectCausalOptions
): BacktestResult {
  const index = getOrBuildPrefixIndex(fullResult);
  const initialCapital = fullResult.metrics.initialCapital;
  const barCount =
    options?.visibleBarCount !== undefined
      ? Math.max(0, Math.min(liveCandles.length, options.visibleBarCount))
      : liveCandles.length;
  const lastBarIdx = Math.max(0, barCount - 1);
  const liveBarTime = options?.liveBarTime ?? cutoffTime;
  const plotCutoff = options?.plotCutoffTime ?? cutoffTime;

  const visTradeCount = upperBoundFloat64(index.tradeSignalTimes, cutoffTime);
  let closedPrefixIdx = visTradeCount;
  let visibleTrades: Trade[];
  let openTailTrade: Trade | null = null;
  let openUnrealized = 0;
  let extraOpenComm = 0;

  if (visTradeCount > 0) {
    const lastIdx = visTradeCount - 1;
    const lastTrade = fullResult.trades[lastIdx];
    const lastExitTime = lastTrade.exactExitTime ?? lastTrade.exitTime;
    const isStillOpenAtCutoff = lastTrade.exitReason === 'Open' || lastExitTime > cutoffTime;

    if (isStillOpenAtCutoff) {
      closedPrefixIdx = lastIdx;
      const cashBeforeOpen = index.prefixCashEquity[lastIdx];
      const dir = lastTrade.side === 'long' ? 1 : -1;
      const entryComm =
        lastTrade.exitReason === 'Open' ? lastTrade.commission : lastTrade.commission * 0.5;
      const unrealPnl = (liveClose - lastTrade.entryPrice) * lastTrade.qty * dir - entryComm;
      openUnrealized = unrealPnl;
      extraOpenComm = entryComm;
      const notional = Math.max(lastTrade.entryPrice * lastTrade.qty, 1e-9);

      visibleTrades = fullResult.trades.slice(0, lastIdx);
      openTailTrade = {
        ...lastTrade,
        exitBar: lastBarIdx,
        exitTime: liveBarTime,
        exitPrice: liveClose,
        pnl: unrealPnl,
        pnlPercent: (unrealPnl / notional) * 100,
        cumulativeEquity: cashBeforeOpen + unrealPnl,
        exitReason: 'Open',
      };
      visibleTrades.push(openTailTrade);
    } else {
      visibleTrades = fullResult.trades.slice(0, visTradeCount);
    }
  } else {
    visibleTrades = [];
  }

  // Visible TP/SL boxes via O(log B) search + 1-item tail update if open
  const visBoxCount = upperBoundFloat64(index.boxSignalTimes, cutoffTime);
  let visibleBoxes: TradeBox[];
  if (visBoxCount > 0) {
    const lastBIdx = visBoxCount - 1;
    const lastBox = fullResult.tradeBoxes[lastBIdx];
    const lastBoxExitTime = lastBox.exactExitTime ?? lastBox.exitTime;
    if (lastBox.isOpen || lastBoxExitTime > cutoffTime) {
      visibleBoxes = fullResult.tradeBoxes.slice(0, lastBIdx);
      visibleBoxes.push({
        ...lastBox,
        exitTime: liveBarTime,
        exitBar: lastBarIdx,
        slHit: false,
        tpHit: false,
        isOpen: true,
      });
    } else {
      visibleBoxes = fullResult.tradeBoxes.slice(0, visBoxCount);
    }
  } else {
    visibleBoxes = [];
  }

  // Filter plots strictly <= plotCutoff in O(log P) and reuse slice reference across intrabar ticks
  const visiblePlots: PlotSeriesData[] = fullResult.plots.map((p, idx) => {
    const timesArr = index.plotTimes[idx];
    const count = upperBoundFloat64(timesArr, plotCutoff);
    let dataSlice: PlotPoint[];
    if (count === p.data.length) {
      dataSlice = p.data;
    } else if (index.lastPlotCounts[idx] === count && index.lastPlotSlices[idx] !== null) {
      dataSlice = index.lastPlotSlices[idx]!;
    } else {
      dataSlice = p.data.slice(0, count);
      index.lastPlotCounts[idx] = count;
      index.lastPlotSlices[idx] = dataSlice;
    }
    return {
      ...p,
      data: dataSlice,
    };
  });

  // Filter equityCurve strictly <= cutoffTime in O(log E) and append live tip
  const visEqCount = upperBoundFloat64(index.eqTimes, liveBarTime);
  const visibleEquity: EquityPoint[] = fullResult.equityCurve.slice(0, visEqCount);

  const cashEquity = index.prefixCashEquity[closedPrefixIdx];
  const finalEquity = cashEquity + openUnrealized;
  let peakEq = index.prefixPeakEq[visEqCount];
  let maxDdAmt = index.prefixMaxDdAmt[visEqCount];
  let maxDdPct = index.prefixMaxDdPct[visEqCount];

  if (finalEquity > peakEq) peakEq = finalEquity;
  const tipDdAmt = Math.max(0, peakEq - finalEquity);
  const tipDdPct = peakEq > 0 ? (tipDdAmt / peakEq) * 100 : 0;
  if (tipDdAmt > maxDdAmt) maxDdAmt = tipDdAmt;
  if (tipDdPct > maxDdPct) maxDdPct = tipDdPct;

  if (visibleEquity.length === 0 || visibleEquity[visibleEquity.length - 1].time < liveBarTime) {
    visibleEquity.push({
      time: liveBarTime,
      equity: finalEquity,
      drawdownAmount: tipDdAmt,
      drawdownPercent: tipDdPct,
    });
  } else if (visibleEquity.length > 0 && visibleEquity[visibleEquity.length - 1].time === liveBarTime) {
    visibleEquity[visibleEquity.length - 1] = {
      time: liveBarTime,
      equity: finalEquity,
      drawdownAmount: tipDdAmt,
      drawdownPercent: tipDdPct,
    };
  }

  const closedCount = index.prefixClosedCount[closedPrefixIdx];
  const winsCount = index.prefixWinsCount[closedPrefixIdx];
  const lossesCount = index.prefixLossesCount[closedPrefixIdx];
  const longTradesCount = index.prefixLongTrades[visTradeCount];
  const shortTradesCount = index.prefixShortTrades[visTradeCount];
  const longWinsCount = index.prefixLongWins[closedPrefixIdx];
  const longLossesCount = index.prefixLongLosses[closedPrefixIdx];
  const shortWinsCount = index.prefixShortWins[closedPrefixIdx];
  const shortLossesCount = index.prefixShortLosses[closedPrefixIdx];
  const longClosedCount = longWinsCount + longLossesCount;
  const shortClosedCount = shortWinsCount + shortLossesCount;
  const longWinRate = longClosedCount > 0 ? (longWinsCount / longClosedCount) * 100 : 0;
  const shortWinRate = shortClosedCount > 0 ? (shortWinsCount / shortClosedCount) * 100 : 0;
  const grossProfit = index.prefixGrossProfit[closedPrefixIdx];
  const grossLossAbs = index.prefixGrossLossAbs[closedPrefixIdx];
  const closedNetSum = index.prefixClosedNetSum[closedPrefixIdx];
  const totalCommission = index.prefixTotalCommission[closedPrefixIdx] + extraOpenComm;
  const largestWin = index.prefixLargestWin[closedPrefixIdx];
  const largestLoss = index.prefixLargestLoss[closedPrefixIdx];
  const maxWinStreak = index.prefixMaxWinStreak[closedPrefixIdx];
  const maxLossStreak = index.prefixMaxLossStreak[closedPrefixIdx];

  const netProfit = finalEquity - initialCapital;
  const netProfitPercent = initialCapital > 0 ? (netProfit / initialCapital) * 100 : 0;
  const profitFactor =
    grossLossAbs > 0 ? grossProfit / grossLossAbs : grossProfit > 0 ? 99.99 : 0;
  const winRate = closedCount > 0 ? (winsCount / closedCount) * 100 : 0;
  const avgWin = winsCount > 0 ? grossProfit / winsCount : 0;
  const avgLoss = lossesCount > 0 ? -grossLossAbs / lossesCount : 0;
  const expectancy = closedCount > 0 ? closedNetSum / closedCount : 0;

  const capBase = Math.max(initialCapital, 1);
  const meanRet = closedCount > 0 ? closedNetSum / capBase / closedCount : 0;
  const sumSqDiff =
    closedCount > 1
      ? Math.max(0, index.prefixSumRetSq[closedPrefixIdx] - closedCount * meanRet * meanRet)
      : 0;
  const stdDev = closedCount > 1 ? Math.sqrt(sumSqDiff / (closedCount - 1)) : 0;
  const downsideCount = index.prefixDownsideCount[closedPrefixIdx];
  const downsideDev =
    downsideCount > 0
      ? Math.sqrt(index.prefixDownsideSqSum[closedPrefixIdx] / downsideCount)
      : 0;
  const sharpeRatio = stdDev > 0 ? (meanRet / stdDev) * Math.sqrt(closedCount) : 0;
  const sortinoRatio =
    downsideDev > 0 ? (meanRet / downsideDev) * Math.sqrt(closedCount) : 0;

  const metrics: BacktestMetrics = {
    initialCapital,
    finalEquity,
    netProfit,
    netProfitPercent,
    grossProfit,
    grossLoss: grossLossAbs,
    profitFactor,
    totalTrades: visibleTrades.length,
    closedTrades: closedCount,
    winningTrades: winsCount,
    losingTrades: lossesCount,
    winRate,
    longTrades: longTradesCount,
    shortTrades: shortTradesCount,
    longWinningTrades: longWinsCount,
    longLosingTrades: longLossesCount,
    shortWinningTrades: shortWinsCount,
    shortLosingTrades: shortLossesCount,
    longWinRate,
    shortWinRate,
    maxDrawdownAmount: maxDdAmt,
    maxDrawdownPercent: maxDdPct,
    sharpeRatio,
    sortinoRatio,
    avgWin,
    avgLoss,
    largestWin,
    largestLoss,
    expectancy,
    maxConsecutiveWins: maxWinStreak,
    maxConsecutiveLosses: maxLossStreak,
    totalCommission,
    barsInRange: barCount,
    totalBars: barCount,
  };

  let timeAnalysis: TimeSessionAnalysis;
  if (options?.reuseTimeAnalysis) {
    timeAnalysis = options.reuseTimeAnalysis;
  } else {
    if (!index.timeAccumulator || index.timeAccCandles !== liveCandles) {
      index.timeAccCandles = liveCandles;
      index.timeAccumulator = new TimeSessionAccumulator(liveCandles, fullResult.trades);
    }
    timeAnalysis = index.timeAccumulator.snapshot(barCount, closedPrefixIdx, openTailTrade);
  }

  return {
    ...fullResult,
    trades: visibleTrades,
    tradeBoxes: visibleBoxes,
    plots: visiblePlots,
    equityCurve: visibleEquity,
    metrics,
    timeAnalysis,
  };
}
