import { useRef, useState, type DragEvent } from 'react';
import {
  Code2,
  Database,
  FileSpreadsheet,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Upload,
  CalendarRange,
  AlertTriangle,
  Infinity as InfinityIcon,
  Save,
  Folder,
  FolderOpen,
  Trash2,
  HardDrive,
  FolderGit2,
  RefreshCw,
  CloudDownload,
} from 'lucide-react';
import type {
  InputOverrides,
  ParsedDataset,
  ParseDiagnostic,
  PineInputDef,
} from '../engine/types';
import {
  TIMEFRAME_OPTIONS,
  canAggregateTo,
  getTicksPerBarEstimate,
  isSecondsTimeframe,
  type TimeframeId,
} from '../engine/timeframe';
import {
  formatBytesCompact,
  type SavedDatasetMeta,
} from '../engine/candleLibrary';
import type { ProjectDataFileMeta } from '../engine/projectDataClient';
import type { StreamingBacktestProgress } from '../engine/streamingBacktest';
import { STRATEGY_PRESETS } from '../engine/presets';
import { SAMPLE_2015_CSV } from '../engine/csvParser';

export type StrategyPanelTab = 'pine' | 'inputs' | 'data';

interface StrategyPanelProps {
  activeTab: StrategyPanelTab;
  onTabChange: (tab: StrategyPanelTab) => void;
  pineCode: string;
  onPineCodeChange: (code: string) => void;
  inputs: PineInputDef[];
  overrides: InputOverrides;
  onOverrideChange: (name: string, val: number | boolean | string) => void;
  onResetOverrides: () => void;
  onFitDateRangeToCsv: () => void;
  onRunBacktest: () => void;
  onSelectPreset: (code: string) => void;
  dataset: ParsedDataset;
  sourceTimeframe: TimeframeId;
  activeTimeframe: TimeframeId;
  onChangeSourceTimeframe: (tf: TimeframeId) => void;
  onChangeActiveTimeframe: (tf: TimeframeId) => void;
  savedDatasets: SavedDatasetMeta[];
  loadingLibraryId: string | null;
  onOpenSaveModal: () => void;
  onLoadSavedDataset: (id: string) => void;
  onDeleteSavedDataset: (id: string) => void;
  onUpdateSavedDatasetTimeframe: (id: string, tf: TimeframeId) => void;
  projectDataAvailable?: boolean;
  projectDataFiles?: ProjectDataFileMeta[];
  loadingProjectFile?: string | null;
  onRefreshProjectData?: () => void;
  onLoadProjectFile?: (file: ProjectDataFileMeta) => void;
  onPickPcFolder?: (files: FileList) => void;
  onOpenDriveImport?: () => void;
  csvError: string | null;
  csvWarnings: string[];
  onUploadCsvFile: (file: File) => void;
  onUploadCsvText: (text: string, fileName: string) => void;
  onLoadDemoData: () => void;
  diagnostics: ParseDiagnostic[];
  isParsingCsv?: boolean;
  parseProgress?: number | null;
  isRunningBacktest?: boolean;
  ignoreDateRange: boolean;
  onToggleIgnoreDateRange: () => void;
  linkedLargeSource?: {
    name: string;
    sizeBytes: number;
    startTime: number;
    endTime: number;
    detectedTimeframe: TimeframeId;
  } | null;
  canHydrateLive1s?: boolean;
  diskIntrabarActive?: boolean;
  onHydrateLive1sWindow?: () => void;
  onOpenLargeReextract?: () => void;
  onRunFullStreamingBacktest?: () => void;
  isStreamingLargeCsv?: boolean;
  streamingBacktestProgress?: StreamingBacktestProgress | null;
  onCancelLargeStream?: () => void;
}

function formatUtcDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd} ${hh}:${min}`;
}

export function StrategyPanel({
  activeTab,
  onTabChange,
  pineCode,
  onPineCodeChange,
  inputs,
  overrides,
  onOverrideChange,
  onResetOverrides,
  onFitDateRangeToCsv,
  onRunBacktest,
  onSelectPreset,
  dataset,
  sourceTimeframe,
  activeTimeframe,
  onChangeSourceTimeframe,
  onChangeActiveTimeframe,
  savedDatasets,
  loadingLibraryId,
  onOpenSaveModal,
  onLoadSavedDataset,
  onDeleteSavedDataset,
  onUpdateSavedDatasetTimeframe,
  projectDataAvailable = false,
  projectDataFiles = [],
  loadingProjectFile = null,
  onRefreshProjectData,
  onLoadProjectFile,
  onPickPcFolder,
  onOpenDriveImport,
  csvError,
  csvWarnings,
  onUploadCsvFile,
  onUploadCsvText,
  onLoadDemoData,
  diagnostics,
  isParsingCsv = false,
  parseProgress = null,
  isRunningBacktest = false,
  ignoreDateRange,
  onToggleIgnoreDateRange,
  linkedLargeSource = null,
  canHydrateLive1s = false,
  diskIntrabarActive = false,
  onHydrateLive1sWindow,
  onOpenLargeReextract,
  onRunFullStreamingBacktest,
  isStreamingLargeCsv = false,
  streamingBacktestProgress = null,
  onCancelLargeStream,
}: StrategyPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pcFolderInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [pasteCsvOpen, setPasteCsvOpen] = useState(false);
  const [rawCsvDraft, setRawCsvDraft] = useState(SAMPLE_2015_CSV);

  const handleFile = (file: File) => {
    onUploadCsvFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  // Group inputs by group label
  const groupedInputs = new Map<string, PineInputDef[]>();
  for (const inp of inputs) {
    const grp = inp.group || 'General Settings';
    const list = groupedInputs.get(grp) ?? [];
    list.push(inp);
    groupedInputs.set(grp, list);
  }

  const hasDateInputs = inputs.some((i) => i.name === 'startYear');
  const ticksPerBar = getTicksPerBarEstimate(sourceTimeframe, activeTimeframe);
  const secondsTo1mTicks = getTicksPerBarEstimate(sourceTimeframe, '1m');

  return (
    <aside
      className="w-full h-[500px] lg:h-auto lg:w-[390px] xl:w-[420px] shrink-0 bg-[#131722] border border-[#2b2b43] rounded-xl flex flex-col overflow-hidden"
      aria-label="Strategy and Data Workspace"
      data-testid="strategy-panel"
    >
      {/* Tabs Header */}
      <div className="h-10 shrink-0 px-2 border-b border-[#2b2b43] flex items-center gap-1" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pine'}
          onClick={() => onTabChange('pine')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'pine'
              ? 'bg-[#2962FF] text-white'
              : 'text-[#d1d4dc] hover:text-white hover:bg-[#0E1015]'
          }`}
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>Pine Script</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'inputs'}
          onClick={() => onTabChange('inputs')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'inputs'
              ? 'bg-[#2962FF] text-white'
              : 'text-[#d1d4dc] hover:text-white hover:bg-[#0E1015]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Inputs ({inputs.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'data'}
          onClick={() => onTabChange('data')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'data'
              ? 'bg-[#2962FF] text-white'
              : 'text-[#d1d4dc] hover:text-white hover:bg-[#0E1015]'
          }`}
        >
          <Database className="w-3.5 h-3.5" />
          <span>CSV Data</span>
        </button>
      </div>

      {/* Panel Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeTab === 'pine' && (
          <div className="flex-1 min-h-0 flex flex-col p-3 gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="preset-select" className="text-[11px] font-medium text-[#758696] whitespace-nowrap">
                Strategy Preset
              </label>
              <select
                id="preset-select"
                onChange={(e) => {
                  const found = STRATEGY_PRESETS.find((p) => p.id === e.target.value);
                  if (found) onSelectPreset(found.code);
                }}
                defaultValue="user-template"
                className="flex-1 bg-[#0E1015] border border-[#2b2b43] rounded-md px-2 py-1 text-xs text-[#d1d4dc] focus:outline-none focus:border-[#2962FF]"
              >
                {STRATEGY_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 min-h-0 flex flex-col">
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="pine-editor" className="text-[11px] font-medium text-[#758696]">
                  Pine Script v5 Strategy / Indicator
                </label>
                <span className="text-[10px] text-[#758696] font-mono-tabular">
                  {pineCode.split('\n').length} lines
                </span>
              </div>
              <textarea
                id="pine-editor"
                value={pineCode}
                onChange={(e) => onPineCodeChange(e.target.value)}
                spellCheck={false}
                placeholder="Paste your //@version=5 Pine Script strategy or indicator here..."
                className="flex-1 w-full resize-none rounded-lg bg-[#0E1015] border border-[#2b2b43] p-2.5 font-mono text-[11px] leading-relaxed text-[#d1d4dc] focus:outline-none focus:border-[#2962FF]"
              />
            </div>

            {diagnostics.length > 0 && (
              <div className="max-h-20 overflow-auto rounded-lg border border-[#ef5350]/50 bg-[#ef5350]/10 p-2 text-[11px] text-[#ef5350] space-y-1">
                {diagnostics.map((d, idx) => (
                  <div key={idx} className="flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      Line {d.line}: {d.message}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={onRunBacktest}
              disabled={isRunningBacktest || isParsingCsv}
              className="w-full py-2 px-4 rounded-lg bg-[#2962FF] hover:bg-[#1e53e5] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{isRunningBacktest ? 'Running Backtest...' : 'Compile & Run Backtest'}</span>
            </button>
          </div>
        )}

        {activeTab === 'inputs' && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-3 py-2 border-b border-[#2b2b43] flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] text-[#758696]">
                Auto-extracted script parameters
              </span>
              <div className="flex items-center gap-1.5">
                {hasDateInputs && (
                  <>
                    <button
                      type="button"
                      onClick={onToggleIgnoreDateRange}
                      aria-pressed={ignoreDateRange}
                      title="Evaluate strategy across all timestamps in the CSV regardless of Start/End Date inputs"
                      className={`flex items-center gap-1 px-2 py-1 rounded border text-[10px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        ignoreDateRange
                          ? 'bg-[#2962FF] border-[#2962FF] text-white'
                          : 'bg-[#0E1015] border-[#2b2b43] text-[#d1d4dc] hover:text-white hover:border-[#2962FF]'
                      }`}
                    >
                      <InfinityIcon className="w-3 h-3" />
                      <span>Any Time</span>
                    </button>
                    <button
                      type="button"
                      onClick={onFitDateRangeToCsv}
                      className="flex items-center gap-1 px-2 py-1 rounded bg-[#0E1015] border border-[#2b2b43] text-[10px] text-[#d1d4dc] hover:text-white hover:border-[#2962FF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CalendarRange className="w-3 h-3 text-[#2962FF]" />
                      <span>Fit Dates</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={onResetOverrides}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-[#0E1015] border border-[#2b2b43] text-[10px] text-[#d1d4dc] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-3 pb-5 space-y-3.5">
              {inputs.length === 0 ? (
                <div className="text-xs text-[#758696] py-6 text-center">
                  No <code className="text-[#d1d4dc]">input.*</code> declarations detected in the current script.
                </div>
              ) : (
                Array.from(groupedInputs.entries()).map(([groupName, groupItems]) => (
                  <div key={groupName} className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-white border-b border-[#2b2b43] pb-1 flex items-center justify-between gap-2">
                      <span>{groupName}</span>
                      {ignoreDateRange && /date/i.test(groupName) && (
                        <span className="text-[10px] font-normal text-[#2962FF]">
                          Any Time active
                        </span>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {groupItems.map((inp) => {
                        const currentVal = overrides[inp.name] ?? inp.defaultValue;
                        return (
                          <div
                            key={inp.id}
                            className="flex items-center justify-between gap-3"
                            title={inp.tooltip}
                          >
                            <label
                              htmlFor={`input-${inp.id}`}
                              className="text-[11px] text-[#d1d4dc] truncate"
                            >
                              {inp.title}
                            </label>

                            {inp.type === 'bool' ? (
                              <input
                                id={`input-${inp.id}`}
                                type="checkbox"
                                checked={Boolean(currentVal)}
                                onChange={(e) => onOverrideChange(inp.name, e.target.checked)}
                                className="w-4 h-4 accent-[#2962FF] cursor-pointer shrink-0"
                              />
                            ) : inp.options && inp.options.length > 0 ? (
                              <select
                                id={`input-${inp.id}`}
                                value={String(currentVal)}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed =
                                    inp.type === 'int' || inp.type === 'float'
                                      ? Number(raw)
                                      : raw;
                                  onOverrideChange(inp.name, parsed);
                                }}
                                className="w-24 bg-[#0E1015] border border-[#2b2b43] rounded px-2 py-1 text-right text-xs font-mono-tabular text-white focus:outline-none focus:border-[#2962FF] shrink-0"
                              >
                                {inp.options.map((opt) => (
                                  <option key={String(opt)} value={String(opt)}>
                                    {String(opt)}
                                  </option>
                                ))}
                              </select>
                            ) : inp.type === 'string' ? (
                              <input
                                id={`input-${inp.id}`}
                                type="text"
                                value={String(currentVal)}
                                onChange={(e) => onOverrideChange(inp.name, e.target.value)}
                                className="w-24 bg-[#0E1015] border border-[#2b2b43] rounded px-2 py-1 text-xs font-mono-tabular text-white focus:outline-none focus:border-[#2962FF] shrink-0"
                              />
                            ) : (
                              <input
                                id={`input-${inp.id}`}
                                type="number"
                                value={Number(currentVal)}
                                min={inp.minval}
                                max={inp.maxval}
                                step={inp.step ?? (inp.type === 'float' ? 0.1 : 1)}
                                onChange={(e) => {
                                  const num = Number(e.target.value);
                                  if (Number.isFinite(num)) {
                                    onOverrideChange(
                                      inp.name,
                                      inp.type === 'int' ? Math.round(num) : num
                                    );
                                  }
                                }}
                                className="w-24 bg-[#0E1015] border border-[#2b2b43] rounded px-2 py-1 text-right text-xs font-mono-tabular text-white focus:outline-none focus:border-[#2962FF] shrink-0"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'data' && (
          <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3">
            {/* Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`border border-dashed rounded-xl p-4 text-center transition-colors ${
                isDragging
                  ? 'border-[#2962FF] bg-[#2962FF]/10'
                  : 'border-[#2b2b43] bg-[#0E1015]/60'
              }`}
            >
              <Upload className="w-5 h-5 text-[#2962FF] mx-auto mb-1.5" />
              <div className="text-xs font-medium text-white">
                Drop Candle CSV File Here
              </div>
              <div className="text-[11px] text-[#758696] mt-0.5 mb-3">
                Supports <code className="text-[#d1d4dc]">Time (UTC),Open,High,Low,Close,Volume</code> · Multi-GB (6+ GB) <code className="text-[#d1d4dc]">1s</code> CSVs stream from disk
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file);
                  e.target.value = '';
                }}
              />

              <div className="flex items-center justify-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isParsingCsv}
                  className="px-3 py-1.5 rounded-lg bg-[#2962FF] hover:bg-[#1e53e5] disabled:opacity-60 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isParsingCsv
                    ? `Parsing CSV${parseProgress !== null ? ` (${parseProgress}%)` : '...'}`
                    : 'Choose CSV File'}
                </button>
                <button
                  type="button"
                  onClick={() => setPasteCsvOpen((v) => !v)}
                  className="px-3 py-1.5 rounded-lg bg-[#131722] border border-[#2b2b43] hover:border-[#758696] text-[#d1d4dc] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {pasteCsvOpen ? 'Hide Paste Box' : 'Paste CSV Text'}
                </button>
                {onOpenDriveImport && (
                  <button
                    type="button"
                    onClick={onOpenDriveImport}
                    data-testid="panel-open-drive-import-btn"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E1015] border border-[#26a69a]/60 hover:bg-[#26a69a]/15 text-[#26a69a] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CloudDownload className="w-3.5 h-3.5" />
                    <span>Google Drive → data/</span>
                  </button>
                )}
              </div>

              {isParsingCsv && (
                <div className="mt-3 w-full bg-[#131722] rounded-full h-1.5 overflow-hidden">
                  <div
                    className="h-full bg-[#2962FF] transition-all duration-150"
                    style={{ width: `${Math.max(8, parseProgress ?? 15)}%` }}
                  />
                </div>
              )}
            </div>

            {pasteCsvOpen && (
              <div className="space-y-2">
                <label htmlFor="raw-csv-paste" className="text-[11px] text-[#758696] block">
                  Paste raw candle CSV rows:
                </label>
                <textarea
                  id="raw-csv-paste"
                  rows={5}
                  value={rawCsvDraft}
                  onChange={(e) => setRawCsvDraft(e.target.value)}
                  className="w-full rounded-lg bg-[#0E1015] border border-[#2b2b43] p-2 font-mono text-[10px] text-[#d1d4dc] focus:outline-none focus:border-[#2962FF]"
                />
                <button
                  type="button"
                  onClick={() => onUploadCsvText(rawCsvDraft, 'Pasted_Candles.csv')}
                  className="w-full py-1.5 px-3 rounded-lg bg-[#2962FF] hover:bg-[#1e53e5] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Import Pasted CSV
                </button>
              </div>
            )}

            {csvError && (
              <div className="rounded-lg border border-[#ef5350]/60 bg-[#ef5350]/10 p-2.5 text-xs text-[#ef5350]">
                {csvError}
              </div>
            )}

            {csvWarnings.length > 0 && (
              <div className="rounded-lg border border-[#2b2b43] bg-[#0E1015] p-2 text-[11px] text-[#d1d4dc]">
                {csvWarnings.map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            )}

            {linkedLargeSource && onOpenLargeReextract && (
              <div
                data-testid="linked-large-file-card"
                className="border border-[#26a69a]/60 rounded-lg p-3 bg-[#26a69a]/8 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5 min-w-0">
                    <HardDrive className="w-3.5 h-3.5 text-[#26a69a] shrink-0" />
                    <span className="truncate">{linkedLargeSource.name}</span>
                  </span>
                  <span className="text-[10px] font-mono-tabular text-[#26a69a] shrink-0">
                    {formatBytesCompact(linkedLargeSource.sizeBytes)} · {linkedLargeSource.detectedTimeframe}
                  </span>
                </div>
                <div className="text-[10px] text-[#d1d4dc] font-mono-tabular">
                  Full range on disk: {formatUtcDate(linkedLargeSource.startTime).slice(0, 10)} →{' '}
                  {formatUtcDate(linkedLargeSource.endTime).slice(0, 10)}
                </div>
                <div className="flex flex-col gap-1.5">
                  {streamingBacktestProgress && isStreamingLargeCsv && (
                    <div
                      data-testid="panel-streaming-backtest-progress"
                      className="rounded-md border border-[#26a69a]/60 bg-[#0E1015] p-2 space-y-1.5 text-[10px] font-mono-tabular"
                    >
                      <div className="flex items-center justify-between text-white font-semibold">
                        <span>
                          Chunk #{streamingBacktestProgress.chunkIndex} · {streamingBacktestProgress.pct}%
                        </span>
                        <span className="text-[#26a69a]">
                          {streamingBacktestProgress.tradesCount.toLocaleString()} trades
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[#131722] overflow-hidden">
                        <div
                          className="h-full bg-[#26a69a] transition-all duration-150"
                          style={{ width: `${Math.max(4, streamingBacktestProgress.pct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[#758696]">
                        <span>
                          PnL:{' '}
                          <strong
                            className={
                              streamingBacktestProgress.netProfit >= 0
                                ? 'text-[#26a69a]'
                                : 'text-[#ef5350]'
                            }
                          >
                            {streamingBacktestProgress.netProfit >= 0 ? '+' : ''}
                            {streamingBacktestProgress.netProfit.toFixed(2)}
                          </strong>
                        </span>
                        <span>Win: {streamingBacktestProgress.winRate.toFixed(1)}%</span>
                        {onCancelLargeStream && (
                          <button
                            type="button"
                            onClick={onCancelLargeStream}
                            className="text-[#ef5350] hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {onRunFullStreamingBacktest && (
                    <button
                      type="button"
                      disabled={isStreamingLargeCsv}
                      onClick={onRunFullStreamingBacktest}
                      data-testid="panel-full-chunked-backtest-btn"
                      className="w-full py-1.5 px-3 rounded-md bg-[#2962FF] hover:bg-[#1e53e5] disabled:opacity-60 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      {isStreamingLargeCsv && streamingBacktestProgress
                        ? `Running Full File (${streamingBacktestProgress.pct}%)...`
                        : `Run Full-File Backtest Chunk-by-Chunk (${activeTimeframe})`}
                    </button>
                  )}
                  {canHydrateLive1s && onHydrateLive1sWindow && (
                    <button
                      type="button"
                      disabled={isStreamingLargeCsv}
                      onClick={onHydrateLive1sWindow}
                      data-testid="panel-hydrate-live-btn"
                      className="w-full py-1.5 px-3 rounded-md bg-[#26a69a] hover:bg-[#1f8e83] disabled:opacity-60 text-[#0E1015] text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      Load 30D {linkedLargeSource.detectedTimeframe} Live → {activeTimeframe}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isStreamingLargeCsv}
                    onClick={onOpenLargeReextract}
                    data-testid="reextract-large-file-btn"
                    className="w-full py-1.5 px-3 rounded-md bg-[#0E1015] border border-[#26a69a]/60 text-[#26a69a] hover:bg-[#26a69a]/10 disabled:opacity-60 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    Extract Another Date Range / Timeframe
                  </button>
                </div>
              </div>
            )}

            {/* Active Dataset Stats + Source/Strategy Timeframe Controls */}
            <div className="border border-[#2b2b43] rounded-lg p-3 bg-[#0E1015]/50 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#2962FF]" />
                  <span>Loaded Dataset</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onOpenSaveModal}
                    disabled={dataset.candles.length === 0 || isParsingCsv}
                    data-testid="panel-save-dataset-btn"
                    className="flex items-center gap-1 px-2 py-1 rounded bg-[#2962FF] hover:bg-[#1e53e5] disabled:opacity-50 text-[10px] font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    <span>Save CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={onLoadDemoData}
                    className="text-[11px] text-[#758696] hover:text-white hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Demo 5m
                  </button>
                </div>
              </div>

              <dl className="space-y-1.5 text-[11px] font-mono-tabular">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#758696]">File</dt>
                  <dd className="text-white truncate">{dataset.name}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#758696]">Source Candles</dt>
                  <dd className="text-[#d1d4dc]">{dataset.candles.length.toLocaleString()}</dd>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <dt className="text-[#758696]">File Base TF</dt>
                  <dd>
                    <select
                      aria-label="Declared base file timeframe"
                      data-testid="source-tf-select"
                      value={sourceTimeframe}
                      onChange={(e) => onChangeSourceTimeframe(e.target.value as TimeframeId)}
                      className="bg-[#131722] border border-[#2b2b43] rounded px-1.5 py-0.5 text-[11px] font-mono-tabular text-white focus:outline-none focus:border-[#2962FF] cursor-pointer"
                    >
                      {TIMEFRAME_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.shortLabel} ({opt.label})
                        </option>
                      ))}
                    </select>
                  </dd>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <dt className="text-[#758696]">Backtest & Chart TF</dt>
                  <dd>
                    <select
                      aria-label="Active strategy and chart timeframe"
                      data-testid="active-tf-select"
                      value={activeTimeframe}
                      onChange={(e) => onChangeActiveTimeframe(e.target.value as TimeframeId)}
                      className="bg-[#131722] border border-[#2b2b43] rounded px-1.5 py-0.5 text-[11px] font-mono-tabular text-[#26a69a] font-semibold focus:outline-none focus:border-[#2962FF] cursor-pointer"
                    >
                      {TIMEFRAME_OPTIONS.map((opt) => {
                        const effectiveMinTf = linkedLargeSource?.detectedTimeframe ?? sourceTimeframe;
                        const allowed = canAggregateTo(effectiveMinTf, opt.id);
                        return (
                          <option key={opt.id} value={opt.id} disabled={!allowed}>
                            {opt.shortLabel} ({opt.label})
                            {!allowed ? ' — < file' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </dd>
                </div>
                {ticksPerBar !== null && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#758696]">Live Ticks / Candle</dt>
                    <dd className="text-[#26a69a]">
                      {ticksPerBar.toLocaleString()} × {sourceTimeframe} per {activeTimeframe} bar
                    </dd>
                  </div>
                )}
                {diskIntrabarActive && linkedLargeSource && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#758696]">Disk Intrabar SL/TP</dt>
                    <dd className="text-[#26a69a]">
                      Exact {linkedLargeSource.detectedTimeframe} on Disk (All Years)
                    </dd>
                  </div>
                )}
                {isSecondsTimeframe(sourceTimeframe) && activeTimeframe === sourceTimeframe && (
                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => onChangeActiveTimeframe('1m')}
                      data-testid="quick-switch-1m-btn"
                      className="w-full py-1 px-2.5 rounded bg-[#26a69a]/15 border border-[#26a69a]/60 hover:bg-[#26a69a]/25 text-[#26a69a] text-[10px] font-semibold transition-colors cursor-pointer"
                    >
                      Backtest on 1m ({(secondsTo1mTicks ?? 60).toLocaleString()}× {sourceTimeframe}/bar)
                    </button>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <dt className="text-[#758696]">Tick Size (mintick)</dt>
                  <dd className="text-[#d1d4dc]">
                    {dataset.mintick} ({dataset.precision} dec)
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#758696]">Start UTC</dt>
                  <dd className="text-[#d1d4dc]">{formatUtcDate(dataset.startTime)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#758696]">End UTC</dt>
                  <dd className="text-[#d1d4dc]">{formatUtcDate(dataset.endTime)}</dd>
                </div>
              </dl>
            </div>

            {/* Project data/ Folder (Shared CSVs stored inside project files + picked PC folders) */}
            {projectDataAvailable && (
              <div
                className="border border-[#26a69a]/50 rounded-lg p-3 bg-[#0E1015]/50 space-y-2.5"
                data-testid="project-data-folder-card"
              >
                <input
                  ref={pcFolderInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0 && onPickPcFolder) {
                      onPickPcFolder(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <FolderGit2 className="w-3.5 h-3.5 text-[#26a69a]" />
                    <span>Project data/ Folder ({projectDataFiles.length})</span>
                  </span>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {onPickPcFolder && (
                      <button
                        type="button"
                        onClick={() => pcFolderInputRef.current?.click()}
                        data-testid="project-folder-pick-pc-btn"
                        title="Select a folder on your PC to load all CSV files directly from disk"
                        className="flex items-center gap-1 text-[11px] text-[#26a69a] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Folder className="w-3 h-3" />
                        <span>Open PC Folder</span>
                      </button>
                    )}
                    {onOpenDriveImport && (
                      <button
                        type="button"
                        onClick={onOpenDriveImport}
                        data-testid="project-folder-drive-import-btn"
                        title="Import a CSV directly from Google Drive into data/"
                        className="flex items-center gap-1 text-[11px] text-[#2962FF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <CloudDownload className="w-3 h-3" />
                        <span>Drive</span>
                      </button>
                    )}
                    {onRefreshProjectData && (
                      <button
                        type="button"
                        onClick={onRefreshProjectData}
                        title="Scan project data/ folder for newly added CSV files"
                        className="flex items-center gap-1 text-[11px] text-[#d1d4dc] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {projectDataFiles.length === 0 ? (
                  <div className="space-y-2 py-1">
                    <div className="text-[11px] text-[#758696] leading-relaxed">
                      Put CSV folders inside <code className="text-[#26a69a]">data/</code> when
                      running locally, or click{' '}
                      <strong className="text-[#d1d4dc]">Open PC Folder</strong> to pick the{' '}
                      <code className="text-[#26a69a]">data/</code> folder on your computer right now.
                    </div>
                    {onPickPcFolder && (
                      <button
                        type="button"
                        onClick={() => pcFolderInputRef.current?.click()}
                        data-testid="project-folder-pick-pc-cta"
                        className="w-full py-1.5 px-3 rounded-lg bg-[#26a69a]/15 border border-[#26a69a]/60 hover:bg-[#26a69a]/25 text-[#26a69a] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Folder className="w-3.5 h-3.5" />
                        <span>Open PC Folder (Any Size)</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-52 overflow-auto pr-0.5">
                    {projectDataFiles.map((pf) => {
                      const isLoading = loadingProjectFile === pf.name;
                      const isFolder = pf.kind === 'folder';
                      return (
                        <div
                          key={pf.name}
                          data-testid={`project-file-card-${pf.name}`}
                          title={
                            isFolder
                              ? `${pf.name} (${pf.fileCount ?? 1} CSV file${
                                  (pf.fileCount ?? 1) > 1 ? 's' : ''
                                } · ${formatBytesCompact(pf.sizeBytes)})`
                              : `${pf.name} (${formatBytesCompact(pf.sizeBytes)})`
                          }
                          className="rounded-lg border border-[#2b2b43] bg-[#131722] hover:border-[#26a69a]/60 p-2 flex items-center justify-between gap-2 transition-colors"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            {isFolder && (
                              <Folder className="w-3.5 h-3.5 text-[#26a69a] shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="text-xs font-medium text-white truncate"
                                  title={pf.name}
                                >
                                  {pf.name}
                                </span>
                                {pf.timeframe && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#26a69a]/15 text-[#26a69a] text-[9px] font-mono-tabular font-semibold shrink-0">
                                    {pf.timeframe}
                                  </span>
                                )}
                              </div>
                              {!isFolder && (
                                <div className="text-[10px] font-mono-tabular text-[#758696]">
                                  {formatBytesCompact(pf.sizeBytes)}
                                </div>
                              )}
                            </div>
                          </div>
                          {onLoadProjectFile && (
                            <button
                              type="button"
                              disabled={loadingProjectFile !== null || isParsingCsv}
                              onClick={() => onLoadProjectFile(pf)}
                              data-testid={`load-project-file-${pf.name}`}
                              className="px-2.5 py-1 rounded bg-[#26a69a] hover:bg-[#1f8e83] disabled:opacity-60 text-[#0E1015] text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {isLoading ? 'Loading...' : 'Load'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Saved CSV Candle Library (IndexedDB) */}
            <div
              className="border border-[#2b2b43] rounded-lg p-3 bg-[#0E1015]/50 space-y-2.5"
              data-testid="saved-csv-library"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5 text-[#26a69a]" />
                  <span>Saved CSV Library ({savedDatasets.length})</span>
                </span>
                <button
                  type="button"
                  onClick={onOpenSaveModal}
                  disabled={dataset.candles.length === 0 || isParsingCsv}
                  className="text-[11px] text-[#2962FF] hover:underline disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  + Save Current
                </button>
              </div>

              {savedDatasets.length === 0 ? (
                <div className="text-[11px] text-[#758696] leading-relaxed py-2">
                  No saved CSV files yet. Click <strong className="text-[#d1d4dc]">Save CSV</strong>{' '}
                  after uploading a file to store it locally and select its timeframe (1s–12M) for
                  instant one-click reload anytime.
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-auto pr-0.5">
                  {savedDatasets.map((item) => {
                    const isLoading = loadingLibraryId === item.id;
                    return (
                      <div
                        key={item.id}
                        data-testid={`saved-dataset-card-${item.id}`}
                        className="rounded-lg border border-[#2b2b43] bg-[#131722] p-2.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-xs font-medium text-white truncate"
                            title={item.name}
                          >
                            {item.name}
                          </span>
                          <select
                            aria-label={`Timeframe for ${item.name}`}
                            value={item.timeframe}
                            onChange={(e) =>
                              onUpdateSavedDatasetTimeframe(
                                item.id,
                                e.target.value as TimeframeId
                              )
                            }
                            className="bg-[#0E1015] border border-[#2b2b43] rounded px-1.5 py-0.5 text-[10px] font-mono-tabular text-[#26a69a] focus:outline-none focus:border-[#2962FF] cursor-pointer shrink-0"
                          >
                            {TIMEFRAME_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.shortLabel}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular text-[#758696]">
                          <span>
                            {item.candleCount.toLocaleString()} bars ·{' '}
                            {formatBytesCompact(item.approxBytes)}
                          </span>
                          <span>
                            {formatUtcDate(item.startTime).slice(0, 10)} →{' '}
                            {formatUtcDate(item.endTime).slice(0, 10)}
                          </span>
                        </div>

                        <div className="flex items-center justify-end gap-1.5 pt-0.5">
                          <button
                            type="button"
                            disabled={loadingLibraryId !== null}
                            onClick={() => onLoadSavedDataset(item.id)}
                            data-testid={`load-saved-${item.id}`}
                            className="flex-1 py-1 px-2.5 rounded bg-[#2962FF] hover:bg-[#1e53e5] disabled:opacity-60 text-white text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer"
                          >
                            {isLoading ? 'Loading...' : `Load (${item.timeframe})`}
                          </button>
                          <button
                            type="button"
                            disabled={loadingLibraryId !== null}
                            onClick={() => onDeleteSavedDataset(item.id)}
                            aria-label={`Delete ${item.name}`}
                            title="Remove from saved library"
                            className="p-1.5 rounded bg-[#0E1015] border border-[#2b2b43] hover:border-[#ef5350] text-[#758696] hover:text-[#ef5350] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="border border-[#2b2b43] rounded-lg p-3 bg-[#0E1015]/50">
              <div className="text-[11px] font-semibold text-white mb-1.5">
                Supported CSV Format
              </div>
              <pre className="text-[10px] font-mono text-[#758696] overflow-x-auto leading-relaxed">
{`Time (UTC),Open,High,Low,Close,Volume 
2015.01.01 22:00:00,119.746,119.746,119.743,119.744,4.5
2015.01.01 22:01:00,119.747,119.747,119.701,119.701,7.5`}
              </pre>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
