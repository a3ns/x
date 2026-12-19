import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  ExternalLink,
  FileSpreadsheet,
  FolderGit2,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { formatBytesCompact } from '../engine/candleLibrary';
import {
  DriveAuthExpiredError,
  driveLogout,
  extractDriveFileIdFromInput,
  getDriveAccessToken,
  googleDriveSignIn,
  googleDriveSignInRedirect,
  importDriveFileToProjectData,
  importDriveLinkToProjectData,
  inferTimeframeFromFileName,
  initDriveAuth,
  listDriveCsvFiles,
  probeDriveFileForDirectStream,
  type DriveCsvFileMeta,
  type DriveImportProgress,
} from '../engine/googleDriveAuth';
import {
  sanitizeProjectCsvName,
  type ProjectDataFileMeta,
} from '../engine/projectDataClient';
import { TIMEFRAME_OPTIONS, type TimeframeId } from '../engine/timeframe';
import { ChromeSparkle } from './ChromeSparkle';

type DriveImportMode = 'account' | 'link';

interface GoogleDriveImportModalProps {
  open: boolean;
  projectDataAvailable: boolean;
  projectDataFiles: ProjectDataFileMeta[];
  onClose: () => void;
  onImportedToProjectData: (
    result: { name: string; sizeBytes: number; timeframe?: TimeframeId },
    autoLoad: boolean
  ) => void;
  onStreamDirectFromDrive?: (session: {
    sessionId: string;
    name: string;
    sizeBytes: number;
    timeframe?: TimeframeId;
  }) => void;
}

export function GoogleDriveImportModal({
  open,
  projectDataAvailable,
  projectDataFiles,
  onClose,
  onImportedToProjectData,
  onStreamDirectFromDrive,
}: GoogleDriveImportModalProps) {
  const isEmbeddedIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const [importMode, setImportMode] = useState<DriveImportMode>(() =>
    isEmbeddedIframe ? 'link' : 'account'
  );
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveCsvFileMeta[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<DriveCsvFileMeta | null>(null);
  const [driveLinkInput, setDriveLinkInput] = useState('');
  const [targetName, setTargetName] = useState('');
  const [selectedTimeframe, setSelectedTimeframe] = useState<TimeframeId | ''>('');
  const [autoLoadAfterSave, setAutoLoadAfterSave] = useState(true);

  const [isImporting, setIsImporting] = useState(false);
  const [isProbingDirect, setIsProbingDirect] = useState(false);
  const [importProgress, setImportProgress] = useState<DriveImportProgress | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingOverwriteConfirm, setPendingOverwriteConfirm] = useState<{
    name: string;
    existingSizeBytes: number;
  } | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);

  const parsedLinkFileId = extractDriveFileIdFromInput(driveLinkInput);

  const fetchFiles = async (activeToken: string, query = searchText) => {
    setIsLoadingFiles(true);
    setFilesError(null);
    try {
      const files = await listDriveCsvFiles(activeToken, query);
      setDriveFiles(files);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setToken(null);
        setNeedsAuth(true);
        setAuthNotice(err.message);
        setDriveFiles([]);
      } else {
        setFilesError(
          err instanceof Error ? err.message : 'Failed to list CSV files from Google Drive.'
        );
      }
    } finally {
      setIsLoadingFiles(false);
    }
  };

  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (signedUser, accessToken) => {
        setUser(signedUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      (firebaseUser) => {
        setUser(firebaseUser);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
      (redirectMsg) => {
        setAuthNotice(redirectMsg);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!open || importMode !== 'account' || needsAuth || !token) return;
    void fetchFiles(token, searchText);
    // Only auto-refresh when modal opens, mode switches to account, or auth activates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, importMode, needsAuth, token]);

  if (!open) return null;

  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    setFilesError(null);
    try {
      const res = await googleDriveSignIn();
      setUser(res.user);
      setToken(res.accessToken);
      setNeedsAuth(false);
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Google sign-in popup could not open in this preview frame.'
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleRedirectSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      await googleDriveSignInRedirect();
    } catch (err) {
      setIsSigningIn(false);
      setAuthNotice(err instanceof Error ? err.message : 'Redirect sign-in failed.');
    }
  };

  const handleSignOut = async () => {
    if (isImporting) return;
    await driveLogout();
    setUser(null);
    setToken(null);
    setNeedsAuth(true);
    setDriveFiles([]);
    setSelectedFile(null);
    setPendingOverwriteConfirm(null);
  };

  const handleSelectDriveFile = (file: DriveCsvFileMeta) => {
    if (isImporting) return;
    setSelectedFile(file);
    setTargetName(sanitizeProjectCsvName(file.name));
    setSelectedTimeframe(inferTimeframeFromFileName(file.name) ?? '');
    setImportError(null);
    setPendingOverwriteConfirm(null);
  };

  const startAccountStreamImport = async (overwriteConfirmed: boolean) => {
    if (!selectedFile) return;
    const activeToken = token ?? (await getDriveAccessToken());
    if (!activeToken) {
      setNeedsAuth(true);
      setAuthNotice('Please sign in with Google Drive to import this file.');
      return;
    }

    const cleanedTarget = sanitizeProjectCsvName(targetName || selectedFile.name);
    if (!overwriteConfirmed) {
      const existing = projectDataFiles.find(
        (f) => f.name.toLowerCase() === cleanedTarget.toLowerCase()
      );
      if (existing) {
        setPendingOverwriteConfirm({
          name: existing.name,
          existingSizeBytes: existing.sizeBytes,
        });
        return;
      }
    }

    setPendingOverwriteConfirm(null);
    setIsImporting(true);
    setImportError(null);
    setImportProgress({
      bytesWritten: 0,
      totalBytes: selectedFile.sizeBytes,
      pct: selectedFile.sizeBytes > 0 ? 0 : null,
    });

    const controller = new AbortController();
    importAbortRef.current = controller;

    try {
      const res = await importDriveFileToProjectData({
        accessToken: activeToken,
        fileId: selectedFile.id,
        targetName: cleanedTarget,
        timeframe: selectedTimeframe || undefined,
        overwriteConfirmed,
        onProgress: (p) => setImportProgress(p),
        signal: controller.signal,
      });

      if (res.status === 'conflict') {
        setIsImporting(false);
        setImportProgress(null);
        setPendingOverwriteConfirm({
          name: res.name,
          existingSizeBytes: res.existingSizeBytes ?? 0,
        });
        return;
      }

      setIsImporting(false);
      setImportProgress(null);
      onImportedToProjectData(
        {
          name: res.name,
          sizeBytes: res.sizeBytes,
          timeframe: res.timeframe,
        },
        autoLoadAfterSave
      );
    } catch (err) {
      setIsImporting(false);
      setImportProgress(null);
      if (err instanceof DriveAuthExpiredError) {
        setToken(null);
        setNeedsAuth(true);
        setAuthNotice(err.message);
      } else if (controller.signal.aborted) {
        setImportError('Import cancelled.');
      } else {
        setImportError(
          err instanceof Error ? err.message : 'Failed to save Drive CSV into project data/ folder.'
        );
      }
    } finally {
      importAbortRef.current = null;
    }
  };

  const startLinkStreamImport = async (overwriteConfirmed: boolean) => {
    if (!parsedLinkFileId) {
      setImportError('Paste a valid Google Drive share link or file ID first.');
      return;
    }
    const rawTarget = targetName.trim() || `Drive_${parsedLinkFileId.slice(0, 10)}.csv`;
    const cleanedTarget = sanitizeProjectCsvName(rawTarget);

    if (!overwriteConfirmed) {
      const existing = projectDataFiles.find(
        (f) => f.name.toLowerCase() === cleanedTarget.toLowerCase()
      );
      if (existing) {
        setPendingOverwriteConfirm({
          name: existing.name,
          existingSizeBytes: existing.sizeBytes,
        });
        return;
      }
    }

    setPendingOverwriteConfirm(null);
    setIsImporting(true);
    setImportError(null);
    setImportProgress({
      bytesWritten: 0,
      totalBytes: 0,
      pct: null,
    });

    const controller = new AbortController();
    importAbortRef.current = controller;

    try {
      const res = await importDriveLinkToProjectData({
        fileIdOrUrl: parsedLinkFileId,
        targetName: cleanedTarget,
        timeframe: selectedTimeframe || undefined,
        overwriteConfirmed,
        onProgress: (p) => setImportProgress(p),
        signal: controller.signal,
      });

      if (res.status === 'conflict') {
        setIsImporting(false);
        setImportProgress(null);
        setPendingOverwriteConfirm({
          name: res.name,
          existingSizeBytes: res.existingSizeBytes ?? 0,
        });
        return;
      }

      setIsImporting(false);
      setImportProgress(null);
      onImportedToProjectData(
        {
          name: res.name,
          sizeBytes: res.sizeBytes,
          timeframe: res.timeframe,
        },
        autoLoadAfterSave
      );
    } catch (err) {
      setIsImporting(false);
      setImportProgress(null);
      if (controller.signal.aborted) {
        setImportError('Import cancelled.');
      } else {
        setImportError(
          err instanceof Error ? err.message : 'Failed to import CSV from Google Drive link.'
        );
      }
    } finally {
      importAbortRef.current = null;
    }
  };

  const handleConfirmSave = (overwriteConfirmed: boolean) => {
    if (importMode === 'link') {
      void startLinkStreamImport(overwriteConfirmed);
    } else {
      void startAccountStreamImport(overwriteConfirmed);
    }
  };

  const handleCancelImport = () => {
    importAbortRef.current?.abort();
  };

  const handleStreamDirect = async () => {
    if (!onStreamDirectFromDrive || isImporting || isProbingDirect) return;
    setImportError(null);
    setPendingOverwriteConfirm(null);

    if (importMode === 'link') {
      if (!parsedLinkFileId) {
        setImportError('Paste a valid Google Drive share link or file ID first.');
        return;
      }
      setIsProbingDirect(true);
      try {
        const cleanedTarget = sanitizeProjectCsvName(
          targetName.trim() || `Drive_${parsedLinkFileId.slice(0, 10)}.csv`
        );
        const session = await probeDriveFileForDirectStream({
          mode: 'link',
          fileIdOrUrl: parsedLinkFileId,
          targetName: cleanedTarget,
        });
        onStreamDirectFromDrive({
          ...session,
          timeframe: selectedTimeframe || undefined,
        });
      } catch (err) {
        setImportError(
          err instanceof Error ? err.message : 'Failed to stream CSV directly from Drive link.'
        );
      } finally {
        setIsProbingDirect(false);
      }
      return;
    }

    if (!selectedFile) return;
    const activeToken = token ?? (await getDriveAccessToken());
    if (!activeToken) {
      setNeedsAuth(true);
      setAuthNotice('Please sign in with Google Drive first.');
      return;
    }
    setIsProbingDirect(true);
    try {
      const cleanedTarget = sanitizeProjectCsvName(targetName || selectedFile.name);
      const session = await probeDriveFileForDirectStream({
        mode: 'oauth',
        fileIdOrUrl: selectedFile.id,
        targetName: cleanedTarget,
        accessToken: activeToken,
      });
      onStreamDirectFromDrive({
        ...session,
        timeframe: selectedTimeframe || undefined,
      });
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setToken(null);
        setNeedsAuth(true);
        setAuthNotice(err.message);
      } else {
        setImportError(
          err instanceof Error ? err.message : 'Failed to inspect Google Drive file for streaming.'
        );
      }
    } finally {
      setIsProbingDirect(false);
    }
  };

  const busy = isImporting || isProbingDirect;

  const canSubmitSave =
    projectDataAvailable &&
    !busy &&
    (importMode === 'link'
      ? Boolean(parsedLinkFileId) && Boolean(targetName.trim())
      : !needsAuth && !isCheckingAuth && Boolean(selectedFile));

  const canSubmitDirectStream =
    projectDataAvailable &&
    Boolean(onStreamDirectFromDrive) &&
    !busy &&
    (importMode === 'link'
      ? Boolean(parsedLinkFileId)
      : !needsAuth && !isCheckingAuth && Boolean(selectedFile));

  const displayImportError = importError
    ? importError.replace(/^CLOUD_CONTAINER_DISK_LIMIT:\s*/i, '')
    : null;
  const hitCloudLimit = Boolean(importError && importError.includes('CLOUD_CONTAINER_DISK_LIMIT'));

  return (
    <div
      className="fixed inset-0 z-50 bg-[#04060B]/82 backdrop-blur-[6px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-import-title"
      data-testid="google-drive-import-modal"
    >
      <div className="w-full max-w-2xl chrome-glass-strong rounded-xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#9FB0C7]/20 flex items-center justify-between gap-3 bg-[#0D1422]/72">
          <div className="flex items-center gap-2 min-w-0">
            <CloudDownload className="w-4 h-4 text-[#7DD3FC] shrink-0" />
            <h2 id="drive-import-title" className="text-sm font-semibold text-[#F4F7FB] truncate">
              Import CSV from Google Drive into Project <code className="text-[#7DD3FC]">data/</code>
            </h2>
            <ChromeSparkle size={11} subtle delay="-1.4s" />
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting}
            aria-label="Close Google Drive Importer"
            className="text-[#A9B7CC] hover:text-[#F4F7FB] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Connection Mode Tabs: Google Account Sign-In OR Share Link (No Popup) */}
        <div className="px-4 pt-3 border-b border-[#9FB0C7]/18 bg-[#090E18]/48 flex items-center gap-2">
          <button
            type="button"
            disabled={isImporting}
            onClick={() => {
              setImportMode('account');
              setImportError(null);
              setPendingOverwriteConfirm(null);
            }}
            data-testid="drive-mode-account-tab"
            className={`px-3 py-1.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              importMode === 'account'
                ? 'border-[#E6ECF5] text-[#F4F7FB]'
                : 'border-transparent text-[#8696AD] hover:text-[#DCE4F0]'
            }`}
          >
            Google Account (Private Files)
          </button>
          <button
            type="button"
            disabled={isImporting}
            onClick={() => {
              setImportMode('link');
              setImportError(null);
              setPendingOverwriteConfirm(null);
            }}
            data-testid="drive-mode-link-tab"
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              importMode === 'link'
                ? 'border-[#7DD3FC] text-[#7DD3FC]'
                : 'border-transparent text-[#8696AD] hover:text-[#DCE4F0]'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Drive Share Link (No Popup)</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4">
          {!projectDataAvailable && (
            <div className="rounded-lg border border-[#FBBF24]/45 bg-[#FBBF24]/10 p-3 text-xs text-[#FBBF24] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                Google Drive server import requires the local backend (
                <code className="text-[#F4F7FB]">npm run dev</code> or{' '}
                <code className="text-[#F4F7FB]">npm start</code>). On static hosting like GitHub
                Pages, use <strong className="text-[#F4F7FB]">Upload CSV</strong> or{' '}
                <strong className="text-[#F4F7FB]">Open PC Folder</strong> to load files directly in
                your browser.
              </div>
            </div>
          )}

          {importMode === 'link' ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-[#7DD3FC]/35 bg-[#7DD3FC]/8 p-3 text-xs text-[#A9B7CC] space-y-1.5">
                <div className="font-semibold text-[#F4F7FB]">
                  Works in Preview without any Sign-In Popup
                </div>
                <p className="text-[11px] text-[#DCE4F0]/85 leading-relaxed">
                  In Google Drive, right-click your CSV file → <strong className="text-[#F4F7FB]">Share</strong> → set access to{' '}
                  <strong className="text-[#7DD3FC]">Anyone with the link</strong>, copy the link, and paste it below. The server streams the file straight into <code className="text-[#7DD3FC]">data/</code>.
                </p>
              </div>

              <div>
                <label
                  htmlFor="drive-share-link-input"
                  className="block text-[11px] font-medium text-[#DCE4F0] mb-1"
                >
                  Google Drive Share Link or File ID
                </label>
                <input
                  id="drive-share-link-input"
                  type="text"
                  value={driveLinkInput}
                  disabled={isImporting}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDriveLinkInput(val);
                    setImportError(null);
                    setPendingOverwriteConfirm(null);
                    const id = extractDriveFileIdFromInput(val);
                    if (id && !targetName.trim()) {
                      setTargetName(`Drive_${id.slice(0, 10)}.csv`);
                    }
                  }}
                  placeholder="https://drive.google.com/file/d/1AbC.../view?usp=sharing"
                  data-testid="drive-share-link-input"
                  className="w-full px-3 py-2 rounded-lg chrome-surface-inset text-xs font-mono-tabular text-[#F4F7FB] placeholder:text-[#8091A8] focus:outline-none focus:border-[#7DD3FC] disabled:opacity-60"
                />
                {driveLinkInput.trim() && (
                  <div className="mt-1 text-[10px] font-mono-tabular">
                    {parsedLinkFileId ? (
                      <span className="text-[#7DD3FC]">
                        Detected Drive File ID: {parsedLinkFileId}
                      </span>
                    ) : (
                      <span className="text-[#FB7185]">
                        Could not detect a valid Google Drive file ID in this link.
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="drive-link-target-filename"
                    className="block text-[11px] font-medium text-[#DCE4F0] mb-1"
                  >
                    Save As inside <code className="text-[#7DD3FC]">data/</code>
                  </label>
                  <input
                    id="drive-link-target-filename"
                    type="text"
                    value={targetName}
                    disabled={isImporting}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTargetName(val);
                      setPendingOverwriteConfirm(null);
                      const hintedTf = inferTimeframeFromFileName(val);
                      if (hintedTf && !selectedTimeframe) {
                        setSelectedTimeframe(hintedTf);
                      }
                    }}
                    placeholder="USDJPY_1Sec_2021_2026.csv"
                    data-testid="drive-link-target-input"
                    className="w-full px-2.5 py-1.5 rounded-lg chrome-surface-inset text-xs font-mono-tabular text-[#F4F7FB] placeholder:text-[#8091A8] focus:outline-none focus:border-[#E6ECF5] disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="drive-link-base-timeframe"
                    className="block text-[11px] font-medium text-[#DCE4F0] mb-1"
                  >
                    Candle Timeframe (Optional)
                  </label>
                  <select
                    id="drive-link-base-timeframe"
                    value={selectedTimeframe}
                    disabled={isImporting}
                    onChange={(e) => setSelectedTimeframe(e.target.value as TimeframeId | '')}
                    className="w-full px-2.5 py-1.5 rounded-lg chrome-surface-inset text-xs font-mono-tabular text-[#F4F7FB] focus:outline-none focus:border-[#E6ECF5] disabled:opacity-60 cursor-pointer"
                  >
                    <option value="">Auto-detect when loaded</option>
                    {TIMEFRAME_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.shortLabel} ({opt.label})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#A9B7CC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoLoadAfterSave}
                  disabled={isImporting}
                  onChange={(e) => setAutoLoadAfterSave(e.target.checked)}
                  className="rounded border-[#9FB0C7]/28 bg-[#090E18] accent-[#7DD3FC]"
                />
                <span>Load into QuantForge Terminal immediately after saving to data/</span>
              </label>
            </div>
          ) : isCheckingAuth ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#8696AD]">
              <Loader2 className="w-5 h-5 animate-spin text-[#E6ECF5]" />
              <span>Checking Google Drive connection...</span>
            </div>
          ) : needsAuth ? (
            <div className="rounded-xl chrome-surface-inset p-5 flex flex-col items-center text-center gap-3.5">
              <div className="w-11 h-11 rounded-full bg-[#2B4670]/32 border border-[#9FB0C7]/45 flex items-center justify-center shadow-[0_0_20px_rgba(159,176,199,0.22)]">
                <FolderGit2 className="w-5 h-5 text-[#E6ECF5]" />
              </div>
              <div className="space-y-1.5 max-w-md">
                <h3 className="text-sm font-semibold text-[#F4F7FB]">Connect Google Drive</h3>
                <p className="text-xs text-[#A9B7CC] leading-relaxed">
                  Google does not allow third-party apps to sign in with a Gmail password directly.
                  Use Google Sign-In below (with read-only permission) or switch to{' '}
                  <strong className="text-[#7DD3FC]">Drive Share Link (No Popup)</strong> above.
                </p>
              </div>

              {isEmbeddedIframe && (
                <div className="w-full max-w-md rounded-lg border border-[#FBBF24]/40 bg-[#FBBF24]/10 p-2.5 text-[11px] text-[#FBBF24] text-left space-y-2">
                  <div>
                    You are viewing the app inside an embedded preview frame where browsers often
                    block sign-in popups. Open the app in a full browser tab to sign in, or use the{' '}
                    <strong className="text-[#F4F7FB]">Drive Share Link</strong> tab.
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={typeof window !== 'undefined' ? window.location.href : '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#FBBF24] hover:bg-[#F59E0B] text-[#06090F] font-semibold"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Open App in Full Tab</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => setImportMode('link')}
                      className="btn-chrome-secondary px-2.5 py-1 rounded border-[#7DD3FC]/45 text-[#7DD3FC] font-medium cursor-pointer"
                    >
                      Use Share Link Instead
                    </button>
                  </div>
                </div>
              )}

              {authNotice && (
                <div className="w-full max-w-md rounded-lg border border-[#FB7185]/55 bg-[#FB7185]/10 p-2.5 text-xs text-[#FB7185]">
                  {authNotice}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {/* Official Google Sign-In Button Styling */}
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={isSigningIn}
                  data-testid="google-signin-btn"
                  className="gsi-material-button inline-flex items-center gap-3 px-4 py-2 rounded-md bg-white hover:bg-[#f7f8f8] active:bg-[#eeeeee] text-[#1f1f1f] border border-[#747775] shadow-sm text-xs font-medium tracking-wide transition-colors cursor-pointer disabled:opacity-60"
                >
                  <span className="w-4 h-4 shrink-0 flex items-center justify-center">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      className="w-4 h-4 block"
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </span>
                  <span className="gsi-material-button-contents">
                    {isSigningIn ? 'Signing in...' : 'Sign in with Google'}
                  </span>
                </button>

                {!isEmbeddedIframe && (
                  <button
                    type="button"
                    onClick={() => void handleRedirectSignIn()}
                    disabled={isSigningIn}
                    className="btn-chrome-secondary px-3 py-2 rounded-md text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    Use Redirect Sign-In
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Account Bar & Search */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg chrome-surface-inset px-3 py-2">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#7DD3FC] shrink-0" />
                  <span className="text-[#A9B7CC] truncate">
                    Connected as{' '}
                    <strong className="text-[#F4F7FB]">{user?.email ?? 'Google Drive User'}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={isImporting}
                  className="flex items-center gap-1 text-[11px] text-[#8696AD] hover:text-[#F4F7FB] disabled:opacity-40 cursor-pointer"
                >
                  <LogOut className="w-3 h-3" />
                  <span>Disconnect</span>
                </button>
              </div>

              {/* Search & Refresh */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (token) void fetchFiles(token, searchText);
                }}
                className="flex items-center gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#8696AD] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search CSV files in your Google Drive (e.g. USDJPY)..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg chrome-surface-inset text-xs text-[#F4F7FB] placeholder:text-[#8091A8] focus:outline-none focus:border-[#E6ECF5]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLoadingFiles || isImporting}
                  className="btn-chrome-primary px-3 py-1.5 rounded-lg disabled:opacity-50 text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (token) void fetchFiles(token, searchText);
                  }}
                  disabled={isLoadingFiles || isImporting}
                  aria-label="Refresh Drive CSV files"
                  className="btn-chrome-secondary p-1.5 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingFiles ? 'animate-spin' : ''}`} />
                </button>
              </form>

              {filesError && (
                <div className="rounded-lg border border-[#FB7185]/55 bg-[#FB7185]/10 p-2.5 text-xs text-[#FB7185]">
                  {filesError}
                </div>
              )}

              {/* Drive File List */}
              <div className="rounded-lg chrome-surface-inset max-h-56 overflow-y-auto divide-y divide-[#9FB0C7]/12">
                {isLoadingFiles ? (
                  <div className="p-3 space-y-2">
                    {[1, 2, 3].map((row) => (
                      <div
                        key={row}
                        className="h-10 rounded-md bg-[#0D1422]/85 animate-pulse border border-[#9FB0C7]/15"
                      />
                    ))}
                  </div>
                ) : driveFiles.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#8696AD]">
                    No CSV or TXT candle files found in Google Drive
                    {searchText ? ` matching "${searchText}"` : ''}.
                  </div>
                ) : (
                  driveFiles.map((file) => {
                    const isSelected = selectedFile?.id === file.id;
                    return (
                      <button
                        key={file.id}
                        type="button"
                        disabled={isImporting}
                        onClick={() => handleSelectDriveFile(file)}
                        data-testid={`drive-file-row-${file.id}`}
                        className={`w-full text-left px-3 py-2 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#2B4670]/36 border-l-2 border-l-[#E6ECF5]'
                            : 'hover:bg-[#2B4670]/28'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileSpreadsheet
                            className={`w-4 h-4 shrink-0 ${
                              isSelected ? 'text-[#7DD3FC]' : 'text-[#8696AD]'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[#F4F7FB] truncate">
                              {file.name}
                            </div>
                            <div className="text-[10px] font-mono-tabular text-[#8696AD]">
                              {file.sizeBytes > 0
                                ? formatBytesCompact(file.sizeBytes)
                                : 'Size unknown'}
                              {file.modifiedTime
                                ? ` · Modified ${file.modifiedTime.slice(0, 10)}`
                                : ''}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-medium px-2 py-0.5 rounded shrink-0 ${
                            isSelected
                              ? 'chrome-tab-active'
                              : 'bg-[#090E18] text-[#A9B7CC] border border-[#9FB0C7]/18'
                          }`}
                        >
                          {isSelected ? 'Selected' : 'Select'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Save Options for Selected Drive File */}
              {selectedFile && (
                <div className="rounded-lg border border-[#7DD3FC]/40 chrome-surface-inset p-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="drive-target-filename"
                        className="block text-[11px] font-medium text-[#DCE4F0] mb-1"
                      >
                        Save As inside <code className="text-[#7DD3FC]">data/</code>
                      </label>
                      <input
                        id="drive-target-filename"
                        type="text"
                        value={targetName}
                        disabled={isImporting}
                        onChange={(e) => {
                          setTargetName(e.target.value);
                          setPendingOverwriteConfirm(null);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#090E18]/88 border border-[#9FB0C7]/22 text-xs font-mono-tabular text-[#F4F7FB] focus:outline-none focus:border-[#E6ECF5] disabled:opacity-60"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="drive-base-timeframe"
                        className="block text-[11px] font-medium text-[#DCE4F0] mb-1"
                      >
                        Candle Timeframe (Optional)
                      </label>
                      <select
                        id="drive-base-timeframe"
                        value={selectedTimeframe}
                        disabled={isImporting}
                        onChange={(e) => setSelectedTimeframe(e.target.value as TimeframeId | '')}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#090E18]/88 border border-[#9FB0C7]/22 text-xs font-mono-tabular text-[#F4F7FB] focus:outline-none focus:border-[#E6ECF5] disabled:opacity-60 cursor-pointer"
                      >
                        <option value="">Auto-detect when loaded</option>
                        {TIMEFRAME_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.shortLabel} ({opt.label})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[#A9B7CC] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoLoadAfterSave}
                      disabled={isImporting}
                      onChange={(e) => setAutoLoadAfterSave(e.target.checked)}
                      className="rounded border-[#9FB0C7]/28 bg-[#090E18] accent-[#7DD3FC]"
                    />
                    <span>Load into QuantForge Terminal immediately after saving to data/</span>
                  </label>
                </div>
              )}
            </>
          )}

          {/* Shared Overwrite Confirmation, Error, and Streaming Progress */}
          {pendingOverwriteConfirm && (
            <div
              className="rounded-lg border border-[#FBBF24]/55 bg-[#FBBF24]/10 p-3 space-y-2"
              role="alert"
            >
              <div className="text-xs text-[#FBBF24] font-medium flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  <code className="text-[#F4F7FB]">data/{pendingOverwriteConfirm.name}</code> already
                  exists ({formatBytesCompact(pendingOverwriteConfirm.existingSizeBytes)}).
                  Overwrite this project file with the Google Drive file?
                </span>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingOverwriteConfirm(null)}
                  className="btn-chrome-secondary px-2.5 py-1 rounded text-[11px] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmSave(true)}
                  className="px-3 py-1 rounded bg-[#FBBF24] hover:bg-[#F59E0B] text-[#06090F] text-[11px] font-semibold cursor-pointer"
                >
                  Confirm Overwrite
                </button>
              </div>
            </div>
          )}

          {displayImportError && (
            <div className="rounded-lg border border-[#FB7185]/55 bg-[#FB7185]/10 p-2.5 text-xs text-[#FB7185] space-y-2">
              <div>{displayImportError}</div>
              {hitCloudLimit && canSubmitDirectStream && (
                <div>
                  <button
                    type="button"
                    onClick={() => void handleStreamDirect()}
                    className="btn-chrome-primary px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer"
                  >
                    Stream &amp; Backtest Directly Now (No Disk Limit)
                  </button>
                </div>
              )}
            </div>
          )}

          {isImporting && importProgress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#DCE4F0]">
                <span>Streaming from Google Drive into data/...</span>
                <span className="text-[#7DD3FC]">
                  {formatBytesCompact(importProgress.bytesWritten)}
                  {importProgress.totalBytes > 0
                    ? ` / ${formatBytesCompact(importProgress.totalBytes)}`
                    : ''}
                  {importProgress.pct !== null ? ` (${importProgress.pct}%)` : ''}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#090E18] overflow-hidden border border-[#9FB0C7]/18">
                <div
                  className="h-full chrome-progress-fill transition-all duration-150"
                  style={{
                    width: `${importProgress.pct !== null ? Math.max(4, importProgress.pct) : 35}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#9FB0C7]/18 bg-[#0D1422]/72 flex flex-wrap items-center justify-end gap-2">
          {isImporting ? (
            <button
              type="button"
              onClick={handleCancelImport}
              className="px-3.5 py-1.5 rounded-lg bg-[#FB7185]/16 border border-[#FB7185]/60 text-xs font-medium text-[#FB7185] hover:bg-[#FB7185]/26 cursor-pointer"
            >
              Cancel Download
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              disabled={isProbingDirect}
              className="btn-chrome-secondary px-3.5 py-1.5 rounded-lg disabled:opacity-50 text-xs font-medium cursor-pointer"
            >
              Close
            </button>
          )}

          {(importMode === 'link' || (!needsAuth && !isCheckingAuth)) && (
            <>
              {onStreamDirectFromDrive && (
                <button
                  type="button"
                  disabled={!canSubmitDirectStream}
                  onClick={() => void handleStreamDirect()}
                  data-testid="drive-stream-direct-btn"
                  title="Stream 8 MB slices directly from Google Drive (supports 7+ GB files in Preview without filling container storage)"
                  className="btn-chrome-secondary flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border-[#9FB0C7]/55 disabled:opacity-50 text-xs font-semibold cursor-pointer"
                >
                  {isProbingDirect ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5 text-[#E6ECF5]" />
                  )}
                  <span>
                    {isProbingDirect ? 'Inspecting Drive File...' : 'Stream Directly (7+ GB Safe)'}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={!canSubmitSave}
                onClick={() => handleConfirmSave(false)}
                data-testid="drive-save-to-data-btn"
                className="btn-chrome-primary flex items-center gap-1.5 px-4 py-1.5 rounded-lg disabled:opacity-50 text-xs font-semibold cursor-pointer"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                <span>Save to Project data/ Folder</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
