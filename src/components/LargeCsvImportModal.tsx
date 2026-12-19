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
import { ChromeSparkle } from './ChromeSparkle';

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
      className="fixed inset-0 z-50 bg-[#050408]/82 backdrop-blur-[6px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="large-csv-modal-title"
      data-testid="large-csv-import-modal"
    >
      <div className="w-full max-w-xl chrome-glass-strong rounded-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#B8AED0]/20 bg-[#120E1E]/72 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {fileCount && fileCount > 1 ? (
              <Folder className="w-4 h-4 text-[#D946EF] shrink-0" />
            ) : (
              <HardDrive className="w-4 h-4 text-[#F2E9FF] shrink-0" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2
                  id="large-csv-modal-title"
                  className="text-sm font-semibold text-[#F8F4FF] truncate"
                >
                  {probe.fileName}
                </h2>
                <ChromeSparkle size={11} subtle delay="-1.1s" />
              </div>
              <p className="text-[11px] text-[#968CAD]">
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
            className="p-1 rounded text-[#A79FB8] hover:text-[#F8F4FF] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-auto">
          {/* Dataset Facts */}
          <div className="grid grid-cols-3 gap-2 text-[11px] font-mono-tabular">
            <div className="chrome-surface-inset rounded-lg p-2.5">
              <div className="text-[#968CAD]">Total Size</div>
              <div className="text-[#F8F4FF] font-semibold text-xs mt-0.5">
                {formatBytesCompact(probe.fileSize)}
              </div>
            </div>
            <div className="chrome-surface-inset rounded-lg p-2.5">
              <div className="text-[#968CAD]">Est. Candles</div>
              <div className="text-[#F8F4FF] font-semibold text-xs mt-0.5">
                ~{probe.estimatedRows.toLocaleString()}
              </div>
            </div>
            <div className="chrome-surface-inset rounded-lg p-2.5">
              <div className="text-[#968CAD]">UTC Date Range</div>
              <div
                className="text-[#E4DCF0] text-[11px] mt-0.5 truncate"
                title={`${minDate} to ${maxDate}`}
              >
                {minDate} → {maxDate}
              </div>
            </div>
          </div>

          {/* Primary Question: File Timeframe + Desired Backtest Timeframe */}
          <div className="chrome-surface-inset rounded-xl p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="large-source-tf-select"
                  className="text-xs font-semibold text-[#F8F4FF] block mb-1"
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
                  className="w-full bg-[#0D0A14]/92 border border-[#B8AED0]/55 rounded-lg px-2.5 py-2 text-xs font-mono-tabular text-[#F8F4FF] font-semibold focus:outline-none focus:border-[#F2E9FF] cursor-pointer"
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
                  className="text-xs font-semibold text-[#D946EF] block mb-1"
                >
                  Backtest &amp; Chart Timeframe
                </label>
                <select
                  id="full-strategy-tf-select"
                  disabled={isStreaming}
                  value={effectiveBacktestTf}
                  onChange={(e) => setBacktestTf(e.target.value as TimeframeId)}
                  data-testid="large-full-strategy-tf-select"
                  className="w-full bg-[#0D0A14]/92 border border-[#D946EF]/55 rounded-lg px-2.5 py-2 text-xs font-mono-tabular text-[#D946EF] font-semibold focus:outline-none focus:border-[#D946EF] cursor-pointer"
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

            <div className="text-[11px] text-[#968CAD] leading-relaxed">
              Evaluates all dates ({minDate} → {maxDate}, ~{estBars.toLocaleString()} ×{' '}
              {effectiveBacktestTf} bars) in <strong className="text-[#D946EF]">Live Mode</strong>{' '}
              (strict causal bar-by-bar evaluation{compareTimeframes(effectiveBacktestTf, sourceTf) > 0 ? ` with exact ${sourceTf} intrabar tick order` : ''}).
              State persists uninterrupted from chunk/file #1 to the end without filling RAM.
            </div>
          </div>

          {/* Load Scope Selector */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => setLoadScope('full')}
              data-testid="large-mode-full-agg"
              className={`text-left px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 transition-all cursor-pointer ${
                loadScope === 'full'
                  ? 'bg-[#7C3AED]/36 border-[#F2E9FF]/62 text-[#F8F4FF] shadow-[0_0_14px_rgba(184, 174, 208,0.22)]'
                  : 'chrome-surface-inset text-[#A79FB8] hover:border-[#B8AED0]/45 hover:text-[#F8F4FF]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-[#F2E9FF] shrink-0" />
              <span>All Content (Full File)</span>
            </button>

            <button
              type="button"
              disabled={isStreaming}
              onClick={() => setLoadScope('window')}
              data-testid="large-mode-date-window"
              className={`text-left px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 transition-all cursor-pointer ${
                loadScope === 'window'
                  ? 'bg-[#D946EF]/14 border-[#D946EF]/65 text-[#F8F4FF] shadow-[0_0_14px_rgba(217, 70, 239,0.18)]'
                  : 'chrome-surface-inset text-[#A79FB8] hover:border-[#D946EF]/50 hover:text-[#F8F4FF]'
              }`}
            >
              <CalendarRange className="w-3.5 h-3.5 text-[#D946EF] shrink-0" />
              <span>Custom Date Range</span>
            </button>
          </div>

          {/* Optional Custom Date Range */}
          {loadScope === 'window' && (
            <div className="chrome-surface-inset rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold text-[#F8F4FF]">UTC Date Range</span>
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
                      className="btn-chrome-secondary px-2 py-0.5 rounded text-[10px] font-mono-tabular cursor-pointer"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="large-start-date" className="text-[10px] text-[#968CAD] block mb-1">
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
                    className="w-full px-2 py-1.5 rounded-lg bg-[#0D0A14]/88 border border-[#B8AED0]/22 text-xs font-mono-tabular text-[#F8F4FF] focus:outline-none focus:border-[#F2E9FF]"
                  />
                </div>
                <div>
                  <label htmlFor="large-end-date" className="text-[10px] text-[#968CAD] block mb-1">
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
                    className="w-full px-2 py-1.5 rounded-lg bg-[#0D0A14]/88 border border-[#B8AED0]/22 text-xs font-mono-tabular text-[#F8F4FF] focus:outline-none focus:border-[#F2E9FF]"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Live Streaming Progress (Chunk-by-Chunk Backtest OR RAM Stream) */}
          {isStreaming && streamingBacktestProgress ? (
            <div
              className="chrome-surface-inset border-[#D946EF]/55 rounded-xl p-3 space-y-2.5"
              data-testid="large-streaming-backtest-progress"
            >
              <div className="flex items-center justify-between text-xs font-mono-tabular">
                <span className="text-[#F8F4FF] font-semibold flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#D946EF] animate-pulse" />
                  Live Mode · Chunk #{streamingBacktestProgress.chunkIndex} · {streamingBacktestProgress.pct}%
                  {streamingBacktestProgress.intrabarResolution ? ` (${sourceTf} ticks)` : ''}
                </span>
                <span className="text-[#D946EF]">
                  {formatBytesCompact(streamingBacktestProgress.speedBytesPerSec)}/s
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#0D0A14] overflow-hidden border border-[#B8AED0]/15">
                <div
                  className="h-full chrome-progress-fill transition-all duration-150"
                  style={{ width: `${Math.max(4, streamingBacktestProgress.pct)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#968CAD]">
                <span>
                  {formatBytesCompact(streamingBacktestProgress.bytesRead)} /{' '}
                  {formatBytesCompact(streamingBacktestProgress.totalBytes)}
                </span>
                <span>
                  {streamingBacktestProgress.barsProcessed.toLocaleString()} {effectiveBacktestTf} bars
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1.5 border-t border-[#B8AED0]/18 text-[10px] font-mono-tabular">
                <div>
                  <span className="text-[#968CAD] block">Trades (W / L)</span>
                  <span className="text-[#F8F4FF] font-semibold">
                    {streamingBacktestProgress.tradesCount.toLocaleString()}{' '}
                    <span className="text-[#D946EF]">
                      ({streamingBacktestProgress.winningTrades.toLocaleString()}W
                    </span>
                    <span className="text-[#968CAD]">/</span>
                    <span className="text-[#FF2A85]">
                      {streamingBacktestProgress.losingTrades.toLocaleString()}L)
                    </span>
                  </span>
                </div>
                <div>
                  <span className="text-[#968CAD] block">Buy / Sell Trades</span>
                  <span className="font-semibold">
                    <span className="text-[#D946EF]">
                      {streamingBacktestProgress.longTrades.toLocaleString()}
                    </span>
                    <span className="text-[#968CAD]"> / </span>
                    <span className="text-[#FF2A85]">
                      {streamingBacktestProgress.shortTrades.toLocaleString()}
                    </span>
                  </span>
                </div>
                <div>
                  <span className="text-[#968CAD] block">Buy / Sell WR</span>
                  <span className="font-semibold">
                    <span className="text-[#D946EF]">
                      {streamingBacktestProgress.longWinRate.toFixed(1)}%
                    </span>
                    <span className="text-[#968CAD]"> / </span>
                    <span className="text-[#FF2A85]">
                      {streamingBacktestProgress.shortWinRate.toFixed(1)}%
                    </span>
                  </span>
                </div>
                <div>
                  <span className="text-[#968CAD] block">Max Streak</span>
                  <span className="font-semibold">
                    <span className="text-[#D946EF]">
                      {streamingBacktestProgress.maxConsecutiveWins}W
                    </span>
                    <span className="text-[#968CAD]"> · </span>
                    <span className="text-[#FF2A85]">
                      {streamingBacktestProgress.maxConsecutiveLosses}L
                    </span>
                  </span>
                </div>
                <div>
                  <span className="text-[#968CAD] block">Win Rate</span>
                  <span className="text-[#E4DCF0] font-semibold">
                    {streamingBacktestProgress.winRate.toFixed(1)}%
                  </span>
                </div>
                <div>
                  <span className="text-[#968CAD] block">Net Profit</span>
                  <span
                    className={`font-semibold ${
                      streamingBacktestProgress.netProfit >= 0 ? 'text-[#D946EF]' : 'text-[#FF2A85]'
                    }`}
                  >
                    {streamingBacktestProgress.netProfit >= 0 ? '+' : ''}
                    {streamingBacktestProgress.netProfit.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-[#968CAD] block">Max DD</span>
                  <span className="text-[#B8AED0] font-semibold">
                    -{streamingBacktestProgress.maxDrawdownPercent.toFixed(2)}%
                  </span>
                </div>
                <div>
                  <span className="text-[#968CAD] block">Mode</span>
                  <span className="text-[#D946EF] font-semibold">
                    {streamingBacktestProgress.intrabarResolution ? 'Live Intrabar' : 'Live Causal'}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            isStreaming && (
              <div
                className="chrome-surface-inset border-[#B8AED0]/50 rounded-xl p-3 space-y-2"
                data-testid="large-stream-progress"
              >
                <div className="flex items-center justify-between text-xs font-mono-tabular">
                  <span className="text-[#F8F4FF] font-semibold flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#F2E9FF] animate-pulse" />
                    Loading data... {progress?.pct ?? 0}%
                  </span>
                  <span className="text-[#D946EF]">
                    {progress ? `${formatBytesCompact(progress.speedBytesPerSec)}/s` : 'Starting...'}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#0D0A14] overflow-hidden border border-[#B8AED0]/15">
                  <div
                    className="h-full chrome-progress-fill transition-all duration-150"
                    style={{ width: `${Math.max(4, progress?.pct ?? 4)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#968CAD]">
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
            <div className="rounded-lg border border-[#FF2A85]/55 bg-[#FF2A85]/10 p-2.5 text-xs text-[#FF2A85]">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#B8AED0]/18 bg-[#120E1E]/72 flex items-center justify-end gap-2 flex-wrap">
          {isStreaming ? (
            <button
              type="button"
              onClick={onCancelStream}
              className="px-4 py-1.5 rounded-lg bg-[#FF2A85]/16 border border-[#FF2A85]/70 text-xs font-semibold text-[#FF2A85] hover:bg-[#FF2A85]/26 cursor-pointer"
            >
              Cancel
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onCancel}
                className="btn-chrome-secondary px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              {loadScope === 'full' && onStartStreamingBacktest && (
                <>
                  <button
                    type="button"
                    onClick={handleLaunchLoadIntoRam}
                    data-testid="load-ram-large-stream-btn"
                    className="btn-chrome-secondary px-3.5 py-1.5 rounded-lg border-[#B8AED0]/55 text-xs font-semibold cursor-pointer"
                  >
                    Load Into Chart RAM ({effectiveBacktestTf})
                  </button>
                  <button
                    type="button"
                    onClick={handleLaunchFullChunkedBacktest}
                    data-testid="start-full-chunked-backtest-btn"
                    className="btn-chrome-primary px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Run Full Live Mode Backtest ({effectiveBacktestTf})</span>
                  </button>
                </>
              )}
              {(loadScope === 'window' || !onStartStreamingBacktest) && (
                <button
                  type="button"
                  disabled={invalidWindow}
                  onClick={handleLaunchLoadIntoRam}
                  data-testid="start-large-stream-btn"
                  className="btn-chrome-primary px-4 py-1.5 rounded-lg disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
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

