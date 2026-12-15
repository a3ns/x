import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { sanitizeProjectCsvName } from './projectDataClient';
import { normalizeTimeframe, type TimeframeId } from './timeframe';

export const SCOPES = ['https://www.googleapis.com/auth/drive.readonly'] as const;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Keep OAuth access token strictly in JS memory (never in localStorage or sessionStorage)
let cachedAccessToken: string | null = null;
const REDIRECT_PENDING_FLAG = 'qf_drive_redirect_pending';

export function formatFirebaseDriveAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  if (code === 'auth/popup-blocked') {
    return 'The preview browser blocked the Google Sign-In popup. Open the app in a full browser tab to sign in, or use the Drive Share Link tab instead (no popup needed).';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'The Google Sign-In window did not complete (often blocked inside an embedded preview frame). Open in a full browser tab or use the Drive Share Link tab.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This preview host is not listed as an authorized OAuth popup domain. Use the Drive Share Link tab directly (no sign-in needed).';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google Sign-In provider is not enabled yet. You can still import any Drive CSV immediately using the Drive Share Link tab.';
  }
  if (code === 'auth/network-request-failed' || code === 'auth/web-storage-unsupported') {
    return 'Browser storage or network blocked Google Sign-In inside this preview frame. Open in a full tab or use the Drive Share Link tab.';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Google Sign-In could not open in this preview window. Try opening in a full browser tab or use the Drive Share Link tab.';
}

export function initDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void,
  onRedirectError?: (message: string) => void
) {
  let redirectInitiated = false;
  try {
    redirectInitiated = sessionStorage.getItem(REDIRECT_PENDING_FLAG) === '1';
    if (redirectInitiated) {
      sessionStorage.removeItem(REDIRECT_PENDING_FLAG);
    }
  } catch {
    redirectInitiated = false;
  }

  // Check if returning from a full-tab signInWithRedirect flow
  void getRedirectResult(auth)
    .then((result) => {
      if (!result) return;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedAccessToken = credential.accessToken;
        onAuthSuccess?.(result.user, cachedAccessToken);
      }
    })
    .catch((err) => {
      if (redirectInitiated) {
        onRedirectError?.(formatFirebaseDriveAuthError(err));
      }
    });

  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  });
}

export async function googleDriveSignIn(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google Drive access permission was not granted.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err) {
    throw new Error(formatFirebaseDriveAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export async function googleDriveSignInRedirect(): Promise<void> {
  isSigningIn = true;
  try {
    try {
      sessionStorage.setItem(REDIRECT_PENDING_FLAG, '1');
    } catch {
      // Ignore storage restriction
    }
    await signInWithRedirect(auth, provider);
  } catch (err) {
    isSigningIn = false;
    try {
      sessionStorage.removeItem(REDIRECT_PENDING_FLAG);
    } catch {
      // Ignore
    }
    throw new Error(formatFirebaseDriveAuthError(err));
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function invalidateDriveAccessToken(): void {
  cachedAccessToken = null;
}

export async function driveLogout(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export interface DriveCsvFileMeta {
  id: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  modifiedTime?: string;
}

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Google Drive session expired. Please sign in again.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export function extractDriveFileIdFromInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{5,128}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host !== 'drive.google.com' &&
      host !== 'docs.google.com' &&
      host !== 'drive.usercontent.google.com'
    ) {
      return null;
    }
    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{5,128}$/.test(idParam.trim())) {
      return idParam.trim();
    }
    const pathMatch = parsed.pathname.match(/\/(?:file\/)?d\/([a-zA-Z0-9_-]{5,128})/);
    if (pathMatch) {
      return pathMatch[1];
    }
  } catch {
    const fallbackMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{5,128})/);
    if (fallbackMatch) return fallbackMatch[1];
  }
  return null;
}

export function inferTimeframeFromFileName(fileName: string): TimeframeId | undefined {
  const lower = fileName.toLowerCase();
  if (/(^|[_\-\s.])(1sec|1s)([_\-\s.]|$)/i.test(lower)) return '1s';
  if (/(^|[_\-\s.])(5sec|5s)([_\-\s.]|$)/i.test(lower)) return '5s';
  if (/(^|[_\-\s.])(15sec|15s)([_\-\s.]|$)/i.test(lower)) return '15s';
  if (/(^|[_\-\s.])(30sec|30s)([_\-\s.]|$)/i.test(lower)) return '30s';
  if (/(^|[_\-\s.])(1min|1m)([_\-\s.]|$)/i.test(lower)) return '1m';
  if (/(^|[_\-\s.])(5min|5m)([_\-\s.]|$)/i.test(lower)) return '5m';
  if (/(^|[_\-\s.])(15min|15m)([_\-\s.]|$)/i.test(lower)) return '15m';
  if (/(^|[_\-\s.])(30min|30m)([_\-\s.]|$)/i.test(lower)) return '30m';
  if (/(^|[_\-\s.])(1h|60m)([_\-\s.]|$)/i.test(lower)) return '1h';
  if (/(^|[_\-\s.])(4h|240m)([_\-\s.]|$)/i.test(lower)) return '4h';
  if (/(^|[_\-\s.])(1d|daily)([_\-\s.]|$)/i.test(lower)) return '1D';
  return undefined;
}

export function buildDriveCsvQuery(searchText: string): string {
  const cleanedSearch = searchText.trim().replace(/['\\]/g, '');
  const baseFilter =
    "trashed = false and (mimeType = 'text/csv' or mimeType = 'text/plain' or mimeType = 'application/vnd.ms-excel' or name contains '.csv' or name contains '.CSV' or name contains '.txt')";
  if (!cleanedSearch) {
    return baseFilter;
  }
  return `${baseFilter} and name contains '${cleanedSearch}'`;
}

export async function listDriveCsvFiles(
  accessToken: string,
  searchText = ''
): Promise<DriveCsvFileMeta[]> {
  const params = new URLSearchParams({
    q: buildDriveCsvQuery(searchText),
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '50',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    invalidateDriveAccessToken();
    throw new DriveAuthExpiredError();
  }

  if (!res.ok) {
    let errText = `Google Drive request failed (HTTP ${res.status}).`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json.error?.message) errText = json.error.message;
    } catch {
      // keep default error text
    }
    throw new Error(errText);
  }

  const body = (await res.json()) as {
    files?: Array<{
      id?: string;
      name?: string;
      mimeType?: string;
      size?: string;
      modifiedTime?: string;
    }>;
  };

  const files = Array.isArray(body.files) ? body.files : [];
  return files
    .filter((f) => Boolean(f.id && f.name) && !(f.mimeType ?? '').startsWith('application/vnd.google-apps.'))
    .map((f) => ({
      id: f.id!,
      name: f.name!,
      sizeBytes: f.size ? Number(f.size) || 0 : 0,
      mimeType: f.mimeType ?? 'text/csv',
      modifiedTime: f.modifiedTime,
    }));
}

export interface DriveImportProgress {
  bytesWritten: number;
  totalBytes: number;
  pct: number | null;
}

export interface DriveImportResult {
  status: 'imported' | 'conflict';
  name: string;
  sizeBytes: number;
  timeframe?: TimeframeId;
  existingSizeBytes?: number;
}

async function consumeDriveImportNdjsonResponse(
  res: Response,
  safeName: string,
  timeframe: TimeframeId | undefined,
  onProgress?: (progress: DriveImportProgress) => void
): Promise<DriveImportResult> {
  if (!res.body) {
    throw new Error('Server did not return an import stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let donePayload: DriveImportResult | null = null;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line) return;
    const msg = JSON.parse(line) as {
      type?: string;
      bytesWritten?: number;
      totalBytes?: number;
      pct?: number | null;
      name?: string;
      sizeBytes?: number;
      timeframe?: string;
      error?: string;
    };
    if (msg.type === 'progress') {
      onProgress?.({
        bytesWritten: msg.bytesWritten ?? 0,
        totalBytes: msg.totalBytes ?? 0,
        pct: msg.pct ?? null,
      });
    } else if (msg.type === 'error') {
      throw new Error(msg.error ?? 'Failed to import file from Google Drive.');
    } else if (msg.type === 'done') {
      donePayload = {
        status: 'imported',
        name: msg.name ?? safeName,
        sizeBytes: msg.sizeBytes ?? 0,
        timeframe: msg.timeframe ? normalizeTimeframe(msg.timeframe) : timeframe,
      };
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      break;
    }
    buffer += decoder.decode(value, { stream: true });

    let newlineIdx = buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      processLine(buffer.slice(0, newlineIdx));
      buffer = buffer.slice(newlineIdx + 1);
      newlineIdx = buffer.indexOf('\n');
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }

  if (!donePayload) {
    throw new Error('Import stream ended unexpectedly before finishing.');
  }

  return donePayload;
}

async function pollDriveImportJob(params: {
  jobId: string;
  safeName: string;
  timeframe?: TimeframeId;
  onProgress?: (progress: DriveImportProgress) => void;
  signal?: AbortSignal;
}): Promise<DriveImportResult> {
  let transientFailures = 0;

  while (true) {
    if (params.signal?.aborted) {
      void fetch(`/api/project-data/import-cancel/${encodeURIComponent(params.jobId)}`, {
        method: 'POST',
      }).catch(() => {});
      throw new Error('Import cancelled.');
    }

    await new Promise((r) => setTimeout(r, 350));

    if (params.signal?.aborted) {
      void fetch(`/api/project-data/import-cancel/${encodeURIComponent(params.jobId)}`, {
        method: 'POST',
      }).catch(() => {});
      throw new Error('Import cancelled.');
    }

    try {
      const statusRes = await fetch(
        `/api/project-data/import-status/${encodeURIComponent(params.jobId)}`,
        { cache: 'no-store' }
      );

      if (!statusRes.ok) {
        if (statusRes.status >= 500 && transientFailures < 6) {
          transientFailures++;
          await new Promise((r) => setTimeout(r, 400 * transientFailures));
          continue;
        }
        let msg = `Google Drive import status check failed (HTTP ${statusRes.status}).`;
        try {
          const errBody = (await statusRes.json()) as { error?: string };
          if (errBody.error) msg = errBody.error;
        } catch {
          // keep default
        }
        throw new Error(msg);
      }

      transientFailures = 0;
      const job = (await statusRes.json()) as {
        status?: 'running' | 'done' | 'error' | 'cancelled';
        name?: string;
        timeframe?: string;
        bytesWritten?: number;
        totalBytes?: number;
        pct?: number | null;
        sizeBytes?: number;
        error?: string;
      };

      if (job.status === 'running') {
        params.onProgress?.({
          bytesWritten: job.bytesWritten ?? 0,
          totalBytes: job.totalBytes ?? 0,
          pct: job.pct ?? null,
        });
        continue;
      }

      if (job.status === 'done') {
        return {
          status: 'imported',
          name: job.name ?? params.safeName,
          sizeBytes: job.sizeBytes ?? job.bytesWritten ?? 0,
          timeframe: job.timeframe ? normalizeTimeframe(job.timeframe) : params.timeframe,
        };
      }

      throw new Error(job.error ?? 'Failed to import CSV file from Google Drive.');
    } catch (err) {
      if (params.signal?.aborted) {
        void fetch(`/api/project-data/import-cancel/${encodeURIComponent(params.jobId)}`, {
          method: 'POST',
        }).catch(() => {});
        throw new Error('Import cancelled.');
      }
      if (err instanceof TypeError && transientFailures < 6) {
        transientFailures++;
        await new Promise((r) => setTimeout(r, 400 * transientFailures));
        continue;
      }
      throw err;
    }
  }
}

async function handleDriveImportStartResponse(
  res: Response,
  safeName: string,
  timeframe: TimeframeId | undefined,
  onProgress?: (progress: DriveImportProgress) => void,
  signal?: AbortSignal
): Promise<DriveImportResult> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  if (ct.includes('application/json')) {
    const data = (await res.json()) as {
      status?: string;
      jobId?: string;
      name?: string;
      totalBytes?: number;
      sizeBytes?: number;
      timeframe?: string;
      error?: string;
    };
    if (data.status === 'started' && data.jobId) {
      onProgress?.({
        bytesWritten: 0,
        totalBytes: data.totalBytes ?? 0,
        pct: data.totalBytes && data.totalBytes > 0 ? 0 : null,
      });
      return pollDriveImportJob({
        jobId: data.jobId,
        safeName: data.name ?? safeName,
        timeframe,
        onProgress,
        signal,
      });
    }
    if (data.status === 'done') {
      return {
        status: 'imported',
        name: data.name ?? safeName,
        sizeBytes: data.sizeBytes ?? 0,
        timeframe: data.timeframe ? normalizeTimeframe(data.timeframe) : timeframe,
      };
    }
    throw new Error(data.error ?? 'Unexpected response when starting Google Drive import.');
  }

  return consumeDriveImportNdjsonResponse(res, safeName, timeframe, onProgress);
}

export async function importDriveFileToProjectData(params: {
  accessToken: string;
  fileId: string;
  targetName: string;
  timeframe?: TimeframeId;
  overwriteConfirmed?: boolean;
  onProgress?: (progress: DriveImportProgress) => void;
  signal?: AbortSignal;
}): Promise<DriveImportResult> {
  const safeName = sanitizeProjectCsvName(params.targetName);
  const res = await fetch('/api/project-data/import-from-drive', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.accessToken}`,
    },
    body: JSON.stringify({
      fileId: params.fileId,
      targetName: safeName,
      timeframe: params.timeframe,
      overwriteConfirmed: params.overwriteConfirmed === true,
    }),
    signal: params.signal,
  });

  if (res.status === 401) {
    invalidateDriveAccessToken();
    throw new DriveAuthExpiredError();
  }

  if (res.status === 409) {
    const body = (await res.json()) as {
      name?: string;
      existingSizeBytes?: number;
    };
    return {
      status: 'conflict',
      name: body.name ?? safeName,
      sizeBytes: 0,
      existingSizeBytes: body.existingSizeBytes ?? 0,
    };
  }

  if (!res.ok) {
    let msg = `Failed to import from Google Drive (HTTP ${res.status}).`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }

  return handleDriveImportStartResponse(
    res,
    safeName,
    params.timeframe,
    params.onProgress,
    params.signal
  );
}

export async function importDriveLinkToProjectData(params: {
  fileIdOrUrl: string;
  targetName: string;
  timeframe?: TimeframeId;
  overwriteConfirmed?: boolean;
  onProgress?: (progress: DriveImportProgress) => void;
  signal?: AbortSignal;
}): Promise<DriveImportResult> {
  const safeName = sanitizeProjectCsvName(params.targetName);
  const res = await fetch('/api/project-data/import-from-drive-link', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fileIdOrUrl: params.fileIdOrUrl.trim(),
      targetName: safeName,
      timeframe: params.timeframe,
      overwriteConfirmed: params.overwriteConfirmed === true,
    }),
    signal: params.signal,
  });

  if (res.status === 409) {
    const body = (await res.json()) as {
      name?: string;
      existingSizeBytes?: number;
    };
    return {
      status: 'conflict',
      name: body.name ?? safeName,
      sizeBytes: 0,
      existingSizeBytes: body.existingSizeBytes ?? 0,
    };
  }

  if (!res.ok) {
    let msg = `Failed to import from Google Drive link (HTTP ${res.status}).`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }

  return handleDriveImportStartResponse(
    res,
    safeName,
    params.timeframe,
    params.onProgress,
    params.signal
  );
}

export async function probeDriveFileForDirectStream(params: {
  mode: 'oauth' | 'link';
  fileIdOrUrl: string;
  targetName?: string;
  accessToken?: string | null;
}): Promise<{ sessionId: string; name: string; sizeBytes: number }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.mode === 'oauth' && params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`;
  }
  const res = await fetch('/api/project-data/drive-probe', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      mode: params.mode,
      fileIdOrUrl: params.fileIdOrUrl.trim(),
      targetName: params.targetName ? sanitizeProjectCsvName(params.targetName) : undefined,
    }),
  });

  if (res.status === 401) {
    invalidateDriveAccessToken();
    throw new DriveAuthExpiredError();
  }

  if (!res.ok) {
    let msg = `Failed to inspect Google Drive file (HTTP ${res.status}).`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }

  return (await res.json()) as { sessionId: string; name: string; sizeBytes: number };
}
