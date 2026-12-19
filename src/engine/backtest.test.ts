import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  generateDemoDataset,
  parseCandleCsv,
  parseUtcTimestamp,
  SAMPLE_2015_CSV,
} from './csvParser';
import {
  atrSeries,
  emaSeries,
  highestSeries,
  lowestSeries,
  rsiSeries,
  smaSeries,
} from './indicators';
import { createStreamingPineSession, runPineBacktest } from './pineParser';
import { EMA_CROSSOVER_PINE, USER_TEMPLATE_PINE } from './presets';
import {
  findCandleIndexForDateTime,
  findNearestCandleIndexByTime,
  findNextDayAtTimeIndex,
  formatUtcDateTimeShort,
  parseTimeOfDay,
} from './chartNavigation';
import { computeTimeSessionAnalysis, TimeSessionAccumulator } from './timeAnalysis';
import {
  TIMEFRAME_OPTIONS,
  buildLiveCandlesUpToSourceIdx,
  getFormingCandleAtSourceIdx,
  getTicksPerBarEstimate,
  normalizeTimeframe,
  prepareTimeframeDataset,
} from './timeframe';
import { projectCausalBacktestAtCutoff } from './liveProjection';
import {
  binarySeekCsvOffsetForTime,
  createMultiFileByteSource,
  hydrateDiskIntrabarSlices,
  lookupDiskIndexRange,
  parseAsciiFloatBytes,
  parseUtcTimestampBytes,
  probeLargeCsvFile,
  streamLargeCsvFile,
} from './largeCsvEngine';
import {
  packDatasetToTransferableColumns,
  runBacktestWithDiskResolution,
  unpackTransferableColumnsToDataset,
  type DiskIntrabarContext,
} from './backtestWorker';
import { groupPickedDirectoryFiles, sanitizeProjectCsvName } from './projectDataClient';
import { runChunkedStreamingBacktest } from './streamingBacktest';
import {
  buildFullReportJsonBlob,
  buildSessionStatsCsvBlob,
  buildSummaryCsvBlob,
  buildTradesCsvBlob,
  sanitizeExportFilename,
} from './exportBacktest';
import { reconcileSavedDatasetMeta } from './candleLibrary';
import {
  buildDriveCsvQuery,
  extractDriveFileIdFromInput,
  inferTimeframeFromFileName,
} from './googleDriveAuth';
import {
  buildDriveFileMediaUrl,
  buildDriveFileMetaUrl,
  buildDrivePublicDownloadUrl,
  extractDriveFileId,
  getContainerMemoryBudget,
  isValidDriveFileId,
  listProjectDataEntriesInDir,
  parseContentRangeTotalBytes,
  parseDriveVirusScanFormUrl,
  readVirtualByteRange,
  resolveSafeProjectCsvPath,
  resolveSafeProjectDataEntryInDir,
  resolveVirtualPartsForEntry,
} from '../../server';

test('parseUtcTimestamp handles YYYY.MM.DD HH:mm:ss and ISO strings', () => {
  const ts1 = parseUtcTimestamp('2015.01.01 22:00:00');
  assert.equal(ts1, Math.floor(Date.UTC(2015, 0, 1, 22, 0, 0) / 1000));

  const ts2 = parseUtcTimestamp('2024-03-15 09:35:00');
  assert.equal(ts2, Math.floor(Date.UTC(2024, 2, 15, 9, 35, 0) / 1000));
});

test('parseCandleCsv parses exact user CSV format with trailing space on Volume and UTF-8 BOM', () => {
  const res = parseCandleCsv(`\uFEFF${SAMPLE_2015_CSV}`, 'usdjpy_2015.csv');
  assert.equal(res.error, null);
  assert.ok(res.dataset);
  assert.equal(res.dataset.candles.length, 6);
  assert.equal(res.dataset.candles[0].open, 119.746);
  assert.equal(res.dataset.candles[0].close, 119.744);
  assert.equal(res.dataset.candles[0].volume, 4.5);
  assert.equal(res.dataset.candles[5].volume, 10.49);
  assert.equal(res.dataset.mintick, 0.001);
  assert.equal(res.dataset.timeframeLabel, '1m');
});

test('parseCandleCsv rejects invalid CSV gracefully', () => {
  const res = parseCandleCsv('foo,bar\n1,2', 'bad.csv');
  assert.equal(res.dataset, null);
  assert.ok(res.error && res.error.includes('Missing required OHLC columns'));
});

test('indicators calculate SMA, EMA, RSI, and ATR accurately', () => {
  const closes = [10, 11, 12, 13, 14, 15, 14, 13, 12, 13, 14, 15, 16, 17, 18];
  const sma3 = smaSeries(closes, 3);
  assert.equal(Number.isNaN(sma3[0]), true);
  assert.equal(Number.isNaN(sma3[1]), true);
  assert.equal(sma3[2], 11);
  assert.equal(sma3[3], 12);

  const ema3 = emaSeries(closes, 3);
  assert.equal(ema3[2], 11);
  assert.ok(ema3[3] > 11 && ema3[3] < 13);

  const rsi = rsiSeries(closes, 5);
  assert.ok(Number.isFinite(rsi[14]));
  assert.ok(rsi[14] > 50 && rsi[14] <= 100);

  const candles = closes.map((c, idx) => ({
    time: 1700000000 + idx * 60,
    open: c - 0.5,
    high: c + 0.5,
    low: c - 1,
    close: c,
    volume: 100,
  }));
  const atr = atrSeries(candles, 5);
  assert.ok(Number.isFinite(atr[14]) && atr[14] > 0);
});

test('runPineBacktest executes user Risk Management Strategy Template on demo dataset', () => {
  const dataset = generateDemoDataset(1200);
  const result = runPineBacktest(dataset, USER_TEMPLATE_PINE);

  assert.equal(result.strategyTitle, 'Risk Management Strategy Template');
  assert.equal(result.shortTitle, 'Strategy Template');
  assert.equal(result.overlay, true);
  assert.ok(result.inputs.length >= 14, 'Should extract strategy inputs');
  assert.equal(result.plots.length, 1, 'Should plot EMA Trend Line');
  assert.equal(result.plots[0].title, 'EMA Trend Line');
  assert.ok(result.trades.length > 0, `Expected trades > 0, got ${result.trades.length}`);
  assert.ok(result.tradeBoxes.length > 0, 'Expected TP/SL boxes');
  assert.equal(result.equityCurve.length, dataset.candles.length);
  assert.ok(result.metrics.barsInRange === dataset.candles.length);
  assert.ok(Number.isFinite(result.metrics.finalEquity));
});

test('runPineBacktest respects input overrides and date range filtering', () => {
  const dataset = generateDemoDataset(800);
  const resDefault = runPineBacktest(dataset, USER_TEMPLATE_PINE);
  const resCustom = runPineBacktest(dataset, USER_TEMPLATE_PINE, {
    overrides: {
      emaLength: 50,
      riskReward: 2.5,
      startYear: 2025,
    },
  });

  // Setting startYear = 2025 on a 2024 dataset should yield 0 bars in range and 0 trades
  assert.equal(resCustom.metrics.barsInRange, 0);
  assert.equal(resCustom.trades.length, 0);
  assert.ok(resDefault.trades.length > 0);

  // Enabling ignoreDateRange allows evaluating across all historical bars regardless of startYear
  const resAnyTime = runPineBacktest(dataset, USER_TEMPLATE_PINE, {
    overrides: {
      startYear: 2025,
    },
    ignoreDateRange: true,
  });
  assert.equal(resAnyTime.metrics.barsInRange, dataset.candles.length);
  assert.ok(resAnyTime.trades.length > 0);
  assert.ok(resAnyTime.tradeBoxes.length > 0);
});

test('runPineBacktest executes Dual EMA Crossover preset cleanly', () => {
  const dataset = generateDemoDataset(900);
  const result = runPineBacktest(dataset, EMA_CROSSOVER_PINE);

  assert.equal(result.strategyTitle, 'Dual EMA Crossover + ATR Risk');
  assert.equal(result.plots.length, 2);
  assert.ok(result.trades.length > 0);
});

test('runPineBacktest supports derived ta.ema, tuple destructuring, comments, hex colors, for-loops, and closedtrades queries', () => {
  const dataset = generateDemoDataset(400);
  const pine = `
//@version=5
/* Multi-line
   block comment */
strategy("Advanced Syntax Test", overlay = true, initial_capital = 10000)

src = input.source(close, "Source")
fast = ta.ema(src, 8)
dema = ta.ema(fast, 8)
[macdLine, sigLine, histLine] = ta.macd(close, 12, 26, 9)
[bbMid, bbUp, bbLo] = ta.bb(close, 20, 2.0)

plot(dema, "DEMA", #2962FF)
plot(bbMid, "BB Mid", color.orange)

var float acc = 0.0
if bar_index == 50
    for k = 1 to 4
        acc += k

prevPos = strategy.position_size[1]
longCond = (ta.crossover(macdLine, sigLine)
  and close > dema * (1 - 1e-5))
shortCond = ta.crossunder(macdLine, sigLine)

if longCond
    strategy.entry("L", strategy.long, qty = 10)
if shortCond and strategy.position_size > 0
    strategy.close("L")

lastProfit = strategy.closedtrades > 0 ? strategy.closedtrades.profit(strategy.closedtrades - 1) : 0.0
plotchar(longCond, "L", "▲", location.belowbar)
`;

  const res = runPineBacktest(dataset, pine);
  assert.equal(res.diagnostics.length, 0);
  assert.equal(res.strategyTitle, 'Advanced Syntax Test');
  assert.equal(res.plots.length, 2);
  assert.equal(res.plots[0].color, '#2962FF');
  assert.ok(res.plots[0].data.length > 350, 'Derived double EMA should produce finite values');
  assert.ok(res.trades.length > 0, 'Tuple MACD + DEMA strategy should produce trades');
});

test('runPineBacktest returns diagnostics without throwing on malformed Pine input', () => {
  const dataset = generateDemoDataset(100);
  const brokenPine = `
//@version=5
strategy("Broken Test", overlay = true)
x = (1 + 2
[a, b] =
if close > open
    strategy.entry("L", strategy.long)
`;
  const res = runPineBacktest(dataset, brokenPine);
  assert.ok(Array.isArray(res.diagnostics));
  assert.ok(res.diagnostics.length > 0, 'Should capture parse diagnostic warnings/errors');
});

test('parseCandleCsv + runPineBacktest handle 50,000 rows quickly with exact drawdown and downsampled equity curve', () => {
  const lines: string[] = ['Time (UTC),Open,High,Low,Close,Volume '];
  let p = 119.744;
  const baseMs = Date.UTC(2015, 0, 1, 22, 0, 0);
  for (let i = 0; i < 50000; i++) {
    const d = new Date(baseMs + i * 60000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    const delta = Math.sin(i / 25) * 0.02 + Math.cos(i / 7) * 0.015;
    const o = p;
    const c = Number((o + delta).toFixed(3));
    const h = Number((Math.max(o, c) + 0.01).toFixed(3));
    const l = Number((Math.min(o, c) - 0.01).toFixed(3));
    lines.push(`${yyyy}.${mm}.${dd} ${hh}:${min}:${ss},${o.toFixed(3)},${h.toFixed(3)},${l.toFixed(3)},${c.toFixed(3)},5.5`);
    p = c;
  }

  const t0 = performance.now();
  const parsed = parseCandleCsv(lines.join('\n'), 'USDJPY_50k.csv');
  const t1 = performance.now();
  assert.equal(parsed.error, null);
  assert.ok(parsed.dataset);
  assert.equal(parsed.dataset.candles.length, 50000);
  assert.ok(t1 - t0 < 2500, `50k CSV parse took ${(t1 - t0).toFixed(1)}ms`);

  const t2 = performance.now();
  const res = runPineBacktest(parsed.dataset, USER_TEMPLATE_PINE, {
    overrides: { startYear: 2015 },
  });
  const t3 = performance.now();
  assert.equal(res.metrics.totalBars, 50000);
  assert.equal(res.metrics.barsInRange, 50000);
  assert.ok(res.trades.length > 0);
  assert.ok(res.equityCurve.length < 15000, 'Large dataset equity curve should be downsampled for chart rendering');
  assert.ok(t3 - t2 < 3000, `50k backtest took ${(t3 - t2).toFixed(1)}ms`);
});

test('parseCandleCsv sorts out-of-order rows and keeps latest row on duplicate timestamps in-place', () => {
  const csv = [
    'Time (UTC),Open,High,Low,Close,Volume ',
    '2015.01.01 22:02:00,119.706,119.708,119.700,119.705,3.0',
    '2015.01.01 22:00:00,119.746,119.746,119.743,119.744,4.5',
    '2015.01.01 22:01:00,119.747,119.747,119.701,119.701,7.5',
    '2015.01.01 22:01:00,119.800,119.810,119.790,119.805,9.0',
  ].join('\n');
  const res = parseCandleCsv(csv, 'dedup.csv');
  assert.equal(res.error, null);
  assert.ok(res.dataset);
  assert.equal(res.dataset.candles.length, 3);
  assert.ok(res.dataset.candles[0].time < res.dataset.candles[1].time);
  assert.ok(res.dataset.candles[1].time < res.dataset.candles[2].time);
  assert.equal(res.dataset.candles[1].close, 119.805);
});

test('runPineBacktest handles >250k bars and >250k trades without stack overflow and downsamples plots', () => {
  const count = 260000;
  const candles = new Array(count);
  const startUnix = Math.floor(Date.UTC(2020, 0, 1, 0, 0, 0) / 1000);
  const pattern = [100, 102, 104, 102];
  for (let i = 0; i < count; i++) {
    const close = pattern[i & 3];
    candles[i] = {
      time: startUnix + i * 60,
      open: close,
      high: close + 0.3,
      low: close - 0.3,
      close,
      volume: 10,
    };
  }

  const dataset = {
    name: 'Massive_260k.csv',
    candles,
    mintick: 0.001,
    precision: 3,
    startTime: candles[0].time,
    endTime: candles[count - 1].time,
    timeframeLabel: '1m',
  };

  const highFreqPine = `//@version=5
strategy("High Frequency Reversal", overlay = true, initial_capital = 10000, commission_value = 0)
ema20 = ta.ema(close, 20)
plot(ema20, "EMA 20", color.white)
if bar_index % 2 == 0
    strategy.entry("L", strategy.long, qty = 1)
else
    strategy.entry("S", strategy.short, qty = 1)
`;

  const res = runPineBacktest(dataset, highFreqPine);
  assert.equal(res.diagnostics.length, 0);
  assert.equal(res.metrics.totalBars, 260000);
  assert.ok(res.trades.length > 250000, `Expected >250k trades, got ${res.trades.length}`);
  assert.ok(res.metrics.winningTrades > 120000, `Expected >120k wins, got ${res.metrics.winningTrades}`);
  assert.ok(res.metrics.losingTrades > 120000, `Expected >120k losses, got ${res.metrics.losingTrades}`);
  assert.ok(Number.isFinite(res.metrics.largestWin));
  assert.ok(Number.isFinite(res.metrics.largestLoss));
  assert.ok(Number.isFinite(res.metrics.sharpeRatio));
  assert.ok(
    res.plots[0].data.length <= 205000 && res.plots[0].data.length < count,
    'Huge plot series should be strided for IPC'
  );
});

test('chartNavigation jumps to exact UTC date/time and steps Next/Prev Day at 06:30 skipping weekends', () => {
  // Build 15m candles covering Thu Jan 4 2024, Fri Jan 5 2024, (skip Sat/Sun weekend), Mon Jan 8 2024
  const candles = [];
  const days = [4, 5, 8];
  for (const day of days) {
    const dayStart = Math.floor(Date.UTC(2024, 0, day, 0, 0, 0) / 1000);
    for (let m = 0; m < 1440; m += 15) {
      candles.push({
        time: dayStart + m * 60,
        open: 145.0,
        high: 145.2,
        low: 144.8,
        close: 145.1,
        volume: 100,
      });
    }
  }

  const jan4At0630 = findCandleIndexForDateTime(candles, '2024-01-04', '06:30');
  assert.equal(formatUtcDateTimeShort(candles[jan4At0630].time), '2024.01.04 06:30');

  const friAt0630 = findNextDayAtTimeIndex(candles, jan4At0630, '06:30', 1);
  assert.equal(formatUtcDateTimeShort(candles[friAt0630].time), '2024.01.05 06:30');

  // Stepping Next Day from Friday 06:30 skips Sat/Sun and lands directly on Monday 06:30
  const monAt0630 = findNextDayAtTimeIndex(candles, friAt0630, '06:30', 1);
  assert.equal(formatUtcDateTimeShort(candles[monAt0630].time), '2024.01.08 06:30');

  // Stepping Prev from Monday 06:30 lands back on Friday 06:30
  const backToFri = findNextDayAtTimeIndex(candles, monAt0630, '06:30', -1);
  assert.equal(formatUtcDateTimeShort(candles[backToFri].time), '2024.01.05 06:30');

  // Nearest lookup matches exact candle
  const nearest = findNearestCandleIndexByTime(candles, candles[friAt0630].time + 120);
  assert.equal(nearest, friAt0630);
});

test('computeTimeSessionAnalysis computes all 48 30m buckets, 1/2/3+ daily counts, probabilities, and per-minute candle stats', () => {
  const candles = [];
  // Build 4 UTC trading days (Jan 1..4, 2024), each containing candles for 00:30 - 00:59 UTC
  for (let day = 1; day <= 4; day++) {
    const dayStart = Math.floor(Date.UTC(2024, 0, day, 0, 0, 0) / 1000);
    for (let m = 30; m <= 59; m++) {
      candles.push({
        time: dayStart + m * 60,
        open: 150,
        high: 151,
        low: 149,
        close: 150.5,
        volume: 100,
      });
    }
  }

  const mkTrade = (id: number, day: number, minute: number, pnl: number, side: 'long' | 'short' = 'long') => {
    const entryTime = Math.floor(Date.UTC(2024, 0, day, 0, minute, 0) / 1000);
    return {
      id,
      side,
      entryBar: 0,
      exitBar: 1,
      entryTime,
      exitTime: entryTime + 60,
      entryPrice: 150,
      exitPrice: pnl >= 0 ? 151 : 149,
      slPrice: 149,
      tpPrice: 151,
      qty: 1,
      pnl,
      pnlPercent: pnl,
      commission: 0,
      exitReason: (pnl >= 0 ? 'TP Hit' : 'SL Hit') as 'TP Hit' | 'SL Hit',
      cumulativeEquity: 10000 + pnl,
    };
  };

  // Day 1: 1 trade at 00:33 (Win)
  // Day 2: 2 trades -> 00:33 (Loss), 00:34 (Win)
  // Day 3: 0 trades in 00:30 - 00:59
  // Day 4: 3 trades -> 00:31 (Win), 00:33 (Win), 00:45 (Loss)
  const trades = [
    mkTrade(1, 1, 33, 25, 'long'),
    mkTrade(2, 2, 33, -10, 'short'),
    mkTrade(3, 2, 34, 30, 'long'),
    mkTrade(4, 4, 31, 15, 'long'),
    mkTrade(5, 4, 33, 20, 'long'),
    mkTrade(6, 4, 45, -15, 'short'),
  ];

  const analysis = computeTimeSessionAnalysis(candles, trades);
  assert.equal(analysis.totalTradingDays, 4);
  assert.equal(analysis.buckets.length, 48);
  assert.equal(analysis.buckets[0].label, '00:00 - 00:29');
  assert.equal(analysis.buckets[47].label, '23:30 - 23:59');

  const bucket = analysis.buckets[1]; // 00:30 - 00:59
  assert.equal(bucket.label, '00:30 - 00:59');
  assert.equal(bucket.minutes.length, 30);
  assert.equal(bucket.daysWithCandles, 4);
  assert.equal(bucket.daysWithTrades, 3);
  assert.equal(bucket.daysWith0Trades, 1);
  assert.equal(bucket.daysWith1Trade, 1);
  assert.equal(bucket.daysWith2Trades, 1);
  assert.equal(bucket.daysWith3PlusTrades, 1);
  assert.equal(bucket.maxTradesInDay, 3);
  assert.equal(bucket.tradeProbability, 75);
  assert.equal(bucket.totalTrades, 6);
  assert.equal(bucket.winningTrades, 4);
  assert.equal(bucket.losingTrades, 2);
  assert.ok(Math.abs(bucket.winRate - (4 / 6) * 100) < 1e-6);
  assert.equal(bucket.netPnl, 65);
  assert.equal(bucket.avgTradesPerDay, 1.5);
  assert.equal(bucket.avgTradesOnActiveDays, 2);

  // Per-minute check: 00:33 had 3 trades across 3 of 4 days (2W, 1L)
  const m0033 = bucket.minutes[3];
  assert.equal(m0033.label, '00:33');
  assert.equal(m0033.totalTrades, 3);
  assert.equal(m0033.winningTrades, 2);
  assert.equal(m0033.losingTrades, 1);
  assert.equal(m0033.daysWithCandles, 4);
  assert.equal(m0033.daysWithTrades, 3);
  assert.equal(m0033.tradeProbability, 75);
  assert.ok(Math.abs(m0033.winRate - (2 / 3) * 100) < 1e-6);
  assert.equal(m0033.netPnl, 35);

  // Per-minute check: 00:34 had 1 trade (1W, 0L) -> 100% WR, 25% daily prob
  const m0034 = bucket.minutes[4];
  assert.equal(m0034.label, '00:34');
  assert.equal(m0034.totalTrades, 1);
  assert.equal(m0034.winRate, 100);
  assert.equal(m0034.tradeProbability, 25);

  // inRangeMask filtering skips out-of-range days (e.g., mask out Day 3 -> 3 trading days, 100% prob)
  const mask = new Uint8Array(candles.length).fill(1);
  for (let i = 60; i < 90; i++) mask[i] = 0; // Day 3 candles are indices 60..89
  const maskedAnalysis = computeTimeSessionAnalysis(candles, trades, mask);
  assert.equal(maskedAnalysis.totalTradingDays, 3);
  assert.equal(maskedAnalysis.buckets[1].daysWithCandles, 3);
  assert.equal(maskedAnalysis.buckets[1].tradeProbability, 100);

  // Backtest integration populates timeAnalysis matching trade count
  const dataset = generateDemoDataset(1200);
  const res = runPineBacktest(dataset, USER_TEMPLATE_PINE);
  assert.equal(res.timeAnalysis.buckets.length, 48);
  const sumBucketTrades = res.timeAnalysis.buckets.reduce((s, b) => s + b.totalTrades, 0);
  assert.equal(sumBucketTrades, res.trades.length);
});

test('TIMEFRAME_OPTIONS spans 1s to 12M and prepareTimeframeDataset aggregates 1s candles accurately without lookahead', () => {
  assert.equal(TIMEFRAME_OPTIONS[0].id, '1s');
  assert.equal(TIMEFRAME_OPTIONS[TIMEFRAME_OPTIONS.length - 1].id, '12M');
  assert.equal(normalizeTimeframe('1s'), '1s');
  assert.equal(normalizeTimeframe('12M'), '12M');

  // Build 120 one-second candles across two UTC minutes (10:00:00..10:01:59)
  const baseUnix = Math.floor(Date.UTC(2024, 5, 10, 10, 0, 0) / 1000);
  const candles1s = [];
  for (let i = 0; i < 120; i++) {
    const isMin0 = i < 60;
    const base = isMin0 ? 100 + (i % 10) : 110;
    // Spike to 999 ONLY at second 45 in minute 0 to test zero lookahead prior to sec 45
    const high = isMin0 && i === 45 ? 999 : base + 0.5;
    const low = isMin0 && i === 50 ? 50 : base - 0.5;
    candles1s.push({
      time: baseUnix + i,
      open: base,
      high,
      low,
      close: base + 0.1,
      volume: 2,
    });
  }

  const srcDataset = {
    name: 'Test_1s.csv',
    candles: candles1s,
    mintick: 0.01,
    precision: 2,
    startTime: candles1s[0].time,
    endTime: candles1s[119].time,
    timeframeLabel: '1s',
  };

  // Full 1m aggregation
  const prep1m = prepareTimeframeDataset(srcDataset, '1s', '1m');
  assert.equal(prep1m.isAggregated, true);
  assert.equal(prep1m.dataset.candles.length, 2);
  assert.equal(prep1m.dataset.candles[0].open, candles1s[0].open);
  assert.equal(prep1m.dataset.candles[0].high, 999);
  assert.equal(prep1m.dataset.candles[0].low, 50);
  assert.equal(prep1m.dataset.candles[0].close, candles1s[59].close);
  assert.equal(prep1m.dataset.candles[0].volume, 120);

  // Zero-lookahead live forming bar at sec 20 (before sec 45 spike 999 or sec 50 dip 50!)
  const formingAt20 = getFormingCandleAtSourceIdx(prep1m, 20);
  assert.ok(formingAt20);
  assert.equal(formingAt20.time, baseUnix);
  assert.ok(formingAt20.high < 120, 'Future 999 spike at sec 45 must NOT leak at sec 20');
  assert.ok(formingAt20.low > 90, 'Future 50 dip at sec 50 must NOT leak at sec 20');
  assert.equal(formingAt20.volume, 42); // 21 ticks * 2
  assert.equal(formingAt20.close, candles1s[20].close);

  const livePrefix = buildLiveCandlesUpToSourceIdx(prep1m, 70);
  assert.equal(livePrefix.length, 2);
  assert.equal(livePrefix[0].high, 999); // completed bar 0
  assert.equal(livePrefix[1].volume, 22); // 11 ticks in bar 1 (60..70)

  // Higher calendar aggregations (1D, 1W, 1M, 12M)
  const prep12M = prepareTimeframeDataset(srcDataset, '1s', '12M');
  assert.equal(prep12M.dataset.candles.length, 1);
  assert.equal(prep12M.dataset.candles[0].time, Math.floor(Date.UTC(2024, 0, 1, 0, 0, 0) / 1000));
});

test('runPineBacktest enforces causal last_bar_index and resolves 1s intrabar SL/TP order accurately', () => {
  const mkIntrabarScenario = (tpFirst: boolean) => {
    const startUnix = Math.floor(Date.UTC(2024, 6, 1, 9, 0, 0) / 1000);
    const candles1s = [];

    // Minute 0 (entry bar): calm 100
    for (let s = 0; s < 60; s++) {
      candles1s.push({
        time: startUnix + s,
        open: 100,
        high: 100.2,
        low: 99.8,
        close: 100,
        volume: 1,
      });
    }

    // Minute 1: Both high >= 102 (TP) AND low <= 98 (SL) happen inside this minute!
    for (let s = 0; s < 60; s++) {
      let c = 100;
      let h = 100.1;
      let l = 99.9;
      if (tpFirst) {
        if (s === 5) {
          c = 102.5;
          h = 102.5;
        } else if (s === 40) {
          c = 97.5;
          l = 97.5;
        }
      } else {
        if (s === 5) {
          c = 97.5;
          l = 97.5;
        } else if (s === 40) {
          c = 102.5;
          h = 102.5;
        }
      }
      candles1s.push({
        time: startUnix + 60 + s,
        open: 100,
        high: h,
        low: l,
        close: c,
        volume: 1,
      });
    }

    const srcDs = {
      name: 'Intrabar_1s.csv',
      candles: candles1s,
      mintick: 0.01,
      precision: 2,
      startTime: candles1s[0].time,
      endTime: candles1s[119].time,
      timeframeLabel: '1s',
    };
    const prep = prepareTimeframeDataset(srcDs, '1s', '1m');

    const pine = `//@version=5
strategy("Intrabar Causal Test", overlay = true, initial_capital = 1000, commission_value = 0)
plot(last_bar_index, "CausalLastIdx", color.white)
if bar_index == 0
    strategy.entry("L", strategy.long, qty = 10)
    strategy.exit("ExitL", "L", stop = 98.0, limit = 102.0)
`;

    return runPineBacktest(prep.dataset, pine, {
      baseCandles: prep.sourceCandles,
      aggStartSourceIdx: prep.aggStartSourceIdx,
      aggEndSourceIdx: prep.aggEndSourceIdx,
    });
  };

  const resTpFirst = mkIntrabarScenario(true);
  assert.equal(resTpFirst.trades.length, 1);
  assert.equal(resTpFirst.trades[0].exitReason, 'TP Hit');
  assert.equal(resTpFirst.trades[0].exitPrice, 102);

  // Verify strict causal last_bar_index (equals bar_index i, NEVER future total-1)
  assert.equal(resTpFirst.plots[0].data[0].value, 0);
  assert.equal(resTpFirst.plots[0].data[1].value, 1);

  const resSlFirst = mkIntrabarScenario(false);
  assert.equal(resSlFirst.trades.length, 1);
  assert.equal(resSlFirst.trades[0].exitReason, 'SL Hit');
  assert.equal(resSlFirst.trades[0].exitPrice, 98);
});

test('projectCausalBacktestAtCutoff clips future bars and converts in-flight trades to Open live PnL', () => {
  const dataset = generateDemoDataset(1200);
  const full = runPineBacktest(dataset, USER_TEMPLATE_PINE, { ignoreDateRange: true });
  assert.ok(full.trades.length >= 2);

  const firstTrade = full.trades.find((t) => t.exitTime > t.entryTime) ?? full.trades[0];
  const midTime = Math.floor((firstTrade.entryTime + firstTrade.exitTime) * 0.5);
  const cutoffCandles = dataset.candles.filter((c) => c.time <= midTime);
  const liveClose = firstTrade.side === 'long' ? firstTrade.entryPrice + 0.5 : firstTrade.entryPrice - 0.5;

  const projected = projectCausalBacktestAtCutoff(full, cutoffCandles, midTime, liveClose);
  const projectedTrade = projected.trades.find((t) => t.id === firstTrade.id);
  assert.ok(projectedTrade);
  assert.ok(projected.trades.every((t) => t.entryTime <= midTime));
  if (firstTrade.exitTime > midTime) {
    assert.equal(projectedTrade.exitReason, 'Open');
    assert.ok(projectedTrade.pnl > 0, 'Unrealized live PnL should reflect profitable move');
  }
  assert.ok(projected.plots.every((p) => p.data.every((pt) => pt.time <= midTime)));

  // Projecting at the final bar close reproduces full backtest KPIs 100% identically
  const lastCandle = dataset.candles[dataset.candles.length - 1];
  const atEnd = projectCausalBacktestAtCutoff(full, dataset.candles, lastCandle.time, lastCandle.close, {
    visibleBarCount: dataset.candles.length,
    liveBarTime: lastCandle.time,
  });
  assert.equal(atEnd.trades.length, full.trades.length);
  assert.ok(Math.abs(atEnd.metrics.finalEquity - full.metrics.finalEquity) < 1e-6);
  assert.ok(Math.abs(atEnd.metrics.winRate - full.metrics.winRate) < 1e-6);
  assert.ok(Math.abs(atEnd.metrics.profitFactor - full.metrics.profitFactor) < 1e-6);
  assert.ok(Math.abs(atEnd.metrics.sharpeRatio - full.metrics.sharpeRatio) < 1e-6);
  assert.ok(Math.abs(atEnd.metrics.maxDrawdownAmount - full.metrics.maxDrawdownAmount) < 1e-6);
});

test('getFormingCandleAtSourceIdx sequential O(1) cache and 1s intrabar exactExitTime causal projection match full strategy results', () => {
  const startUnix = Math.floor(Date.UTC(2024, 6, 1, 6, 30, 0) / 1000);
  const candles1s = [];

  // Build 180 seconds (3 x 1m bars):
  // Minute 0 (06:30:00..06:30:59): signal triggers at close of Minute 0 (sec 59 = startUnix + 59)
  // Minute 1 (06:31:00..06:31:59): TP hits at second 22 (startUnix + 82)
  // Minute 2 (06:32:00..06:32:59): calm continuation
  for (let i = 0; i < 180; i++) {
    let close = 100;
    let high = 100.1;
    let low = 99.9;
    if (i === 82) {
      close = 102.5;
      high = 102.5;
    }
    candles1s.push({
      time: startUnix + i,
      open: 100,
      high,
      low,
      close,
      volume: 1,
    });
  }

  const srcDs = {
    name: 'Exact_1s.csv',
    candles: candles1s,
    mintick: 0.01,
    precision: 2,
    startTime: candles1s[0].time,
    endTime: candles1s[179].time,
    timeframeLabel: '1s',
  };
  const prep = prepareTimeframeDataset(srcDs, '1s', '1m');

  // Step forming cache sequentially through bar 0 & bar 1, then jump back and forward
  for (let s = 0; s < 120; s++) {
    const fc = getFormingCandleAtSourceIdx(prep, s);
    assert.ok(fc);
    assert.equal(fc.volume, (s % 60) + 1);
  }
  const jumpBack = getFormingCandleAtSourceIdx(prep, 10);
  assert.ok(jumpBack);
  assert.equal(jumpBack.volume, 11);

  const pine = `//@version=5
strategy("Exact Exit 1s Parity", overlay = true, initial_capital = 1000, commission_value = 0)
if bar_index == 0
    strategy.entry("L", strategy.long, qty = 10)
    strategy.exit("ExitL", "L", stop = 98.0, limit = 102.0)
`;

  const full = runPineBacktest(prep.dataset, pine, {
    baseCandles: prep.sourceCandles,
    aggStartSourceIdx: prep.aggStartSourceIdx,
    aggEndSourceIdx: prep.aggEndSourceIdx,
  });

  assert.equal(full.trades.length, 1);
  assert.equal(full.trades[0].signalTime, startUnix + 59);
  assert.equal(full.trades[0].exactExitTime, startUnix + 82);

  // At second 30 (mid-Minute 0, before bar 0 closed at 59): 0 trades visible
  const beforeClose = projectCausalBacktestAtCutoff(
    full,
    prep.dataset.candles,
    startUnix + 30,
    candles1s[30].close,
    { visibleBarCount: 1, plotCutoffTime: startUnix - 1, liveBarTime: prep.dataset.candles[0].time }
  );
  assert.equal(beforeClose.trades.length, 0);

  // At second 75 (Minute 1 forming, before TP hit at sec 82): trade is Open with live PnL
  const beforeTp = projectCausalBacktestAtCutoff(
    full,
    prep.dataset.candles,
    startUnix + 75,
    candles1s[75].close,
    { visibleBarCount: 2, plotCutoffTime: prep.dataset.candles[1].time - 1, liveBarTime: prep.dataset.candles[1].time }
  );
  assert.equal(beforeTp.trades.length, 1);
  assert.equal(beforeTp.trades[0].exitReason, 'Open');

  // At second 85 (after exact TP hit at sec 82): trade is closed 'TP Hit'
  const afterTp = projectCausalBacktestAtCutoff(
    full,
    prep.dataset.candles,
    startUnix + 85,
    candles1s[85].close,
    { visibleBarCount: 2, plotCutoffTime: prep.dataset.candles[1].time - 1, liveBarTime: prep.dataset.candles[1].time }
  );
  assert.equal(afterTp.trades.length, 1);
  assert.equal(afterTp.trades[0].exitReason, 'TP Hit');
  assert.equal(afterTp.metrics.finalEquity, full.metrics.finalEquity);
});

test('chartNavigation handles HH:MM:SS precision on 1s source candles and day stepping', () => {
  const candles1s = [];
  for (const day of [4, 5]) {
    const dayStart = Math.floor(Date.UTC(2024, 0, day, 6, 30, 0) / 1000);
    for (let s = 0; s < 120; s++) {
      candles1s.push({
        time: dayStart + s,
        open: 145,
        high: 145.1,
        low: 144.9,
        close: 145,
        volume: 1,
      });
    }
  }
  const idxDay1 = findCandleIndexForDateTime(candles1s, '2024-01-04', '06:31:15');
  assert.equal(candles1s[idxDay1].time, Math.floor(Date.UTC(2024, 0, 4, 6, 31, 15) / 1000));

  const idxDay2 = findNextDayAtTimeIndex(candles1s, idxDay1, '06:31:15', 1);
  assert.equal(candles1s[idxDay2].time, Math.floor(Date.UTC(2024, 0, 5, 6, 31, 15) / 1000));
});

test('projectCausalBacktestAtCutoff handles thousands of ticks cleanly on 100k bars without O(N^2) lag', () => {
  const count = 100000;
  const candles = new Array(count);
  const startUnix = Math.floor(Date.UTC(2022, 0, 1, 0, 0, 0) / 1000);
  for (let i = 0; i < count; i++) {
    const close = 100 + Math.sin(i / 20) * 2;
    candles[i] = {
      time: startUnix + i * 60,
      open: close,
      high: close + 0.2,
      low: close - 0.2,
      close,
      volume: 10,
    };
  }
  const ds = {
    name: 'Perf_100k.csv',
    candles,
    mintick: 0.01,
    precision: 2,
    startTime: candles[0].time,
    endTime: candles[count - 1].time,
    timeframeLabel: '1m',
  };
  const full = runPineBacktest(ds, USER_TEMPLATE_PINE, { ignoreDateRange: true });

  // 1) Advancing across 2,000 separate bars on a 100k-bar dataset with live O(delta) session analytics
  const t0 = performance.now();
  for (let step = 0; step < 2000; step++) {
    const barIdx = 50000 + step;
    const c = candles[barIdx];
    projectCausalBacktestAtCutoff(full, candles, c.time, c.close, {
      visibleBarCount: barIdx + 1,
      liveBarTime: c.time,
    });
  }
  const barElapsed = performance.now() - t0;
  assert.ok(barElapsed < 2500, `2,000 bar ticks on 100k bars took ${barElapsed.toFixed(1)}ms`);

  // 2) Simulated 1s forming ticks within a higher-timeframe bar reuse plot slices
  const formingBar = candles[60000];
  const t1 = performance.now();
  for (let sec = 0; sec < 2000; sec++) {
    projectCausalBacktestAtCutoff(full, candles, formingBar.time + (sec % 59), formingBar.close + sec * 0.0001, {
      visibleBarCount: 60001,
      plotCutoffTime: formingBar.time - 1,
      liveBarTime: formingBar.time,
      reuseTimeAnalysis: full.timeAnalysis,
    });
  }
  const tickElapsed = performance.now() - t1;
  assert.ok(tickElapsed < 250, `2,000 intrabar 1s ticks took ${tickElapsed.toFixed(1)}ms`);
});

test('parseUtcTimestampBytes & parseAsciiFloatBytes parse standard, negative, ISO, unix, and scientific cells accurately', () => {
  const enc = new TextEncoder();

  const b1 = enc.encode(' 2024.07.15 06:30:45 ');
  assert.equal(parseUtcTimestampBytes(b1, 0, b1.length), Math.floor(Date.UTC(2024, 6, 15, 6, 30, 45) / 1000));

  const b2 = enc.encode('"2024-07-15T06:30:45Z"');
  assert.equal(parseUtcTimestampBytes(b2, 0, b2.length), Math.floor(Date.UTC(2024, 6, 15, 6, 30, 45) / 1000));

  const b3 = enc.encode('2024/07/15 06:30:45.125');
  assert.equal(parseUtcTimestampBytes(b3, 0, b3.length), Math.floor(Date.UTC(2024, 6, 15, 6, 30, 45) / 1000));

  const b4 = enc.encode('1721025045000');
  assert.equal(parseUtcTimestampBytes(b4, 0, b4.length), 1721025045);

  const f1 = enc.encode(' 145.12345 ');
  assert.ok(Math.abs(parseAsciiFloatBytes(f1, 0, f1.length) - 145.12345) < 1e-9);

  const f2 = enc.encode('-0.0042');
  assert.ok(Math.abs(parseAsciiFloatBytes(f2, 0, f2.length) - -0.0042) < 1e-9);

  const f3 = enc.encode('1.5e-4');
  assert.ok(Math.abs(parseAsciiFloatBytes(f3, 0, f3.length) - 0.00015) < 1e-9);
});

test('probeLargeCsvFile, streamLargeCsvFile (full_aggregated & binary-seek date_window), and transferable columns preserve exact OHLCV parity', async () => {
  // Generate 7,200 one-second rows (2 hours = 120 x 1m bars, ~420 KB Blob) so binary seek & multi-iteration loops execute
  const totalSec = 7200;
  const startUnix = Math.floor(Date.UTC(2024, 8, 2, 0, 0, 0) / 1000);
  const lines: string[] = ['Time (UTC),Open,High,Low,Close,Volume'];
  const rawCandles = new Array(totalSec);

  for (let i = 0; i < totalSec; i++) {
    const ts = startUnix + i;
    const d = new Date(ts * 1000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');

    const open = Number((150 + Math.sin(i / 40) * 0.5).toFixed(3));
    const close = Number((open + Math.cos(i / 17) * 0.05).toFixed(3));
    const high = Number((Math.max(open, close) + 0.02 + (i === 95 ? 5.0 : 0)).toFixed(3));
    const low = Number((Math.min(open, close) - 0.02).toFixed(3));
    const volume = Number((1 + (i % 5) * 0.5).toFixed(2));

    rawCandles[i] = { time: ts, open, high, low, close, volume };
    lines.push(
      `${yyyy}.${mm}.${dd} ${hh}:${min}:${ss},${open.toFixed(3)},${high.toFixed(3)},${low.toFixed(3)},${close.toFixed(3)},${volume.toFixed(2)}`
    );
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  assert.ok(blob.size > 350_000, 'Test blob should exceed 256 KB binary-seek threshold');

  // 1) Instant head/tail probe
  const probe = await probeLargeCsvFile(blob, 'Huge_1s_Sample.csv');
  assert.equal(probe.startTime, startUnix);
  assert.equal(probe.endTime, startUnix + totalSec - 1);
  assert.equal(probe.detectedTimeframe, '1s');
  assert.equal(probe.precision, 3);
  assert.equal(probe.mintick, 0.001);
  assert.equal(probe.isTimeOrdered, true);
  assert.ok(Math.abs(probe.estimatedRows - totalSec) < 250);

  // 2) Full history streaming aggregation (1s -> 1m) must match prepareTimeframeDataset 100%
  const aggStream = await streamLargeCsvFile(blob, {
    mode: 'full_aggregated',
    sourceTimeframe: '1s',
    targetTimeframe: '1m',
    probe,
  });
  assert.equal(aggStream.error, null);
  assert.ok(aggStream.dataset);
  assert.equal(aggStream.dataset.timeframeLabel, '1m');
  assert.equal(aggStream.dataset.candles.length, 120);

  const refPrep = prepareTimeframeDataset(
    {
      name: 'Ref',
      candles: rawCandles,
      mintick: 0.001,
      precision: 3,
      startTime: startUnix,
      endTime: startUnix + totalSec - 1,
      timeframeLabel: '1s',
    },
    '1s',
    '1m'
  );
  const aggCandles = aggStream.dataset.candles;
  const refCandles = refPrep.dataset.candles;
  for (let i = 0; i < 120; i++) {
    const a = aggCandles[i];
    const r = refCandles[i];
    assert.equal(a.time, r.time);
    assert.equal(a.open, r.open);
    assert.equal(a.high, r.high);
    assert.equal(a.low, r.low);
    assert.equal(a.close, r.close);
    assert.ok(Math.abs(a.volume - r.volume) < 1e-6);
  }

  // 3) Binary seek + exact date_window extraction at raw 1s resolution (01:15:00 .. 01:24:59 = 600s)
  const winStart = startUnix + 4500; // +75m
  const winEnd = winStart + 599; // 10m window
  const seekOffset = await binarySeekCsvOffsetForTime(blob, probe, winStart);
  assert.ok(seekOffset > probe.headerEndOffset, 'Binary seek should skip past beginning of file');

  const windowStream = await streamLargeCsvFile(blob, {
    mode: 'date_window',
    sourceTimeframe: '1s',
    targetTimeframe: '1s',
    startTimeSec: winStart,
    endTimeSec: winEnd,
    probe,
  });
  assert.equal(windowStream.error, null);
  assert.ok(windowStream.dataset);
  assert.equal(windowStream.dataset.timeframeLabel, '1s');
  assert.equal(windowStream.dataset.candles.length, 600);
  assert.equal(windowStream.dataset.startTime, winStart);
  assert.equal(windowStream.dataset.endTime, winEnd);
  assert.equal(windowStream.dataset.candles[0].open, rawCandles[4500].open);
  assert.equal(windowStream.dataset.candles[599].close, rawCandles[5099].close);

  // 4) Zero-copy Float64Array pack & unpack round-trip preserves exact fields
  const { payload, buffers } = packDatasetToTransferableColumns(windowStream.dataset);
  assert.equal(buffers.length, 6);
  const unpacked = unpackTransferableColumnsToDataset(payload);
  assert.equal(unpacked.candles.length, 600);
  assert.deepEqual(unpacked.candles[0], windowStream.dataset.candles[0]);
  assert.deepEqual(unpacked.candles[599], windowStream.dataset.candles[599]);
});

test('highestSeries and lowestSeries monotonic deque match brute-force with NaN gaps and ties', () => {
  const bruteHighest = (src: number[], len: number): number[] => {
    const out = new Array<number>(src.length).fill(NaN);
    for (let i = len - 1; i < src.length; i++) {
      let best = -Infinity;
      let ok = true;
      for (let j = 0; j < len; j++) {
        const v = src[i - j];
        if (!Number.isFinite(v)) {
          ok = false;
          break;
        }
        if (v > best) best = v;
      }
      if (ok) out[i] = best;
    }
    return out;
  };

  const bruteLowest = (src: number[], len: number): number[] => {
    const out = new Array<number>(src.length).fill(NaN);
    for (let i = len - 1; i < src.length; i++) {
      let best = Infinity;
      let ok = true;
      for (let j = 0; j < len; j++) {
        const v = src[i - j];
        if (!Number.isFinite(v)) {
          ok = false;
          break;
        }
        if (v < best) best = v;
      }
      if (ok) out[i] = best;
    }
    return out;
  };

  const src: number[] = [];
  for (let i = 0; i < 320; i++) {
    if (i === 0 || i === 1 || i === 75 || i === 180 || i === 181) {
      src.push(NaN);
    } else if (i >= 40 && i <= 52) {
      src.push(105.5); // flat plateau ties
    } else {
      src.push(Number((100 + Math.sin(i * 0.37) * 8 + (i % 7) * 0.25).toFixed(4)));
    }
  }

  for (const len of [1, 5, 20, 65]) {
    const hiDeque = highestSeries(src, len);
    const hiRef = bruteHighest(src, len);
    const loDeque = lowestSeries(src, len);
    const loRef = bruteLowest(src, len);

    for (let i = 0; i < src.length; i++) {
      if (Number.isNaN(hiRef[i])) assert.equal(Number.isNaN(hiDeque[i]), true);
      else assert.equal(hiDeque[i], hiRef[i]);

      if (Number.isNaN(loRef[i])) assert.equal(Number.isNaN(loDeque[i]), true);
      else assert.equal(loDeque[i], loRef[i]);
    }
  }
});

test('runPineBacktest UTC calendar builtins match Date UTC across leap years and year boundaries', () => {
  const timestamps = [
    Date.UTC(2020, 1, 28, 23, 59, 0) / 1000,
    Date.UTC(2020, 1, 29, 0, 15, 30) / 1000, // leap day Saturday (Pine dayofweek = 7)
    Date.UTC(2020, 2, 1, 12, 0, 0) / 1000, // Sunday (Pine dayofweek = 1)
    Date.UTC(2021, 11, 31, 23, 59, 59) / 1000, // Friday (Pine dayofweek = 6)
    Date.UTC(2022, 0, 1, 0, 0, 0) / 1000, // Saturday New Year (Pine dayofweek = 7)
    Date.UTC(2024, 1, 29, 18, 45, 5) / 1000, // leap day Thursday (Pine dayofweek = 5)
  ];

  const candles = timestamps.map((t, i) => ({
    time: Math.floor(t),
    open: 110 + i * 0.1,
    high: 110.2 + i * 0.1,
    low: 109.8 + i * 0.1,
    close: 110.05 + i * 0.1,
    volume: 10,
  }));

  const pine = `//@version=5
strategy("UTC Calendar Parity", overlay = true)
plot(year, "Yr", color.white)
plot(month, "Mo", color.blue)
plot(dayofmonth, "Dom", color.green)
plot(dayofweek, "Dow", color.orange)
plot(hour, "Hr", color.red)
plot(minute, "Min", color.purple)
plot(second, "Sec", color.yellow)
if year == 2024 and month == 2 and dayofmonth == 29 and hour == 18 and minute == 45
    strategy.entry("LeapBuy", strategy.long, qty = 1)
`;

  const res = runPineBacktest(
    {
      name: 'UTC_Leap.csv',
      candles,
      mintick: 0.001,
      precision: 3,
      startTime: candles[0].time,
      endTime: candles[candles.length - 1].time,
      timeframeLabel: '1m',
    },
    pine
  );

  assert.equal(res.diagnostics.length, 0);
  assert.equal(res.trades.length, 1);
  assert.equal(res.trades[0].entryTime, candles[5].time);

  for (let i = 0; i < candles.length; i++) {
    const d = new Date(candles[i].time * 1000);
    assert.equal(res.plots[0].data[i].value, d.getUTCFullYear());
    assert.equal(res.plots[1].data[i].value, d.getUTCMonth() + 1);
    assert.equal(res.plots[2].data[i].value, d.getUTCDate());
    assert.equal(res.plots[3].data[i].value, d.getUTCDay() + 1);
    assert.equal(res.plots[4].data[i].value, d.getUTCHours());
    assert.equal(res.plots[5].data[i].value, d.getUTCMinutes());
    assert.equal(res.plots[6].data[i].value, d.getUTCSeconds());
  }
});

test('TimeSessionAccumulator matches computeTimeSessionAnalysis identically across forward play, open trades, and backward jumps', () => {
  const dataset = generateDemoDataset(900);
  const full = runPineBacktest(dataset, USER_TEMPLATE_PINE, { ignoreDateRange: true });
  assert.ok(full.trades.length >= 2);

  const acc = new TimeSessionAccumulator(dataset.candles, full.trades);

  // Sample progressive cutoffs including mid-trade open tails and backward jump
  const sampleBars = [0, 1, 50, 220, 450, 680, 150, 899, dataset.candles.length];
  for (const barLimit of sampleBars) {
    if (barLimit === 0) {
      const got = acc.snapshot(0, 0, null);
      const ref = computeTimeSessionAnalysis(dataset.candles, [], null, 0);
      assert.deepEqual(got, ref);
      continue;
    }

    const bar = dataset.candles[barLimit - 1];
    const projected = projectCausalBacktestAtCutoff(full, dataset.candles, bar.time, bar.close, {
      visibleBarCount: barLimit,
      liveBarTime: bar.time,
    });
    const ref = computeTimeSessionAnalysis(dataset.candles, projected.trades, null, barLimit);
    assert.deepEqual(projected.timeAnalysis, ref);
  }
});

test('projectCausalBacktestAtCutoff strictly clamps all plots, trades, boxes, and equity to cutoff with no lookahead', () => {
  const dataset = generateDemoDataset(800);
  const full = runPineBacktest(dataset, USER_TEMPLATE_PINE, { ignoreDateRange: true });
  assert.ok(full.trades.length >= 2);

  const midBarIdx = 350;
  const cutoffBar = dataset.candles[midBarIdx];
  const cutoffTime = cutoffBar.time;
  const projected = projectCausalBacktestAtCutoff(full, dataset.candles, cutoffTime, cutoffBar.close, {
    visibleBarCount: midBarIdx + 1,
    plotCutoffTime: cutoffTime,
    liveBarTime: cutoffTime,
  });

  for (const plot of projected.plots) {
    assert.ok(
      plot.data.every((pt) => pt.time <= cutoffTime),
      `Plot ${plot.title} leaked point past cutoff ${cutoffTime}`
    );
  }
  for (const tr of projected.trades) {
    assert.ok((tr.signalTime ?? tr.entryTime) <= cutoffTime);
    assert.ok(tr.entryTime <= cutoffTime);
    assert.ok(tr.exitTime <= cutoffTime);
  }
  for (const box of projected.tradeBoxes) {
    assert.ok(box.entryTime <= cutoffTime);
    assert.ok(box.exitTime <= cutoffTime);
  }
  for (const eq of projected.equityCurve) {
    assert.ok(eq.time <= cutoffTime);
  }
});

test('getTicksPerBarEstimate computes exact low-to-high tick ratios and rejects non-higher targets', () => {
  assert.equal(getTicksPerBarEstimate('1s', '1m'), 60);
  assert.equal(getTicksPerBarEstimate('1s', '5m'), 300);
  assert.equal(getTicksPerBarEstimate('1s', '15m'), 900);
  assert.equal(getTicksPerBarEstimate('1s', '1h'), 3600);
  assert.equal(getTicksPerBarEstimate('5s', '1m'), 12);
  assert.equal(getTicksPerBarEstimate('1m', '1m'), null);
  assert.equal(getTicksPerBarEstimate('5m', '1m'), null);
});

test('getFormingCandleAtSourceIdx large >32-tick incremental strides match full prefix OHLCV bit-for-bit', () => {
  const startUnix = Math.floor(Date.UTC(2024, 9, 10, 8, 0, 0) / 1000);
  const candles1s = [];
  for (let i = 0; i < 3600; i++) {
    const base = 148 + Math.sin(i / 45) * 0.4 + Math.cos(i / 11) * 0.08;
    const spikeHigh = i === 123 ? base + 1.5 : base + 0.03;
    const spikeLow = i === 777 ? base - 1.4 : base - 0.03;
    candles1s.push({
      time: startUnix + i,
      open: Number(base.toFixed(4)),
      high: Number(spikeHigh.toFixed(4)),
      low: Number(spikeLow.toFixed(4)),
      close: Number((base + 0.01).toFixed(4)),
      volume: 1 + (i % 4),
    });
  }

  const ds = {
    name: 'Hourly_1s_Parity.csv',
    candles: candles1s,
    mintick: 0.001,
    precision: 3,
    startTime: candles1s[0].time,
    endTime: candles1s[3599].time,
    timeframeLabel: '1s',
  };
  const prep1h = prepareTimeframeDataset(ds, '1s', '1h');
  assert.equal(prep1h.dataset.candles.length, 1);

  // Step forward by large strides (>32 ticks at a time: +50, +250, +500, +1000)
  const strides = [0, 50, 300, 800, 1800, 2950, 3598, 3599];
  for (const idx of strides) {
    const forming = getFormingCandleAtSourceIdx(prep1h, idx);
    assert.ok(forming);

    let refHigh = -Infinity;
    let refLow = Infinity;
    let refVol = 0;
    for (let k = 0; k <= idx; k++) {
      if (candles1s[k].high > refHigh) refHigh = candles1s[k].high;
      if (candles1s[k].low < refLow) refLow = candles1s[k].low;
      refVol += candles1s[k].volume;
    }

    assert.equal(forming.time, startUnix);
    assert.equal(forming.open, candles1s[0].open);
    assert.equal(forming.high, refHigh);
    assert.equal(forming.low, refLow);
    assert.equal(forming.close, candles1s[idx].close);
    assert.equal(forming.volume, refVol);
  }
});

test('1s source candles backtest cleanly across multiple HTFs (1m, 5m, 15m) with 1s intrabar SL/TP fidelity', () => {
  const startUnix = Math.floor(Date.UTC(2024, 9, 11, 9, 0, 0) / 1000);
  const candles1s = [];
  // 30 minutes = 1,800 x 1s bars -> 30 x 1m, 6 x 5m, 2 x 15m
  for (let i = 0; i < 1800; i++) {
    const wave = Math.sin(i / 80) * 1.2;
    const c = Number((150 + wave).toFixed(3));
    candles1s.push({
      time: startUnix + i,
      open: c,
      high: Number((c + 0.05).toFixed(3)),
      low: Number((c - 0.05).toFixed(3)),
      close: c,
      volume: 2,
    });
  }

  const srcDs = {
    name: 'MultiHTF_1s.csv',
    candles: candles1s,
    mintick: 0.001,
    precision: 3,
    startTime: candles1s[0].time,
    endTime: candles1s[1799].time,
    timeframeLabel: '1s',
  };

  const pine = `//@version=5
strategy("Multi-HTF Entry", overlay = true, initial_capital = 10000, commission_value = 0)
if bar_index == 0
    strategy.entry("L", strategy.long, qty = 10)
    strategy.exit("ExitL", "L", stop = 149.2, limit = 150.8)
`;

  const counts = [
    ['1m', 30],
    ['5m', 6],
    ['15m', 2],
  ] as const;

  for (const [tf, expectedBars] of counts) {
    const prep = prepareTimeframeDataset(srcDs, '1s', tf);
    assert.equal(prep.dataset.candles.length, expectedBars);
    const res = runPineBacktest(prep.dataset, pine, {
      baseCandles: prep.sourceCandles,
      aggStartSourceIdx: prep.aggStartSourceIdx,
      aggEndSourceIdx: prep.aggEndSourceIdx,
    });
    assert.equal(res.diagnostics.length, 0);
    assert.equal(res.metrics.totalBars, expectedBars);
    assert.equal(res.trades.length, 1);
    assert.ok(res.trades[0].exactExitTime !== undefined);
  }
});

test('full_aggregated builds sparse CsvDiskSeekIndex and runBacktestWithDiskResolution matches in-memory 1s baseCandles 100% on ambiguous SL/TP bars', async () => {
  // 6,000 seconds = 100 x 1m bars (>350 KB CSV so multiple 128 KB sparse diskIndex entries are generated)
  const totalSec = 6000;
  const startUnix = Math.floor(Date.UTC(2025, 0, 6, 8, 0, 0) / 1000);
  const lines: string[] = ['Time (UTC),Open,High,Low,Close,Volume'];
  const raw1s = new Array(totalSec);

  for (let i = 0; i < totalSec; i++) {
    const ts = startUnix + i;
    const d = new Date(ts * 1000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');

    let open = 150.0;
    let high = 150.05;
    let low = 149.95;
    let close = 150.0;

    // Bar 1 (i = 60..119): Ambiguous 1m bar where TP (151.0) hits at i=68 BEFORE SL (149.0) at i=110
    if (i === 68) {
      high = 151.15;
      close = 151.05;
    } else if (i === 110) {
      low = 148.85;
      close = 148.9;
    }
    // Bar 4 (i = 240..299): Ambiguous 1m bar where SL (149.0) hits at i=250 BEFORE TP (151.0) at i=290
    else if (i === 250) {
      low = 148.8;
      close = 148.85;
    } else if (i === 290) {
      high = 151.2;
      close = 151.1;
    }
    // Bar 10 (i = 600..659): Single TP hit at exact second i = 615
    else if (i === 615) {
      high = 151.1;
      close = 151.05;
    }

    raw1s[i] = { time: ts, open, high, low, close, volume: 1 };
    lines.push(
      `${yyyy}.${mm}.${dd} ${hh}:${min}:${ss},${open.toFixed(3)},${high.toFixed(3)},${low.toFixed(3)},${close.toFixed(3)},1.00`
    );
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const probe = await probeLargeCsvFile(blob, 'MultiYear_1s_Mock.csv');
  const streamed1m = await streamLargeCsvFile(blob, {
    mode: 'full_aggregated',
    sourceTimeframe: '1s',
    targetTimeframe: '1m',
    probe,
  });

  assert.equal(streamed1m.error, null);
  assert.ok(streamed1m.dataset);
  assert.equal(streamed1m.dataset.candles.length, 100);
  assert.ok(streamed1m.diskIndex);
  assert.ok(streamed1m.diskIndex.times.length >= 2, 'Expected >=2 sparse index checkpoints');

  // Verify index monotonicity & lookupDiskIndexRange
  for (let k = 1; k < streamed1m.diskIndex.times.length; k++) {
    assert.ok(streamed1m.diskIndex.times[k] > streamed1m.diskIndex.times[k - 1]);
    assert.ok(streamed1m.diskIndex.offsets[k] > streamed1m.diskIndex.offsets[k - 1]);
  }
  const span = lookupDiskIndexRange(
    streamed1m.diskIndex,
    startUnix + 60,
    startUnix + 119,
    probe.headerEndOffset,
    blob.size
  );
  assert.ok(span.endByte > span.startByte);

  // Instant diskIndex date_window seek matches expected slice
  const slice1s = await streamLargeCsvFile(blob, {
    mode: 'date_window',
    sourceTimeframe: '1s',
    targetTimeframe: '1s',
    startTimeSec: startUnix + 240,
    endTimeSec: startUnix + 299,
    probe,
    diskIndex: streamed1m.diskIndex,
  });
  assert.equal(slice1s.error, null);
  assert.equal(slice1s.dataset?.candles.length, 60);
  assert.equal(slice1s.dataset?.candles[10].low, 148.8);

  const pine = `//@version=5
strategy("Ambiguous 1s Disk Parity", overlay = true, initial_capital = 10000, commission_value = 0)
if bar_index == 0 or bar_index == 3 or bar_index == 9
    strategy.entry("L", strategy.long, qty = 10)
    strategy.exit("ExitL", "L", stop = 149.0, limit = 151.0)
`;

  // Reference: full 1s in-memory backtest
  const ref1sDs = {
    name: 'Ref1s',
    candles: raw1s,
    mintick: 0.001,
    precision: 3,
    startTime: startUnix,
    endTime: startUnix + totalSec - 1,
    timeframeLabel: '1s',
  };
  const refPrep1m = prepareTimeframeDataset(ref1sDs, '1s', '1m');
  const refRes1m = runPineBacktest(refPrep1m.dataset, pine, {
    baseCandles: refPrep1m.sourceCandles,
    aggStartSourceIdx: refPrep1m.aggStartSourceIdx,
    aggEndSourceIdx: refPrep1m.aggEndSourceIdx,
    timeframeSeconds: 60,
  });

  assert.equal(refRes1m.trades.length, 3);
  assert.equal(refRes1m.trades[0].exitReason, 'TP Hit');
  assert.equal(refRes1m.trades[0].exactExitTime, startUnix + 68);
  assert.equal(refRes1m.trades[1].exitReason, 'SL Hit');
  assert.equal(refRes1m.trades[1].exactExitTime, startUnix + 250);
  assert.equal(refRes1m.trades[2].exitReason, 'TP Hit');
  assert.equal(refRes1m.trades[2].exactExitTime, startUnix + 615);

  // Disk-backed: ONLY 1m candles in RAM + sparse CsvDiskSeekIndex pointing to disk Blob
  const diskPrep1m = prepareTimeframeDataset(streamed1m.dataset, '1m', '1m');
  const diskCtx: DiskIntrabarContext = {
    file: blob,
    probe,
    diskIndex: streamed1m.diskIndex,
    rawTimeframe: '1s',
    barCache: new Map(),
  };
  const diskRes1m = await runBacktestWithDiskResolution(diskPrep1m, pine, undefined, diskCtx);

  assert.equal(diskRes1m.trades.length, refRes1m.trades.length);
  for (let i = 0; i < refRes1m.trades.length; i++) {
    assert.equal(diskRes1m.trades[i].exitReason, refRes1m.trades[i].exitReason);
    assert.equal(diskRes1m.trades[i].exactExitTime, refRes1m.trades[i].exactExitTime);
    assert.equal(diskRes1m.trades[i].pnl, refRes1m.trades[i].pnl);
    assert.equal(diskRes1m.trades[i].exitPrice, refRes1m.trades[i].exitPrice);
  }
  assert.equal(diskRes1m.metrics.finalEquity, refRes1m.metrics.finalEquity);
  assert.ok(diskCtx.barCache.has(1), 'Ambiguous bar 1 should be hydrated from disk');
  assert.ok(diskCtx.barCache.has(4), 'Ambiguous bar 4 should be hydrated from disk');
  assert.ok(diskCtx.barCache.has(10), 'Exit bar 10 should be hydrated from disk for exactExitTime');

  // Verify direct hydrateDiskIntrabarSlices helper populates cache properly for 5m bars too
  const diskPrep5m = prepareTimeframeDataset(streamed1m.dataset, '1m', '5m');
  const barCache5m = new Map<number, typeof raw1s>();
  await hydrateDiskIntrabarSlices(
    blob,
    probe,
    streamed1m.diskIndex,
    diskPrep5m.dataset.candles,
    '5m',
    [0, 2],
    barCache5m
  );
  assert.equal(barCache5m.get(0)?.length, 300);
  assert.equal(barCache5m.get(2)?.length, 300);
});

test('resolveSafeProjectCsvPath blocks path traversal and sanitizeProjectCsvName normalizes filenames', () => {
  assert.equal(resolveSafeProjectCsvPath('../package.json'), null);
  assert.equal(resolveSafeProjectCsvPath('..\\secret.csv'), null);
  assert.equal(resolveSafeProjectCsvPath('/etc/passwd.csv'), null);
  assert.equal(resolveSafeProjectCsvPath('.hidden.csv'), null);
  assert.equal(resolveSafeProjectCsvPath('bad..name.csv'), null);
  assert.equal(resolveSafeProjectCsvPath('script.js'), null);
  assert.ok(resolveSafeProjectCsvPath('USDJPY_1m_2025.csv')?.endsWith('USDJPY_1m_2025.csv'));

  assert.equal(sanitizeProjectCsvName('USDJPY 1m'), 'USDJPY 1m.csv');
  assert.equal(sanitizeProjectCsvName('../../evil.csv'), '_._evil.csv');
  assert.equal(sanitizeProjectCsvName('BTCUSD.csv'), 'BTCUSD.csv');
});

test('ByteReadableSource custom byte-slice adapter streams and resolves intrabar slices identically to Blob', async () => {
  const startUnix = Math.floor(Date.UTC(2025, 2, 3, 9, 0, 0) / 1000);
  const totalSec = 300;
  const rows = ['Time (UTC),Open,High,Low,Close,Volume'];
  for (let i = 0; i < totalSec; i++) {
    const d = new Date((startUnix + i) * 1000);
    const ts = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(
      d.getUTCDate()
    ).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
      d.getUTCMinutes()
    ).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
    const hi = i === 72 ? 151.2 : 150.05;
    const lo = i === 95 ? 148.9 : 149.95;
    rows.push(`${ts},150.000,${hi.toFixed(3)},${lo.toFixed(3)},150.000,1`);
  }
  const bytes = new TextEncoder().encode(rows.join('\n'));
  const remoteSource = {
    name: 'Project_USDJPY_1s.csv',
    size: bytes.byteLength,
    slice(start = 0, end = bytes.byteLength) {
      return {
        async arrayBuffer() {
          return bytes.slice(start, end).buffer;
        },
      };
    },
  };

  const probe = await probeLargeCsvFile(remoteSource, 'Project_USDJPY_1s.csv');
  assert.equal(probe.detectedTimeframe, '1s');
  const streamed = await streamLargeCsvFile(remoteSource, {
    mode: 'full_aggregated',
    sourceTimeframe: '1s',
    targetTimeframe: '1m',
    probe,
  });
  assert.ok(streamed.dataset);
  assert.equal(streamed.dataset.candles.length, 5);
  assert.ok(streamed.diskIndex);

  const pine = `//@version=5
strategy("Remote Project Source", overlay = true, initial_capital = 10000, commission_value = 0)
if bar_index == 0
    strategy.entry("L", strategy.long, qty = 10)
    strategy.exit("ExitL", "L", stop = 149.0, limit = 151.0)
`;
  const prep = prepareTimeframeDataset(streamed.dataset, '1m', '1m');
  const res = await runBacktestWithDiskResolution(prep, pine, undefined, {
    file: remoteSource,
    probe,
    diskIndex: streamed.diskIndex,
    rawTimeframe: '1s',
    barCache: new Map(),
  });
  assert.equal(res.trades.length, 1);
  assert.equal(res.trades[0].exitReason, 'TP Hit');
  assert.equal(res.trades[0].exactExitTime, startUnix + 72);
});

test('reconcileSavedDatasetMeta detects replaced larger OPFS file bounds and bar count automatically', () => {
  const oldMeta = {
    id: 'ds_1',
    name: 'USDJPY_1Sec.csv',
    timeframe: '1s' as const,
    candleCount: 3_877_200,
    startTime: Math.floor(Date.UTC(2026, 9, 12, 0, 0, 0) / 1000),
    endTime: Math.floor(Date.UTC(2026, 11, 11, 21, 59, 0) / 1000),
    mintick: 0.001,
    precision: 3,
    approxBytes: 3_877_200 * 48,
    savedAt: 1700000000000,
    storageBackend: 'opfs' as const,
  };

  // Unchanged file yields changed: false
  const same = reconcileSavedDatasetMeta(
    oldMeta,
    oldMeta.candleCount,
    oldMeta.startTime,
    oldMeta.endTime,
    oldMeta.approxBytes
  );
  assert.equal(same.changed, false);

  // User swaps OPFS file on disk with a larger 10M-bar 2021-2026 file
  const newStart = Math.floor(Date.UTC(2021, 0, 3, 22, 0, 0) / 1000);
  const newEnd = Math.floor(Date.UTC(2026, 11, 11, 23, 59, 59) / 1000);
  const newCount = 10_500_000;
  const swapped = reconcileSavedDatasetMeta(oldMeta, newCount, newStart, newEnd, newCount * 48);
  assert.equal(swapped.changed, true);
  assert.equal(swapped.meta.candleCount, newCount);
  assert.equal(swapped.meta.startTime, newStart);
  assert.equal(swapped.meta.endTime, newEnd);
  assert.equal(swapped.meta.approxBytes, newCount * 48);
});

test('parseTimeOfDay and findCandleIndexForDateTime resolve exact UTC date and HH:MM:SS second', () => {
  assert.deepEqual(parseTimeOfDay('06:30'), { hour: 6, minute: 30, second: 0 });
  assert.deepEqual(parseTimeOfDay('14:45:27'), { hour: 14, minute: 45, second: 27 });
  assert.equal(parseTimeOfDay('25:99:00'), null);

  const dayStart = Math.floor(Date.UTC(2025, 4, 20, 14, 45, 0) / 1000);
  const candles1s = Array.from({ length: 120 }, (_, i) => ({
    time: dayStart + i,
    open: 150,
    high: 150.1,
    low: 149.9,
    close: 150,
    volume: 1,
  }));

  const exactIdx = findCandleIndexForDateTime(candles1s, '2025-05-20', '14:45:27');
  assert.equal(exactIdx, 27);
  assert.equal(candles1s[exactIdx].time, Math.floor(Date.UTC(2025, 4, 20, 14, 45, 27) / 1000));
});

test('Google Drive import helpers validate Drive file IDs, allowlist googleapis URLs, and infer timeframes', () => {
  assert.equal(isValidDriveFileId('1A2b3C4d5E6f7G8h9I0j_-K'), true);
  assert.equal(isValidDriveFileId('../etc/passwd'), false);
  assert.equal(isValidDriveFileId('12345?alt=media&evil=1'), false);
  assert.equal(isValidDriveFileId('http://127.0.0.1/secret'), false);
  assert.equal(isValidDriveFileId('abc'), false);

  assert.equal(
    buildDriveFileMetaUrl('1A2b3C4d5E'),
    'https://www.googleapis.com/drive/v3/files/1A2b3C4d5E?fields=id,name,size,mimeType&supportsAllDrives=true'
  );
  assert.equal(
    buildDriveFileMediaUrl('1A2b3C4d5E'),
    'https://www.googleapis.com/drive/v3/files/1A2b3C4d5E?alt=media&supportsAllDrives=true'
  );

  assert.equal(inferTimeframeFromFileName('USDJPY_1Sec_Bid_2021.csv'), '1s');
  assert.equal(inferTimeframeFromFileName('EURUSD_15m_2024.csv'), '15m');
  assert.equal(inferTimeframeFromFileName('raw_candles.csv'), undefined);

  const sanitizedQuery = buildDriveCsvQuery("USDJPY' OR name contains '\\");
  assert.ok(!sanitizedQuery.includes("USDJPY'"));
  assert.ok(sanitizedQuery.includes("name contains 'USDJPY OR name contains '"));

  // Drive link ID extraction (both server and client) & non-Drive URL blocking
  assert.equal(
    extractDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view?usp=sharing'),
    '1AbCdEfGhIjKlMnOpQrSt'
  );
  assert.equal(
    extractDriveFileIdFromInput('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrSt'),
    '1AbCdEfGhIjKlMnOpQrSt'
  );
  assert.equal(extractDriveFileId('http://127.0.0.1/file/d/1AbCdEfGhIjKl/view'), null);
  assert.equal(extractDriveFileId('https://evil.example.com/uc?id=1AbCdEfGhIjKl'), null);
  assert.equal(
    buildDrivePublicDownloadUrl('1AbCdEfGhIjKl'),
    'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKl&export=download&confirm=t'
  );

  // Virus-scan confirmation HTML form extraction (for >100 MB shared Drive files)
  const virusFormHtml = `
    <html><body>
      <form id="download-form" action="https://drive.usercontent.google.com/download" method="get">
        <input type="hidden" name="id" value="1AbCdEfGhIjKl">
        <input type="hidden" name="export" value="download">
        <input type="hidden" name="confirm" value="t">
        <input type="hidden" name="uuid" value="abcd-1234-efgh">
      </form>
    </body></html>
  `;
  const confirmed = parseDriveVirusScanFormUrl(virusFormHtml, '1AbCdEfGhIjKl');
  assert.ok(confirmed && confirmed.startsWith('https://drive.usercontent.google.com/download?'));
  assert.ok(confirmed.includes('uuid=abcd-1234-efgh'));

  // Reject non-Drive / login / attacker form targets
  assert.equal(
    parseDriveVirusScanFormUrl(
      '<form action="https://evil.example.com/download"><input name="id" value="1AbCdEfGhIjKl"></form>',
      '1AbCdEfGhIjKl'
    ),
    null
  );
  assert.equal(
    parseDriveVirusScanFormUrl('<html><title>Sign in - Google Accounts</title></html>', '1AbCdEfGhIjKl'),
    null
  );

  // Content-Range total size parsing and container memory guard
  assert.equal(parseContentRangeTotalBytes('bytes 0-0/7516192768'), 7516192768);
  assert.equal(parseContentRangeTotalBytes('bytes */1024'), 1024);
  assert.equal(parseContentRangeTotalBytes(null), 0);
  const mem = getContainerMemoryBudget();
  if (mem) {
    assert.ok(mem.limitBytes > 0);
    assert.ok(mem.safeWriteLimitBytes >= 128 * 1024 * 1024);
  }
});

test('data/ subfolder scanning, virtual multi-file byte slicing, and repeated header skipping work seamlessly', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-data-folder-test-'));
  try {
    // Traversal / unsafe names must be blocked
    assert.equal(resolveSafeProjectDataEntryInDir(tmpRoot, '../evil'), null);
    assert.equal(resolveSafeProjectDataEntryInDir(tmpRoot, '.hidden'), null);
    assert.equal(resolveSafeProjectDataEntryInDir(tmpRoot, 'a/b'), null);
    assert.ok(resolveSafeProjectDataEntryInDir(tmpRoot, 'USDJPY_1s')?.endsWith('USDJPY_1s'));

    // Empty subfolder is ignored; subfolder with multiple CSV parts (including missing trailing newline) is listed
    const emptyFolder = path.join(tmpRoot, 'EmptyFolder');
    await fs.mkdir(emptyFolder, { recursive: true });

    const usdjpyFolder = path.join(tmpRoot, 'USDJPY');
    await fs.mkdir(usdjpyFolder, { recursive: true });

    // Part 1 intentionally omits trailing \n to verify virtual newline insertion between files
    const part1 = [
      'Time (UTC),Open,High,Low,Close,Volume',
      '2024.01.01 00:00:00,141.000,141.020,140.990,141.010,2',
      '2024.01.01 00:00:01,141.010,141.030,141.000,141.020,3',
    ].join('\n');

    // Part 2 starts with UTF-8 BOM + repeated CSV header row
    const part2 =
      '\uFEFF' +
      [
        'Time (UTC),Open,High,Low,Close,Volume',
        '2024.01.01 00:00:02,141.020,141.050,141.015,141.040,5',
        '2024.01.01 00:01:00,141.040,141.080,141.030,141.070,8',
      ].join('\n');

    await fs.writeFile(path.join(usdjpyFolder, 'part1.csv'), part1, 'utf8');
    await fs.writeFile(path.join(usdjpyFolder, 'part2.csv'), part2, 'utf8');
    await fs.writeFile(path.join(tmpRoot, 'Single.csv'), part1 + '\n', 'utf8');

    const entries = await listProjectDataEntriesInDir(tmpRoot, { USDJPY: '1s' });
    assert.equal(entries.length, 2);
    const folderEntry = entries.find((e) => e.name === 'USDJPY');
    const fileEntry = entries.find((e) => e.name === 'Single.csv');
    assert.ok(folderEntry);
    assert.equal(folderEntry.kind, 'folder');
    assert.equal(folderEntry.fileCount, 2);
    assert.equal(folderEntry.timeframe, '1s');
    assert.ok(fileEntry);
    assert.equal(fileEntry.kind, 'file');
    assert.equal(fileEntry.fileCount, 1);

    const virtual = await resolveVirtualPartsForEntry(usdjpyFolder, tmpRoot);
    assert.ok(virtual);
    assert.equal(virtual.kind, 'folder');
    assert.equal(virtual.fileCount, 2);

    const virtualSource = {
      name: 'USDJPY',
      size: virtual.totalBytes,
      slice(start = 0, end = virtual.totalBytes) {
        return {
          async arrayBuffer(): Promise<ArrayBuffer> {
            const buf = await readVirtualByteRange(virtual.parts, start, end);
            return Uint8Array.from(buf).buffer;
          },
        };
      },
    };

    const probe = await probeLargeCsvFile(virtualSource, 'USDJPY');
    assert.equal(probe.fileName, 'USDJPY');
    assert.equal(probe.detectedTimeframe, '1s');
    assert.equal(probe.startTime, Math.floor(Date.UTC(2024, 0, 1, 0, 0, 0) / 1000));
    assert.equal(probe.endTime, Math.floor(Date.UTC(2024, 0, 1, 0, 1, 0) / 1000));

    // Stream raw 1s across both files: must load all 4 rows cleanly and produce 0 malformed-row warnings
    const rawRes = await streamLargeCsvFile(virtualSource, {
      mode: 'full_aggregated',
      sourceTimeframe: '1s',
      targetTimeframe: '1s',
      probe,
    });
    assert.equal(rawRes.error, null);
    assert.ok(rawRes.dataset);
    assert.equal(rawRes.rowsParsed, 4);
    assert.equal(rawRes.dataset.candles.length, 4);
    assert.ok(
      !rawRes.warnings.some((w) => w.toLowerCase().includes('malformed')),
      `Unexpected malformed-row warning for concatenated folder headers: ${rawRes.warnings.join('; ')}`
    );

    // Also test full aggregation (1s -> 1m) across the folder
    const aggRes = await streamLargeCsvFile(virtualSource, {
      mode: 'full_aggregated',
      sourceTimeframe: '1s',
      targetTimeframe: '1m',
      probe,
    });
    assert.equal(aggRes.error, null);
    assert.ok(aggRes.dataset);
    assert.equal(aggRes.dataset.candles.length, 2);
    assert.equal(aggRes.dataset.candles[0].volume, 10);
    assert.equal(aggRes.dataset.candles[1].volume, 8);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('parentheses filenames, groupPickedDirectoryFiles, and createMultiFileByteSource work for PC folders', async () => {
  // Exact filename style from user's Windows Explorer screenshot must be accepted
  assert.ok(
    resolveSafeProjectCsvPath('USDJPY_1 Sec_Bid_2021.01.01_2026.12.13_(1).csv')?.endsWith(
      'USDJPY_1 Sec_Bid_2021.01.01_2026.12.13_(1).csv'
    )
  );
  assert.ok(resolveSafeProjectDataEntryInDir('/tmp', 'USDJPY (2021-2026)')?.endsWith('USDJPY (2021-2026)'));

  const picked = groupPickedDirectoryFiles([
    { name: '.gitkeep', size: 0, webkitRelativePath: 'data/.gitkeep' },
    {
      name: 'USDJPY_1 Sec_Bid_2021.01.01_2026.12.13_(1).csv',
      size: 7275824000,
      webkitRelativePath: 'data/USDJPY_1 Sec_Bid_2021.01.01_2026.12.13_(1).csv',
    },
    {
      name: 'part2.csv',
      size: 2048,
      webkitRelativePath: 'data/EURUSD_Folder/part2.csv',
    },
    {
      name: 'part1.csv',
      size: 1024,
      webkitRelativePath: 'data/EURUSD_Folder/part1.csv',
    },
  ]);

  assert.equal(picked.length, 2);
  const rootPicked = picked.find((p) => p.name === 'data');
  const subPicked = picked.find((p) => p.name === 'EURUSD_Folder');
  assert.ok(rootPicked);
  assert.equal(rootPicked.fileCount, 1);
  assert.equal(rootPicked.sizeBytes, 7275824000);
  assert.ok(subPicked);
  assert.equal(subPicked.fileCount, 2);
  assert.equal(subPicked.localFiles[0].name, 'part1.csv');
  assert.equal(subPicked.localFiles[1].name, 'part2.csv');

  // Stream combined Blobs through createMultiFileByteSource
  const b1 = new Blob([
    'Time (UTC),Open,High,Low,Close,Volume\n2025.01.01 00:00:00,150.0,150.1,149.9,150.05,2',
  ]);
  const b2 = new Blob([
    'Time (UTC),Open,High,Low,Close,Volume\n2025.01.01 00:00:01,150.05,150.2,150.0,150.15,3',
  ]);
  const combined = createMultiFileByteSource('USDJPY', [b1, b2]);
  const probe = await probeLargeCsvFile(combined, 'USDJPY');
  const streamed = await streamLargeCsvFile(combined, {
    mode: 'full_aggregated',
    sourceTimeframe: '1s',
    targetTimeframe: '1s',
    probe,
  });
  assert.equal(streamed.error, null);
  assert.equal(streamed.dataset?.candles.length, 2);
  assert.equal(streamed.dataset?.candles[1].close, 150.15);
});

test('createStreamingPineSession maintains exact strategy state parity across multiple sequential chunks', () => {
  const startUnix = Math.floor(Date.UTC(2025, 0, 2, 8, 0, 0) / 1000);
  const totalBars = 240;
  const candles = [];
  let price = 150.0;
  for (let i = 0; i < totalBars; i++) {
    const wave = Math.sin(i * 0.22) * 0.85 + Math.cos(i * 0.07) * 0.4;
    const open = price;
    const close = Number((150.0 + wave).toFixed(4));
    const high = Number((Math.max(open, close) + 0.35).toFixed(4));
    const low = Number((Math.min(open, close) - 0.35).toFixed(4));
    candles.push({
      time: startUnix + i * 60,
      open,
      high,
      low,
      close,
      volume: 10 + (i % 7),
    });
    price = close;
  }

  const pine = `//@version=5
strategy("Streaming Chunk Parity Test", overlay = true, initial_capital = 10000, commission_value = 0.0001)
var int customSignalCount = 0
fastEma = ta.ema(close, 7)
slowEma = ta.ema(close, 18)
rsiVal = ta.rsi(close, 10)
atrVal = ta.atr(10)
[macdLine, sigLine, histLine] = ta.macd(close, 6, 13, 5)
[stLine, stDir] = ta.supertrend(2.0, 7)

longCond = ta.crossover(fastEma, slowEma) and close > close[2]
shortCond = ta.crossunder(fastEma, slowEma) and rsiVal < 75

if longCond
    customSignalCount += 1
    strategy.entry("L", strategy.long, qty = 10)
    strategy.exit("ExitL", "L", stop = close - atrVal * 1.4, limit = close + atrVal * 2.1)
else if shortCond
    customSignalCount += 1
    strategy.entry("S", strategy.short, qty = 10)
    strategy.exit("ExitS", "S", stop = close + atrVal * 1.4, limit = close - atrVal * 2.1)

plot(fastEma, title = "Fast EMA")
plot(macdLine + sigLine + histLine + stLine + stDir + customSignalCount, title = "State Check")
`;

  const ds = {
    name: 'Parity_1m.csv',
    candles,
    mintick: 0.001,
    precision: 3,
    startTime: candles[0].time,
    endTime: candles[candles.length - 1].time,
    timeframeLabel: '1m',
  };

  const fullResult = runPineBacktest(ds, pine, {
    ignoreDateRange: true,
    timeframeSeconds: 60,
  });

  // Split across 5 uneven chunks cutting right through open trades and lookbacks
  const session = createStreamingPineSession(
    {
      name: ds.name,
      mintick: ds.mintick,
      precision: ds.precision,
      timeframeLabel: '1m',
      ignoreDateRange: true,
      timeframeSeconds: 60,
    },
    pine
  );
  assert.equal(session.hasParseError, false);

  const splitPoints = [0, 31, 89, 140, 193, totalBars];
  for (let s = 0; s < splitPoints.length - 1; s++) {
    const slice = candles.slice(splitPoints[s], splitPoints[s + 1]);
    session.processChunk({
      candles: slice,
      isFinalChunk: s === splitPoints.length - 2,
      timeframeSeconds: 60,
    });
  }
  const streamedResult = session.finalize();

  assert.equal(streamedResult.metrics.totalBars, fullResult.metrics.totalBars);
  assert.equal(streamedResult.metrics.totalTrades, fullResult.metrics.totalTrades);
  assert.equal(streamedResult.metrics.closedTrades, fullResult.metrics.closedTrades);
  assert.equal(streamedResult.metrics.winningTrades, fullResult.metrics.winningTrades);
  assert.equal(streamedResult.metrics.losingTrades, fullResult.metrics.losingTrades);
  assert.ok(
    Math.abs(streamedResult.metrics.finalEquity - fullResult.metrics.finalEquity) < 1e-6,
    `Final equity mismatch: ${streamedResult.metrics.finalEquity} vs ${fullResult.metrics.finalEquity}`
  );
  assert.ok(
    Math.abs(streamedResult.metrics.maxDrawdownPercent - fullResult.metrics.maxDrawdownPercent) < 1e-6
  );

  for (let i = 0; i < fullResult.trades.length; i++) {
    const a = fullResult.trades[i];
    const b = streamedResult.trades[i];
    assert.equal(b.side, a.side);
    assert.equal(b.entryBar, a.entryBar);
    assert.equal(b.exitBar, a.exitBar);
    assert.equal(b.exitReason, a.exitReason);
    assert.ok(Math.abs(b.entryPrice - a.entryPrice) < 1e-9);
    assert.ok(Math.abs(b.exitPrice - a.exitPrice) < 1e-9);
    assert.ok(Math.abs(b.pnl - a.pnl) < 1e-6);
  }

  // Verify plot parity (especially persistent `var customSignalCount` and indicators)
  assert.equal(streamedResult.plots.length, fullResult.plots.length);
  for (let p = 0; p < fullResult.plots.length; p++) {
    const fullPts = fullResult.plots[p].data;
    const stPts = streamedResult.plots[p].data;
    assert.equal(stPts.length, fullPts.length);
    const lastIdx = fullPts.length - 1;
    assert.ok(Math.abs(stPts[lastIdx].value - fullPts[lastIdx].value) < 1e-6);
  }

  // Verify 30m Session Stats parity
  assert.equal(
    streamedResult.timeAnalysis.totalTradingDays,
    fullResult.timeAnalysis.totalTradingDays
  );
  for (let h = 0; h < 48; h++) {
    assert.equal(
      streamedResult.timeAnalysis.buckets[h].daysWithCandles,
      fullResult.timeAnalysis.buckets[h].daysWithCandles
    );
    assert.equal(
      streamedResult.timeAnalysis.buckets[h].totalTrades,
      fullResult.timeAnalysis.buckets[h].totalTrades
    );
    assert.ok(
      Math.abs(
        streamedResult.timeAnalysis.buckets[h].netPnl -
          fullResult.timeAnalysis.buckets[h].netPnl
      ) < 1e-6
    );
  }
});

test('runChunkedStreamingBacktest runs multi-file folder 1s -> 1m and 1s -> 1s seamlessly without resetting state, and exports valid CSV/JSON Blobs', async () => {
  const startUnix = Math.floor(Date.UTC(2025, 4, 1, 9, 0, 0) / 1000);
  const totalSec = 360; // 6 full 1m bars split across 3 separate CSV files (120s each)
  const raw1s = [];
  const rowLines: string[] = [];

  for (let i = 0; i < totalSec; i++) {
    const base = 150 + Math.sin(i * 0.08) * 0.6;
    const open = Number(base.toFixed(3));
    const close = Number((base + (i % 2 === 0 ? 0.03 : -0.02)).toFixed(3));
    let high = Number((Math.max(open, close) + 0.05).toFixed(3));
    let low = Number((Math.min(open, close) - 0.05).toFixed(3));
    // Trigger exact intrabar TP on sec 78 (inside file 1), SL on sec 205 (inside file 2)
    if (i === 78) high = 151.4;
    if (i === 205) low = 148.5;

    raw1s.push({ time: startUnix + i, open, high, low, close, volume: 2 });
    const d = new Date((startUnix + i) * 1000);
    const ts = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(
      d.getUTCDate()
    ).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
      d.getUTCMinutes()
    ).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
    rowLines.push(`${ts},${open.toFixed(3)},${high.toFixed(3)},${low.toFixed(3)},${close.toFixed(3)},2`);
  }

  const header = 'Time (UTC),Open,High,Low,Close,Volume';
  const file1 = new Blob([[header, ...rowLines.slice(0, 120)].join('\n')]);
  const file2 = new Blob(['\uFEFF' + [header, ...rowLines.slice(120, 240)].join('\n')]);
  const file3 = new Blob([[header, ...rowLines.slice(240, 360)].join('\n')]);
  const folderSource = createMultiFileByteSource('USDJPY_MultiPart', [file1, file2, file3]);
  const probe = await probeLargeCsvFile(folderSource, 'USDJPY_MultiPart');

  const pine = `//@version=5
strategy("Multi-File Folder Parity", overlay = true, initial_capital = 5000, commission_value = 0)
var int barCounter = 0
barCounter += 1
if bar_index == 0 or bar_index == 2 or bar_index == 4
    strategy.entry("L", strategy.long, qty = 5)
    strategy.exit("ExitL", "L", stop = 148.8, limit = 151.2)
plot(barCounter, title = "Bars")
`;

  // 1) Aggregated 1s -> 1m across 3 files with tiny 2-bar chunks
  const progressEvents: number[] = [];
  const streamed1m = await runChunkedStreamingBacktest(
    folderSource,
    {
      probe,
      sourceTimeframe: '1s',
      targetTimeframe: '1m',
      pineCode: pine,
      ignoreDateRange: true,
      targetBarsPerChunk: 2,
    },
    (p) => progressEvents.push(p.barsProcessed)
  );

  assert.equal(streamed1m.error, null);
  assert.ok(streamed1m.result);
  assert.ok(streamed1m.chartDataset);
  assert.equal(streamed1m.rowsParsed, 360);
  assert.equal(streamed1m.totalOutputBars, 6);
  assert.equal(streamed1m.chunksProcessed, 3);
  assert.ok(progressEvents.length >= 1);

  const ref1sDs = {
    name: 'Ref1s',
    candles: raw1s,
    mintick: 0.001,
    precision: 3,
    startTime: startUnix,
    endTime: startUnix + totalSec - 1,
    timeframeLabel: '1s',
  };
  const prep1m = prepareTimeframeDataset(ref1sDs, '1s', '1m');
  const ref1m = runPineBacktest(prep1m.dataset, pine, {
    ignoreDateRange: true,
    baseCandles: prep1m.sourceCandles,
    aggStartSourceIdx: prep1m.aggStartSourceIdx,
    aggEndSourceIdx: prep1m.aggEndSourceIdx,
    timeframeSeconds: 60,
  });

  assert.equal(streamed1m.result.trades.length, ref1m.trades.length);
  assert.equal(streamed1m.result.metrics.finalEquity, ref1m.metrics.finalEquity);
  assert.equal(streamed1m.result.trades[0].exitReason, 'TP Hit');
  assert.equal(streamed1m.result.trades[0].exactExitTime, startUnix + 78);
  assert.equal(streamed1m.result.trades[1].exitReason, 'SL Hit');
  assert.equal(streamed1m.result.trades[1].exactExitTime, startUnix + 205);

  // 2) Raw 1s -> 1s chunked across 3 files
  const streamed1s = await runChunkedStreamingBacktest(folderSource, {
    probe,
    sourceTimeframe: '1s',
    targetTimeframe: '1s',
    pineCode: pine,
    ignoreDateRange: true,
    targetBarsPerChunk: 70,
  });
  assert.equal(streamed1s.error, null);
  assert.equal(streamed1s.totalOutputBars, 360);
  const ref1s = runPineBacktest(ref1sDs, pine, {
    ignoreDateRange: true,
    timeframeSeconds: 1,
  });
  assert.equal(streamed1s.result?.metrics.finalEquity, ref1s.metrics.finalEquity);
  assert.equal(streamed1s.result?.trades.length, ref1s.trades.length);

  // 3) Export Blob utilities
  const tradesCsvText = await buildTradesCsvBlob(streamed1m.result, 3).text();
  assert.ok(tradesCsvText.includes('Trade #,Side,Entry Time (UTC)'));
  assert.ok(tradesCsvText.includes('TP Hit'));
  assert.ok(tradesCsvText.includes('SL Hit'));

  const sessionCsvText = await buildSessionStatsCsvBlob(streamed1m.result).text();
  assert.ok(sessionCsvText.includes('Resolution,Bucket Index,Label (UTC)'));
  assert.ok(sessionCsvText.includes('09:00 - 09:29'));

  const reportJson = JSON.parse(
    await buildFullReportJsonBlob(streamed1m.result, 'USDJPY_MultiPart', '1s', '1m').text()
  );
  assert.equal(reportJson.datasetName, 'USDJPY_MultiPart');
  assert.equal(reportJson.metrics.totalBars, 6);
  assert.equal(reportJson.trades.length, ref1m.trades.length);
  assert.equal(sanitizeExportFilename('USDJPY (1s).csv', 'csv'), 'USDJPY_1s.csv');
});

test('arbitrary pasted TradingView Pine strategies compute exact win/loss counts, max win/loss streaks, streaming parity, and summary CSV export', async () => {
  const startUnix = Math.floor(Date.UTC(2025, 6, 1, 0, 0, 0) / 1000);
  const candles = [];
  const csvLines = ['Time (UTC),Open,High,Low,Close,Volume'];
  // Construct 6 deterministic trades: W, W, W, L, L, W => maxWinStreak = 3, maxLossStreak = 2, wins = 4, losses = 2
  const outcomes: Array<'W' | 'L'> = ['W', 'W', 'W', 'L', 'L', 'W'];
  for (let i = 0; i < 60; i++) {
    const slot = Math.floor(i / 10);
    const local = i % 10;
    const outcome = outcomes[slot];
    const open = 100;
    const close = 100;
    let high = 100.1;
    let low = 99.9;
    // Entry happens on local === 1 (from signal at local === 0). Trigger exit on local === 3.
    if (local === 3) {
      if (outcome === 'W') high = 102.0;
      else low = 98.0;
    }
    const ts = startUnix + i * 60;
    candles.push({ time: ts, open, high, low, close, volume: 10 });
    const d = new Date(ts * 1000);
    const dt = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(
      d.getUTCDate()
    ).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
      d.getUTCMinutes()
    ).padStart(2, '0')}:00`;
    csvLines.push(`${dt},${open},${high},${low},${close},10`);
  }

  const ds = {
    name: 'StreakTest_1m.csv',
    candles,
    mintick: 0.01,
    precision: 2,
    startTime: candles[0].time,
    endTime: candles[candles.length - 1].time,
    timeframeLabel: '1m',
  };

  // Arbitrary TradingView-style Pine v6 strategy with percent_of_equity, tuple indicators, plotshape, alertcondition
  const tvStrategy = `//@version=6
strategy("TV Copy-Paste Streak Test", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10, commission_value=0)
[macdLine, sigLine, histLine] = ta.macd(close, 12, 26, 9)
[bbMid, bbUp, bbLo] = ta.bb(close, 20, 2)
[stVal, stDir] = ta.supertrend(3.0, 10)
plot(stVal, "Supertrend", color.blue)
plotshape(bar_index % 10 == 0, title="Signal", color=color.green)
alertcondition(bar_index % 10 == 0, title="Entry Alert", message="Enter")
if bar_index % 10 == 0 and strategy.position_size == 0
    strategy.entry("L", strategy.long)
    strategy.exit("XL", "L", stop=98.5, limit=101.5)
if bar_index == 59
    strategy.close_all()
`;

  const fullRes = runPineBacktest(ds, tvStrategy, { ignoreDateRange: true });
  assert.equal(
    fullRes.diagnostics.filter((d) => d.severity === 'error').length,
    0,
    `Unexpected Pine errors: ${JSON.stringify(fullRes.diagnostics)}`
  );
  assert.equal(fullRes.metrics.closedTrades, 6);
  assert.equal(fullRes.metrics.winningTrades, 4);
  assert.equal(fullRes.metrics.losingTrades, 2);
  assert.equal(fullRes.metrics.maxConsecutiveWins, 3);
  assert.equal(fullRes.metrics.maxConsecutiveLosses, 2);

  // Verify streaming chunked backtest produces identical progress & final streak metrics
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv' });
  let lastProgress: {
    winningTrades: number;
    losingTrades: number;
    maxConsecutiveWins: number;
    maxConsecutiveLosses: number;
  } | null = null;
  const streamed = await runChunkedStreamingBacktest(
    blob,
    {
      sourceTimeframe: '1m',
      targetTimeframe: '1m',
      pineCode: tvStrategy,
      ignoreDateRange: true,
      targetBarsPerChunk: 15,
    },
    (p) => {
      lastProgress = {
        winningTrades: p.winningTrades,
        losingTrades: p.losingTrades,
        maxConsecutiveWins: p.maxConsecutiveWins,
        maxConsecutiveLosses: p.maxConsecutiveLosses,
      };
    },
    'StreakTest_1m.csv'
  );
  assert.equal(streamed.error, null);
  assert.ok(streamed.result);
  assert.equal(streamed.result.metrics.winningTrades, 4);
  assert.equal(streamed.result.metrics.losingTrades, 2);
  assert.equal(streamed.result.metrics.maxConsecutiveWins, 3);
  assert.equal(streamed.result.metrics.maxConsecutiveLosses, 2);
  assert.deepEqual(lastProgress, {
    winningTrades: 4,
    losingTrades: 2,
    maxConsecutiveWins: 3,
    maxConsecutiveLosses: 2,
  });

  // Verify exports contain all 4 metrics
  const summaryCsv = await buildSummaryCsvBlob(streamed.result, 'StreakTest_1m.csv', '1m', '1m').text();
  assert.ok(summaryCsv.includes('Winning Trades,4'));
  assert.ok(summaryCsv.includes('Losing Trades,2'));
  assert.ok(summaryCsv.includes('Max Winning Streak,3'));
  assert.ok(summaryCsv.includes('Max Losing Streak,2'));

  const sessionCsv = await buildSessionStatsCsvBlob(streamed.result).text();
  assert.ok(
    sessionCsv.includes(
      'Total Winning Trades,Total Losing Trades,Max Winning Streak,Max Losing Streak,Total Buy (Long) Trades,Total Sell (Short) Trades,Buy Winning Trades,Buy Losing Trades,Buy Win Rate %,Sell Winning Trades,Sell Losing Trades,Sell Win Rate %'
    )
  );
  assert.ok(sessionCsv.includes(',4,2,3,2,6,0,4,2,66.67,0,0,0.00\n'));
});

test('Buy/Sell trade counts & win rates match across full backtest, Live Mode projection, chunked streaming, and pasted Pine v5/v6 syntax', async () => {
  const startUnix = Math.floor(Date.UTC(2025, 0, 10, 10, 0, 0) / 1000);
  const candles: Array<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }> = [];
  const csvLines = ['Time (UTC),Open,High,Low,Close,Volume'];

  // 4 trades:
  // bar 0: Buy @ 100 -> bar 2 TP @ 102 (WIN)
  // bar 4: Sell @ 100 -> bar 6 TP @ 98 (WIN)
  // bar 8: Buy @ 100 -> bar 10 SL @ 98 (LOSS)
  // bar 12: Sell @ 100 -> bar 14 SL @ 102 (LOSS)
  for (let i = 0; i < 16; i++) {
    let high = 100.5;
    let low = 99.5;
    if (i === 2 || i === 14) high = 102.5;
    if (i === 6 || i === 10) low = 97.5;
    const t = startUnix + i * 60;
    candles.push({ time: t, open: 100, high, low, close: 100, volume: 5 });
    const d = new Date(t * 1000);
    const ts = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(
      d.getUTCDate()
    ).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
      d.getUTCMinutes()
    ).padStart(2, '0')}:00`;
    csvLines.push(`${ts},100.00,${high.toFixed(2)},${low.toFixed(2)},100.00,5`);
  }

  const ds = {
    name: 'BuySellTest_1m.csv',
    candles,
    mintick: 0.01,
    precision: 2,
    startTime: candles[0].time,
    endTime: candles[candles.length - 1].time,
    timeframeLabel: '1m',
  };

  // Uses when=, from_entry=, default_qty_type=strategy.fixed, strategy.close(id=)
  const pine = `//@version=5
strategy("Buy Sell Arbitrary Test", overlay=true, initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=5, commission_value=0)
buySig = bar_index == 0 or bar_index == 8
sellSig = bar_index == 4 or bar_index == 12
strategy.entry("MyLong", strategy.long, when=buySig)
strategy.exit("ExitLong", from_entry="MyLong", limit=102.0, stop=98.0, when=buySig)
strategy.entry("MyShort", strategy.short, qty_percent=10, when=sellSig)
strategy.exit("ExitShort", from_entry="MyShort", limit=98.0, stop=102.0, when=sellSig)
strategy.close("MyLong", when=bar_index == 15)
`;

  const fullRes = runPineBacktest(ds, pine, { ignoreDateRange: true });
  assert.equal(
    fullRes.diagnostics.filter((d) => d.severity === 'error').length,
    0,
    `Unexpected errors: ${JSON.stringify(fullRes.diagnostics)}`
  );
  assert.equal(fullRes.metrics.totalTrades, 4);
  assert.equal(fullRes.metrics.closedTrades, 4);
  assert.equal(fullRes.metrics.longTrades, 2);
  assert.equal(fullRes.metrics.shortTrades, 2);
  assert.equal(fullRes.metrics.longWinningTrades, 1);
  assert.equal(fullRes.metrics.longLosingTrades, 1);
  assert.equal(fullRes.metrics.shortWinningTrades, 1);
  assert.equal(fullRes.metrics.shortLosingTrades, 1);
  assert.equal(fullRes.metrics.longWinRate, 50);
  assert.equal(fullRes.metrics.shortWinRate, 50);
  // First Buy used default_qty_type=strategy.fixed, default_qty_value=5
  assert.equal(fullRes.trades[0].qty, 5);
  // First Sell used qty_percent=10 of ~10010 / 100
  assert.ok(fullRes.trades[1].qty > 9 && fullRes.trades[1].qty < 11);

  // Live Mode projection at bar 7: 1 Buy win + 1 Sell win closed
  const liveSnap = projectCausalBacktestAtCutoff(
    fullRes,
    candles,
    startUnix + 7 * 60,
    100,
    { visibleBarCount: 8 }
  );
  assert.equal(liveSnap.metrics.longTrades, 1);
  assert.equal(liveSnap.metrics.shortTrades, 1);
  assert.equal(liveSnap.metrics.longWinningTrades, 1);
  assert.equal(liveSnap.metrics.longLosingTrades, 0);
  assert.equal(liveSnap.metrics.shortWinningTrades, 1);
  assert.equal(liveSnap.metrics.shortLosingTrades, 0);
  assert.equal(liveSnap.metrics.longWinRate, 100);
  assert.equal(liveSnap.metrics.shortWinRate, 100);

  // Full-file chunked Live Mode streaming
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv' });
  let sawLiveFlag = false;
  let finalProg: { longTrades: number; shortTrades: number; longWinRate: number; shortWinRate: number } | null = null;
  const streamed = await runChunkedStreamingBacktest(
    blob,
    {
      sourceTimeframe: '1m',
      targetTimeframe: '1m',
      pineCode: pine,
      ignoreDateRange: true,
      targetBarsPerChunk: 5,
    },
    (p) => {
      if (p.liveMode) sawLiveFlag = true;
      finalProg = {
        longTrades: p.longTrades,
        shortTrades: p.shortTrades,
        longWinRate: p.longWinRate,
        shortWinRate: p.shortWinRate,
      };
    },
    'BuySellTest_1m.csv'
  );
  assert.equal(streamed.error, null);
  assert.ok(streamed.result);
  assert.equal(sawLiveFlag, true);
  assert.deepEqual(finalProg, {
    longTrades: 2,
    shortTrades: 2,
    longWinRate: 50,
    shortWinRate: 50,
  });
  assert.equal(streamed.result.metrics.longTrades, 2);
  assert.equal(streamed.result.metrics.shortTrades, 2);
  assert.equal(streamed.result.metrics.longWinRate, 50);
  assert.equal(streamed.result.metrics.shortWinRate, 50);

  // Verify Summary CSV export includes Buy/Sell counts & win rates
  const summaryCsv = await buildSummaryCsvBlob(streamed.result, 'BuySellTest_1m.csv', '1m', '1m').text();
  assert.ok(summaryCsv.includes('Buy (Long) Trades,2'));
  assert.ok(summaryCsv.includes('Buy Winning Trades,1'));
  assert.ok(summaryCsv.includes('Buy Losing Trades,1'));
  assert.ok(summaryCsv.includes('Buy Win Rate %,50.0000'));
  assert.ok(summaryCsv.includes('Sell (Short) Trades,2'));
  assert.ok(summaryCsv.includes('Sell Winning Trades,1'));
  assert.ok(summaryCsv.includes('Sell Losing Trades,1'));
  assert.ok(summaryCsv.includes('Sell Win Rate %,50.0000'));

  // Verify per-minute timeAnalysis rows also expose exact longWinRate/shortWinRate
  const buyMinute = streamed.result.timeAnalysis.buckets
    .flatMap((b) => b.minutes)
    .find((m) => m.label === '10:00');
  assert.ok(buyMinute);
  assert.equal(buyMinute.longTrades, 1);
  assert.equal(buyMinute.shortTrades, 0);
  assert.equal(buyMinute.longWinRate, 100);
});
