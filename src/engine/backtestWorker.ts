import { parseCandleCsv, parseCandleFile, type CsvParseResult } from './csvParser';
import {
  createMultiFileByteSource,
  hydrateDiskIntrabarSlices,
  streamLargeCsvFile,
  type ByteReadableSource,
  type CsvDiskSeekIndex,
  type CsvFileProbe,
  type LargeStreamOptions,
  type LargeStreamProgress,
} from './largeCsvEngine';
import {
  createProjectDataByteSource,
  readFullProjectCsvText,
  type ProjectFileDescriptor,
} from './projectDataClient';
import { runPineBacktest, type BacktestOptions } from './pineParser';
import {
  buildLiveCandlesUpToSourceIdx,
  compareTimeframes,
  getTimeframeDef,
  prepareTimeframeDataset,
  type PreparedTimeframeData,
  type TimeframeId,
} from './timeframe';
import {
  runChunkedStreamingBacktest,
  type StreamingBacktestConfig,
  type StreamingBacktestProgress,
} from './streamingBacktest';
import type { BacktestResult, Candle, ParsedDataset } from './types';

export interface TransferableDatasetColumns {
  name: string;
  mintick: number;
  precision: number;
  startTime: number;
  endTime: number;
  timeframeLabel: string;
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

export function packDatasetToTransferableColumns(
  dataset: ParsedDataset
): { payload: TransferableDatasetColumns; buffers: ArrayBuffer[] } {
  const n = dataset.candles.length;
  const time = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);

  const src = dataset.candles;
  for (let i = 0; i < n; i++) {
    const c = src[i];
    time[i] = c.time;
    open[i] = c.open;
    high[i] = c.high;
    low[i] = c.low;
    close[i] = c.close;
    volume[i] = c.volume;
  }

  return {
    payload: {
      name: dataset.name,
      mintick: dataset.mintick,
      precision: dataset.precision,
      startTime: dataset.startTime,
      endTime: dataset.endTime,
      timeframeLabel: dataset.timeframeLabel,
      time,
      open,
      high,
      low,
      close,
      volume,
    },
    buffers: [
      time.buffer,
      open.buffer,
      high.buffer,
      low.buffer,
      close.buffer,
      volume.buffer,
    ],
  };
}

export function unpackTransferableColumnsToDataset(
  cols: TransferableDatasetColumns
): ParsedDataset {
  const n = cols.time.length;
  const candles: Candle[] = new Array(n);
  for (let i = 0; i < n; i++) {
    candles[i] = {
      time: cols.time[i],
      open: cols.open[i],
      high: cols.high[i],
      low: cols.low[i],
      close: cols.close[i],
      volume: cols.volume[i],
    };
  }
  return {
    name: cols.name,
    candles,
    mintick: cols.mintick,
    precision: cols.precision,
    startTime: cols.startTime,
    endTime: cols.endTime,
    timeframeLabel: cols.timeframeLabel,
  };
}

export type WorkerRequest =
  | { id: number; type: 'parse_file'; file: File }
  | { id: number; type: 'parse_text'; text: string; fileName: string }
  | { id: number; type: 'parse_project_file'; projectFile: ProjectFileDescriptor }
  | {
      id: number;
      type: 'stream_large_file';
      file?: File;
      files?: File[];
      folderName?: string;
      projectFile?: ProjectFileDescriptor;
      options: Omit<LargeStreamOptions, 'signal'>;
    }
  | { id: number; type: 'cancel_stream' }
  | {
      id: number;
      type: 'run_backtest';
      datasetId: number;
      dataset?: ParsedDataset;
      sourceTf: TimeframeId;
      targetTf: TimeframeId;
      pineCode: string;
      options?: BacktestOptions;
    }
  | {
      id: number;
      type: 'run_streaming_backtest';
      file?: File;
      files?: File[];
      folderName?: string;
      projectFile?: ProjectFileDescriptor;
      config: Omit<StreamingBacktestConfig, 'signal'>;
    }
  | {
      id: number;
      type: 'run_live_prefix';
      datasetId: number;
      dataset?: ParsedDataset;
      sourceTf: TimeframeId;
      targetTf: TimeframeId;
      sourceCutoffIdx: number;
      pineCode: string;
      options?: BacktestOptions;
    };

export type WorkerResponse =
  | { id: number; type: 'progress'; pct: number }
  | { id: number; type: 'stream_progress'; progress: LargeStreamProgress }
  | {
      id: number;
      type: 'streaming_backtest_progress';
      progress: StreamingBacktestProgress;
    }
  | {
      id: number;
      type: 'streaming_backtest_done';
      datasetId: number | null;
      result: BacktestResult | null;
      chartSourceTimeframe: TimeframeId;
      error: string | null;
      warnings: string[];
      rowsParsed: number;
      totalOutputBars: number;
      chunksProcessed: number;
      fullStartTime: number;
      fullEndTime: number;
      cancelled?: boolean;
      columns?: TransferableDatasetColumns;
      chartDataset?: ParsedDataset;
    }
  | { id: number; type: 'parse_done'; datasetId: number | null; result: CsvParseResult }
  | {
      id: number;
      type: 'stream_done';
      datasetId: number | null;
      error: string | null;
      warnings: string[];
      cancelled?: boolean;
      columns?: TransferableDatasetColumns;
      dataset?: ParsedDataset;
      diskIndex?: CsvDiskSeekIndex | null;
    }
  | { id: number; type: 'backtest_done'; result: BacktestResult }
  | { id: number; type: 'live_backtest_done'; sourceCutoffIdx: number; result: BacktestResult }
  | { id: number; type: 'need_dataset'; datasetId: number }
  | { id: number; type: 'error'; message: string };

export interface DiskIntrabarContext {
  file: ByteReadableSource;
  probe: CsvFileProbe;
  diskIndex: CsvDiskSeekIndex;
  rawTimeframe: TimeframeId;
  barCache: Map<number, Candle[]>;
}

/**
 * Runs a strategy backtest with full exact intrabar SL/TP resolution—either from in-memory
 * `sourceCandles` OR on-demand directly from a multi-GB linked CSV file on disk.
 */
export async function runBacktestWithDiskResolution(
  prepared: PreparedTimeframeData,
  pineCode: string,
  options: BacktestOptions | undefined,
  diskContext?: DiskIntrabarContext | null
): Promise<BacktestResult> {
  const tfSeconds = getTimeframeDef(prepared.targetTf).approxSeconds;

  if (
    diskContext &&
    diskContext.diskIndex.times.length > 0 &&
    compareTimeframes(prepared.sourceTf, diskContext.rawTimeframe) > 0 &&
    compareTimeframes(prepared.targetTf, diskContext.rawTimeframe) > 0
  ) {
    const maxPasses = 6;
    let lastResult: BacktestResult | null = null;
    for (let pass = 0; pass < maxPasses; pass++) {
      const missingIntrabarBars: number[] = [];
      const result = runPineBacktest(prepared.dataset, pineCode, {
        ...options,
        barBaseCandles: diskContext.barCache,
        missingIntrabarBars,
        timeframeSeconds: tfSeconds,
      });
      lastResult = result;
      if (missingIntrabarBars.length === 0 || pass === maxPasses - 1) {
        return result;
      }
      await hydrateDiskIntrabarSlices(
        diskContext.file,
        diskContext.probe,
        diskContext.diskIndex,
        prepared.dataset.candles,
        prepared.targetTf,
        missingIntrabarBars,
        diskContext.barCache
      );
    }
    if (lastResult) return lastResult;
  }

  if (prepared.isAggregated) {
    return runPineBacktest(prepared.dataset, pineCode, {
      ...options,
      baseCandles: prepared.sourceCandles,
      aggStartSourceIdx: prepared.aggStartSourceIdx,
      aggEndSourceIdx: prepared.aggEndSourceIdx,
      timeframeSeconds: tfSeconds,
    });
  }

  return runPineBacktest(prepared.dataset, pineCode, {
    ...options,
    timeframeSeconds: tfSeconds,
  });
}

let cachedDatasetId: number | null = null;
let cachedSourceDataset: ParsedDataset | null = null;
let cachedPreparedKey: string | null = null;
let cachedPrepared: PreparedTimeframeData | null = null;
let cachedDiskSource: (DiskIntrabarContext & { datasetId: number; cacheKey: string | null }) | null =
  null;
let nextDatasetSeq = 1;
let activeStreamAbort: AbortController | null = null;

function getOrPrepare(
  datasetId: number,
  sourceDataset: ParsedDataset,
  sourceTf: TimeframeId,
  targetTf: TimeframeId
): PreparedTimeframeData {
  const key = `${datasetId}:${sourceTf}:${targetTf}:${sourceDataset.candles.length}`;
  if (cachedPrepared && cachedPreparedKey === key) {
    return cachedPrepared;
  }
  const prep = prepareTimeframeDataset(sourceDataset, sourceTf, targetTf);
  cachedPrepared = prep;
  cachedPreparedKey = key;
  return prep;
}

if (typeof self !== 'undefined') {
  self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
    const msg = event.data;
    try {
      if (msg.type === 'cancel_stream') {
        if (activeStreamAbort) {
          activeStreamAbort.abort();
          activeStreamAbort = null;
        }
        return;
      }

      if (msg.type === 'parse_file') {
        let lastPct = -1;
        const result = await parseCandleFile(msg.file, (pct) => {
          if (pct !== lastPct && (pct === 100 || pct - lastPct >= 2)) {
            lastPct = pct;
            self.postMessage({ id: msg.id, type: 'progress', pct } satisfies WorkerResponse);
          }
        });
        let datasetId: number | null = null;
        if (result.dataset && !result.error) {
          datasetId = nextDatasetSeq++;
          cachedDatasetId = datasetId;
          cachedSourceDataset = result.dataset;
          cachedPrepared = null;
          cachedPreparedKey = null;
          cachedDiskSource = null;
        }
        self.postMessage({ id: msg.id, type: 'parse_done', datasetId, result } satisfies WorkerResponse);
        return;
      }

      if (msg.type === 'parse_project_file') {
        const text = await readFullProjectCsvText(
          msg.projectFile.name,
          msg.projectFile.size,
          msg.projectFile.origin,
          msg.projectFile.driveSessionId
        );
        const result = parseCandleCsv(text, msg.projectFile.name);
        let datasetId: number | null = null;
        if (result.dataset && !result.error) {
          datasetId = nextDatasetSeq++;
          cachedDatasetId = datasetId;
          cachedSourceDataset = result.dataset;
          cachedPrepared = null;
          cachedPreparedKey = null;
          cachedDiskSource = null;
        }
        self.postMessage({ id: msg.id, type: 'parse_done', datasetId, result } satisfies WorkerResponse);
        return;
      }

      if (msg.type === 'stream_large_file') {
        if (activeStreamAbort) {
          activeStreamAbort.abort();
        }
        const abortCtrl = new AbortController();
        activeStreamAbort = abortCtrl;

        const source: ByteReadableSource | null =
          msg.files && msg.files.length > 0
            ? createMultiFileByteSource(
                msg.folderName ?? msg.files[0].name,
                msg.files
              )
            : msg.file
            ? msg.file
            : msg.projectFile
            ? createProjectDataByteSource(
                msg.projectFile.name,
                msg.projectFile.size,
                msg.projectFile.origin,
                msg.projectFile.driveSessionId
              )
            : null;

        if (!source) {
          self.postMessage({
            id: msg.id,
            type: 'stream_done',
            datasetId: null,
            error: 'No file source provided.',
            warnings: [],
          } satisfies WorkerResponse);
          return;
        }

        const resolvedFileName =
          msg.folderName ?? msg.file?.name ?? msg.projectFile?.name ?? 'Large_Candles.csv';
        const res = await streamLargeCsvFile(
          source,
          {
            ...msg.options,
            signal: abortCtrl.signal,
          },
          (progress) => {
            self.postMessage({
              id: msg.id,
              type: 'stream_progress',
              progress,
            } satisfies WorkerResponse);
          },
          resolvedFileName
        );

        if (activeStreamAbort === abortCtrl) {
          activeStreamAbort = null;
        }

        if (res.error || !res.dataset) {
          self.postMessage({
            id: msg.id,
            type: 'stream_done',
            datasetId: null,
            error: res.error,
            warnings: res.warnings,
            cancelled: res.cancelled,
          } satisfies WorkerResponse);
          return;
        }

        const datasetId = nextDatasetSeq++;
        cachedDatasetId = datasetId;
        cachedSourceDataset = res.dataset;
        cachedPrepared = null;
        cachedPreparedKey = null;

        if (res.diskIndex && msg.options.probe) {
          cachedDiskSource = {
            datasetId,
            file: source,
            probe: msg.options.probe,
            diskIndex: res.diskIndex,
            rawTimeframe: msg.options.sourceTimeframe,
            cacheKey: null,
            barCache: new Map(),
          };
        } else {
          cachedDiskSource = null;
        }

        // For large datasets (>100k bars), transfer zero-copy Float64Array buffers instead of cloning millions of JS objects
        if (res.dataset.candles.length > 100_000) {
          const { payload, buffers } = packDatasetToTransferableColumns(res.dataset);
          const workerScope = self as unknown as {
            postMessage: (message: WorkerResponse, transfer: Transferable[]) => void;
          };
          workerScope.postMessage(
            {
              id: msg.id,
              type: 'stream_done',
              datasetId,
              error: null,
              warnings: res.warnings,
              columns: payload,
              diskIndex: res.diskIndex ?? null,
            },
            buffers
          );
        } else {
          self.postMessage({
            id: msg.id,
            type: 'stream_done',
            datasetId,
            error: null,
            warnings: res.warnings,
            dataset: res.dataset,
            diskIndex: res.diskIndex ?? null,
          } satisfies WorkerResponse);
        }
        return;
      }

      if (msg.type === 'run_streaming_backtest') {
        if (activeStreamAbort) {
          activeStreamAbort.abort();
        }
        const abortCtrl = new AbortController();
        activeStreamAbort = abortCtrl;

        const source: ByteReadableSource | null =
          msg.files && msg.files.length > 0
            ? createMultiFileByteSource(
                msg.folderName ?? msg.files[0].name,
                msg.files
              )
            : msg.file
            ? msg.file
            : msg.projectFile
            ? createProjectDataByteSource(
                msg.projectFile.name,
                msg.projectFile.size,
                msg.projectFile.origin,
                msg.projectFile.driveSessionId
              )
            : null;

        if (!source) {
          self.postMessage({
            id: msg.id,
            type: 'streaming_backtest_done',
            datasetId: null,
            result: null,
            chartSourceTimeframe: msg.config.targetTimeframe,
            error: 'No file source provided.',
            warnings: [],
            rowsParsed: 0,
            totalOutputBars: 0,
            chunksProcessed: 0,
            fullStartTime: 0,
            fullEndTime: 0,
          } satisfies WorkerResponse);
          return;
        }

        const resolvedFileName =
          msg.folderName ?? msg.file?.name ?? msg.projectFile?.name ?? 'Large_Candles.csv';

        const res = await runChunkedStreamingBacktest(
          source,
          {
            ...msg.config,
            signal: abortCtrl.signal,
          },
          (progress) => {
            self.postMessage({
              id: msg.id,
              type: 'streaming_backtest_progress',
              progress,
            } satisfies WorkerResponse);
          },
          resolvedFileName
        );

        if (activeStreamAbort === abortCtrl) {
          activeStreamAbort = null;
        }

        if (res.cancelled || res.error || !res.chartDataset || !res.result) {
          self.postMessage({
            id: msg.id,
            type: 'streaming_backtest_done',
            datasetId: null,
            result: res.result,
            chartSourceTimeframe: res.chartSourceTimeframe,
            error: res.error,
            warnings: res.warnings,
            rowsParsed: res.rowsParsed,
            totalOutputBars: res.totalOutputBars,
            chunksProcessed: res.chunksProcessed,
            fullStartTime: res.fullStartTime,
            fullEndTime: res.fullEndTime,
            cancelled: res.cancelled,
          } satisfies WorkerResponse);
          return;
        }

        const datasetId = nextDatasetSeq++;
        cachedDatasetId = datasetId;
        cachedSourceDataset = res.chartDataset;
        cachedPrepared = null;
        cachedPreparedKey = null;
        cachedDiskSource = null;

        if (res.chartDataset.candles.length > 100_000) {
          const { payload, buffers } = packDatasetToTransferableColumns(res.chartDataset);
          const workerScope = self as unknown as {
            postMessage: (message: WorkerResponse, transfer: Transferable[]) => void;
          };
          workerScope.postMessage(
            {
              id: msg.id,
              type: 'streaming_backtest_done',
              datasetId,
              result: res.result,
              chartSourceTimeframe: res.chartSourceTimeframe,
              error: null,
              warnings: res.warnings,
              rowsParsed: res.rowsParsed,
              totalOutputBars: res.totalOutputBars,
              chunksProcessed: res.chunksProcessed,
              fullStartTime: res.fullStartTime,
              fullEndTime: res.fullEndTime,
              columns: payload,
            },
            buffers
          );
        } else {
          self.postMessage({
            id: msg.id,
            type: 'streaming_backtest_done',
            datasetId,
            result: res.result,
            chartSourceTimeframe: res.chartSourceTimeframe,
            error: null,
            warnings: res.warnings,
            rowsParsed: res.rowsParsed,
            totalOutputBars: res.totalOutputBars,
            chunksProcessed: res.chunksProcessed,
            fullStartTime: res.fullStartTime,
            fullEndTime: res.fullEndTime,
            chartDataset: res.chartDataset,
          } satisfies WorkerResponse);
        }
        return;
      }

      if (msg.type === 'parse_text') {
        const result = parseCandleCsv(msg.text, msg.fileName);
        let datasetId: number | null = null;
        if (result.dataset && !result.error) {
          datasetId = nextDatasetSeq++;
          cachedDatasetId = datasetId;
          cachedSourceDataset = result.dataset;
          cachedPrepared = null;
          cachedPreparedKey = null;
          cachedDiskSource = null;
        }
        self.postMessage({ id: msg.id, type: 'parse_done', datasetId, result } satisfies WorkerResponse);
        return;
      }

      if (msg.type === 'run_backtest' || msg.type === 'run_live_prefix') {
        if (msg.dataset) {
          cachedSourceDataset = msg.dataset;
          cachedDatasetId = msg.datasetId;
          cachedPrepared = null;
          cachedPreparedKey = null;
          if (cachedDiskSource && cachedDiskSource.datasetId !== msg.datasetId) {
            cachedDiskSource = null;
          }
        }

        const targetSource =
          msg.dataset ?? (msg.datasetId === cachedDatasetId ? cachedSourceDataset : null);

        if (!targetSource) {
          self.postMessage({
            id: msg.id,
            type: 'need_dataset',
            datasetId: msg.datasetId,
          } satisfies WorkerResponse);
          return;
        }

        const prepared = getOrPrepare(
          msg.datasetId,
          targetSource,
          msg.sourceTf,
          msg.targetTf
        );

        if (msg.type === 'run_backtest') {
          let activeDiskCtx: DiskIntrabarContext | null = null;
          if (cachedDiskSource && cachedDiskSource.datasetId === msg.datasetId) {
            const cacheSig = `${msg.datasetId}:${msg.targetTf}`;
            if (cachedDiskSource.cacheKey !== cacheSig) {
              cachedDiskSource.barCache.clear();
              cachedDiskSource.cacheKey = cacheSig;
            }
            activeDiskCtx = cachedDiskSource;
          }

          const result = await runBacktestWithDiskResolution(
            prepared,
            msg.pineCode,
            msg.options,
            activeDiskCtx
          );
          self.postMessage({ id: msg.id, type: 'backtest_done', result } satisfies WorkerResponse);
          return;
        }

        // Live prefix evaluation: ONLY candles <= sourceCutoffIdx exist!
        const liveCandles = buildLiveCandlesUpToSourceIdx(prepared, msg.sourceCutoffIdx);
        const liveDataset: ParsedDataset = {
          ...prepared.dataset,
          candles: liveCandles,
          startTime: liveCandles[0]?.time ?? prepared.dataset.startTime,
          endTime: liveCandles[liveCandles.length - 1]?.time ?? prepared.dataset.endTime,
        };
        const basePrefixLen = Math.min(prepared.sourceCandles.length, msg.sourceCutoffIdx + 1);
        const aggCount = liveCandles.length;
        const clampedAggEnd = prepared.isAggregated
          ? new Int32Array(aggCount)
          : undefined;
        if (clampedAggEnd) {
          for (let i = 0; i < aggCount - 1; i++) {
            clampedAggEnd[i] = prepared.aggEndSourceIdx[i];
          }
          if (aggCount > 0) {
            clampedAggEnd[aggCount - 1] = Math.max(0, basePrefixLen - 1);
          }
        }

        const result = runPineBacktest(liveDataset, msg.pineCode, {
          ...msg.options,
          baseCandles: prepared.isAggregated
            ? prepared.sourceCandles.slice(0, basePrefixLen)
            : undefined,
          aggStartSourceIdx: prepared.isAggregated
            ? prepared.aggStartSourceIdx.subarray(0, aggCount)
            : undefined,
          aggEndSourceIdx: clampedAggEnd,
        });

        self.postMessage({
          id: msg.id,
          type: 'live_backtest_done',
          sourceCutoffIdx: msg.sourceCutoffIdx,
          result,
        } satisfies WorkerResponse);
      }
    } catch (err) {
      self.postMessage({
        id: msg.id,
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      } satisfies WorkerResponse);
    }
  };
}
