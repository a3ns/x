import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CandlestickChart as ChartIcon,
  Eye,
  EyeOff,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Save,
  Upload,
  Infinity as InfinityIcon,
  CloudDownload,
} from 'lucide-react';
import { generateDemoDataset, parseCandleCsv, parseCandleFile } from './engine/csvParser';
import { emptyErrorResult, runPineBacktest } from './engine/pineParser';
import { USER_TEMPLATE_PINE } from './engine/presets';
import type {
  BacktestResult,
  InputOverrides,
  ParsedDataset,
  Trade,
} from './engine/types';
import {
  unpackTransferableColumnsToDataset,
  type WorkerRequest,
  type WorkerResponse,
} from './engine/backtestWorker';
import { AmbientBackground } from './components/AmbientBackground';
import { AnalyticsDock } from './components/AnalyticsDock';
import { ChromeSparkle } from './components/ChromeSparkle';
import {
  CandlestickChart,
  type LiveStepMode,
  type ReplaySpeed,
} from './components/CandlestickChart';
import { KpiStrip } from './components/KpiStrip';
import { LargeCsvImportModal } from './components/LargeCsvImportModal';
import { GoogleDriveImportModal } from './components/GoogleDriveImportModal';
import { SaveDatasetModal, type SaveDestination } from './components/SaveDatasetModal';
import { StrategyPanel, type StrategyPanelTab } from './components/StrategyPanel';
import {
  findCandleIndexForDateTime,
  findNearestCandleIndexByTime,
  findNextDayAtTimeIndex,
  formatUtcDateInput,
  parseTimeOfDay,
} from './engine/chartNavigation';
import {
  canAggregateTo,
  compareTimeframes,
  getFormingCandleAtSourceIdx,
  getTicksPerBarEstimate,
  getTimeframeBucketStart,
  isSecondsTimeframe,
  normalizeTimeframe,
  prepareTimeframeDataset,
  type TimeframeId,
} from './engine/timeframe';
import {
  deleteDatasetFromLibrary,
  formatBytesCompact,
  isCandleLibrarySupported,
  listSavedDatasets,
  loadDatasetFromLibrary,
  saveDatasetToLibrary,
  updateSavedDatasetTimeframe,
  type SavedDatasetMeta,
} from './engine/candleLibrary';
import {
  createMultiFileByteSource,
  LARGE_CSV_THRESHOLD_BYTES,
  MAX_SAFE_LOADED_BARS,
  probeLargeCsvFile,
  streamLargeCsvFile,
  type CsvDiskSeekIndex,
  type CsvFileProbe,
  type LargeStreamOptions,
  type LargeStreamProgress,
} from './engine/largeCsvEngine';
import {
  createProjectDataByteSource,
  groupPickedDirectoryFiles,
  listProjectDataFiles,
  readFullProjectCsvText,
  saveDatasetToProjectDataFolder,
  saveProjectEntryTimeframe,
  type ProjectDataFileMeta,
  type ProjectFileDescriptor,
} from './engine/projectDataClient';
import { projectCausalBacktestAtCutoff } from './engine/liveProjection';
import {
  runChunkedStreamingBacktest,
  type StreamingBacktestProgress,
} from './engine/streamingBacktest';

interface ErrorBoundaryState {
  errorMessage: string | null;
}

class TerminalErrorBoundary extends Component<
  { children: ReactNode; onReset: () => void },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(err: Error): ErrorBoundaryState {
    return { errorMessage: err.message || 'An unexpected rendering error occurred.' };
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="min-h-screen w-screen bg-[#08070B] text-[#F8F4FF] flex items-center justify-center p-6">
          <div className="max-w-md w-full chrome-glass-strong border border-[#FF2A85]/45 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-[#FF2A85] text-sm font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Workspace Recovery</span>
            </div>
            <p className="text-xs text-[#A79FB8] leading-relaxed">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => {
                this.setState({ errorMessage: null });
                this.props.onReset();
              }}
              className="btn-chrome-primary px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
            >
              Restore Sample Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function buildBacktestRunKey(
  datasetId: number,
  sourceTf: TimeframeId,
  targetTf: TimeframeId,
  ignoreDateRange: boolean,
  pineCode: string,
  overrides: InputOverrides
): string {
  const ovKeys = Object.keys(overrides).sort();
  const ovSig = ovKeys.map((k) => `${k}=${String(overrides[k])}`).join('&');
  return `${datasetId}|${sourceTf}|${targetTf}|${ignoreDateRange ? 1 : 0}|${ovSig}|${pineCode}`;
}

function resolveDefaultActiveTimeframe(
  detectedTf: TimeframeId,
  candleCount: number,
  preferredStrategyTf?: TimeframeId
): TimeframeId {
  if (preferredStrategyTf && canAggregateTo(detectedTf, preferredStrategyTf)) {
    return preferredStrategyTf;
  }
  if (isSecondsTimeframe(detectedTf) && candleCount >= 60) {
    return '1m';
  }
  return detectedTf;
}

function findApproxAggBarIdx(
  candles: ParsedDataset['candles'],
  targetSrcIdx: number,
  targetTf: TimeframeId,
  sourceTf: TimeframeId
): number {
  if (candles.length === 0 || targetSrcIdx <= 0) return 0;
  if (compareTimeframes(targetTf, sourceTf) <= 0) return targetSrcIdx;
  let aggIdx = 0;
  let prevBucket = getTimeframeBucketStart(candles[0].time, targetTf);
  const limit = Math.min(candles.length - 1, targetSrcIdx);
  for (let i = 1; i <= limit; i++) {
    const b = getTimeframeBucketStart(candles[i].time, targetTf);
    if (b !== prevBucket) {
      aggIdx++;
      prevBucket = b;
    }
  }
  return aggIdx;
}

export default function App() {
  const [initialPair] = useState(() => {
    const ds = generateDemoDataset(1200);
    const res = runPineBacktest(ds, USER_TEMPLATE_PINE, { ignoreDateRange: true });
    return { ds, res };
  });

  const [datasetState, setDatasetState] = useState<{ dataset: ParsedDataset; datasetId: number }>(() => ({
    dataset: initialPair.ds,
    datasetId: -1,
  }));
  const dataset = datasetState.dataset;
  const datasetId = datasetState.datasetId;

  const [sourceTimeframe, setSourceTimeframe] = useState<TimeframeId>(() =>
    normalizeTimeframe(initialPair.ds.timeframeLabel)
  );
  const [activeTimeframe, setActiveTimeframe] = useState<TimeframeId>(() =>
    normalizeTimeframe(initialPair.ds.timeframeLabel)
  );

  const preparedData = useMemo(
    () => prepareTimeframeDataset(dataset, sourceTimeframe, activeTimeframe),
    [dataset, sourceTimeframe, activeTimeframe]
  );

  const [backtestState, setBacktestState] = useState<{
    result: BacktestResult;
    key: string;
    pineCode: string;
  }>(() => {
    const tf = normalizeTimeframe(initialPair.ds.timeframeLabel);
    return {
      result: initialPair.res,
      key: buildBacktestRunKey(-1, tf, tf, true, USER_TEMPLATE_PINE, {}),
      pineCode: USER_TEMPLATE_PINE,
    };
  });
  const [pineCode, setPineCode] = useState<string>(USER_TEMPLATE_PINE);
  const [appliedPineCode, setAppliedPineCode] = useState<string>(USER_TEMPLATE_PINE);
  const [overrides, setOverrides] = useState<InputOverrides>({});
  const [ignoreDateRange, setIgnoreDateRange] = useState<boolean>(true);
  const [showBoxesOverride, setShowBoxesOverride] = useState<boolean | null>(null);
  const [panelOpen, setPanelOpen] = useState<boolean>(true);
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('doepu_panel_width'));
      if (Number.isFinite(saved) && saved >= 240 && saved <= 760) return saved;
    } catch {
      // ignore storage errors
    }
    return 390;
  });
  const [dockHeight, setDockHeight] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('doepu_dock_height'));
      if (Number.isFinite(saved) && saved >= 110 && saved <= 620) return saved;
    } catch {
      // ignore storage errors
    }
    return 235;
  });
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('doepu_dock_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [activeResizer, setActiveResizer] = useState<'panel' | 'dock' | null>(null);
  const [panelTab, setPanelTab] = useState<StrategyPanelTab>('pine');
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvWarnings, setCsvWarnings] = useState<string[]>([]);
  const [isParsingCsv, setIsParsingCsv] = useState<boolean>(false);
  const [parseProgress, setParseProgress] = useState<number | null>(null);
  const [isRunningBacktest, setIsRunningBacktest] = useState<boolean>(false);
  const [focusRange, setFocusRange] = useState<{ from: number; to: number; seq: number } | null>(
    null
  );
  const [navTarget, setNavTarget] = useState<{
    index: number;
    seq: number;
    mode?: 'bar' | 'end';
  } | null>(null);

  // Live Market Simulation / Replay State (tracked in source candle coordinates for 1s tick fidelity)
  const [replayEnabled, setReplayEnabled] = useState<boolean>(false);
  const [liveSourceIdx, setLiveSourceIdx] = useState<number | null>(null);
  const [liveStepMode, setLiveStepMode] = useState<LiveStepMode>('bar');
  const [isReplayPlaying, setIsReplayPlaying] = useState<boolean>(false);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeed>(2);
  const [isPickingReplayBar, setIsPickingReplayBar] = useState<boolean>(false);

  const [jumpDate, setJumpDate] = useState<string>(() =>
    initialPair.ds.candles.length > 0 ? formatUtcDateInput(initialPair.ds.candles[0].time) : ''
  );
  const [dailyTime, setDailyTime] = useState<string>('06:30');
  const [isChartFullscreen, setIsChartFullscreen] = useState<boolean>(false);

  // Saved CSV Library & Project data/ Folder State
  const [savedDatasets, setSavedDatasets] = useState<SavedDatasetMeta[]>([]);
  const [saveModalOpen, setSaveModalOpen] = useState<boolean>(false);
  const [isSavingDataset, setIsSavingDataset] = useState<boolean>(false);
  const [saveProgress, setSaveProgress] = useState<number | null>(null);
  const [loadingLibraryId, setLoadingLibraryId] = useState<string | null>(null);
  const [pendingSavePrompt, setPendingSavePrompt] = useState<boolean>(false);
  const [projectDataAvailable, setProjectDataAvailable] = useState<boolean>(false);
  const [projectDataFiles, setProjectDataFiles] = useState<ProjectDataFileMeta[]>([]);
  const [localPcFolders, setLocalPcFolders] = useState<ProjectDataFileMeta[]>([]);
  const [loadingProjectFile, setLoadingProjectFile] = useState<string | null>(null);

  // Multi-GB Streaming Importer & Google Drive Import State
  const [largeModalOpen, setLargeModalOpen] = useState<boolean>(false);
  const [driveModalOpen, setDriveModalOpen] = useState<boolean>(false);
  const [linkedLargeSource, setLinkedLargeSource] = useState<{
    file?: File;
    files?: File[];
    folderName?: string;
    projectFile?: ProjectFileDescriptor;
    probe: CsvFileProbe;
    diskIndex?: CsvDiskSeekIndex | null;
  } | null>(null);
  const [isStreamingLargeCsv, setIsStreamingLargeCsv] = useState<boolean>(false);
  const [largeStreamProgress, setLargeStreamProgress] = useState<LargeStreamProgress | null>(null);
  const [streamingBacktestProgress, setStreamingBacktestProgress] =
    useState<StreamingBacktestProgress | null>(null);
  const [largeStreamError, setLargeStreamError] = useState<string | null>(null);
  const largeFallbackAbortRef = useRef<AbortController | null>(null);
  const pendingLargeMetaRef = useRef<{
    reqId: number;
    strategyTf?: TimeframeId;
    autoReplayUnix?: number;
    fromProject?: boolean;
  } | null>(null);
  const pendingStreamingBtMetaRef = useRef<{
    reqId: number;
    sourceTf: TimeframeId;
    targetTf: TimeframeId;
    pineCode: string;
    overrides: InputOverrides;
    ignoreDateRange: boolean;
    fromProject?: boolean;
  } | null>(null);
  const pendingParseProjectMetaRef = useRef<{
    reqId: number;
    declaredTf?: TimeframeId;
  } | null>(null);

  const quickUploadRef = useRef<HTMLInputElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerCachedDatasetIdRef = useRef<number | null>(null);
  const nextReqIdRef = useRef<number>(1);
  const nextLocalDatasetIdRef = useRef<number>(-2);
  const activeParseReqRef = useRef<number>(0);
  const activeBacktestReqRef = useRef<number>(0);
  const pendingReqKeyRef = useRef<Map<number, { key: string; pineCode: string }>>(new Map());
  const skipNextBacktestEffectForKeyRef = useRef<string | null>(null);
  const lastJumpDayIdxRef = useRef<number | null>(null);

  const isFirstBacktestEffectRef = useRef<boolean>(true);

  const currentBacktestKey = useMemo(
    () =>
      buildBacktestRunKey(
        datasetId,
        sourceTimeframe,
        activeTimeframe,
        ignoreDateRange,
        appliedPineCode,
        overrides
      ),
    [datasetId, sourceTimeframe, activeTimeframe, ignoreDateRange, appliedPineCode, overrides]
  );

  const latestDatasetStateRef = useRef(datasetState);
  latestDatasetStateRef.current = datasetState;
  const latestSourceTfRef = useRef(sourceTimeframe);
  latestSourceTfRef.current = sourceTimeframe;
  const latestActiveTfRef = useRef(activeTimeframe);
  latestActiveTfRef.current = activeTimeframe;
  const latestAppliedPineRef = useRef(appliedPineCode);
  latestAppliedPineRef.current = appliedPineCode;
  const latestOverridesRef = useRef(overrides);
  latestOverridesRef.current = overrides;
  const latestIgnoreDateRangeRef = useRef(ignoreDateRange);
  latestIgnoreDateRangeRef.current = ignoreDateRange;
  const latestRunKeyRef = useRef(currentBacktestKey);
  latestRunKeyRef.current = currentBacktestKey;

  const spawnWorkerRef = useRef<() => Worker | null>(() => null);

  const refreshProjectDataFiles = async () => {
    const res = await listProjectDataFiles();
    setProjectDataAvailable(res.available);
    setProjectDataFiles(res.files);
  };

  // Load saved CSV library catalog from IndexedDB & project data/ files on mount
  useEffect(() => {
    let cancelled = false;
    listProjectDataFiles()
      .then((res) => {
        if (!cancelled) {
          setProjectDataAvailable(res.available);
          setProjectDataFiles(res.files);
        }
      })
      .catch(() => {
        // Non-fatal if API is unavailable in static preview
      });

    if (isCandleLibrarySupported()) {
      listSavedDatasets()
        .then((list) => {
          if (!cancelled) setSavedDatasets(list);
        })
        .catch(() => {
          // Non-fatal if browser blocks IndexedDB in private iframe
        });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  // Reconcile project data/ and OPFS saved library metadata whenever the CSV Data tab is opened
  useEffect(() => {
    if (!panelOpen || panelTab !== 'data') return;
    let cancelled = false;
    void listProjectDataFiles()
      .then((res) => {
        if (!cancelled) {
          setProjectDataAvailable(res.available);
          setProjectDataFiles(res.files);
        }
      })
      .catch(() => undefined);

    if (isCandleLibrarySupported()) {
      void listSavedDatasets()
        .then((list) => {
          if (!cancelled) setSavedDatasets(list);
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
    };
  }, [panelOpen, panelTab]);

  useEffect(() => {
    const createWorker = (): Worker | null => {
      try {
        const w = new Worker(new URL('./engine/backtestWorker.ts', import.meta.url), {
          type: 'module',
        });
        workerCachedDatasetIdRef.current = null;

        w.onmessage = (event: MessageEvent<WorkerResponse>) => {
          const msg = event.data;
          if (msg.type === 'progress') {
            if (msg.id === activeParseReqRef.current) {
              setParseProgress(msg.pct);
            }
            return;
          }
          if (msg.type === 'stream_progress') {
            if (msg.id === activeParseReqRef.current) {
              setLargeStreamProgress(msg.progress);
            }
            return;
          }
          if (msg.type === 'streaming_backtest_progress') {
            if (msg.id === activeParseReqRef.current) {
              setStreamingBacktestProgress(msg.progress);
            }
            return;
          }
          if (msg.type === 'streaming_backtest_done') {
            if (msg.id !== activeParseReqRef.current) return;
            const btMeta =
              pendingStreamingBtMetaRef.current?.reqId === msg.id
                ? pendingStreamingBtMetaRef.current
                : null;
            if (btMeta) pendingStreamingBtMetaRef.current = null;

            setIsStreamingLargeCsv(false);
            setLargeStreamProgress(null);
            setStreamingBacktestProgress(null);
            if (msg.cancelled) {
              setLargeStreamError(null);
              return;
            }
            const loadedDataset = msg.columns
              ? unpackTransferableColumnsToDataset(msg.columns)
              : msg.chartDataset ?? null;
            if (msg.error || !loadedDataset || !msg.result || msg.datasetId === null) {
              setLargeStreamError(msg.error ?? 'Failed to execute chunk-by-chunk backtest.');
              setCsvWarnings(msg.warnings);
              if (msg.result) {
                setBacktestState({
                  result: msg.result,
                  key: latestRunKeyRef.current,
                  pineCode: btMeta?.pineCode ?? latestAppliedPineRef.current,
                });
              }
              return;
            }

            const chartTf = normalizeTimeframe(msg.chartSourceTimeframe);
            const resolvedPine = btMeta?.pineCode ?? latestAppliedPineRef.current;
            const resolvedOverrides = btMeta?.overrides ?? latestOverridesRef.current;
            const resolvedIgnoreDate = btMeta?.ignoreDateRange ?? latestIgnoreDateRangeRef.current;
            const resultKey = buildBacktestRunKey(
              msg.datasetId,
              chartTf,
              chartTf,
              resolvedIgnoreDate,
              resolvedPine,
              resolvedOverrides
            );
            skipNextBacktestEffectForKeyRef.current = resultKey;
            workerCachedDatasetIdRef.current = msg.datasetId;

            setLargeModalOpen(false);
            setLargeStreamError(null);
            setCsvError(null);
            setCsvWarnings(msg.warnings);
            setIsRunningBacktest(false);
            setAppliedPineCode(resolvedPine);
            setSourceTimeframe(chartTf);
            setActiveTimeframe(chartTf);
            setDatasetState({ dataset: loadedDataset, datasetId: msg.datasetId });
            setBacktestState({
              result: msg.result,
              key: resultKey,
              pineCode: resolvedPine,
            });
            setFocusRange(null);
            setNavTarget(null);
            setReplayEnabled(false);
            setLiveSourceIdx(null);
            setLiveStepMode('bar');
            setIsReplayPlaying(false);
            setIsPickingReplayBar(false);
            lastJumpDayIdxRef.current = null;
            setPendingSavePrompt(false);
            if (loadedDataset.candles.length > 0) {
              setJumpDate(formatUtcDateInput(loadedDataset.candles[0].time));
            }
            return;
          }
          if (msg.type === 'parse_done') {
            if (msg.id !== activeParseReqRef.current) return;
            const projMeta =
              pendingParseProjectMetaRef.current?.reqId === msg.id
                ? pendingParseProjectMetaRef.current
                : null;
            if (projMeta) pendingParseProjectMetaRef.current = null;

            setIsParsingCsv(false);
            setParseProgress(null);
            setLoadingProjectFile(null);
            const parsed = msg.result;
            if (parsed.error || !parsed.dataset || msg.datasetId === null) {
              setCsvError(parsed.error ?? 'Failed to parse CSV file.');
              setCsvWarnings(parsed.warnings);
              return;
            }
            workerCachedDatasetIdRef.current = msg.datasetId;
            const detectedTf = projMeta?.declaredTf ?? normalizeTimeframe(parsed.dataset.timeframeLabel);
            const resolvedTf = resolveDefaultActiveTimeframe(
              detectedTf,
              parsed.dataset.candles.length
            );
            const tpb = getTicksPerBarEstimate(detectedTf, resolvedTf);
            const nextWarnings =
              resolvedTf !== detectedTf
                ? [
                    ...parsed.warnings,
                    `Defaulted strategy & chart to ${resolvedTf} driven by ${detectedTf} live ticks${
                      tpb ? ` (${tpb.toLocaleString()}× ${detectedTf}/bar)` : ''
                    }.`,
                  ]
                : parsed.warnings;
            setCsvError(null);
            setCsvWarnings(nextWarnings);
            setSourceTimeframe(detectedTf);
            setActiveTimeframe(resolvedTf);
            setDatasetState({ dataset: parsed.dataset, datasetId: msg.datasetId });
            setFocusRange(null);
            setNavTarget(null);
            setReplayEnabled(false);
            setLiveSourceIdx(null);
            setLiveStepMode(resolvedTf !== detectedTf ? 'tick' : 'bar');
            setIsReplayPlaying(false);
            setIsPickingReplayBar(false);
            lastJumpDayIdxRef.current = null;
            setPendingSavePrompt(!projMeta);
            if (parsed.dataset.candles.length > 0) {
              setJumpDate(formatUtcDateInput(parsed.dataset.candles[0].time));
            }
            return;
          }
          if (msg.type === 'stream_done') {
            if (msg.id !== activeParseReqRef.current) return;
            const streamMeta =
              pendingLargeMetaRef.current?.reqId === msg.id ? pendingLargeMetaRef.current : null;
            if (streamMeta) pendingLargeMetaRef.current = null;

            setIsStreamingLargeCsv(false);
            setLargeStreamProgress(null);
            if (msg.cancelled) {
              setLargeStreamError(null);
              return;
            }
            const loadedDataset = msg.columns
              ? unpackTransferableColumnsToDataset(msg.columns)
              : msg.dataset ?? null;
            if (msg.error || !loadedDataset || msg.datasetId === null) {
              setLargeStreamError(msg.error ?? 'Failed to stream large CSV file.');
              setCsvWarnings(msg.warnings);
              return;
            }
            workerCachedDatasetIdRef.current = msg.datasetId;
            const detectedTf = normalizeTimeframe(loadedDataset.timeframeLabel);
            const resolvedTf = resolveDefaultActiveTimeframe(
              detectedTf,
              loadedDataset.candles.length,
              streamMeta?.strategyTf
            );
            const tpb = getTicksPerBarEstimate(detectedTf, resolvedTf);
            const nextWarnings =
              resolvedTf !== detectedTf
                ? [
                    ...msg.warnings,
                    `Loaded ${loadedDataset.candles.length.toLocaleString()} × ${detectedTf} live ticks → ${resolvedTf} strategy & chart${
                      tpb ? ` (${tpb.toLocaleString()} ticks/bar)` : ''
                    }.`,
                  ]
                : msg.diskIndex
                ? [
                    ...msg.warnings,
                    'Exact 1s disk intrabar SL/TP precision enabled across all years.',
                  ]
                : msg.warnings;

            if (msg.diskIndex) {
              setLinkedLargeSource((prev) =>
                prev ? { ...prev, diskIndex: msg.diskIndex } : prev
              );
            }

            setLargeModalOpen(false);
            setLargeStreamError(null);
            setCsvError(null);
            setCsvWarnings(nextWarnings);
            setSourceTimeframe(detectedTf);
            setActiveTimeframe(resolvedTf);
            setDatasetState({ dataset: loadedDataset, datasetId: msg.datasetId });
            setFocusRange(null);
            setIsPickingReplayBar(false);
            lastJumpDayIdxRef.current = null;
            setPendingSavePrompt(!streamMeta?.fromProject);

            if (streamMeta?.autoReplayUnix !== undefined && loadedDataset.candles.length > 0) {
              const targetSrcIdx = findNearestCandleIndexByTime(
                loadedDataset.candles,
                streamMeta.autoReplayUnix
              );
              const approxAggIdx = findApproxAggBarIdx(
                loadedDataset.candles,
                targetSrcIdx,
                resolvedTf,
                detectedTf
              );
              setReplayEnabled(true);
              setLiveStepMode(resolvedTf !== detectedTf ? 'tick' : 'bar');
              setLiveSourceIdx(targetSrcIdx);
              setIsReplayPlaying(true);
              setJumpDate(formatUtcDateInput(loadedDataset.candles[targetSrcIdx].time));
              setNavTarget((prev) => ({
                index: approxAggIdx,
                seq: (prev?.seq ?? 0) + 1,
                mode: 'bar',
              }));
            } else {
              setNavTarget(null);
              setReplayEnabled(false);
              setLiveSourceIdx(null);
              setLiveStepMode(resolvedTf !== detectedTf ? 'tick' : 'bar');
              setIsReplayPlaying(false);
              if (loadedDataset.candles.length > 0) {
                setJumpDate(formatUtcDateInput(loadedDataset.candles[0].time));
              }
            }
            return;
          }
          if (msg.type === 'need_dataset') {
            const cur = latestDatasetStateRef.current;
            if (msg.id === activeBacktestReqRef.current) {
              workerCachedDatasetIdRef.current = cur.datasetId;
              w.postMessage({
                id: msg.id,
                type: 'run_backtest',
                datasetId: cur.datasetId,
                dataset: cur.dataset,
                sourceTf: latestSourceTfRef.current,
                targetTf: latestActiveTfRef.current,
                pineCode: latestAppliedPineRef.current,
                options: {
                  overrides: latestOverridesRef.current,
                  ignoreDateRange: latestIgnoreDateRangeRef.current,
                },
              } satisfies WorkerRequest);
            }
            return;
          }
          if (msg.type === 'backtest_done') {
            const meta = pendingReqKeyRef.current.get(msg.id);
            pendingReqKeyRef.current.delete(msg.id);
            if (msg.id !== activeBacktestReqRef.current) return;
            setIsRunningBacktest(false);
            setBacktestState({
              result: msg.result,
              key: meta?.key ?? latestRunKeyRef.current,
              pineCode: meta?.pineCode ?? latestAppliedPineRef.current,
            });
            return;
          }
          if (msg.type === 'error') {
            const errMsg = msg.message || 'Background execution failed.';
            if (msg.id === activeParseReqRef.current) {
              setIsParsingCsv(false);
              setParseProgress(null);
              setLoadingProjectFile(null);
              setIsStreamingLargeCsv(false);
              setLargeStreamProgress(null);
              setStreamingBacktestProgress(null);
              setLargeStreamError(errMsg);
              setCsvError(errMsg);
            }
            const meta = pendingReqKeyRef.current.get(msg.id);
            pendingReqKeyRef.current.delete(msg.id);
            if (msg.id === activeBacktestReqRef.current) {
              setIsRunningBacktest(false);
              setCsvError(errMsg);
              setBacktestState({
                result: emptyErrorResult(latestDatasetStateRef.current.dataset, [
                  { line: 1, message: errMsg, severity: 'error' },
                ]),
                key: meta?.key ?? latestRunKeyRef.current,
                pineCode: meta?.pineCode ?? latestAppliedPineRef.current,
              });
            }
          }
        };

        w.onerror = (err) => {
          const errMsg =
            err.message || 'Background worker stopped unexpectedly on this dataset.';
          const hadPendingBacktest = activeBacktestReqRef.current > 0;
          pendingReqKeyRef.current.clear();
          setIsParsingCsv(false);
          setParseProgress(null);
          setLoadingProjectFile(null);
          setIsStreamingLargeCsv(false);
          setLargeStreamProgress(null);
          setStreamingBacktestProgress(null);
          setIsRunningBacktest(false);
          setCsvError(errMsg);
          if (hadPendingBacktest) {
            setBacktestState({
              result: emptyErrorResult(latestDatasetStateRef.current.dataset, [
                { line: 1, message: errMsg, severity: 'error' },
              ]),
              key: latestRunKeyRef.current,
              pineCode: latestAppliedPineRef.current,
            });
          }
          w.terminate();
          workerRef.current = null;
          workerCachedDatasetIdRef.current = null;
          const respawned = createWorker();
          workerRef.current = respawned;
        };

        return w;
      } catch {
        return null;
      }
    };

    spawnWorkerRef.current = createWorker;
    const initialWorker = createWorker();
    workerRef.current = initialWorker;

    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
      workerCachedDatasetIdRef.current = null;
    };
  }, []);

  // Re-run full-range causal backtest off-thread whenever dataset, timeframe, script, or overrides change
  useEffect(() => {
    if (isFirstBacktestEffectRef.current) {
      isFirstBacktestEffectRef.current = false;
      return;
    }

    if (skipNextBacktestEffectForKeyRef.current === currentBacktestKey) {
      skipNextBacktestEffectForKeyRef.current = null;
      setIsRunningBacktest(false);
      return;
    }
    skipNextBacktestEffectForKeyRef.current = null;

    const reqId = nextReqIdRef.current++;
    activeBacktestReqRef.current = reqId;
    pendingReqKeyRef.current.clear();
    pendingReqKeyRef.current.set(reqId, {
      key: currentBacktestKey,
      pineCode: appliedPineCode,
    });
    const worker = workerRef.current ?? spawnWorkerRef.current();
    if (worker && !workerRef.current) {
      workerRef.current = worker;
    }

    if (worker) {
      setIsRunningBacktest(true);
      const isCached = workerCachedDatasetIdRef.current === datasetId;
      if (!isCached) {
        workerCachedDatasetIdRef.current = datasetId;
      }
      worker.postMessage({
        id: reqId,
        type: 'run_backtest',
        datasetId,
        dataset: isCached ? undefined : dataset,
        sourceTf: sourceTimeframe,
        targetTf: activeTimeframe,
        pineCode: appliedPineCode,
        options: { overrides, ignoreDateRange },
      } satisfies WorkerRequest);
    } else {
      try {
        const res = runPineBacktest(preparedData.dataset, appliedPineCode, {
          overrides,
          ignoreDateRange,
          baseCandles: preparedData.isAggregated ? preparedData.sourceCandles : undefined,
          aggStartSourceIdx: preparedData.isAggregated ? preparedData.aggStartSourceIdx : undefined,
          aggEndSourceIdx: preparedData.isAggregated ? preparedData.aggEndSourceIdx : undefined,
        });
        pendingReqKeyRef.current.delete(reqId);
        setBacktestState({ result: res, key: currentBacktestKey, pineCode: appliedPineCode });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        pendingReqKeyRef.current.delete(reqId);
        setCsvError(errMsg);
        setBacktestState({
          result: emptyErrorResult(preparedData.dataset, [
            { line: 1, message: errMsg, severity: 'error' },
          ]),
          key: currentBacktestKey,
          pineCode: appliedPineCode,
        });
      }
    }
  }, [
    dataset,
    datasetId,
    sourceTimeframe,
    activeTimeframe,
    preparedData,
    appliedPineCode,
    overrides,
    ignoreDateRange,
    currentBacktestKey,
  ]);

  // Replay playback timer (supports tick-by-tick 1s forming candles AND completed-bar stepping)
  useEffect(() => {
    const sourceTotal = dataset.candles.length;
    const aggTotal = preparedData.dataset.candles.length;
    if (!replayEnabled || !isReplayPlaying || sourceTotal === 0 || aggTotal === 0) return;

    const intervalMs = replaySpeed > 20 ? 50 : Math.max(50, Math.round(1000 / replaySpeed));
    const stepsPerTick =
      replaySpeed > 20 ? Math.max(1, Math.round((replaySpeed * intervalMs) / 1000)) : 1;

    const timer = window.setInterval(() => {
      setLiveSourceIdx((prev) => {
        const cur = prev ?? 0;
        let next: number;
        if (liveStepMode === 'tick' && preparedData.isAggregated) {
          next = Math.min(sourceTotal - 1, cur + stepsPerTick);
        } else {
          const curAgg = preparedData.sourceToAggIdx[Math.min(sourceTotal - 1, cur)] ?? 0;
          const nextAgg = Math.min(aggTotal - 1, curAgg + stepsPerTick);
          next = preparedData.aggEndSourceIdx[nextAgg] ?? sourceTotal - 1;
        }
        if (next >= sourceTotal - 1) {
          setIsReplayPlaying(false);
          return Math.max(0, sourceTotal - 1);
        }
        return next;
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [
    replayEnabled,
    isReplayPlaying,
    replaySpeed,
    liveStepMode,
    dataset.candles.length,
    preparedData,
  ]);

  // Sync jumpDate only when live simulation crosses into a new UTC day
  useEffect(() => {
    if (!replayEnabled || liveSourceIdx === null) {
      lastJumpDayIdxRef.current = null;
      return;
    }
    const c = dataset.candles[Math.min(dataset.candles.length - 1, liveSourceIdx)];
    if (!c) return;
    const dayIdx = Math.floor(c.time / 86400);
    if (dayIdx === lastJumpDayIdxRef.current) return;
    lastJumpDayIdxRef.current = dayIdx;
    const nextDate = formatUtcDateInput(c.time);
    setJumpDate((prev) => (prev === nextDate ? prev : nextDate));
  }, [replayEnabled, liveSourceIdx, dataset.candles]);

  // Derive O(1) live state (no per-tick array copying; chart reads slices directly)
  const liveCursor = useMemo(() => {
    const srcLen = dataset.candles.length;
    const aggLen = preparedData.dataset.candles.length;
    if (!replayEnabled || liveSourceIdx === null || srcLen === 0 || aggLen === 0) {
      return null;
    }
    const clampedIdx = Math.max(0, Math.min(srcLen - 1, liveSourceIdx));
    const aggIdx = preparedData.sourceToAggIdx[clampedIdx] ?? 0;
    const aggEnd = preparedData.aggEndSourceIdx[aggIdx] ?? clampedIdx;
    const isForming = preparedData.isAggregated && clampedIdx < aggEnd;
    const formingCandle = isForming
      ? getFormingCandleAtSourceIdx(preparedData, clampedIdx)
      : null;
    const fullAggBar = preparedData.dataset.candles[aggIdx];
    const srcCandle = dataset.candles[clampedIdx];
    const liveBarTime = fullAggBar?.time ?? srcCandle.time;
    const liveClose = formingCandle?.close ?? (isForming ? srcCandle.close : fullAggBar.close);

    return {
      clampedIdx,
      aggIdx,
      limitCount: aggIdx + 1,
      tickTime: srcCandle.time,
      isForming,
      formingCandle,
      liveBarTime,
      liveClose,
      tickInfo: {
        currentSourceIdx: clampedIdx,
        totalSourceBars: srcLen,
        tickTime: srcCandle.time,
        isForming,
      },
    };
  }, [replayEnabled, liveSourceIdx, dataset.candles, preparedData]);

  const isBacktestStale = backtestState.key !== currentBacktestKey;
  const activeBacktestResult = useMemo(() => {
    if (!isBacktestStale) return backtestState.result;
    const empty = emptyErrorResult(preparedData.dataset, []);
    if (backtestState.pineCode === appliedPineCode) {
      empty.inputs = backtestState.result.inputs;
    }
    return empty;
  }, [isBacktestStale, backtestState, preparedData.dataset, appliedPineCode]);

  // Strict zero-lookahead BacktestResult in O(log N) + O(delta) session analytics per tick
  const displayedBacktestResult = useMemo(() => {
    if (isBacktestStale || !liveCursor) {
      return activeBacktestResult;
    }

    const plotCutoffTime = liveCursor.isForming
      ? Math.max(0, liveCursor.liveBarTime - 1)
      : liveCursor.tickTime;

    return projectCausalBacktestAtCutoff(
      activeBacktestResult,
      preparedData.dataset.candles,
      liveCursor.tickTime,
      liveCursor.liveClose,
      {
        visibleBarCount: liveCursor.limitCount,
        plotCutoffTime,
        liveBarTime: liveCursor.liveBarTime,
      }
    );
  }, [isBacktestStale, liveCursor, activeBacktestResult, preparedData.dataset.candles]);

  const nextTradeEventTime = useMemo(() => {
    if (!replayEnabled || !liveCursor || isBacktestStale) return null;
    const trades = activeBacktestResult.trades;
    const n = trades.length;
    if (n === 0) return null;
    const nowT = liveCursor.tickTime;

    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const sigT = trades[mid].signalTime ?? trades[mid].entryTime;
      if (sigT <= nowT) lo = mid + 1;
      else hi = mid;
    }

    let bestTime: number | null =
      lo < n ? (trades[lo].signalTime ?? trades[lo].entryTime) : null;

    for (let i = lo - 1; i >= 0 && i >= lo - 8; i--) {
      const tr = trades[i];
      if (tr.exitReason === 'Open') continue;
      const exT = tr.exactExitTime ?? tr.exitTime;
      if (exT > nowT && (bestTime === null || exT < bestTime)) {
        bestTime = exT;
      }
    }
    return bestTime;
  }, [replayEnabled, liveCursor, isBacktestStale, activeBacktestResult.trades]);

  const effectiveShowBoxes =
    showBoxesOverride !== null ? showBoxesOverride : displayedBacktestResult.showTpSlBoxes;

  const applyNewDataset = (
    nextDataset: ParsedDataset,
    nextId: number,
    declaredTf?: TimeframeId,
    markUnsaved = false,
    preferredStrategyTf?: TimeframeId,
    autoReplayUnix?: number
  ) => {
    const tf = declaredTf ?? normalizeTimeframe(nextDataset.timeframeLabel);
    const resolvedTf = resolveDefaultActiveTimeframe(
      tf,
      nextDataset.candles.length,
      preferredStrategyTf
    );
    setSourceTimeframe(tf);
    setActiveTimeframe(resolvedTf);
    setDatasetState({ dataset: nextDataset, datasetId: nextId });
    setFocusRange(null);
    setIsPickingReplayBar(false);
    lastJumpDayIdxRef.current = null;
    setPendingSavePrompt(markUnsaved);

    if (autoReplayUnix !== undefined && nextDataset.candles.length > 0) {
      const targetSrcIdx = findNearestCandleIndexByTime(nextDataset.candles, autoReplayUnix);
      const approxAggIdx = findApproxAggBarIdx(nextDataset.candles, targetSrcIdx, resolvedTf, tf);
      setReplayEnabled(true);
      setLiveStepMode(resolvedTf !== tf ? 'tick' : 'bar');
      setLiveSourceIdx(targetSrcIdx);
      setIsReplayPlaying(true);
      setJumpDate(formatUtcDateInput(nextDataset.candles[targetSrcIdx].time));
      setNavTarget((prev) => ({
        index: approxAggIdx,
        seq: (prev?.seq ?? 0) + 1,
        mode: 'bar',
      }));
      return;
    }

    setNavTarget(null);
    setReplayEnabled(false);
    setLiveSourceIdx(null);
    setLiveStepMode(resolvedTf !== tf ? 'tick' : 'bar');
    setIsReplayPlaying(false);
    if (nextDataset.candles.length > 0) {
      setJumpDate(formatUtcDateInput(nextDataset.candles[0].time));
    }
  };

  const handleUploadCsvFile = async (file: File) => {
    setCsvError(null);
    setCsvWarnings([]);

    if (file.size >= LARGE_CSV_THRESHOLD_BYTES) {
      setIsParsingCsv(true);
      setParseProgress(null);
      try {
        const probe = await probeLargeCsvFile(file);
        setIsParsingCsv(false);
        setLinkedLargeSource({ file, probe, diskIndex: null });
        setLargeStreamError(null);
        setLargeStreamProgress(null);
        setLargeModalOpen(true);
      } catch (err) {
        setIsParsingCsv(false);
        setCsvError(
          err instanceof Error ? err.message : 'Failed to inspect multi-GB CSV file.'
        );
      }
      return;
    }

    setLinkedLargeSource(null);
    const reqId = nextReqIdRef.current++;
    activeParseReqRef.current = reqId;
    setIsParsingCsv(true);
    setParseProgress(0);

    const worker = workerRef.current ?? spawnWorkerRef.current();
    if (worker) {
      workerRef.current = worker;
      worker.postMessage({
        id: reqId,
        type: 'parse_file',
        file,
      } satisfies WorkerRequest);
      return;
    }

    try {
      const parsed = await parseCandleFile(file, (pct) => setParseProgress(pct));
      setIsParsingCsv(false);
      setParseProgress(null);
      if (parsed.error || !parsed.dataset) {
        setCsvError(parsed.error ?? 'Failed to parse CSV file.');
        setCsvWarnings(parsed.warnings);
        return;
      }
      setCsvWarnings(parsed.warnings);
      applyNewDataset(parsed.dataset, nextLocalDatasetIdRef.current--, undefined, true);
    } catch (err) {
      setIsParsingCsv(false);
      setParseProgress(null);
      setCsvError(err instanceof Error ? err.message : 'Failed to read CSV file.');
    }
  };

  const handleStartLargeStreamImport = async (
    options: Omit<LargeStreamOptions, 'signal' | 'probe'> & {
      strategyTimeframe?: TimeframeId;
    },
    autoReplayUnix?: number
  ) => {
    if (!linkedLargeSource) return;
    const { file, files, folderName, projectFile, probe } = linkedLargeSource;
    const { strategyTimeframe, ...streamOptions } = options;
    const confirmedProbe: CsvFileProbe =
      probe.detectedTimeframe === streamOptions.sourceTimeframe
        ? probe
        : { ...probe, detectedTimeframe: streamOptions.sourceTimeframe };
    if (probe.detectedTimeframe !== streamOptions.sourceTimeframe) {
      setLinkedLargeSource((prev) =>
        prev ? { ...prev, probe: confirmedProbe } : prev
      );
    }
    if (files && folderName) {
      setLocalPcFolders((prev) =>
        prev.map((item) =>
          item.name === folderName ? { ...item, timeframe: streamOptions.sourceTimeframe } : item
        )
      );
    } else if (projectFile && !projectFile.driveSessionId) {
      void saveProjectEntryTimeframe(projectFile.name, streamOptions.sourceTimeframe).then(() => {
        setProjectDataFiles((prev) =>
          prev.map((item) =>
            item.name === projectFile.name
              ? { ...item, timeframe: streamOptions.sourceTimeframe }
              : item
          )
        );
      });
    }
    const totalBytes = file?.size ?? projectFile?.size ?? confirmedProbe.fileSize;
    const fileName = folderName ?? file?.name ?? projectFile?.name ?? confirmedProbe.fileName;

    const reqId = nextReqIdRef.current++;
    activeParseReqRef.current = reqId;
    pendingLargeMetaRef.current = {
      reqId,
      strategyTf: strategyTimeframe,
      autoReplayUnix,
      fromProject: Boolean(projectFile || files),
    };
    setIsStreamingLargeCsv(true);
    setLargeStreamError(null);
    setLargeStreamProgress({
      pct: 0,
      bytesRead: 0,
      totalBytes,
      rowsParsed: 0,
      outputBars: 0,
      speedBytesPerSec: 0,
    });

    const worker = workerRef.current ?? spawnWorkerRef.current();
    if (worker) {
      workerRef.current = worker;
      worker.postMessage({
        id: reqId,
        type: 'stream_large_file',
        file,
        files,
        folderName,
        projectFile,
        options: {
          ...streamOptions,
          probe: confirmedProbe,
        },
      } satisfies WorkerRequest);
      return;
    }

    // Main-thread fallback
    const abortCtrl = new AbortController();
    largeFallbackAbortRef.current = abortCtrl;
    try {
      const source =
        files && files.length > 0
          ? createMultiFileByteSource(folderName ?? files[0].name, files)
          : file
          ? file
          : projectFile
          ? createProjectDataByteSource(
              projectFile.name,
              projectFile.size,
              projectFile.origin,
              projectFile.driveSessionId
            )
          : null;
      if (!source) {
        throw new Error('No file source available to stream.');
      }
      const res = await streamLargeCsvFile(
        source,
        {
          ...streamOptions,
          probe: confirmedProbe,
          signal: abortCtrl.signal,
        },
        (p) => setLargeStreamProgress(p),
        fileName
      );
      setIsStreamingLargeCsv(false);
      setLargeStreamProgress(null);
      if (res.cancelled) {
        pendingLargeMetaRef.current = null;
        return;
      }
      if (res.error || !res.dataset) {
        pendingLargeMetaRef.current = null;
        setLargeStreamError(res.error ?? 'Failed to stream large CSV file.');
        setCsvWarnings(res.warnings);
        return;
      }
      pendingLargeMetaRef.current = null;
      if (res.diskIndex) {
        setLinkedLargeSource((prev) => (prev ? { ...prev, diskIndex: res.diskIndex } : prev));
      }
      setLargeModalOpen(false);
      setCsvWarnings(res.warnings);
      applyNewDataset(
        res.dataset,
        nextLocalDatasetIdRef.current--,
        undefined,
        !projectFile,
        strategyTimeframe,
        autoReplayUnix
      );
    } catch (err) {
      pendingLargeMetaRef.current = null;
      setIsStreamingLargeCsv(false);
      setLargeStreamProgress(null);
      setLargeStreamError(err instanceof Error ? err.message : 'Large file stream failed.');
    } finally {
      largeFallbackAbortRef.current = null;
    }
  };

  const handleStartFullStreamingBacktest = async (
    confirmedSourceTf: TimeframeId,
    targetTf: TimeframeId
  ) => {
    if (!linkedLargeSource) return;
    const { file, files, folderName, projectFile, probe } = linkedLargeSource;
    const confirmedProbe: CsvFileProbe =
      probe.detectedTimeframe === confirmedSourceTf
        ? probe
        : { ...probe, detectedTimeframe: confirmedSourceTf };
    if (probe.detectedTimeframe !== confirmedSourceTf) {
      setLinkedLargeSource((prev) =>
        prev ? { ...prev, probe: confirmedProbe } : prev
      );
    }
    if (files && folderName) {
      setLocalPcFolders((prev) =>
        prev.map((item) =>
          item.name === folderName ? { ...item, timeframe: confirmedSourceTf } : item
        )
      );
    } else if (projectFile && !projectFile.driveSessionId) {
      void saveProjectEntryTimeframe(projectFile.name, confirmedSourceTf).then(() => {
        setProjectDataFiles((prev) =>
          prev.map((item) =>
            item.name === projectFile.name
              ? { ...item, timeframe: confirmedSourceTf }
              : item
          )
        );
      });
    }

    const effectiveTargetTf: TimeframeId =
      compareTimeframes(targetTf, confirmedSourceTf) >= 0 ? targetTf : confirmedSourceTf;
    const scriptToRun = pineCode;
    const totalBytes = file?.size ?? projectFile?.size ?? confirmedProbe.fileSize;
    const fileName = folderName ?? file?.name ?? projectFile?.name ?? confirmedProbe.fileName;

    const reqId = nextReqIdRef.current++;
    activeParseReqRef.current = reqId;
    pendingStreamingBtMetaRef.current = {
      reqId,
      sourceTf: confirmedSourceTf,
      targetTf: effectiveTargetTf,
      pineCode: scriptToRun,
      overrides,
      ignoreDateRange,
      fromProject: Boolean(projectFile || files),
    };

    setIsStreamingLargeCsv(true);
    setLargeStreamError(null);
    setLargeStreamProgress(null);
    setStreamingBacktestProgress({
      chunkIndex: 0,
      pct: 0,
      bytesRead: 0,
      totalBytes,
      rowsParsed: 0,
      barsProcessed: 0,
      tradesCount: 0,
      closedTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      longTrades: 0,
      shortTrades: 0,
      longWinningTrades: 0,
      longLosingTrades: 0,
      shortWinningTrades: 0,
      shortLosingTrades: 0,
      longWinRate: 0,
      shortWinRate: 0,
      maxConsecutiveWins: 0,
      maxConsecutiveLosses: 0,
      netProfit: 0,
      winRate: 0,
      maxDrawdownPercent: 0,
      speedBytesPerSec: 0,
      liveMode: true,
      intrabarResolution: compareTimeframes(effectiveTargetTf, confirmedSourceTf) > 0,
    });

    const worker = workerRef.current ?? spawnWorkerRef.current();
    if (worker) {
      workerRef.current = worker;
      worker.postMessage({
        id: reqId,
        type: 'run_streaming_backtest',
        file,
        files,
        folderName,
        projectFile,
        config: {
          probe: confirmedProbe,
          sourceTimeframe: confirmedSourceTf,
          targetTimeframe: effectiveTargetTf,
          pineCode: scriptToRun,
          overrides,
          ignoreDateRange,
        },
      } satisfies WorkerRequest);
      return;
    }

    // Main-thread fallback
    const abortCtrl = new AbortController();
    largeFallbackAbortRef.current = abortCtrl;
    try {
      const source =
        files && files.length > 0
          ? createMultiFileByteSource(folderName ?? files[0].name, files)
          : file
          ? file
          : projectFile
          ? createProjectDataByteSource(
              projectFile.name,
              projectFile.size,
              projectFile.origin,
              projectFile.driveSessionId
            )
          : null;
      if (!source) {
        throw new Error('No file source available to backtest.');
      }
      const res = await runChunkedStreamingBacktest(
        source,
        {
          probe: confirmedProbe,
          sourceTimeframe: confirmedSourceTf,
          targetTimeframe: effectiveTargetTf,
          pineCode: scriptToRun,
          overrides,
          ignoreDateRange,
          signal: abortCtrl.signal,
        },
        (p) => setStreamingBacktestProgress(p),
        fileName
      );
      pendingStreamingBtMetaRef.current = null;
      setIsStreamingLargeCsv(false);
      setStreamingBacktestProgress(null);
      if (res.cancelled) return;
      if (res.error || !res.chartDataset || !res.result) {
        setLargeStreamError(res.error ?? 'Failed to execute chunk-by-chunk backtest.');
        setCsvWarnings(res.warnings);
        return;
      }

      const nextId = nextLocalDatasetIdRef.current--;
      const chartTf = res.chartSourceTimeframe;
      const resultKey = buildBacktestRunKey(
        nextId,
        chartTf,
        chartTf,
        ignoreDateRange,
        scriptToRun,
        overrides
      );
      skipNextBacktestEffectForKeyRef.current = resultKey;
      setLargeModalOpen(false);
      setCsvError(null);
      setCsvWarnings(res.warnings);
      setAppliedPineCode(scriptToRun);
      setSourceTimeframe(chartTf);
      setActiveTimeframe(chartTf);
      setDatasetState({ dataset: res.chartDataset, datasetId: nextId });
      setBacktestState({ result: res.result, key: resultKey, pineCode: scriptToRun });
      setFocusRange(null);
      setNavTarget(null);
      setReplayEnabled(false);
      setLiveSourceIdx(null);
      setLiveStepMode('bar');
      setIsReplayPlaying(false);
      setIsPickingReplayBar(false);
      lastJumpDayIdxRef.current = null;
      setPendingSavePrompt(false);
      if (res.chartDataset.candles.length > 0) {
        setJumpDate(formatUtcDateInput(res.chartDataset.candles[0].time));
      }
    } catch (err) {
      pendingStreamingBtMetaRef.current = null;
      setIsStreamingLargeCsv(false);
      setStreamingBacktestProgress(null);
      setLargeStreamError(
        err instanceof Error ? err.message : 'Chunk-by-chunk backtest failed.'
      );
    } finally {
      largeFallbackAbortRef.current = null;
    }
  };

  const handleCancelLargeStream = () => {
    if (workerRef.current) {
      workerRef.current.postMessage({
        id: activeParseReqRef.current,
        type: 'cancel_stream',
      } satisfies WorkerRequest);
    }
    if (largeFallbackAbortRef.current) {
      largeFallbackAbortRef.current.abort();
      largeFallbackAbortRef.current = null;
    }
    pendingLargeMetaRef.current = null;
    pendingStreamingBtMetaRef.current = null;
    setIsStreamingLargeCsv(false);
    setLargeStreamProgress(null);
    setStreamingBacktestProgress(null);
  };

  const handleUploadCsvText = (text: string, fileName: string) => {
    setLinkedLargeSource(null);
    const reqId = nextReqIdRef.current++;
    activeParseReqRef.current = reqId;
    setCsvError(null);
    setCsvWarnings([]);

    const worker = workerRef.current ?? spawnWorkerRef.current();
    if (worker) {
      workerRef.current = worker;
      setIsParsingCsv(true);
      setParseProgress(null);
      worker.postMessage({
        id: reqId,
        type: 'parse_text',
        text,
        fileName,
      } satisfies WorkerRequest);
      return;
    }

    const parsed = parseCandleCsv(text, fileName);
    if (parsed.error || !parsed.dataset) {
      setCsvError(parsed.error ?? 'Failed to parse CSV file.');
      setCsvWarnings(parsed.warnings);
      return;
    }
    setCsvWarnings(parsed.warnings);
    applyNewDataset(parsed.dataset, nextLocalDatasetIdRef.current--, undefined, true);
  };

  const handleLoadDemoData = () => {
    const demo = generateDemoDataset(1200);
    setLinkedLargeSource(null);
    setCsvError(null);
    setCsvWarnings([]);
    setIsParsingCsv(false);
    setParseProgress(null);
    applyNewDataset(demo, nextLocalDatasetIdRef.current--, '5m', false);
  };

  const handleResetWorkspace = () => {
    const demo = generateDemoDataset(1200);
    setLinkedLargeSource(null);
    setCsvError(null);
    setCsvWarnings([]);
    setOverrides({});
    setIgnoreDateRange(true);
    setShowBoxesOverride(null);
    setPineCode(USER_TEMPLATE_PINE);
    setAppliedPineCode(USER_TEMPLATE_PINE);
    setIsChartFullscreen(false);
    applyNewDataset(demo, nextLocalDatasetIdRef.current--, '5m', false);
  };

  const handleConfirmSaveDataset = async (
    customName: string,
    confirmedTf: TimeframeId,
    destination: SaveDestination
  ) => {
    setIsSavingDataset(true);
    setSaveProgress(null);
    setCsvError(null);
    try {
      if (destination === 'project') {
        const saved = await saveDatasetToProjectDataFolder(
          dataset,
          confirmedTf,
          customName,
          (pct) => setSaveProgress(pct)
        );
        await refreshProjectDataFiles();
        const updatedDataset: ParsedDataset = {
          ...dataset,
          name: saved.name,
          timeframeLabel: confirmedTf,
        };
        setSourceTimeframe(confirmedTf);
        if (!canAggregateTo(confirmedTf, activeTimeframe)) {
          setActiveTimeframe(confirmedTf);
        }
        setDatasetState((prev) => ({
          ...prev,
          dataset: updatedDataset,
        }));
        setPendingSavePrompt(false);
        setSaveModalOpen(false);
        setCsvWarnings([
          `Saved "${saved.name}" (${confirmedTf}) inside project folder data/${saved.name} so anyone with the project can load it.`,
        ]);
        return;
      }

      if (!isCandleLibrarySupported()) {
        setCsvError('Browser local library storage (IndexedDB) is unavailable in this session.');
        setSaveModalOpen(false);
        return;
      }
      const updatedDataset: ParsedDataset = {
        ...dataset,
        name: customName,
        timeframeLabel: confirmedTf,
      };
      const meta = await saveDatasetToLibrary(updatedDataset, confirmedTf, customName);
      const list = await listSavedDatasets();
      setSavedDatasets(list);
      setSourceTimeframe(confirmedTf);
      if (!canAggregateTo(confirmedTf, activeTimeframe)) {
        setActiveTimeframe(confirmedTf);
      }
      setDatasetState((prev) => ({
        ...prev,
        dataset: updatedDataset,
      }));
      setPendingSavePrompt(false);
      setSaveModalOpen(false);
      setCsvWarnings([`Saved "${meta.name}" (${meta.timeframe}) to your Saved CSV Library.`]);
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'Failed to save dataset.');
    } finally {
      setIsSavingDataset(false);
      setSaveProgress(null);
    }
  };

  const handleLoadProjectFile = async (pf: ProjectDataFileMeta) => {
    setCsvError(null);
    setCsvWarnings([]);

    if (pf.localFiles && pf.localFiles.length > 0) {
      setLoadingProjectFile(pf.name);
      setIsParsingCsv(true);
      setParseProgress(null);
      try {
        const byteSource = createMultiFileByteSource(pf.name, pf.localFiles);
        const probe = await probeLargeCsvFile(byteSource, pf.name);
        if (pf.timeframe) {
          probe.detectedTimeframe = pf.timeframe;
        }
        setIsParsingCsv(false);
        setLoadingProjectFile(null);
        setLinkedLargeSource({
          files: pf.localFiles,
          folderName: pf.name,
          probe,
          diskIndex: null,
        });
        setLargeStreamError(null);
        setLargeStreamProgress(null);
        setLargeModalOpen(true);
      } catch (err) {
        setIsParsingCsv(false);
        setLoadingProjectFile(null);
        setCsvError(
          err instanceof Error ? err.message : `Failed to inspect folder ${pf.name}.`
        );
      }
      return;
    }

    let freshPf = pf;
    try {
      const latest = await listProjectDataFiles();
      setProjectDataAvailable(latest.available);
      setProjectDataFiles(latest.files);
      freshPf = latest.files.find((f) => f.name === pf.name) ?? pf;
    } catch {
      // Fall back to existing file descriptor if directory refresh fails
    }

    if (freshPf.sizeBytes <= 0) {
      setCsvError(`No CSV rows found inside data/${freshPf.name}.`);
      return;
    }

    setLoadingProjectFile(freshPf.name);
    setIsParsingCsv(true);
    setParseProgress(null);
    try {
      const projectFile: ProjectFileDescriptor = {
        name: freshPf.name,
        size: freshPf.sizeBytes,
        origin: window.location.origin,
        fileCount: freshPf.fileCount,
      };
      const byteSource = createProjectDataByteSource(
        freshPf.name,
        freshPf.sizeBytes,
        window.location.origin
      );
      const probe = await probeLargeCsvFile(byteSource, freshPf.name);
      if (freshPf.timeframe) {
        probe.detectedTimeframe = freshPf.timeframe;
      }
      setIsParsingCsv(false);
      setLoadingProjectFile(null);
      setLinkedLargeSource({ projectFile, probe, diskIndex: null });
      setLargeStreamError(null);
      setLargeStreamProgress(null);
      setLargeModalOpen(true);
    } catch (err) {
      setIsParsingCsv(false);
      setLoadingProjectFile(null);
      setCsvError(
        err instanceof Error ? err.message : `Failed to inspect data/${freshPf.name}.`
      );
    }
  };

  const handlePickPcFolder = (fileList: FileList) => {
    setCsvError(null);
    setCsvWarnings([]);
    const pickedFolders = groupPickedDirectoryFiles(Array.from(fileList));
    if (pickedFolders.length === 0) {
      setCsvError('No .csv or .txt files were found inside the selected folder.');
      return;
    }
    setLocalPcFolders((prev) => {
      const pickedNames = new Set(pickedFolders.map((f) => f.name));
      return [...pickedFolders, ...prev.filter((item) => !pickedNames.has(item.name))];
    });
    if (pickedFolders.length === 1) {
      void handleLoadProjectFile(pickedFolders[0]);
    }
  };

  const handleLoadSavedDataset = async (id: string) => {
    setLoadingLibraryId(id);
    setCsvError(null);
    setCsvWarnings([]);
    try {
      const loaded = await loadDatasetFromLibrary(id);
      if (!loaded) {
        setCsvError('Saved dataset was not found in local storage.');
        const list = await listSavedDatasets();
        setSavedDatasets(list);
        return;
      }
      setSavedDatasets((prev) => prev.map((item) => (item.id === id ? loaded.meta : item)));
      setLinkedLargeSource(null);
      applyNewDataset(
        loaded.dataset,
        nextLocalDatasetIdRef.current--,
        loaded.meta.timeframe,
        false
      );
      setCsvWarnings([
        `Loaded "${loaded.meta.name}" (${loaded.meta.timeframe}) from Saved CSV Library.`,
      ]);
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'Failed to load saved dataset.');
    } finally {
      setLoadingLibraryId(null);
    }
  };

  const handleDeleteSavedDataset = async (id: string) => {
    try {
      await deleteDatasetFromLibrary(id);
      setSavedDatasets((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'Failed to remove saved dataset.');
    }
  };

  const handleUpdateSavedDatasetTimeframe = async (id: string, newTf: TimeframeId) => {
    try {
      const updated = await updateSavedDatasetTimeframe(id, newTf);
      if (updated) {
        setSavedDatasets((prev) => prev.map((item) => (item.id === id ? updated : item)));
      }
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'Failed to update saved timeframe.');
    }
  };

  const handleChangeSourceTimeframe = (newTf: TimeframeId) => {
    setSourceTimeframe(newTf);
    setDatasetState((prev) => ({
      ...prev,
      dataset: { ...prev.dataset, timeframeLabel: newTf },
    }));
    if (!canAggregateTo(newTf, activeTimeframe)) {
      setActiveTimeframe(newTf);
      setLiveStepMode('bar');
    } else if (replayEnabled && newTf !== activeTimeframe) {
      setLiveStepMode('tick');
    }
    setFocusRange(null);
  };

  const handleChangeActiveTimeframe = (newTf: TimeframeId) => {
    if (canAggregateTo(sourceTimeframe, newTf)) {
      setActiveTimeframe(newTf);
      setFocusRange(null);
      if (newTf === sourceTimeframe) {
        setLiveStepMode('bar');
      } else if (replayEnabled) {
        setLiveStepMode('tick');
      }
      return;
    }

    if (
      linkedLargeSource &&
      !isStreamingLargeCsv &&
      canAggregateTo(linkedLargeSource.probe.detectedTimeframe, newTf)
    ) {
      const rawTf = linkedLargeSource.probe.detectedTimeframe;
      setLargeStreamError(null);
      setLargeModalOpen(true);
      void handleStartLargeStreamImport({
        mode: 'full_aggregated',
        sourceTimeframe: rawTf,
        targetTimeframe: newTf,
        strategyTimeframe: newTf,
        maxOutputBars: MAX_SAFE_LOADED_BARS,
      });
    }
  };

  const handleOverrideChange = (name: string, val: number | boolean | string) => {
    setOverrides((prev) => ({ ...prev, [name]: val }));
    if (name === 'showTpSlBoxes' && typeof val === 'boolean') {
      setShowBoxesOverride(val);
    }
    if (
      name === 'startYear' ||
      name === 'startMonth' ||
      name === 'startDate' ||
      name === 'endYear' ||
      name === 'endMonth' ||
      name === 'endDate'
    ) {
      setIgnoreDateRange(false);
    }
  };

  const handleResetOverrides = () => {
    setOverrides({});
    setIgnoreDateRange(true);
    setShowBoxesOverride(null);
  };

  const handleFitDateRangeToCsv = () => {
    const startD = new Date(dataset.startTime * 1000);
    const endD = new Date((dataset.endTime + 86400) * 1000);
    setIgnoreDateRange(false);
    setOverrides((prev) => ({
      ...prev,
      startYear: startD.getUTCFullYear(),
      startMonth: startD.getUTCMonth() + 1,
      startDate: startD.getUTCDate(),
      endYear: endD.getUTCFullYear(),
      endMonth: endD.getUTCMonth() + 1,
      endDate: endD.getUTCDate(),
    }));
  };

  const handleRunBacktest = () => {
    setAppliedPineCode(pineCode);
  };

  const handleRunLiveModeBacktest = () => {
    setAppliedPineCode(pineCode);
    if (dataset.candles.length === 0) return;
    setReplayEnabled(true);
    setLiveStepMode(preparedData.isAggregated ? 'tick' : 'bar');
    setLiveSourceIdx(0);
    setIsReplayPlaying(true);
    setIsPickingReplayBar(false);
    setFocusRange(null);
    setJumpDate(formatUtcDateInput(dataset.candles[0].time));
    setNavTarget((prev) => ({ index: 0, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
  };

  const handleSelectPreset = (code: string) => {
    setPineCode(code);
    setAppliedPineCode(code);
    setOverrides({});
    setShowBoxesOverride(null);
  };

  const handleSelectTrade = (trade: Trade) => {
    const chartCandles = preparedData.dataset.candles;
    if (replayEnabled && chartCandles.length > 0) {
      const aggIdx = findNearestCandleIndexByTime(chartCandles, trade.entryTime);
      if (aggIdx >= 0) {
        const srcEnd = preparedData.aggEndSourceIdx[aggIdx] ?? 0;
        setIsReplayPlaying(false);
        setLiveSourceIdx(srcEnd);
        setJumpDate(formatUtcDateInput(chartCandles[aggIdx].time));
      }
    }
    setFocusRange((prev) => ({
      from: trade.entryTime,
      to: trade.exitTime,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleStartLiveFromFirst = () => {
    if (dataset.candles.length === 0) return;
    setReplayEnabled(true);
    setLiveStepMode(preparedData.isAggregated ? 'tick' : 'bar');
    setLiveSourceIdx(0);
    setIsReplayPlaying(true);
    setIsPickingReplayBar(false);
    setFocusRange(null);
    setJumpDate(formatUtcDateInput(dataset.candles[0].time));
    setNavTarget((prev) => ({ index: 0, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
  };

  const handleStartLiveAtDateTime = () => {
    const srcCandles = preparedData.sourceCandles;
    if (srcCandles.length === 0) return;
    const targetDate = jumpDate.trim() || formatUtcDateInput(srcCandles[0].time);
    const dateMatch = targetDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const parsedTime = parseTimeOfDay(dailyTime);

    if (linkedLargeSource && dateMatch && !isStreamingLargeCsv) {
      const targetUnix = Math.floor(
        Date.UTC(
          Number(dateMatch[1]),
          Number(dateMatch[2]) - 1,
          Number(dateMatch[3]),
          parsedTime?.hour ?? 0,
          parsedTime?.minute ?? 0,
          parsedTime?.second ?? 0
        ) / 1000
      );
      const { probe, diskIndex } = linkedLargeSource;
      if (
        (targetUnix < dataset.startTime || targetUnix > dataset.endTime) &&
        targetUnix >= probe.startTime - 86400 &&
        targetUnix <= probe.endTime + 86400
      ) {
        const clampedUnix = Math.max(probe.startTime, Math.min(probe.endTime, targetUnix));
        const rawTf = probe.detectedTimeframe;
        const halfWindowSec = 15 * 86400;
        const startTimeSec = Math.max(probe.startTime, clampedUnix - halfWindowSec);
        const endTimeSec = Math.min(probe.endTime, clampedUnix + halfWindowSec);
        setLargeStreamError(null);
        setLargeModalOpen(true);
        void handleStartLargeStreamImport(
          {
            mode: 'date_window',
            sourceTimeframe: rawTf,
            targetTimeframe: rawTf,
            strategyTimeframe: activeTimeframe,
            startTimeSec,
            endTimeSec,
            maxOutputBars: MAX_SAFE_LOADED_BARS,
            diskIndex: diskIndex ?? undefined,
          },
          clampedUnix
        );
        return;
      }
    }

    const srcIdx = findCandleIndexForDateTime(srcCandles, targetDate, dailyTime);
    if (srcIdx < 0) return;
    const aggIdx = preparedData.sourceToAggIdx[srcIdx] ?? 0;

    setReplayEnabled(true);
    setLiveStepMode(preparedData.isAggregated ? 'tick' : 'bar');
    setLiveSourceIdx(srcIdx);
    setIsReplayPlaying(true);
    setIsPickingReplayBar(false);
    setFocusRange(null);
    setJumpDate(formatUtcDateInput(srcCandles[srcIdx].time));
    setNavTarget((prev) => ({ index: aggIdx, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
  };

  const handleToggleReplay = () => {
    const chartCandles = preparedData.dataset.candles;
    if (chartCandles.length === 0 || dataset.candles.length === 0) return;

    if (replayEnabled) {
      setReplayEnabled(false);
      setIsReplayPlaying(false);
      setIsPickingReplayBar(false);
      setLiveSourceIdx(null);
      return;
    }

    const fallbackStart =
      chartCandles.length > 60
        ? Math.min(chartCandles.length - 2, Math.floor(chartCandles.length * 0.4))
        : Math.max(0, chartCandles.length - 1);
    const startAggIdx =
      navTarget && navTarget.index >= 0 && navTarget.index < chartCandles.length
        ? navTarget.index
        : fallbackStart;
    const startSrcIdx = preparedData.aggEndSourceIdx[startAggIdx] ?? 0;

    setReplayEnabled(true);
    setLiveStepMode(preparedData.isAggregated ? 'tick' : 'bar');
    setLiveSourceIdx(startSrcIdx);
    setIsReplayPlaying(false);
    setIsPickingReplayBar(false);
    setFocusRange(null);
    setJumpDate(formatUtcDateInput(chartCandles[startAggIdx].time));
    setNavTarget((prev) => ({ index: startAggIdx, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
  };

  const handleTogglePlay = () => {
    const sourceTotal = dataset.candles.length;
    if (!replayEnabled || sourceTotal === 0) return;
    if (!isReplayPlaying && (liveSourceIdx ?? 0) >= sourceTotal - 1) {
      return;
    }
    setIsReplayPlaying((v) => !v);
  };

  const handleStepReplay = (delta: number) => {
    const sourceTotal = dataset.candles.length;
    const aggTotal = preparedData.dataset.candles.length;
    if (!replayEnabled || sourceTotal === 0 || aggTotal === 0) return;
    setIsReplayPlaying(false);
    setLiveSourceIdx((prev) => {
      const cur = prev ?? 0;
      if (liveStepMode === 'tick' && preparedData.isAggregated) {
        return Math.max(0, Math.min(sourceTotal - 1, cur + delta));
      }
      const curAgg = preparedData.sourceToAggIdx[Math.min(sourceTotal - 1, cur)] ?? 0;
      const nextAgg = Math.max(0, Math.min(aggTotal - 1, curAgg + delta));
      return preparedData.aggEndSourceIdx[nextAgg] ?? cur;
    });
  };

  const handleJumpNextTrade = () => {
    if (nextTradeEventTime === null) return;
    const srcCandles = preparedData.sourceCandles;
    if (srcCandles.length === 0) return;

    let nextSrcIdx = findNearestCandleIndexByTime(srcCandles, nextTradeEventTime);
    if (nextSrcIdx < 0) return;
    if (srcCandles[nextSrcIdx].time < nextTradeEventTime && nextSrcIdx + 1 < srcCandles.length) {
      nextSrcIdx += 1;
    }
    const aggIdx = preparedData.sourceToAggIdx[nextSrcIdx] ?? 0;
    if (liveStepMode === 'bar' && preparedData.isAggregated) {
      nextSrcIdx = preparedData.aggEndSourceIdx[aggIdx] ?? nextSrcIdx;
    }

    setIsReplayPlaying(false);
    setIsPickingReplayBar(false);
    setFocusRange(null);
    setLiveSourceIdx(nextSrcIdx);
    setJumpDate(formatUtcDateInput(srcCandles[nextSrcIdx].time));
    setNavTarget((prev) => ({ index: aggIdx, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
  };

  const handleTogglePickReplayBar = () => {
    if (preparedData.dataset.candles.length === 0) return;
    setIsReplayPlaying(false);
    setIsPickingReplayBar((v) => !v);
  };

  const handlePickReplayTime = (unixTime: number) => {
    const chartCandles = preparedData.dataset.candles;
    const aggIdx = findNearestCandleIndexByTime(chartCandles, unixTime);
    if (aggIdx < 0) return;
    const srcIdx = preparedData.aggEndSourceIdx[aggIdx] ?? 0;
    setReplayEnabled(true);
    setLiveStepMode(preparedData.isAggregated ? 'tick' : 'bar');
    setIsReplayPlaying(false);
    setIsPickingReplayBar(false);
    setFocusRange(null);
    setLiveSourceIdx(srcIdx);
    setJumpDate(formatUtcDateInput(chartCandles[aggIdx].time));
    setNavTarget((prev) => ({ index: aggIdx, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
  };

  const handleJumpToDate = (dateStr?: string) => {
    const chartCandles = preparedData.dataset.candles;
    const srcCandles = preparedData.sourceCandles;
    if (chartCandles.length === 0 || srcCandles.length === 0) return;
    const targetDate = (dateStr ?? jumpDate).trim();
    if (!targetDate) return;

    if (replayEnabled) {
      const srcIdx = findCandleIndexForDateTime(srcCandles, targetDate, dailyTime);
      if (srcIdx < 0) return;
      const aggIdx = preparedData.sourceToAggIdx[srcIdx] ?? 0;
      setIsReplayPlaying(false);
      setFocusRange(null);
      setJumpDate(formatUtcDateInput(srcCandles[srcIdx].time));
      setLiveSourceIdx(srcIdx);
      setNavTarget((prev) => ({ index: aggIdx, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
      return;
    }

    const idx = findCandleIndexForDateTime(chartCandles, targetDate, dailyTime);
    if (idx < 0) return;

    setIsReplayPlaying(false);
    setFocusRange(null);
    setJumpDate(formatUtcDateInput(chartCandles[idx].time));
    setNavTarget((prev) => ({ index: idx, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
  };

  const handleJumpToLastDay = () => {
    const chartCandles = preparedData.dataset.candles;
    if (chartCandles.length === 0) return;
    const lastIdx = chartCandles.length - 1;

    setIsReplayPlaying(false);
    setFocusRange(null);
    setJumpDate(formatUtcDateInput(chartCandles[lastIdx].time));
    setNavTarget((prev) => ({ index: lastIdx, seq: (prev?.seq ?? 0) + 1, mode: 'end' }));
    if (replayEnabled) {
      setLiveSourceIdx(Math.max(0, dataset.candles.length - 1));
    }
  };

  const handleStepDailyTime = (direction: 1 | -1) => {
    const chartCandles = preparedData.dataset.candles;
    const srcCandles = preparedData.sourceCandles;
    if (chartCandles.length === 0 || srcCandles.length === 0) return;

    if (replayEnabled) {
      const baseSrcIdx =
        liveSourceIdx !== null
          ? Math.max(0, Math.min(srcCandles.length - 1, liveSourceIdx))
          : direction === 1
          ? 0
          : srcCandles.length - 1;
      const nextSrcIdx = findNextDayAtTimeIndex(srcCandles, baseSrcIdx, dailyTime, direction);
      if (nextSrcIdx < 0) return;
      const nextAggIdx = preparedData.sourceToAggIdx[nextSrcIdx] ?? 0;

      setIsReplayPlaying(false);
      setFocusRange(null);
      setJumpDate(formatUtcDateInput(srcCandles[nextSrcIdx].time));
      setLiveSourceIdx(nextSrcIdx);
      setNavTarget((prev) => ({ index: nextAggIdx, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
      return;
    }

    let baseIdx: number;
    if (navTarget && navTarget.index >= 0 && navTarget.index < chartCandles.length) {
      baseIdx = navTarget.index;
    } else {
      baseIdx = direction === 1 ? 0 : chartCandles.length - 1;
    }

    const nextIdx = findNextDayAtTimeIndex(chartCandles, baseIdx, dailyTime, direction);
    if (nextIdx < 0) return;

    setIsReplayPlaying(false);
    setFocusRange(null);
    setJumpDate(formatUtcDateInput(chartCandles[nextIdx].time));
    setNavTarget((prev) => ({ index: nextIdx, seq: (prev?.seq ?? 0) + 1, mode: 'bar' }));
  };

  // Global keyboard shortcuts for Fullscreen Exit, Pick Bar Cancel, Play/Pause, Step +/-1
  const shortcutHandlersRef = useRef({
    replayEnabled,
    isPickingReplayBar,
    isChartFullscreen,
    handleTogglePlay,
    handleStepReplay,
  });
  shortcutHandlersRef.current = {
    replayEnabled,
    isPickingReplayBar,
    isChartFullscreen,
    handleTogglePlay,
    handleStepReplay,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = shortcutHandlersRef.current;
      if (e.key === 'Escape') {
        if (state.isPickingReplayBar) {
          setIsPickingReplayBar(false);
          return;
        }
        if (state.isChartFullscreen) {
          setIsChartFullscreen(false);
          return;
        }
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (!state.replayEnabled) return;
      if (e.key === ' ') {
        e.preventDefault();
        state.handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        state.handleStepReplay(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        state.handleStepReplay(1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const chartCandlesAll = preparedData.dataset.candles;
  const minDate = chartCandlesAll.length > 0 ? formatUtcDateInput(chartCandlesAll[0].time) : '';
  const maxDate =
    chartCandlesAll.length > 0
      ? formatUtcDateInput(chartCandlesAll[chartCandlesAll.length - 1].time)
      : '';
  const pickerMinDate = linkedLargeSource
    ? formatUtcDateInput(linkedLargeSource.probe.startTime)
    : minDate;
  const pickerMaxDate = linkedLargeSource
    ? formatUtcDateInput(linkedLargeSource.probe.endTime)
    : maxDate;

  const canHydrateLive1s = Boolean(
    linkedLargeSource &&
      compareTimeframes(activeTimeframe, linkedLargeSource.probe.detectedTimeframe) > 0 &&
      compareTimeframes(sourceTimeframe, linkedLargeSource.probe.detectedTimeframe) > 0
  );

  const diskIntrabarActive = Boolean(
    linkedLargeSource?.diskIndex &&
      compareTimeframes(sourceTimeframe, linkedLargeSource.probe.detectedTimeframe) > 0 &&
      compareTimeframes(activeTimeframe, linkedLargeSource.probe.detectedTimeframe) > 0
  );

  const handleHydrateLiveWindowFromLinked = () => {
    if (!linkedLargeSource || isStreamingLargeCsv) return;
    const { probe, diskIndex } = linkedLargeSource;
    const rawTf = probe.detectedTimeframe;
    if (compareTimeframes(activeTimeframe, rawTf) <= 0) return;

    let centerUnix = Math.floor((probe.startTime + probe.endTime) * 0.5);
    const dateMatch = jumpDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateMatch) {
      const parts = dailyTime.trim().split(':');
      const hh = Number(parts[0] ?? 0);
      const mm = Number(parts[1] ?? 0);
      const ss = Number(parts[2] ?? 0);
      const parsedSec = Math.floor(
        Date.UTC(
          Number(dateMatch[1]),
          Number(dateMatch[2]) - 1,
          Number(dateMatch[3]),
          Number.isFinite(hh) ? hh : 0,
          Number.isFinite(mm) ? mm : 0,
          Number.isFinite(ss) ? ss : 0
        ) / 1000
      );
      centerUnix = Math.max(probe.startTime, Math.min(probe.endTime, parsedSec));
    } else if (chartCandlesAll.length > 0) {
      centerUnix = Math.max(probe.startTime, Math.min(probe.endTime, chartCandlesAll[0].time));
    }

    const halfWindowSec = 15 * 86400;
    const startTimeSec = Math.max(probe.startTime, centerUnix - halfWindowSec);
    const endTimeSec = Math.min(probe.endTime, centerUnix + halfWindowSec);

    setLargeStreamError(null);
    setLargeModalOpen(true);
    void handleStartLargeStreamImport(
      {
        mode: 'date_window',
        sourceTimeframe: rawTf,
        targetTimeframe: rawTf,
        strategyTimeframe: activeTimeframe,
        startTimeSec,
        endTimeSec,
        maxOutputBars: MAX_SAFE_LOADED_BARS,
        diskIndex: diskIndex ?? undefined,
      },
      centerUnix
    );
  };

  const dateMismatch =
    !isRunningBacktest &&
    !isBacktestStale &&
    chartCandlesAll.length > 0 &&
    displayedBacktestResult.metrics.barsInRange === 0;

  const datasetChartKey = `${datasetId}:${sourceTimeframe}:${activeTimeframe}:${chartCandlesAll.length}`;

  return (
    <TerminalErrorBoundary onReset={handleResetWorkspace}>
      <AmbientBackground />
      <div
        className={`relative z-0 w-screen bg-transparent text-[#F8F4FF] flex flex-col p-2 gap-2 ${
          isChartFullscreen
            ? 'h-screen overflow-hidden'
            : 'min-h-screen lg:h-screen overflow-y-auto lg:overflow-hidden'
        }`}
      >
        {/* Hidden quick CSV upload input */}
        <input
          ref={quickUploadRef}
          type="file"
          accept=".csv,.txt"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void handleUploadCsvFile(file);
              setPanelTab('data');
              setPanelOpen(true);
            }
            e.target.value = '';
          }}
        />

        {/* Save Dataset Modal (asks timeframe 1s..12M & destination before storing) */}
        <SaveDatasetModal
          open={saveModalOpen}
          dataset={dataset}
          initialTimeframe={sourceTimeframe}
          isSaving={isSavingDataset}
          saveProgress={saveProgress}
          projectDataAvailable={projectDataAvailable}
          onCancel={() => {
            if (!isSavingDataset) setSaveModalOpen(false);
          }}
          onConfirmSave={(name, tf, dest) => {
            void handleConfirmSaveDataset(name, tf, dest);
          }}
        />

        {/* Google Drive CSV Importer (streams directly into project data/ folder OR 7+ GB range stream) */}
        <GoogleDriveImportModal
          open={driveModalOpen}
          projectDataAvailable={projectDataAvailable}
          projectDataFiles={projectDataFiles}
          onClose={() => setDriveModalOpen(false)}
          onImportedToProjectData={(result, autoLoad) => {
            setDriveModalOpen(false);
            setPanelTab('data');
            setPanelOpen(true);
            void refreshProjectDataFiles();
            const savedMeta: ProjectDataFileMeta = {
              name: result.name,
              sizeBytes: result.sizeBytes,
              modifiedAt: Date.now(),
              timeframe: result.timeframe,
            };
            if (autoLoad) {
              void handleLoadProjectFile(savedMeta);
            } else {
              setCsvError(null);
              setCsvWarnings([
                `Imported "${result.name}" (${formatBytesCompact(
                  result.sizeBytes
                )}) from Google Drive into project folder data/${result.name}.`,
              ]);
            }
          }}
          onStreamDirectFromDrive={(session) => {
            setDriveModalOpen(false);
            setPanelTab('data');
            setPanelOpen(true);
            setCsvError(null);
            setCsvWarnings([]);

            const projectFile: ProjectFileDescriptor = {
              name: session.name,
              size: session.sizeBytes,
              origin: window.location.origin,
              driveSessionId: session.sessionId,
            };

            if (session.sizeBytes >= LARGE_CSV_THRESHOLD_BYTES) {
              setIsParsingCsv(true);
              setParseProgress(null);
              void (async () => {
                try {
                  const byteSource = createProjectDataByteSource(
                    session.name,
                    session.sizeBytes,
                    window.location.origin,
                    session.sessionId
                  );
                  const probe = await probeLargeCsvFile(byteSource, session.name);
                  if (session.timeframe) {
                    probe.detectedTimeframe = session.timeframe;
                  }
                  setIsParsingCsv(false);
                  setLinkedLargeSource({ projectFile, probe, diskIndex: null });
                  setLargeStreamError(null);
                  setLargeStreamProgress(null);
                  setLargeModalOpen(true);
                } catch (err) {
                  setIsParsingCsv(false);
                  setCsvError(
                    err instanceof Error
                      ? err.message
                      : `Failed to inspect Google Drive file ${session.name}.`
                  );
                }
              })();
              return;
            }

            setLinkedLargeSource(null);
            const reqId = nextReqIdRef.current++;
            activeParseReqRef.current = reqId;
            pendingParseProjectMetaRef.current = { reqId, declaredTf: session.timeframe };
            setIsParsingCsv(true);
            setParseProgress(null);

            const worker = workerRef.current ?? spawnWorkerRef.current();
            if (worker) {
              workerRef.current = worker;
              worker.postMessage({
                id: reqId,
                type: 'parse_project_file',
                projectFile,
              } satisfies WorkerRequest);
              return;
            }

            void (async () => {
              try {
                const text = await readFullProjectCsvText(
                  session.name,
                  session.sizeBytes,
                  window.location.origin,
                  session.sessionId
                );
                const parsed = parseCandleCsv(text, session.name);
                pendingParseProjectMetaRef.current = null;
                setIsParsingCsv(false);
                if (parsed.error || !parsed.dataset) {
                  setCsvError(parsed.error ?? `Failed to parse ${session.name}.`);
                  return;
                }
                setCsvWarnings(parsed.warnings);
                applyNewDataset(
                  parsed.dataset,
                  nextLocalDatasetIdRef.current--,
                  session.timeframe,
                  true
                );
              } catch (err) {
                pendingParseProjectMetaRef.current = null;
                setIsParsingCsv(false);
                setCsvError(
                  err instanceof Error ? err.message : `Failed to load ${session.name}.`
                );
              }
            })();
          }}
        />

        {/* Stream & Timeframe Loader */}
        <LargeCsvImportModal
          open={largeModalOpen}
          file={linkedLargeSource?.file ?? null}
          fileCount={
            linkedLargeSource?.files?.length ?? linkedLargeSource?.projectFile?.fileCount
          }
          probe={linkedLargeSource?.probe ?? null}
          isStreaming={isStreamingLargeCsv}
          progress={largeStreamProgress}
          streamingBacktestProgress={streamingBacktestProgress}
          error={largeStreamError}
          onCancel={() => {
            if (!isStreamingLargeCsv) setLargeModalOpen(false);
          }}
          onCancelStream={handleCancelLargeStream}
          onStartImport={(opts) => {
            void handleStartLargeStreamImport(opts);
          }}
          onStartStreamingBacktest={(opts) => {
            void handleStartFullStreamingBacktest(opts.sourceTimeframe, opts.targetTimeframe);
          }}
        />

        {/* Institutional Terminal Top Bar */}
        {!isChartFullscreen && (
          <header className="h-12 shrink-0 chrome-header-bar rounded-xl px-3 sm:px-4 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative flex items-center gap-2 shrink-0">
                <div className="relative flex items-center justify-center w-6 h-6 rounded-md bg-white/[0.06] border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_0_16px_rgba(217,70,239,0.32)]">
                  <ChartIcon className="w-3.5 h-3.5 text-[#FFE5B4]" />
                </div>
                <div className="flex items-center gap-1.5">
                  <h1 className="font-display text-lg font-extrabold leading-none chrome-text-metallic whitespace-nowrap">
                    DOEPU
                  </h1>
                  <ChromeSparkle size={12} className="-mt-2 hidden sm:inline-block" delay="-1.2s" />
                  <span
                    className="chrome-stamp-777 hidden xl:inline-flex items-center px-1.5 py-[1px] rounded text-[9px] font-bold leading-none select-none"
                    aria-hidden="true"
                  >
                    777
                  </span>
                </div>
              </div>
              <span className="hidden xl:inline text-white/20" aria-hidden="true">
                |
              </span>
              <div className="hidden xl:flex items-center gap-1.5 text-xs text-[#968CAD] min-w-0">
                <span className="text-[#E4DCF0] font-mono-tabular truncate max-w-[160px] 2xl:max-w-[240px]" title={dataset.name}>
                  {dataset.name}
                </span>
                <span aria-hidden="true" className="shrink-0">·</span>
                <span className="font-mono-tabular text-[#D946EF] font-medium shrink-0">
                  {activeTimeframe}
                  {sourceTimeframe !== activeTimeframe ? ` (${sourceTimeframe})` : ''}
                </span>
                <span aria-hidden="true" className="shrink-0">·</span>
                <span className="font-mono-tabular text-[#A79FB8] shrink-0">
                  {chartCandlesAll.length.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => quickUploadRef.current?.click()}
                disabled={isParsingCsv}
                aria-label="Upload CSV"
                className="btn-chrome-secondary flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full disabled:opacity-60 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#F2E9FF]" />
                <span className="hidden sm:inline">
                  {isParsingCsv
                    ? `Parsing${parseProgress !== null ? ` ${parseProgress}%` : '...'}`
                    : 'Upload CSV'}
                </span>
                <span className="sm:hidden">{isParsingCsv ? `${parseProgress ?? '...'}%` : 'CSV'}</span>
              </button>

              {projectDataAvailable && (
                <button
                  type="button"
                  onClick={() => setDriveModalOpen(true)}
                  disabled={isParsingCsv}
                  data-testid="topbar-drive-import-btn"
                  title="Browse CSV files in Google Drive and save directly into project data/ folder"
                  className="btn-chrome-secondary flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full disabled:opacity-50 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CloudDownload className="w-3.5 h-3.5 text-[#D946EF]" />
                  <span className="hidden sm:inline">Drive → data/</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setSaveModalOpen(true)}
                disabled={dataset.candles.length === 0 || isParsingCsv}
                data-testid="topbar-save-csv-btn"
                title="Save loaded CSV candles to browser library (choose timeframe 1s–12M)"
                className="btn-chrome-secondary flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full disabled:opacity-50 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5 text-[#B8AED0]" />
                <span className="hidden sm:inline">Save CSV</span>
              </button>

              <button
                type="button"
                onClick={() => setIgnoreDateRange((v) => !v)}
                aria-pressed={ignoreDateRange}
                title="Look in any time across the entire data file (bypass Start/End Date filter)"
                className={`hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  ignoreDateRange
                    ? 'chrome-tab-active'
                    : 'btn-chrome-secondary'
                }`}
              >
                <InfinityIcon
                  className={`w-3.5 h-3.5 ${ignoreDateRange ? 'text-[#F8F4FF]' : 'text-[#A79FB8]'}`}
                />
                <span>Any Time</span>
              </button>

              <button
                type="button"
                onClick={() => setShowBoxesOverride(!effectiveShowBoxes)}
                aria-pressed={effectiveShowBoxes}
                className="btn-chrome-secondary hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                {effectiveShowBoxes ? (
                  <Eye className="w-3.5 h-3.5 text-[#FF9E44]" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 text-[#968CAD]" />
                )}
                <span>TP/SL Boxes</span>
              </button>

              <button
                type="button"
                onClick={() => setPanelOpen((v) => !v)}
                aria-label={panelOpen ? 'Collapse Strategy Panel' : 'Expand Strategy Panel'}
                className="btn-chrome-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                {panelOpen ? (
                  <PanelRightClose className="w-3.5 h-3.5" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">{panelOpen ? 'Hide Panel' : 'Strategy'}</span>
              </button>

              <button
                type="button"
                onClick={handleRunLiveModeBacktest}
                disabled={isRunningBacktest || isParsingCsv || dataset.candles.length === 0}
                data-testid="header-live-mode-btn"
                title="Apply your pasted Pine strategy and launch causal Live Mode backtest from candle 1"
                className="btn-chrome-secondary flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full border-[#D946EF]/55 text-[#FFE5B4] disabled:opacity-50 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF2A85] shadow-[0_0_10px_#FF2A85]" aria-hidden="true" />
                <span className="hidden sm:inline">Live Mode</span>
                <span className="sm:hidden">Live</span>
              </button>

              <button
                type="button"
                onClick={handleRunBacktest}
                disabled={isRunningBacktest || isParsingCsv}
                className="btn-chrome-primary flex items-center gap-1.5 px-3 sm:px-4 py-1.5 rounded-full disabled:opacity-60 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">
                  {isRunningBacktest ? 'Running...' : 'Run Backtest'}
                </span>
                <span className="sm:hidden">{isRunningBacktest ? '...' : 'Run'}</span>
              </button>
            </div>
          </header>
        )}

        {/* Main Workspace */}
        <main
          className={`flex-1 flex flex-col lg:flex-row ${
            activeResizer ? 'select-none' : ''
          } ${
            panelOpen && !isChartFullscreen ? 'gap-2 lg:gap-0' : 'gap-2'
          } ${
            isChartFullscreen ? 'min-h-0 overflow-hidden' : 'lg:min-h-0 lg:overflow-hidden'
          }`}
        >
          {/* Left Chart & Analytics Column */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2">
            {!isChartFullscreen && <KpiStrip metrics={displayedBacktestResult.metrics} />}

            {!isChartFullscreen && csvError && (
              <div
                className="shrink-0 chrome-glass border-[#FF2A85]/60 rounded-lg px-3 py-2 flex items-center justify-between gap-3 text-xs text-[#FF2A85]"
                role="alert"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span className="truncate">{csvError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setCsvError(null)}
                  className="text-[11px] text-[#A79FB8] hover:text-[#F8F4FF] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {!isChartFullscreen && pendingSavePrompt && !isParsingCsv && (
              <div
                className="shrink-0 chrome-glass border-[#D946EF]/45 rounded-lg px-3 py-2 flex items-center justify-between gap-3 text-xs"
                role="status"
                data-testid="save-uploaded-banner"
              >
                <div className="flex items-center gap-2 text-[#A79FB8] min-w-0">
                  <Save className="w-4 h-4 text-[#D946EF] shrink-0" />
                  <span className="truncate">
                    Loaded <strong className="text-[#F8F4FF]">{dataset.name}</strong> (
                    {dataset.candles.length.toLocaleString()} candles, detected {sourceTimeframe}).
                    Save it to your local library so you don&apos;t need to re-upload later?
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSaveModalOpen(true)}
                    className="btn-chrome-primary px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Set Timeframe & Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingSavePrompt(false)}
                    className="text-[11px] text-[#968CAD] hover:text-[#F8F4FF] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {!isChartFullscreen && dateMismatch && !isRunningBacktest && (
              <div
                className="shrink-0 chrome-glass border-[#B8AED0]/45 rounded-lg px-3 py-2 flex items-center justify-between gap-3 text-xs"
                role="status"
              >
                <div className="flex items-center gap-2 text-[#A79FB8] min-w-0">
                  <CalendarClock className="w-4 h-4 text-[#F2E9FF] shrink-0" />
                  <span className="truncate">
                    0 bars fall inside the script&apos;s Start/End Date inputs. Fit the date range to
                    match your uploaded CSV ({new Date(dataset.startTime * 1000).toISOString().slice(0, 10)}{' '}
                    to {new Date(dataset.endTime * 1000).toISOString().slice(0, 10)}).
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleFitDateRangeToCsv}
                  className="btn-chrome-primary px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Fit Date Range to CSV
                </button>
              </div>
            )}

            <CandlestickChart
              datasetKey={datasetChartKey}
              candles={chartCandlesAll}
              liveLimitCount={liveCursor?.limitCount}
              liveFormingCandle={liveCursor?.formingCandle}
              totalBarsInTimeframe={chartCandlesAll.length}
              precision={dataset.precision}
              mintick={dataset.mintick}
              plots={displayedBacktestResult.plots}
              trades={displayedBacktestResult.trades}
              tradeBoxes={displayedBacktestResult.tradeBoxes}
              showTpSlBoxes={effectiveShowBoxes}
              onToggleTpSlBoxes={() => setShowBoxesOverride(!effectiveShowBoxes)}
              datasetName={dataset.name}
              sourceTimeframe={sourceTimeframe}
              activeTimeframe={activeTimeframe}
              onChangeTimeframe={handleChangeActiveTimeframe}
              canHydrateLive1s={canHydrateLive1s}
              linkedSourceTimeframe={linkedLargeSource?.probe.detectedTimeframe}
              onHydrateLive1sWindow={handleHydrateLiveWindowFromLinked}
              focusRange={focusRange}
              navTarget={navTarget}
              replayEnabled={replayEnabled}
              replayIndex={liveCursor ? liveCursor.aggIdx : null}
              isReplayPlaying={isReplayPlaying}
              replaySpeed={replaySpeed}
              liveStepMode={liveStepMode}
              liveTickInfo={liveCursor?.tickInfo ?? null}
              isPickingReplayBar={isPickingReplayBar}
              onStartLiveFromFirst={handleStartLiveFromFirst}
              onStartLiveAtDateTime={handleStartLiveAtDateTime}
              onToggleReplay={handleToggleReplay}
              onTogglePlay={handleTogglePlay}
              onStepReplay={handleStepReplay}
              onJumpNextTrade={handleJumpNextTrade}
              hasNextTrade={nextTradeEventTime !== null}
              onChangeReplaySpeed={setReplaySpeed}
              onChangeLiveStepMode={setLiveStepMode}
              onTogglePickReplayBar={handleTogglePickReplayBar}
              onPickReplayTime={handlePickReplayTime}
              jumpDate={jumpDate}
              minDate={minDate}
              maxDate={maxDate}
              pickerMinDate={pickerMinDate}
              pickerMaxDate={pickerMaxDate}
              onJumpDateChange={setJumpDate}
              onJumpToDate={handleJumpToDate}
              onJumpToLastDay={handleJumpToLastDay}
              dailyTime={dailyTime}
              onDailyTimeChange={setDailyTime}
              onStepDailyTime={handleStepDailyTime}
              isFullscreen={isChartFullscreen}
              onToggleFullscreen={() => setIsChartFullscreen((v) => !v)}
            />

            {!isChartFullscreen && (
              <div className="shrink-0 flex flex-col">
                {/* Horizontal drag handle: drag down to shrink/collapse dock, up to expand */}
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize bottom analytics dock"
                  title="Drag up/down to resize · Double-click to collapse or restore"
                  data-testid="dock-resize-handle"
                  onDoubleClick={() => {
                    setDockCollapsed((prev) => {
                      const next = !prev;
                      try {
                        localStorage.setItem('doepu_dock_collapsed', String(next));
                      } catch {
                        // ignore
                      }
                      return next;
                    });
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    const startY = e.clientY;
                    const startH = dockCollapsed ? 38 : dockHeight;
                    let latestH = dockHeight;
                    let latestCollapsed = dockCollapsed;
                    setActiveResizer('dock');
                    document.body.style.cursor = 'row-resize';
                    document.body.style.userSelect = 'none';

                    const onMove = (ev: PointerEvent) => {
                      const deltaY = startY - ev.clientY;
                      const maxH = Math.max(260, Math.floor(window.innerHeight * 0.68));
                      const rawNext = startH + deltaY;
                      if (rawNext < 78) {
                        latestCollapsed = true;
                        setDockCollapsed(true);
                      } else {
                        const clamped = Math.max(110, Math.min(maxH, Math.round(rawNext)));
                        latestCollapsed = false;
                        latestH = clamped;
                        setDockCollapsed(false);
                        setDockHeight(clamped);
                      }
                    };

                    const cleanup = () => {
                      setActiveResizer(null);
                      document.body.style.cursor = '';
                      document.body.style.userSelect = '';
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', cleanup);
                      window.removeEventListener('pointercancel', cleanup);
                      window.removeEventListener('blur', cleanup);
                      try {
                        localStorage.setItem('doepu_dock_height', String(latestH));
                        localStorage.setItem('doepu_dock_collapsed', String(latestCollapsed));
                      } catch {
                        // ignore
                      }
                    };

                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', cleanup);
                    window.addEventListener('pointercancel', cleanup);
                    window.addEventListener('blur', cleanup);
                  }}
                  className="hidden lg:flex h-2.5 -mt-1 items-center justify-center cursor-row-resize group touch-none"
                >
                  <div
                    className={`h-[3px] w-16 rounded-full transition-all ${
                      activeResizer === 'dock'
                        ? 'bg-[#D946EF] w-28 shadow-[0_0_12px_rgba(217,70,239,0.8)]'
                        : 'bg-white/15 group-hover:bg-[#D946EF]/80 group-hover:w-24 group-hover:shadow-[0_0_10px_rgba(217,70,239,0.55)]'
                    }`}
                  />
                </div>

                <AnalyticsDock
                  result={displayedBacktestResult}
                  precision={dataset.precision}
                  datasetName={dataset.name}
                  sourceTimeframe={sourceTimeframe}
                  activeTimeframe={activeTimeframe}
                  onSelectTrade={handleSelectTrade}
                  heightPx={dockHeight}
                  isCollapsed={dockCollapsed}
                  onToggleCollapse={() => {
                    setDockCollapsed((prev) => {
                      const next = !prev;
                      try {
                        localStorage.setItem('doepu_dock_collapsed', String(next));
                      } catch {
                        // ignore
                      }
                      return next;
                    });
                  }}
                />
              </div>
            )}
          </div>

          {/* Vertical drag handle: drag right to narrow/hide Strategy panel, left to widen */}
          {!isChartFullscreen && panelOpen && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize right strategy panel"
              title="Drag left/right to resize · Double-click to reset width"
              data-testid="panel-resize-handle"
              onDoubleClick={() => {
                setPanelWidth(390);
                try {
                  localStorage.setItem('doepu_panel_width', '390');
                } catch {
                  // ignore
                }
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                const startX = e.clientX;
                const startW = panelWidth;
                let latestW = panelWidth;
                setActiveResizer('panel');
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';

                const cleanup = () => {
                  setActiveResizer(null);
                  document.body.style.cursor = '';
                  document.body.style.userSelect = '';
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', cleanup);
                  window.removeEventListener('pointercancel', cleanup);
                  window.removeEventListener('blur', cleanup);
                  try {
                    localStorage.setItem('doepu_panel_width', String(latestW));
                  } catch {
                    // ignore
                  }
                };

                const onMove = (ev: PointerEvent) => {
                  const deltaX = startX - ev.clientX;
                  const maxW = Math.min(760, Math.floor(window.innerWidth * 0.56));
                  const rawNext = startW + deltaX;
                  if (rawNext < 190) {
                    setPanelOpen(false);
                    cleanup();
                    return;
                  }
                  latestW = Math.max(240, Math.min(maxW, Math.round(rawNext)));
                  setPanelWidth(latestW);
                };

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', cleanup);
                window.addEventListener('pointercancel', cleanup);
                window.addEventListener('blur', cleanup);
              }}
              className="hidden lg:flex w-2.5 shrink-0 items-center justify-center cursor-col-resize group touch-none"
            >
              <div
                className={`w-[3px] h-16 rounded-full transition-all ${
                  activeResizer === 'panel'
                    ? 'bg-[#D946EF] h-28 shadow-[0_0_12px_rgba(217,70,239,0.8)]'
                    : 'bg-white/15 group-hover:bg-[#D946EF]/80 group-hover:h-24 group-hover:shadow-[0_0_10px_rgba(217,70,239,0.55)]'
                }`}
              />
            </div>
          )}

          {/* Right Strategy / Inputs / CSV Data Panel */}
          {!isChartFullscreen && panelOpen && (
            <StrategyPanel
              widthPx={panelWidth}
              activeTab={panelTab}
              onTabChange={setPanelTab}
              pineCode={pineCode}
              onPineCodeChange={setPineCode}
              inputs={displayedBacktestResult.inputs}
              overrides={overrides}
              onOverrideChange={handleOverrideChange}
              onResetOverrides={handleResetOverrides}
              onFitDateRangeToCsv={handleFitDateRangeToCsv}
              onRunBacktest={handleRunBacktest}
              onRunLiveMode={handleRunLiveModeBacktest}
              onSelectPreset={handleSelectPreset}
              dataset={dataset}
              sourceTimeframe={sourceTimeframe}
              activeTimeframe={activeTimeframe}
              onChangeSourceTimeframe={handleChangeSourceTimeframe}
              onChangeActiveTimeframe={handleChangeActiveTimeframe}
              savedDatasets={savedDatasets}
              loadingLibraryId={loadingLibraryId}
              onOpenSaveModal={() => setSaveModalOpen(true)}
              onLoadSavedDataset={(id) => void handleLoadSavedDataset(id)}
              onDeleteSavedDataset={(id) => void handleDeleteSavedDataset(id)}
              onUpdateSavedDatasetTimeframe={(id, tf) =>
                void handleUpdateSavedDatasetTimeframe(id, tf)
              }
              projectDataAvailable={projectDataAvailable}
              projectDataFiles={[
                ...localPcFolders,
                ...projectDataFiles.filter(
                  (item) => !localPcFolders.some((loc) => loc.name === item.name)
                ),
              ]}
              loadingProjectFile={loadingProjectFile}
              onRefreshProjectData={
                projectDataAvailable ? () => void refreshProjectDataFiles() : undefined
              }
              onLoadProjectFile={(pf) => void handleLoadProjectFile(pf)}
              onPickPcFolder={handlePickPcFolder}
              onOpenDriveImport={
                projectDataAvailable ? () => setDriveModalOpen(true) : undefined
              }
              csvError={csvError}
              csvWarnings={csvWarnings}
              onUploadCsvFile={(file) => void handleUploadCsvFile(file)}
              onUploadCsvText={handleUploadCsvText}
              onLoadDemoData={handleLoadDemoData}
              diagnostics={displayedBacktestResult.diagnostics}
              isParsingCsv={isParsingCsv}
              parseProgress={parseProgress}
              isRunningBacktest={isRunningBacktest}
              ignoreDateRange={ignoreDateRange}
              onToggleIgnoreDateRange={() => setIgnoreDateRange((v) => !v)}
              linkedLargeSource={
                linkedLargeSource
                  ? {
                      name: linkedLargeSource.probe.fileName,
                      sizeBytes: linkedLargeSource.probe.fileSize,
                      startTime: linkedLargeSource.probe.startTime,
                      endTime: linkedLargeSource.probe.endTime,
                      detectedTimeframe: linkedLargeSource.probe.detectedTimeframe,
                    }
                  : null
              }
              canHydrateLive1s={canHydrateLive1s}
              diskIntrabarActive={diskIntrabarActive}
              onHydrateLive1sWindow={handleHydrateLiveWindowFromLinked}
              onOpenLargeReextract={() => {
                setLargeStreamError(null);
                setLargeStreamProgress(null);
                setStreamingBacktestProgress(null);
                setLargeModalOpen(true);
              }}
              onRunFullStreamingBacktest={() => {
                void handleStartFullStreamingBacktest(
                  linkedLargeSource?.probe.detectedTimeframe ?? sourceTimeframe,
                  activeTimeframe
                );
              }}
              isStreamingLargeCsv={isStreamingLargeCsv}
              streamingBacktestProgress={streamingBacktestProgress}
              onCancelLargeStream={handleCancelLargeStream}
            />
          )}
        </main>
      </div>
    </TerminalErrorBoundary>
  );
}
