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
  onRunLiveMode?: () => void;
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
  widthPx?: number;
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
  onRunLiveMode,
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
  widthPx = 390,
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
      style={{ '--strategy-panel-w': `${widthPx}px` } as React.CSSProperties}
      className="w-full h-[500px] lg:h-auto lg:w-[var(--strategy-panel-w)] shrink-0 chrome-glass rounded-xl flex flex-col overflow-hidden"
      aria-label="Strategy and Data Workspace"
      data-testid="strategy-panel"
    >
      {/* Tabs Header */}
      <div className="h-10 shrink-0 px-2 border-b border-[#B8AED0]/18 bg-[#0D0A14]/60 flex items-center gap-1" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pine'}
          onClick={() => onTabChange('pine')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'pine'
              ? 'chrome-tab-active'
              : 'text-[#A79FB8] hover:text-[#F8F4FF] hover:bg-[#7C3AED]/34'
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
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'inputs'
              ? 'chrome-tab-active'
              : 'text-[#A79FB8] hover:text-[#F8F4FF] hover:bg-[#7C3AED]/34'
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
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'data'
              ? 'chrome-tab-active'
              : 'text-[#A79FB8] hover:text-[#F8F4FF] hover:bg-[#7C3AED]/34'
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
              <label htmlFor="preset-select" className="text-[11px] font-medium text-[#968CAD] whitespace-nowrap">
                Strategy Preset
              </label>
              <select
                id="preset-select"
                onChange={(e) => {
                  const found = STRATEGY_PRESETS.find((p) => p.id === e.target.value);
                  if (found) onSelectPreset(found.code);
                }}
                defaultValue="user-template"
                className="flex-1 chrome-surface-inset rounded-md px-2 py-1 text-xs text-[#E4DCF0] focus:outline-none focus:border-[#F2E9FF]"
              >
                {STRATEGY_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 min-h-0 flex flex-col">
              <div className="flex items-center justify-between mb-1 gap-2">
                <label htmlFor="pine-editor" className="text-[11px] font-medium text-[#968CAD]">
                  Paste Any TradingView Strategy (Pine v5 / v6)
                </label>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onPineCodeChange('//@version=5\nstrategy("My Custom Strategy", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10)\n\n// Paste your TradingView strategy code here\n')}
                    className="text-[10px] text-[#F2E9FF] hover:text-[#F2E9FF] hover:underline cursor-pointer"
                    data-testid="pine-clear-paste-btn"
                  >
                    Clear / Paste New
                  </button>
                  <span className="text-[10px] text-[#968CAD] font-mono-tabular">
                    {pineCode.split('\n').length} lines
                  </span>
                </div>
              </div>
              <textarea
                id="pine-editor"
                value={pineCode}
                onChange={(e) => onPineCodeChange(e.target.value)}
                spellCheck={false}
                placeholder="Copy & paste any TradingView //@version=5 or //@version=6 Pine Script strategy or indicator here..."
                className="flex-1 w-full resize-none rounded-lg chrome-surface-inset p-2.5 font-mono text-[11px] leading-relaxed text-[#E4DCF0] placeholder:text-[#8E84A3] focus:outline-none focus:border-[#F2E9FF]"
              />
            </div>

            {diagnostics.length > 0 && (
              <div className="max-h-20 overflow-auto rounded-lg border border-[#FF2A85]/45 bg-[#FF2A85]/10 p-2 text-[11px] text-[#FF2A85] space-y-1">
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

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onRunBacktest}
                disabled={isRunningBacktest || isParsingCsv}
                className="btn-chrome-primary flex-1 py-2 px-3 rounded-lg disabled:opacity-60 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{isRunningBacktest ? 'Running...' : 'Compile & Run'}</span>
              </button>
              {onRunLiveMode && (
                <button
                  type="button"
                  onClick={onRunLiveMode}
                  disabled={isRunningBacktest || isParsingCsv || dataset.candles.length === 0}
                  data-testid="panel-live-mode-btn"
                  title="Compile pasted strategy and run causal Live Mode backtest from candle 1"
                  className="btn-chrome-secondary py-2 px-3 rounded-lg border-[#D946EF]/55 text-[#D946EF] disabled:opacity-50 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#D946EF] shadow-[0_0_8px_#D946EF]" aria-hidden="true" />
                  <span>Live Mode</span>
                </button>
              )}
            </div>
          </div>
        )}

        {activeTab === 'inputs' && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-3 py-2 border-b border-[#B8AED0]/18 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] text-[#968CAD]">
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
                      className={`flex items-center gap-1 px-2 py-1 rounded border text-[10px] transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                        ignoreDateRange
                          ? 'chrome-tab-active'
                          : 'btn-chrome-secondary'
                      }`}
                    >
                      <InfinityIcon className="w-3 h-3" />
                      <span>Any Time</span>
                    </button>
                    <button
                      type="button"
                      onClick={onFitDateRangeToCsv}
                      className="btn-chrome-secondary flex items-center gap-1 px-2 py-1 rounded text-[10px] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CalendarRange className="w-3 h-3 text-[#F2E9FF]" />
                      <span>Fit Dates</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={onResetOverrides}
                  className="btn-chrome-secondary flex items-center gap-1 px-2 py-1 rounded text-[10px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-3 pb-5 space-y-3.5">
              {inputs.length === 0 ? (
                <div className="text-xs text-[#968CAD] py-6 text-center">
                  No <code className="text-[#E4DCF0]">input.*</code> declarations detected in the current script.
                </div>
              ) : (
                Array.from(groupedInputs.entries()).map(([groupName, groupItems]) => (
                  <div key={groupName} className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#F8F4FF] border-b border-[#B8AED0]/18 pb-1 flex items-center justify-between gap-2">
                      <span>{groupName}</span>
                      {ignoreDateRange && /date/i.test(groupName) && (
                        <span className="text-[10px] font-normal text-[#D946EF]">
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
                              className="text-[11px] text-[#A79FB8] truncate"
                            >
                              {inp.title}
                            </label>

                            {inp.type === 'bool' ? (
                              <input
                                id={`input-${inp.id}`}
                                type="checkbox"
                                checked={Boolean(currentVal)}
                                onChange={(e) => onOverrideChange(inp.name, e.target.checked)}
                                className="w-4 h-4 accent-[#B8AED0] cursor-pointer shrink-0"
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
                                className="w-24 chrome-surface-inset rounded px-2 py-1 text-right text-xs font-mono-tabular text-[#F8F4FF] focus:outline-none focus:border-[#F2E9FF] shrink-0"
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
                                className="w-24 chrome-surface-inset rounded px-2 py-1 text-xs font-mono-tabular text-[#F8F4FF] focus:outline-none focus:border-[#F2E9FF] shrink-0"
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
                                className="w-24 chrome-surface-inset rounded px-2 py-1 text-right text-xs font-mono-tabular text-[#F8F4FF] focus:outline-none focus:border-[#F2E9FF] shrink-0"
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
              className={`border border-dashed rounded-xl p-4 text-center transition-all ${
                isDragging
                  ? 'border-[#F2E9FF] bg-[#7C3AED]/26 shadow-[0_0_24px_rgba(184, 174, 208,0.2)]'
                  : 'border-[#B8AED0]/24 bg-[#120E1E]/72'
              }`}
            >
              <Upload className="w-5 h-5 text-[#F2E9FF] mx-auto mb-1.5" />
              <div className="text-xs font-medium text-[#F8F4FF]">
                Drop Candle CSV File Here
              </div>
              <div className="text-[11px] text-[#968CAD] mt-0.5 mb-3">
                Supports <code className="text-[#E4DCF0]">Time (UTC),Open,High,Low,Close,Volume</code> · Multi-GB (6+ GB) <code className="text-[#E4DCF0]">1s</code> CSVs stream from disk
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
                  className="btn-chrome-primary px-3 py-1.5 rounded-lg disabled:opacity-60 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isParsingCsv
                    ? `Parsing CSV${parseProgress !== null ? ` (${parseProgress}%)` : '...'}`
                    : 'Choose CSV File'}
                </button>
                <button
                  type="button"
                  onClick={() => setPasteCsvOpen((v) => !v)}
                  className="btn-chrome-secondary px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {pasteCsvOpen ? 'Hide Paste Box' : 'Paste CSV Text'}
                </button>
                {onOpenDriveImport && (
                  <button
                    type="button"
                    onClick={onOpenDriveImport}
                    data-testid="panel-open-drive-import-btn"
                    className="btn-chrome-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-[#D946EF]/45 text-[#D946EF] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CloudDownload className="w-3.5 h-3.5" />
                    <span>Google Drive → data/</span>
                  </button>
                )}
              </div>

              {isParsingCsv && (
                <div className="mt-3 w-full bg-[#0D0A14] rounded-full h-1.5 overflow-hidden border border-[#B8AED0]/16">
                  <div
                    className="h-full chrome-progress-fill transition-all duration-150"
                    style={{ width: `${Math.max(8, parseProgress ?? 15)}%` }}
                  />
                </div>
              )}
            </div>

            {pasteCsvOpen && (
              <div className="space-y-2">
                <label htmlFor="raw-csv-paste" className="text-[11px] text-[#968CAD] block">
                  Paste raw candle CSV rows:
                </label>
                <textarea
                  id="raw-csv-paste"
                  rows={5}
                  value={rawCsvDraft}
                  onChange={(e) => setRawCsvDraft(e.target.value)}
                  className="w-full rounded-lg chrome-surface-inset p-2 font-mono text-[10px] text-[#E4DCF0] focus:outline-none focus:border-[#F2E9FF]"
                />
                <button
                  type="button"
                  onClick={() => onUploadCsvText(rawCsvDraft, 'Pasted_Candles.csv')}
                  className="btn-chrome-primary w-full py-1.5 px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Import Pasted CSV
                </button>
              </div>
            )}

            {csvError && (
              <div className="rounded-lg border border-[#FF2A85]/55 bg-[#FF2A85]/10 p-2.5 text-xs text-[#FF2A85]">
                {csvError}
              </div>
            )}

            {csvWarnings.length > 0 && (
              <div className="rounded-lg chrome-surface-inset p-2 text-[11px] text-[#A79FB8]">
                {csvWarnings.map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            )}

            {linkedLargeSource && onOpenLargeReextract && (
              <div
                data-testid="linked-large-file-card"
                className="border border-[#D946EF]/45 rounded-lg p-3 bg-[#D946EF]/8 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F8F4FF] flex items-center gap-1.5 min-w-0">
                    <HardDrive className="w-3.5 h-3.5 text-[#D946EF] shrink-0" />
                    <span className="truncate">{linkedLargeSource.name}</span>
                  </span>
                  <span className="text-[10px] font-mono-tabular text-[#D946EF] shrink-0">
                    {formatBytesCompact(linkedLargeSource.sizeBytes)} · {linkedLargeSource.detectedTimeframe}
                  </span>
                </div>
                <div className="text-[10px] text-[#A79FB8] font-mono-tabular">
                  Full range on disk: {formatUtcDate(linkedLargeSource.startTime).slice(0, 10)} →{' '}
                  {formatUtcDate(linkedLargeSource.endTime).slice(0, 10)}
                </div>
                <div className="flex flex-col gap-1.5">
                  {streamingBacktestProgress && isStreamingLargeCsv && (
                    <div
                      data-testid="panel-streaming-backtest-progress"
                      className="rounded-md border border-[#D946EF]/45 chrome-surface-inset p-2 space-y-1.5 text-[10px] font-mono-tabular"
                    >
                      <div className="flex items-center justify-between text-[#F8F4FF] font-semibold">
                        <span className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#D946EF] animate-pulse" aria-hidden="true" />
                          Live Mode · Chunk #{streamingBacktestProgress.chunkIndex} ({streamingBacktestProgress.pct}%)
                        </span>
                        <span className="text-[#D946EF]">
                          {streamingBacktestProgress.tradesCount.toLocaleString()} trades
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[#0D0A14] overflow-hidden border border-[#B8AED0]/15">
                        <div
                          className="h-full chrome-progress-fill transition-all duration-150"
                          style={{ width: `${Math.max(4, streamingBacktestProgress.pct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[#968CAD]">
                        <span>
                          W/L:{' '}
                          <strong className="text-[#D946EF]">
                            {streamingBacktestProgress.winningTrades.toLocaleString()}
                          </strong>
                          /
                          <strong className="text-[#FF2A85]">
                            {streamingBacktestProgress.losingTrades.toLocaleString()}
                          </strong>
                        </span>
                        <span>
                          Buy/Sell:{' '}
                          <strong className="text-[#D946EF]">
                            {streamingBacktestProgress.longTrades.toLocaleString()}
                          </strong>
                          /
                          <strong className="text-[#FF2A85]">
                            {streamingBacktestProgress.shortTrades.toLocaleString()}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[#968CAD]">
                        <span>
                          B/S WR:{' '}
                          <strong className="text-[#D946EF]">
                            {streamingBacktestProgress.longWinRate.toFixed(0)}%
                          </strong>
                          {' / '}
                          <strong className="text-[#FF2A85]">
                            {streamingBacktestProgress.shortWinRate.toFixed(0)}%
                          </strong>
                        </span>
                        <span>
                          Streak:{' '}
                          <strong className="text-[#D946EF]">
                            {streamingBacktestProgress.maxConsecutiveWins}W
                          </strong>
                          {' · '}
                          <strong className="text-[#FF2A85]">
                            {streamingBacktestProgress.maxConsecutiveLosses}L
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[#968CAD]">
                        <span>
                          PnL:{' '}
                          <strong
                            className={
                              streamingBacktestProgress.netProfit >= 0
                                ? 'text-[#D946EF]'
                                : 'text-[#FF2A85]'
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
                            className="text-[#FF2A85] hover:underline cursor-pointer"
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
                      className="btn-chrome-primary w-full py-1.5 px-3 rounded-md disabled:opacity-60 text-[11px] font-semibold cursor-pointer"
                    >
                      {isStreamingLargeCsv && streamingBacktestProgress
                        ? `Live Mode Streaming (${streamingBacktestProgress.pct}%)...`
                        : `Run Full-File Live Mode Backtest (${activeTimeframe})`}
                    </button>
                  )}
                  {canHydrateLive1s && onHydrateLive1sWindow && (
                    <button
                      type="button"
                      disabled={isStreamingLargeCsv}
                      onClick={onHydrateLive1sWindow}
                      data-testid="panel-hydrate-live-btn"
                      className="btn-chrome-primary w-full py-1.5 px-3 rounded-lg disabled:opacity-60 text-[11px] font-semibold cursor-pointer"
                    >
                      Load 30D {linkedLargeSource.detectedTimeframe} Live → {activeTimeframe}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isStreamingLargeCsv}
                    onClick={onOpenLargeReextract}
                    data-testid="reextract-large-file-btn"
                    className="btn-chrome-secondary w-full py-1.5 px-3 rounded-md border-[#D946EF]/45 text-[#D946EF] disabled:opacity-60 text-[11px] font-semibold cursor-pointer"
                  >
                    Extract Another Date Range / Timeframe
                  </button>
                </div>
              </div>
            )}

            {/* Active Dataset Stats + Source/Strategy Timeframe Controls */}
            <div className="chrome-surface-inset rounded-lg p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F8F4FF] flex items-center gap-1.5">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#F2E9FF]" />
                  <span>Loaded Dataset</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onOpenSaveModal}
                    disabled={dataset.candles.length === 0 || isParsingCsv}
                    data-testid="panel-save-dataset-btn"
                    className="btn-chrome-primary flex items-center gap-1 px-2 py-1 rounded disabled:opacity-50 text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    <span>Save CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={onLoadDemoData}
                    className="text-[11px] text-[#968CAD] hover:text-[#F8F4FF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Demo 5m
                  </button>
                </div>
              </div>

              <dl className="space-y-1.5 text-[11px] font-mono-tabular">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#968CAD]">File</dt>
                  <dd className="text-[#F8F4FF] truncate">{dataset.name}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#968CAD]">Source Candles</dt>
                  <dd className="text-[#E4DCF0]">{dataset.candles.length.toLocaleString()}</dd>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <dt className="text-[#968CAD]">File Base TF</dt>
                  <dd>
                    <select
                      aria-label="Declared base file timeframe"
                      data-testid="source-tf-select"
                      value={sourceTimeframe}
                      onChange={(e) => onChangeSourceTimeframe(e.target.value as TimeframeId)}
                      className="bg-[#0D0A14]/88 border border-[#B8AED0]/22 rounded px-1.5 py-0.5 text-[11px] font-mono-tabular text-[#F8F4FF] focus:outline-none focus:border-[#F2E9FF] cursor-pointer"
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
                  <dt className="text-[#968CAD]">Backtest & Chart TF</dt>
                  <dd>
                    <select
                      aria-label="Active strategy and chart timeframe"
                      data-testid="active-tf-select"
                      value={activeTimeframe}
                      onChange={(e) => onChangeActiveTimeframe(e.target.value as TimeframeId)}
                      className="bg-[#0D0A14]/88 border border-[#D946EF]/40 rounded px-1.5 py-0.5 text-[11px] font-mono-tabular text-[#D946EF] font-semibold focus:outline-none focus:border-[#F2E9FF] cursor-pointer"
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
                    <dt className="text-[#968CAD]">Live Ticks / Candle</dt>
                    <dd className="text-[#D946EF]">
                      {ticksPerBar.toLocaleString()} × {sourceTimeframe} per {activeTimeframe} bar
                    </dd>
                  </div>
                )}
                {diskIntrabarActive && linkedLargeSource && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#968CAD]">Disk Intrabar SL/TP</dt>
                    <dd className="text-[#D946EF]">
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
                      className="btn-chrome-secondary w-full py-1 px-2.5 rounded border-[#D946EF]/45 text-[#D946EF] text-[10px] font-semibold cursor-pointer"
                    >
                      Backtest on 1m ({(secondsTo1mTicks ?? 60).toLocaleString()}× {sourceTimeframe}/bar)
                    </button>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <dt className="text-[#968CAD]">Tick Size (mintick)</dt>
                  <dd className="text-[#E4DCF0]">
                    {dataset.mintick} ({dataset.precision} dec)
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#968CAD]">Start UTC</dt>
                  <dd className="text-[#E4DCF0]">{formatUtcDate(dataset.startTime)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#968CAD]">End UTC</dt>
                  <dd className="text-[#E4DCF0]">{formatUtcDate(dataset.endTime)}</dd>
                </div>
              </dl>
            </div>

            {/* Project data/ Folder (Shared CSVs stored inside project files + picked PC folders) */}
            {(projectDataAvailable || onPickPcFolder || projectDataFiles.length > 0) && (
              <div
                className="border border-[#D946EF]/38 rounded-lg p-3 bg-[#120E1E]/72 space-y-2.5"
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
                  <span className="text-xs font-semibold text-[#F8F4FF] flex items-center gap-1.5">
                    <FolderGit2 className="w-3.5 h-3.5 text-[#D946EF]" />
                    <span>
                      {projectDataAvailable ? 'Project data/ Folder' : 'Local CSV Folders'} (
                      {projectDataFiles.length})
                    </span>
                  </span>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {onPickPcFolder && (
                      <button
                        type="button"
                        onClick={() => pcFolderInputRef.current?.click()}
                        data-testid="project-folder-pick-pc-btn"
                        title="Select a folder on your PC to load all CSV files directly from disk"
                        className="flex items-center gap-1 text-[11px] text-[#D946EF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Folder className="w-3 h-3" />
                        <span>Open PC Folder</span>
                      </button>
                    )}
                    {projectDataAvailable && onOpenDriveImport && (
                      <button
                        type="button"
                        onClick={onOpenDriveImport}
                        data-testid="project-folder-drive-import-btn"
                        title="Import a CSV directly from Google Drive into data/"
                        className="flex items-center gap-1 text-[11px] text-[#F2E9FF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <CloudDownload className="w-3 h-3" />
                        <span>Drive</span>
                      </button>
                    )}
                    {projectDataAvailable && onRefreshProjectData && (
                      <button
                        type="button"
                        onClick={onRefreshProjectData}
                        title="Scan project data/ folder for newly added CSV files"
                        className="flex items-center gap-1 text-[11px] text-[#A79FB8] hover:text-[#F8F4FF] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {projectDataFiles.length === 0 ? (
                  <div className="space-y-2 py-1">
                    <div className="text-[11px] text-[#968CAD] leading-relaxed">
                      {projectDataAvailable ? (
                        <>
                          Put CSV folders inside <code className="text-[#D946EF]">data/</code> when
                          running locally, or click{' '}
                          <strong className="text-[#E4DCF0]">Open PC Folder</strong> to pick the{' '}
                          <code className="text-[#D946EF]">data/</code> folder on your computer right now.
                        </>
                      ) : (
                        <>
                          Click <strong className="text-[#E4DCF0]">Open PC Folder</strong> to stream
                          multi-GB CSV folders straight from your computer right in your browser — no
                          upload or server needed.
                        </>
                      )}
                    </div>
                    {onPickPcFolder && (
                      <button
                        type="button"
                        onClick={() => pcFolderInputRef.current?.click()}
                        data-testid="project-folder-pick-pc-cta"
                        className="btn-chrome-secondary w-full py-1.5 px-3 rounded-lg border-[#D946EF]/45 text-[#D946EF] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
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
                          className="rounded-lg border border-[#B8AED0]/18 bg-[#120E1E]/72 hover:border-[#D946EF]/55 p-2 flex items-center justify-between gap-2 transition-colors"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            {isFolder && (
                              <Folder className="w-3.5 h-3.5 text-[#D946EF] shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="text-xs font-medium text-[#F8F4FF] truncate"
                                  title={pf.name}
                                >
                                  {pf.name}
                                </span>
                                {pf.timeframe && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#D946EF]/15 text-[#D946EF] text-[9px] font-mono-tabular font-semibold shrink-0">
                                    {pf.timeframe}
                                  </span>
                                )}
                              </div>
                              {!isFolder && (
                                <div className="text-[10px] font-mono-tabular text-[#968CAD]">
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
                              className="btn-chrome-primary px-2.5 py-1 rounded-lg disabled:opacity-60 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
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
              className="chrome-surface-inset rounded-lg p-3 space-y-2.5"
              data-testid="saved-csv-library"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F8F4FF] flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5 text-[#D946EF]" />
                  <span>Saved CSV Library ({savedDatasets.length})</span>
                </span>
                <button
                  type="button"
                  onClick={onOpenSaveModal}
                  disabled={dataset.candles.length === 0 || isParsingCsv}
                  className="text-[11px] text-[#F2E9FF] hover:underline disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  + Save Current
                </button>
              </div>

              {savedDatasets.length === 0 ? (
                <div className="text-[11px] text-[#968CAD] leading-relaxed py-2">
                  No saved CSV files yet. Click <strong className="text-[#E4DCF0]">Save CSV</strong>{' '}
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
                        className="rounded-lg border border-[#B8AED0]/18 bg-[#120E1E]/72 p-2.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-xs font-medium text-[#F8F4FF] truncate"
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
                            className="bg-[#0D0A14]/84 border border-[#B8AED0]/22 rounded px-1.5 py-0.5 text-[10px] font-mono-tabular text-[#D946EF] focus:outline-none focus:border-[#F2E9FF] cursor-pointer shrink-0"
                          >
                            {TIMEFRAME_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.shortLabel}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular text-[#968CAD]">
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
                            className="btn-chrome-primary flex-1 py-1 px-2.5 rounded disabled:opacity-60 text-[11px] font-medium whitespace-nowrap cursor-pointer"
                          >
                            {isLoading ? 'Loading...' : `Load (${item.timeframe})`}
                          </button>
                          <button
                            type="button"
                            disabled={loadingLibraryId !== null}
                            onClick={() => onDeleteSavedDataset(item.id)}
                            aria-label={`Delete ${item.name}`}
                            title="Remove from saved library"
                            className="btn-chrome-secondary p-1.5 rounded hover:border-[#FF2A85]/60 hover:text-[#FF2A85] cursor-pointer"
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

            <div className="chrome-surface-inset rounded-lg p-3">
              <div className="text-[11px] font-semibold text-[#F8F4FF] mb-1.5">
                Supported CSV Format
              </div>
              <pre className="text-[10px] font-mono text-[#968CAD] overflow-x-auto leading-relaxed">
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
