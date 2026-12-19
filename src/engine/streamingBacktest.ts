import { inferPrecisionAndMintick } from './csvParser';
import {
  isLikelyCsvHeaderLine,
  parseRowFromBytes,
  probeLargeCsvFile,
  type ByteReadableSource,
  type CsvFileProbe,
} from './largeCsvEngine';
import {
  createStreamingPineSession,
  emptyErrorResult,
} from './pineParser';
import {
  compareTimeframes,
  getTimeframeBucketStart,
  getTimeframeDef,
  type TimeframeId,
} from './timeframe';
import type {
  BacktestResult,
  Candle,
  InputOverrides,
  ParsedDataset,
} from './types';

const STREAM_READ_BYTES = 8 * 1024 * 1024;
const DEFAULT_TARGET_BARS_PER_CHUNK = 40_000;
const DEFAULT_MAX_RAW_BARS_PER_CHUNK = 250_000;
const DEFAULT_MAX_CHART_CANDLES = 120_000;

export interface StreamingBacktestConfig {
  probe?: CsvFileProbe;
  sourceTimeframe: TimeframeId;
  targetTimeframe: TimeframeId;
  pineCode: string;
  overrides?: InputOverrides;
  ignoreDateRange?: boolean;
  signal?: AbortSignal;
  targetBarsPerChunk?: number;
  maxRawBarsPerChunk?: number;
  maxChartCandles?: number;
}

export interface StreamingBacktestProgress {
  chunkIndex: number;
  pct: number;
  bytesRead: number;
  totalBytes: number;
  rowsParsed: number;
  barsProcessed: number;
  tradesCount: number;
  closedTrades: number;
  winningTrades: number;
  losingTrades: number;
  longTrades: number;
  shortTrades: number;
  longWinningTrades: number;
  longLosingTrades: number;
  shortWinningTrades: number;
  shortLosingTrades: number;
  longWinRate: number;
  shortWinRate: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  netProfit: number;
  winRate: number;
  maxDrawdownPercent: number;
  speedBytesPerSec: number;
  liveMode: boolean;
  intrabarResolution: boolean;
}

export interface StreamingBacktestResult {
  result: BacktestResult | null;
  chartDataset: ParsedDataset | null;
  chartSourceTimeframe: TimeframeId;
  error: string | null;
  warnings: string[];
  rowsParsed: number;
  totalOutputBars: number;
  chunksProcessed: number;
  fullStartTime: number;
  fullEndTime: number;
  cancelled?: boolean;
}

/**
 * Streams any `ByteReadableSource` (multi-GB single CSV, multi-file folder stream, or Drive stream)
 * sequentially chunk-by-chunk into a continuous `StreamingPineSession`.
 *
 * Strategy state (`var` variables, indicators, lookbacks, open positions, SL/TP, equity, drawdown,
 * trades, and 30m session stats) persists uninterrupted from chunk/file #1 to the final chunk/file.
 */
export async function runChunkedStreamingBacktest(
  file: ByteReadableSource,
  config: StreamingBacktestConfig,
  onProgress?: (progress: StreamingBacktestProgress) => void,
  fileName?: string
): Promise<StreamingBacktestResult> {
  const probe = config.probe ?? (await probeLargeCsvFile(file, fileName));
  const warnings: string[] = [];

  const isAggregating =
    compareTimeframes(config.targetTimeframe, config.sourceTimeframe) > 0;
  const effectiveTargetTf: TimeframeId = isAggregating
    ? config.targetTimeframe
    : config.sourceTimeframe;
  const targetTfSeconds = getTimeframeDef(effectiveTargetTf).approxSeconds;

  const targetBarsPerChunk = Math.max(
    1,
    config.targetBarsPerChunk ?? DEFAULT_TARGET_BARS_PER_CHUNK
  );
  const maxRawBarsPerChunk = Math.max(
    targetBarsPerChunk,
    config.maxRawBarsPerChunk ?? DEFAULT_MAX_RAW_BARS_PER_CHUNK
  );
  const maxChartCandles = Math.max(
    1000,
    config.maxChartCandles ?? DEFAULT_MAX_CHART_CANDLES
  );

  const session = createStreamingPineSession(
    {
      name: probe.fileName,
      mintick: probe.mintick,
      precision: probe.precision,
      timeframeLabel: effectiveTargetTf,
      overrides: config.overrides,
      ignoreDateRange: config.ignoreDateRange,
      timeframeSeconds: targetTfSeconds,
    },
    config.pineCode
  );

  if (session.hasParseError) {
    const errMsg =
      session.diagnostics.find((d) => d.severity === 'error')?.message ??
      'Pine Script compilation failed.';
    return {
      result: session.finalize(),
      chartDataset: null,
      chartSourceTimeframe: effectiveTargetTf,
      error: errMsg,
      warnings,
      rowsParsed: 0,
      totalOutputBars: 0,
      chunksProcessed: 0,
      fullStartTime: probe.startTime,
      fullEndTime: probe.endTime,
    };
  }

  const totalToRead = Math.max(1, file.size - probe.headerEndOffset);
  const colStarts = new Int32Array(32);
  const colEnds = new Int32Array(32);

  let offset = probe.headerEndOffset;
  let bytesRead = 0;
  let rowsParsed = 0;
  let skippedRows = 0;
  let chunksProcessed = 0;
  let totalOutputBars = 0;
  let fullStartTime = probe.startTime;
  let fullEndTime = probe.endTime;

  let leftover: Uint8Array = new Uint8Array(0);

  // Rolling chart tail (keeps browser chart RAM bounded regardless of file size)
  let chartCandles: Candle[] = [];
  const pushChartCandle = (c: Candle) => {
    if (totalOutputBars === 0) {
      fullStartTime = c.time;
    }
    fullEndTime = c.time;
    totalOutputBars++;
    chartCandles.push(c);
    if (chartCandles.length >= maxChartCandles + 20_000) {
      chartCandles = chartCandles.slice(-maxChartCandles);
    }
  };

  // Batch accumulators
  let batchCandles: Candle[] = [];
  let batchRawCandles: Candle[] = [];
  let batchAggStarts: number[] = [];
  let batchAggEnds: number[] = [];

  // Pending trailing bucket/bar held across chunk seams so candles are never split
  let heldRawBar: Candle | null = null;
  let activeAggBucket: Candle | null = null;
  let activeAggRaw: Candle[] = [];

  const startedAt = performance.now();
  let lastProgressAt = startedAt;

  const emitProgress = (force = false) => {
    if (!onProgress) return;
    const now = performance.now();
    if (!force && now - lastProgressAt < 120) return;
    lastProgressAt = now;
    const snap = session.getSnapshot(false, false);
    const elapsedSec = Math.max(0.01, (now - startedAt) / 1000);
    onProgress({
      chunkIndex: chunksProcessed,
      pct: force
        ? 100
        : Math.min(99, Math.round((bytesRead / totalToRead) * 100)),
      bytesRead,
      totalBytes: totalToRead,
      rowsParsed,
      barsProcessed: session.getTotalBarsProcessed(),
      tradesCount: session.getTradesCount(),
      closedTrades: snap.metrics.closedTrades,
      winningTrades: snap.metrics.winningTrades,
      losingTrades: snap.metrics.losingTrades,
      longTrades: snap.metrics.longTrades,
      shortTrades: snap.metrics.shortTrades,
      longWinningTrades: snap.metrics.longWinningTrades,
      longLosingTrades: snap.metrics.longLosingTrades,
      shortWinningTrades: snap.metrics.shortWinningTrades,
      shortLosingTrades: snap.metrics.shortLosingTrades,
      longWinRate: snap.metrics.longWinRate,
      shortWinRate: snap.metrics.shortWinRate,
      maxConsecutiveWins: snap.metrics.maxConsecutiveWins,
      maxConsecutiveLosses: snap.metrics.maxConsecutiveLosses,
      netProfit: snap.metrics.netProfit,
      winRate: snap.metrics.winRate,
      maxDrawdownPercent: snap.metrics.maxDrawdownPercent,
      speedBytesPerSec: bytesRead / elapsedSec,
      liveMode: true,
      intrabarResolution: isAggregating,
    });
  };

  const flushBatch = (isFinalChunk: boolean) => {
    if (batchCandles.length === 0) return;
    chunksProcessed++;
    if (isAggregating) {
      session.processChunk({
        candles: batchCandles,
        isFinalChunk,
        baseCandles: batchRawCandles,
        aggStartSourceIdx: Int32Array.from(batchAggStarts),
        aggEndSourceIdx: Int32Array.from(batchAggEnds),
        timeframeSeconds: targetTfSeconds,
      });
    } else {
      session.processChunk({
        candles: batchCandles,
        isFinalChunk,
        timeframeSeconds: targetTfSeconds,
      });
    }
    batchCandles = [];
    batchRawCandles = [];
    batchAggStarts = [];
    batchAggEnds = [];
    emitProgress(false);
  };

  const finalizeActiveAggBucket = () => {
    if (!activeAggBucket) return;
    const startIdx = batchRawCandles.length;
    for (let i = 0; i < activeAggRaw.length; i++) {
      batchRawCandles.push(activeAggRaw[i]);
    }
    const endIdx = batchRawCandles.length - 1;
    batchCandles.push(activeAggBucket);
    batchAggStarts.push(startIdx);
    batchAggEnds.push(endIdx);
    pushChartCandle(activeAggBucket);
    activeAggBucket = null;
    activeAggRaw = [];
  };

  const ingestRawRow = (c: Candle) => {
    rowsParsed++;

    if (!isAggregating) {
      if (!heldRawBar) {
        heldRawBar = c;
        return;
      }
      if (c.time === heldRawBar.time) {
        // Keep latest duplicate timestamp row consistently with streamLargeCsvFile
        heldRawBar = c;
        return;
      }
      if (c.time > heldRawBar.time) {
        batchCandles.push(heldRawBar);
        pushChartCandle(heldRawBar);
        heldRawBar = c;
        if (batchCandles.length >= targetBarsPerChunk) {
          flushBatch(false);
        }
        return;
      }
      // Rare out-of-order row right at tail: attach to held/prev monotonically
      batchCandles.push(heldRawBar);
      pushChartCandle(heldRawBar);
      heldRawBar = c;
      if (batchCandles.length >= targetBarsPerChunk) {
        flushBatch(false);
      }
      return;
    }

    // Aggregating sourceTf -> targetTimeframe
    const bTime = getTimeframeBucketStart(c.time, effectiveTargetTf);
    if (!activeAggBucket) {
      activeAggBucket = {
        time: bTime,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      };
      activeAggRaw = [c];
      return;
    }

    if (bTime === activeAggBucket.time) {
      if (c.high > activeAggBucket.high) activeAggBucket.high = c.high;
      if (c.low < activeAggBucket.low) activeAggBucket.low = c.low;
      activeAggBucket.close = c.close;
      activeAggBucket.volume += c.volume;
      activeAggRaw.push(c);
      return;
    }

    // Completed previous bucket
    finalizeActiveAggBucket();

    if (
      batchCandles.length >= targetBarsPerChunk ||
      batchRawCandles.length >= maxRawBarsPerChunk
    ) {
      flushBatch(false);
    }

    activeAggBucket = {
      time: bTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    };
    activeAggRaw = [c];
  };

  while (offset < file.size) {
    if (config.signal?.aborted) {
      return {
        result: null,
        chartDataset: null,
        chartSourceTimeframe: effectiveTargetTf,
        error: 'Full-file streaming backtest cancelled.',
        warnings,
        rowsParsed,
        totalOutputBars,
        chunksProcessed,
        fullStartTime,
        fullEndTime,
        cancelled: true,
      };
    }

    const end = Math.min(file.size, offset + STREAM_READ_BYTES);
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
      const c = parseRowFromBytes(
        work,
        pos,
        nl,
        probe.layout,
        colStarts,
        colEnds
      );
      pos = nl + 1;

      if (!c) {
        if (
          rowLen > 2 &&
          !(
            !probe.layout.headerWasData &&
            isLikelyCsvHeaderLine(work, rowStartPos, nl)
          )
        ) {
          skippedRows++;
        }
        continue;
      }

      ingestRawRow(c);
    }

    emitProgress(false);
  }

  // Final trailing line if EOF lacked newline
  if (leftover.length > 0) {
    const c = parseRowFromBytes(
      leftover,
      0,
      leftover.length,
      probe.layout,
      colStarts,
      colEnds
    );
    if (c) {
      ingestRawRow(c);
    } else if (
      leftover.length > 2 &&
      !(
        !probe.layout.headerWasData &&
        isLikelyCsvHeaderLine(leftover, 0, leftover.length)
      )
    ) {
      skippedRows++;
    }
  }

  // Move any held final bar/bucket into final batch so `isFinalChunk: true` runs on the final bar
  if (isAggregating) {
    finalizeActiveAggBucket();
  } else if (heldRawBar) {
    batchCandles.push(heldRawBar);
    pushChartCandle(heldRawBar);
    heldRawBar = null;
  }

  if (batchCandles.length > 0) {
    flushBatch(true);
  }

  if (totalOutputBars === 0 || chartCandles.length === 0) {
    const emptyDs: ParsedDataset = {
      name: probe.fileName,
      candles: [],
      mintick: probe.mintick,
      precision: probe.precision,
      startTime: probe.startTime,
      endTime: probe.endTime,
      timeframeLabel: effectiveTargetTf,
    };
    return {
      result: emptyErrorResult(emptyDs, [
        {
          line: 1,
          message: 'No valid candle rows were found in this CSV source.',
          severity: 'error',
        },
      ]),
      chartDataset: null,
      chartSourceTimeframe: effectiveTargetTf,
      error: 'No valid candle rows were found in this CSV source.',
      warnings,
      rowsParsed,
      totalOutputBars: 0,
      chunksProcessed,
      fullStartTime: probe.startTime,
      fullEndTime: probe.endTime,
    };
  }

  if (chartCandles.length > maxChartCandles) {
    chartCandles = chartCandles.slice(-maxChartCandles);
  }

  const finalResult = session.finalize();
  emitProgress(true);

  if (skippedRows > 0) {
    warnings.push(`Skipped ${skippedRows.toLocaleString()} malformed rows.`);
  }
  warnings.push(
    `Live Mode backtest completed across ${totalOutputBars.toLocaleString()} ${effectiveTargetTf} bars (${rowsParsed.toLocaleString()} source ${config.sourceTimeframe} rows${isAggregating ? ' with exact intrabar tick order' : ''}) in ${chunksProcessed.toLocaleString()} uninterrupted chunk${chunksProcessed === 1 ? '' : 's'}.`
  );
  if (totalOutputBars > chartCandles.length) {
    warnings.push(
      `Chart displays the final ${chartCandles.length.toLocaleString()} ${effectiveTargetTf} bars to keep rendering fast; KPI metrics, Trade Ledger, 30m Session Stats, Equity Curve, and Export contain the full file.`
    );
  }

  const { precision, mintick } = inferPrecisionAndMintick(chartCandles);

  const chartDataset: ParsedDataset = {
    name: probe.fileName,
    candles: chartCandles,
    mintick,
    precision,
    startTime: chartCandles[0].time,
    endTime: chartCandles[chartCandles.length - 1].time,
    timeframeLabel: effectiveTargetTf,
  };

  return {
    result: finalResult,
    chartDataset,
    chartSourceTimeframe: effectiveTargetTf,
    error: null,
    warnings,
    rowsParsed,
    totalOutputBars,
    chunksProcessed,
    fullStartTime,
    fullEndTime,
  };
}
