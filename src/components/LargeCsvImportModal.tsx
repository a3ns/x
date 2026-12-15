import { useEffect, useMemo, useState } from 'react';
import { CalendarRange, Clock, Folder, HardDrive, Layers, Play, X } from 'lucide-react';
import { formatBytesCompact } from '../engine/candleLibrary';
import { formatUtcDateInput } from '../engine/chartNavigation';
import {
  MAX_SAFE_LOADED_BARS,
  estimateOutputBars,
  suggestSafeAggregationTimeframe,
  type CsvFileProbe,
  type LargeStreamOptions,
  type LargeStreamProgress,
} from '../engine/largeCsvEngine';
import type { StreamingBacktestProgress } from '../engine/streamingBacktest';
import {
  TIMEFRAME_OPTIONS,
  canAggregateTo,
  compareTimeframes,
  isSecondsTimeframe,
  type TimeframeId,
} from '../engine/timeframe';

interface LargeCsvImportModalProps {
  open: boolean;
  file?: File | null;
  fileCount?: number;
  probe: CsvFileProbe | null;
  isStreaming: boolean;
  progress: LargeStreamProgress | null;
  streamingBacktestProgress?: StreamingBacktestProgress | null;
  error: string | null;
  onCancel: () => void;
  onCancelStream: () => void;
  onStartImport: (
    options: Omit<LargeStreamOptions, 'signal' | 'probe'> & {
      strategyTimeframe?: TimeframeId;
    }
  ) => void;
  onStartStreamingBacktest?: (options: {
    sourceTimeframe: TimeframeId;
    targetTimeframe: TimeframeId;
  }) => void;
}

function addUtcDaysStr(dateStr: string, deltaDays: number, minDate: string, maxDate: string): string {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86400 * 1000;
  const shifted = new Date(ms).toISOString().slice(0, 10);
  if (shifted < minDate) return minDate;
  if (shifted > maxDate) return maxDate;
  return shifted;
}

function dateStrToUtcDayBounds(startDateStr: string, endDateStr: string): {
  startSec: number;
  endSec: number;
} {
  const sM = startDateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const eM = endDateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const startSec = sM
    ? Math.floor(Date.UTC(Number(sM[1]), Number(sM[2]) - 1, Number(sM[3]), 0, 0, 0) / 1000)
    : 0;
  const endSec = eM
    ? Math.floor(Date.UTC(Number(eM[1]), Number(eM[2]) - 1, Number(eM[3]), 23, 59, 59) / 1000)
    : Number.MAX_SAFE_INTEGER;
  return { startSec, endSec };
}

export function LargeCsvImportModal({
  open,
  fileCount,
  probe,
  isStreaming,
  progress,
  streamingBacktestProgress = null,
  error,
  onCancel,
  onCancelStream,
  onStartImport,
  onStartStreamingBacktest,
}: LargeCsvImportModalProps) {
  const minDate = probe ? formatUtcDateInput(probe.startTime) : '';
  const maxDate = probe ? formatUtcDateInput(probe.endTime) : '';

  const [loadScope, setLoadScope] = useState<'full' | 'window'>('full');
  const [sourceTf, setSourceTf] = useState<TimeframeId>('1s');
  const [backtestTf, setBacktestTf] = useState<TimeframeId>('1m');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  useEffect(() => {
    if (!open || !probe) return;
    const src = probe.detectedTimeframe;
    const suggested = suggestSafeAggregationTimeframe(probe, src);
    const defaultBacktest: TimeframeId =
      probe.estimatedRows <= 8_000_000
        ? isSecondsTimeframe(src) && probe.estimatedRows >= 120
          ? '1m'
          : src
        : suggested;

    setSourceTf(src);
    setBacktestTf(canAggregateTo(src, defaultBacktest) ? defaultBacktest : src);
    setStartDate(formatUtcDateInput(probe.startTime));
    setEndDate(formatUtcDateInput(probe.endTime));
    setLoadScope('full');
  }, [open, probe]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isStreaming) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isStreaming, onCancel]);

  const effectiveBacktestTf =
    compareTimeframes(backtestTf, sourceTf) >= 0 ? backtestTf : sourceTf;

  const { startSec, endSec } = useMemo(
    () => dateStrToUtcDayBounds(startDate, endDate),
    [startDate, endDate]
  );

  if (!open || !probe) return null;

  const estBars = estimateOutputBars(
    probe,
    loadScope === 'full' ? 'full_aggregated' : 'date_window',
    sourceTf,
    effectiveBacktestTf,
    startSec,
    endSec
  );
  const invalidWindow = loadScope === 'window' && startDate > endDate;

  const handleLaunchLoadIntoRam = () => {
    if (invalidWindow) return;
    if (loadScope === 'full') {
      onStartImport({
        mode: 'full_aggregated',
        sourceTimeframe: sourceTf,
        targetTimeframe: effectiveBacktestTf,
        strategyTimeframe: effectiveBacktestTf,
        maxOutputBars: MAX_SAFE_LOADED_BARS,
      });
      return;
    }

    onStartImport({
      mode: 'date_window',
      sourceTimeframe: sourceTf,
      targetTimeframe: sourceTf,
      strategyTimeframe: effectiveBacktestTf,
      startTimeSec: startSec,
      endTimeSec: endSec,
      maxOutputBars: MAX_SAFE_LOADED_BARS,
    });
  };

  const handleLaunchFullChunkedBacktest = () => {
    if (!onStartStreamingBacktest) {
      handleLaunchLoadIntoRam();
      return;
    }
    onStartStreamingBacktest({
      sourceTimeframe: sourceTf,
      targetTimeframe: effectiveBacktestTf,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="large-csv-modal-title"
      data-testid="large-csv-import-modal"
    >
      <div className="w-full max-w-xl bg-[#131722] border border-[#2b2b43] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#2b2b43] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {fileCount && fileCount > 1 ? (
              <Folder className="w-4 h-4 text-[#26a69a] shrink-0" />
            ) : (
              <HardDrive className="w-4 h-4 text-[#2962FF] shrink-0" />
            )}
            <div className="min-w-0">
              <h2
                id="large-csv-modal-title"
                className="text-sm font-semibold text-white truncate"
              >
                {probe.fileName}
              </h2>
              <p className="text-[11px] text-[#758696]">
                {fileCount && fileCount > 1
                  ? `${fileCount} CSV files · ${formatBytesCompact(probe.fileSize)} total`
                  : `${formatBytesCompact(probe.fileSize)} · streams directly from disk`}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isStreaming}
            onClick={onCancel}
            aria-label="Close loader"
            className="p-1 rounded text-[#758696] hover:text-white disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-auto">
          {/* Dataset Facts */}
          <div className="grid grid-cols-3 gap-2 text-[11px] font-mono-tabular">
            <div className="bg-[#0E1015] border border-[#2b2b43] rounded-lg p-2.5">
              <div className="text-[#758696]">Total Size</div>
              <div className="text-white font-semibold text-xs mt-0.5">
                {formatBytesCompact(probe.fileSize)}
              </div>
            </div>
            <div className="bg-[#0E1015] border border-[#2b2b43] rounded-lg p-2.5">
              <div className="text-[#758696]">Est. Candles</div>
              <div className="text-white font-semibold text-xs mt-0.5">
                ~{probe.estimatedRows.toLocaleString()}
              </div>
            </div>
            <div className="bg-[#0E1015] border border-[#2b2b43] rounded-lg p-2.5">
              <div className="text-[#758696]">UTC Date Range</div>
              <div
                className="text-[#d1d4dc] text-[11px] mt-0.5 truncate"
                title={`${minDate} to ${maxDate}`}
              >
                {minDate} → {maxDate}
              </div>
            </div>
          </div>

          {/* Primary Question: File Timeframe + Desired Backtest Timeframe */}
          <div className="bg-[#0E1015] border border-[#2b2b43] rounded-xl p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="large-source-tf-select"
                  className="text-xs font-semibold text-white block mb-1"
                >
                  What is the timeframe of this file?
                </label>
                <select
                  id="large-source-tf-select"
                  aria-label="Confirm base file timeframe"
                  value={sourceTf}
                  disabled={isStreaming}
                  onChange={(e) => {
                    const next = e.target.value as TimeframeId;
                    setSourceTf(next);
                    if (!canAggregateTo(next, backtestTf)) {
                      setBacktestTf(next);
                    }
                  }}
                  data-testid="large-source-tf-select"
                  className="w-full bg-[#131722] border border-[#2962FF]/70 rounded-lg px-2.5 py-2 text-xs font-mono-tabular text-white font-semibold focus:outline-none focus:border-[#2962FF] cursor-pointer"
                >
                  {TIMEFRAME_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.shortLabel} ({opt.label})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="full-strategy-tf-select"
                  className="text-xs font-semibold text-[#26a69a] block mb-1"
                >
                  Backtest &amp; Chart Timeframe
                </label>
                <select
                  id="full-strategy-tf-select"
                  disabled={isStreaming}
                  value={effectiveBacktestTf}
                  onChange={(e) => setBacktestTf(e.target.value as TimeframeId)}
                  data-testid="large-full-strategy-tf-select"
                  className="w-full bg-[#131722] border border-[#26a69a]/70 rounded-lg px-2.5 py-2 text-xs font-mono-tabular text-[#26a69a] font-semibold focus:outline-none focus:border-[#26a69a] cursor-pointer"
                >
                  {TIMEFRAME_OPTIONS.map((opt) => {
                    const allowed = canAggregateTo(sourceTf, opt.id);
                    return (
                      <option key={opt.id} value={opt.id} disabled={!allowed}>
                        {opt.shortLabel} ({opt.label})
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            <div className="text-[11px] text-[#758696] leading-relaxed">
              Evaluates all dates ({minDate} → {maxDate}, ~{estBars.toLocaleString()} ×{' '}
              {effectiveBacktestTf} bars). <strong className="text-[#d1d4dc]">Chunk-by-Chunk</strong>{' '}
              streams sequentially from file/chunk #1 to the end without resetting strategy state or filling RAM.
            </div>
          </div>

          {/* Load Scope Selector */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => setLoadScope('full')}
              data-testid="large-mode-full-agg"
              className={`text-left px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                loadScope === 'full'
                  ? 'bg-[#2962FF]/15 border-[#2962FF] text-white'
                  : 'bg-[#0E1015] border-[#2b2b43] text-[#d1d4dc] hover:border-[#758696]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />
              <span>All Content (Full File)</span>
            </button>

            <button
              type="button"
              disabled={isStreaming}
              onClick={() => setLoadScope('window')}
              data-testid="large-mode-date-window"
              className={`text-left px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                loadScope === 'window'
                  ? 'bg-[#26a69a]/15 border-[#26a69a] text-white'
                  : 'bg-[#0E1015] border-[#2b2b43] text-[#d1d4dc] hover:border-[#758696]'
              }`}
            >
              <CalendarRange className="w-3.5 h-3.5 text-[#26a69a] shrink-0" />
              <span>Custom Date Range</span>
            </button>
          </div>

          {/* Optional Custom Date Range */}
          {loadScope === 'window' && (
            <div className="bg-[#0E1015] border border-[#2b2b43] rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold text-white">UTC Date Range</span>
                <div className="flex items-center gap-1 flex-wrap">
                  {[
                    {
                      label: 'First 30D',
                      fn: () => {
                        setStartDate(minDate);
                        setEndDate(addUtcDaysStr(minDate, 30, minDate, maxDate));
                      },
                    },
                    {
                      label: 'Last 30D',
                      fn: () => {
                        setStartDate(addUtcDaysStr(maxDate, -30, minDate, maxDate));
                        setEndDate(maxDate);
                      },
                    },
                    {
                      label: 'Last 90D',
                      fn: () => {
                        setStartDate(addUtcDaysStr(maxDate, -90, minDate, maxDate));
                        setEndDate(maxDate);
                      },
                    },
                    {
                      label: 'All Dates',
                      fn: () => {
                        setStartDate(minDate);
                        setEndDate(maxDate);
                      },
                    },
                  ].map((btn) => (
                    <button
                      key={btn.label}
                      type="button"
                      disabled={isStreaming}
                      onClick={btn.fn}
                      className="px-2 py-0.5 rounded bg-[#131722] border border-[#2b2b43] hover:border-[#26a69a] text-[10px] font-mono-tabular text-[#d1d4dc] hover:text-white cursor-pointer"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="large-start-date" className="text-[10px] text-[#758696] block mb-1">
                    Start Date (UTC)
                  </label>
                  <input
                    id="large-start-date"
                    type="date"
                    min={minDate}
                    max={maxDate}
                    value={startDate}
                    disabled={isStreaming}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg bg-[#131722] border border-[#2b2b43] text-xs font-mono-tabular text-white focus:outline-none focus:border-[#26a69a]"
                  />
                </div>
                <div>
                  <label htmlFor="large-end-date" className="text-[10px] text-[#758696] block mb-1">
                    End Date (UTC)
                  </label>
                  <input
                    id="large-end-date"
                    type="date"
                    min={minDate}
                    max={maxDate}
                    value={endDate}
                    disabled={isStreaming}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg bg-[#131722] border border-[#2b2b43] text-xs font-mono-tabular text-white focus:outline-none focus:border-[#26a69a]"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Live Streaming Progress (Chunk-by-Chunk Backtest OR RAM Stream) */}
          {isStreaming && streamingBacktestProgress ? (
            <div
              className="bg-[#0E1015] border border-[#26a69a]/70 rounded-xl p-3 space-y-2"
              data-testid="large-streaming-backtest-progress"
            >
              <div className="flex items-center justify-between text-xs font-mono-tabular">
                <span className="text-white font-semibold flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#26a69a] animate-pulse" />
                  Chunk #{streamingBacktestProgress.chunkIndex} · {streamingBacktestProgress.pct}%
                </span>
                <span className="text-[#26a69a]">
                  {formatBytesCompact(streamingBacktestProgress.speedBytesPerSec)}/s
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#131722] overflow-hidden">
                <div
                  className="h-full bg-[#26a69a] transition-all duration-150"
                  style={{ width: `${Math.max(4, streamingBacktestProgress.pct)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#758696]">
                <span>
                  {formatBytesCompact(streamingBacktestProgress.bytesRead)} /{' '}
                  {formatBytesCompact(streamingBacktestProgress.totalBytes)}
                </span>
                <span>
                  {streamingBacktestProgress.barsProcessed.toLocaleString()} {effectiveBacktestTf} bars
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5 pt-1 border-t border-[#2b2b43] text-[10px] font-mono-tabular">
                <div>
                  <span className="text-[#758696] block">Trades</span>
                  <span className="text-white font-semibold">
                    {streamingBacktestProgress.tradesCount.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-[#758696] block">Net Profit</span>
                  <span
                    className={`font-semibold ${
                      streamingBacktestProgress.netProfit >= 0 ? 'text-[#26a69a]' : 'text-[#ef5350]'
                    }`}
                  >
                    {streamingBacktestProgress.netProfit >= 0 ? '+' : ''}
                    {streamingBacktestProgress.netProfit.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-[#758696] block">Win Rate</span>
                  <span className="text-[#d1d4dc] font-semibold">
                    {streamingBacktestProgress.winRate.toFixed(1)}%
                  </span>
                </div>
                <div>
                  <span className="text-[#758696] block">Max DD</span>
                  <span className="text-[#ef5350] font-semibold">
                    -{streamingBacktestProgress.maxDrawdownPercent.toFixed(2)}%
                  </span>
                </div>
              </div>
            </div>
          ) : (
            isStreaming && (
              <div
                className="bg-[#0E1015] border border-[#2962FF]/60 rounded-xl p-3 space-y-2"
                data-testid="large-stream-progress"
              >
                <div className="flex items-center justify-between text-xs font-mono-tabular">
                  <span className="text-white font-semibold flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#2962FF] animate-pulse" />
                    Loading data... {progress?.pct ?? 0}%
                  </span>
                  <span className="text-[#26a69a]">
                    {progress ? `${formatBytesCompact(progress.speedBytesPerSec)}/s` : 'Starting...'}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#131722] overflow-hidden">
                  <div
                    className="h-full bg-[#2962FF] transition-all duration-150"
                    style={{ width: `${Math.max(4, progress?.pct ?? 4)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#758696]">
                  <span>
                    {progress
                      ? `${formatBytesCompact(progress.bytesRead)} / ${formatBytesCompact(progress.totalBytes)}`
                      : 'Reading header...'}
                  </span>
                  <span>
                    {progress
                      ? `${progress.rowsParsed.toLocaleString()} rows → ${progress.outputBars.toLocaleString()} ${effectiveBacktestTf} bars`
                      : ''}
                  </span>
                </div>
              </div>
            )
          )}

          {error && (
            <div className="rounded-lg border border-[#ef5350]/60 bg-[#ef5350]/10 p-2.5 text-xs text-[#ef5350]">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#2b2b43] bg-[#0E1015]/60 flex items-center justify-end gap-2 flex-wrap">
          {isStreaming ? (
            <button
              type="button"
              onClick={onCancelStream}
              className="px-4 py-1.5 rounded-lg bg-[#ef5350]/20 border border-[#ef5350] text-xs font-semibold text-[#ef5350] hover:bg-[#ef5350]/30 cursor-pointer"
            >
              Cancel
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onCancel}
                className="px-3.5 py-1.5 rounded-lg bg-[#131722] border border-[#2b2b43] text-xs font-medium text-[#d1d4dc] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              {loadScope === 'full' && onStartStreamingBacktest && (
                <>
                  <button
                    type="button"
                    onClick={handleLaunchLoadIntoRam}
                    data-testid="load-ram-large-stream-btn"
                    className="px-3.5 py-1.5 rounded-lg bg-[#131722] border border-[#2962FF]/70 hover:bg-[#2962FF]/15 text-xs font-semibold text-[#d1d4dc] hover:text-white cursor-pointer"
                  >
                    Load Into Chart RAM ({effectiveBacktestTf})
                  </button>
                  <button
                    type="button"
                    onClick={handleLaunchFullChunkedBacktest}
                    data-testid="start-full-chunked-backtest-btn"
                    className="px-4 py-1.5 rounded-lg bg-[#26a69a] hover:bg-[#1f8e83] text-xs font-semibold text-[#0E1015] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Run Full Backtest Chunk-by-Chunk ({effectiveBacktestTf})</span>
                  </button>
                </>
              )}
              {(loadScope === 'window' || !onStartStreamingBacktest) && (
                <button
                  type="button"
                  disabled={invalidWindow}
                  onClick={handleLaunchLoadIntoRam}
                  data-testid="start-large-stream-btn"
                  className="px-4 py-1.5 rounded-lg bg-[#2962FF] hover:bg-[#1e53e5] disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Load &amp; Start Backtest ({effectiveBacktestTf})</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

