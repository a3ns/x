import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const META_FILE = path.join(DATA_DIR, '.quantforge-meta.json');
const MAX_SLICE_BYTES = 32 * 1024 * 1024;
const ALLOWED_TIMEFRAMES = new Set([
  '1s',
  '5s',
  '15s',
  '30s',
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '45m',
  '1h',
  '2h',
  '4h',
  '1D',
  '1W',
  '1M',
  '3M',
  '6M',
  '12M',
]);

fs.mkdirSync(DATA_DIR, { recursive: true });

function getRealDataDir(): string {
  try {
    return fs.realpathSync(DATA_DIR);
  } catch {
    return DATA_DIR;
  }
}

export interface ContainerMemoryBudget {
  isMemoryBackedOverlay: boolean;
  limitBytes: number;
  usedBytes: number;
  safeWriteLimitBytes: number;
}

export function getContainerMemoryBudget(): ContainerMemoryBudget | null {
  if (process.platform !== 'linux') return null;
  try {
    const mounts = fs.readFileSync('/proc/mounts', 'utf8');
    const rootIsOverlay = mounts.split('\n').some((line) => {
      const parts = line.split(' ');
      return parts[1] === '/' && parts[2] === 'overlay';
    });
    if (!rootIsOverlay) return null;

    let limitBytes = 0;
    let usedBytes = 0;
    if (fs.existsSync('/sys/fs/cgroup/memory/memory.limit_in_bytes')) {
      limitBytes = Number(
        fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8').trim()
      );
      usedBytes = Number(
        fs.readFileSync('/sys/fs/cgroup/memory/memory.usage_in_bytes', 'utf8').trim()
      );
    } else if (fs.existsSync('/sys/fs/cgroup/memory.max')) {
      const rawMax = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
      if (rawMax !== 'max') {
        limitBytes = Number(rawMax);
        usedBytes = Number(fs.readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim());
      }
    }

    if (!Number.isFinite(limitBytes) || limitBytes <= 0 || limitBytes > 32 * 1024 ** 3) {
      return null;
    }
    const reserveBytes = 900 * 1024 * 1024;
    const safeWriteLimitBytes = Math.max(128 * 1024 * 1024, limitBytes - usedBytes - reserveBytes);
    return {
      isMemoryBackedOverlay: true,
      limitBytes,
      usedBytes: Number.isFinite(usedBytes) ? usedBytes : 0,
      safeWriteLimitBytes,
    };
  } catch {
    return null;
  }
}

export function parseContentRangeTotalBytes(contentRange: string | null): number {
  if (!contentRange) return 0;
  const m = contentRange.match(/\/(\d+)\s*$/);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function isValidDriveFileId(rawId: unknown): rawId is string {
  return typeof rawId === 'string' && /^[a-zA-Z0-9_-]{5,128}$/.test(rawId.trim());
}

export function extractDriveFileId(rawInput: unknown): string | null {
  if (typeof rawInput !== 'string') return null;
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
    if (idParam && isValidDriveFileId(idParam)) {
      return idParam.trim();
    }
    const pathMatch = parsed.pathname.match(/\/(?:file\/)?d\/([a-zA-Z0-9_-]{5,128})/);
    if (pathMatch && isValidDriveFileId(pathMatch[1])) {
      return pathMatch[1];
    }
  } catch {
    const fallbackMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{5,128})/);
    if (fallbackMatch && isValidDriveFileId(fallbackMatch[1])) {
      return fallbackMatch[1];
    }
  }
  return null;
}

export function buildDriveFileMetaUrl(fileId: string): string {
  return `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId.trim()
  )}?fields=id,name,size,mimeType&supportsAllDrives=true`;
}

export function buildDriveFileMediaUrl(fileId: string): string {
  return `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId.trim()
  )}?alt=media&supportsAllDrives=true`;
}

export function buildDrivePublicDownloadUrl(fileId: string): string {
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    fileId.trim()
  )}&export=download&confirm=t`;
}

export function parseDriveVirusScanFormUrl(html: string, fallbackFileId: string): string | null {
  if (!html || (!html.includes('drive.usercontent.google.com') && !html.includes('download-form'))) {
    return null;
  }
  const actionMatch = html.match(
    /<form[^>]+action=["'](https:\/\/drive\.usercontent\.google\.com\/download[^"']*)["'][^>]*>/i
  );
  if (!actionMatch) {
    return null;
  }
  const allowedFields = new Set(['id', 'export', 'confirm', 'uuid', 'at']);
  const params = new URLSearchParams();
  const inputRegex = /<input\b([^>]+)>/gi;
  let match: RegExpExecArray | null;
  while ((match = inputRegex.exec(html)) !== null) {
    const attrs = match[1];
    const nameMatch = attrs.match(/\bname=["']([^"']+)["']/i);
    const valueMatch = attrs.match(/\bvalue=["']([^"']*)["']/i);
    if (nameMatch && allowedFields.has(nameMatch[1])) {
      params.set(nameMatch[1], valueMatch ? valueMatch[1] : '');
    }
  }
  if (!params.get('id')) {
    params.set('id', fallbackFileId.trim());
  }
  if (!params.get('export')) {
    params.set('export', 'download');
  }
  if (!params.get('confirm')) {
    params.set('confirm', 't');
  }
  const idVal = params.get('id');
  if (!idVal || !isValidDriveFileId(idVal)) {
    return null;
  }
  return `https://drive.usercontent.google.com/download?${params.toString()}`;
}

export function resolveSafeProjectCsvPath(rawName: unknown): string | null {
  if (typeof rawName !== 'string') return null;
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.length > 180) return null;
  if (
    trimmed.includes('\0') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    trimmed.startsWith('.')
  ) {
    return null;
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 ._\-()[\]+,@&']*\.(csv|txt)$/i.test(trimmed)) {
    return null;
  }
  const baseWithSep = DATA_DIR.endsWith(path.sep) ? DATA_DIR : `${DATA_DIR}${path.sep}`;
  const resolved = path.resolve(DATA_DIR, trimmed);
  if (!resolved.startsWith(baseWithSep)) {
    return null;
  }
  if (fs.existsSync(resolved)) {
    try {
      const realData = getRealDataDir();
      const realBase = realData.endsWith(path.sep) ? realData : `${realData}${path.sep}`;
      const realTarget = fs.realpathSync(resolved);
      if (!realTarget.startsWith(realBase)) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return resolved;
}

export function resolveSafeProjectDataEntryInDir(
  baseDir: string,
  rawName: unknown
): string | null {
  if (typeof rawName !== 'string') return null;
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.length > 180) return null;
  if (
    trimmed.includes('\0') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    trimmed.startsWith('.')
  ) {
    return null;
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 ._\-()[\]+,@&']*$/.test(trimmed)) {
    return null;
  }
  const resolvedDir = path.resolve(baseDir);
  const baseWithSep = resolvedDir.endsWith(path.sep) ? resolvedDir : `${resolvedDir}${path.sep}`;
  const resolved = path.resolve(resolvedDir, trimmed);
  if (!resolved.startsWith(baseWithSep)) {
    return null;
  }
  if (fs.existsSync(resolved)) {
    try {
      const realBaseRaw = fs.realpathSync(resolvedDir);
      const realBase = realBaseRaw.endsWith(path.sep) ? realBaseRaw : `${realBaseRaw}${path.sep}`;
      const realTarget = fs.realpathSync(resolved);
      if (!realTarget.startsWith(realBase)) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return resolved;
}

export function resolveSafeProjectDataEntry(rawName: unknown): string | null {
  return resolveSafeProjectDataEntryInDir(DATA_DIR, rawName);
}

export interface VirtualCsvPart {
  absPath: string;
  relPath: string;
  start: number;
  rawEnd: number;
  end: number;
  padNewline: boolean;
  size: number;
  mtimeMs: number;
}

export async function collectFolderCsvFiles(
  folderPath: string,
  realBaseDir: string
): Promise<Array<{ absPath: string; relPath: string; size: number; mtimeMs: number }>> {
  const realBase = realBaseDir.endsWith(path.sep) ? realBaseDir : `${realBaseDir}${path.sep}`;
  const found: Array<{ absPath: string; relPath: string; size: number; mtimeMs: number }> = [];

  async function walk(curDir: string, relPrefix: string): Promise<void> {
    const entries = await fsp.readdir(curDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const abs = path.join(curDir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      try {
        const realTarget = await fsp.realpath(abs);
        if (!realTarget.startsWith(realBase)) continue;
        const st = await fsp.stat(abs);
        if (st.isDirectory()) {
          await walk(abs, rel);
        } else if (st.isFile() && /\.(csv|txt)$/i.test(entry.name) && st.size > 0) {
          found.push({
            absPath: abs,
            relPath: rel,
            size: st.size,
            mtimeMs: st.mtimeMs,
          });
        }
      } catch {
        // Skip unreadable entry
      }
    }
  }

  await walk(folderPath, '');
  found.sort((a, b) =>
    a.relPath.localeCompare(b.relPath, undefined, { numeric: true, sensitivity: 'base' })
  );
  return found;
}

export async function resolveVirtualPartsForEntry(
  entryPath: string,
  realBaseDir: string
): Promise<{
  kind: 'folder' | 'file';
  parts: VirtualCsvPart[];
  totalBytes: number;
  fileCount: number;
  latestMtimeMs: number;
} | null> {
  const realBase = realBaseDir.endsWith(path.sep) ? realBaseDir : `${realBaseDir}${path.sep}`;
  const realTarget = await fsp.realpath(entryPath);
  if (!realTarget.startsWith(realBase)) return null;

  const st = await fsp.stat(entryPath);
  if (st.isFile()) {
    return {
      kind: 'file',
      parts: [
        {
          absPath: entryPath,
          relPath: path.basename(entryPath),
          start: 0,
          rawEnd: st.size,
          end: st.size,
          padNewline: false,
          size: st.size,
          mtimeMs: st.mtimeMs,
        },
      ],
      totalBytes: st.size,
      fileCount: 1,
      latestMtimeMs: st.mtimeMs,
    };
  }

  if (!st.isDirectory()) return null;

  const rawFiles = await collectFolderCsvFiles(entryPath, realBaseDir);
  if (rawFiles.length === 0) return null;

  const parts: VirtualCsvPart[] = [];
  let cursor = 0;
  let latestMtimeMs = st.mtimeMs;

  for (let i = 0; i < rawFiles.length; i++) {
    const f = rawFiles[i];
    if (f.mtimeMs > latestMtimeMs) latestMtimeMs = f.mtimeMs;

    let padNewline = false;
    if (i < rawFiles.length - 1 && f.size > 0) {
      let fh: fsp.FileHandle | null = null;
      try {
        fh = await fsp.open(f.absPath, 'r');
        const tail = Buffer.allocUnsafe(1);
        const { bytesRead } = await fh.read(tail, 0, 1, f.size - 1);
        if (bytesRead === 1 && tail[0] !== 10) {
          padNewline = true;
        }
      } catch {
        // Ignore tail inspect error
      } finally {
        if (fh) await fh.close().catch(() => {});
      }
    }

    const start = cursor;
    const rawEnd = start + f.size;
    const end = rawEnd + (padNewline ? 1 : 0);
    parts.push({
      absPath: f.absPath,
      relPath: f.relPath,
      start,
      rawEnd,
      end,
      padNewline,
      size: f.size,
      mtimeMs: f.mtimeMs,
    });
    cursor = end;
  }

  return {
    kind: 'folder',
    parts,
    totalBytes: cursor,
    fileCount: rawFiles.length,
    latestMtimeMs,
  };
}

export async function readVirtualByteRange(
  parts: VirtualCsvPart[],
  start: number,
  end: number
): Promise<Buffer> {
  const length = Math.max(0, end - start);
  if (length === 0) return Buffer.alloc(0);

  const out = Buffer.allocUnsafe(length);
  let outPos = 0;

  for (const part of parts) {
    if (part.end <= start) continue;
    if (part.start >= end) break;

    const rawSliceStart = Math.max(part.start, start);
    const rawSliceEnd = Math.min(part.rawEnd, end);
    if (rawSliceEnd > rawSliceStart) {
      const fileOffset = rawSliceStart - part.start;
      const toRead = rawSliceEnd - rawSliceStart;
      let fh: fsp.FileHandle | null = null;
      try {
        fh = await fsp.open(part.absPath, 'r');
        let readInPart = 0;
        while (readInPart < toRead) {
          const { bytesRead } = await fh.read(
            out,
            outPos + readInPart,
            toRead - readInPart,
            fileOffset + readInPart
          );
          if (bytesRead === 0) break;
          readInPart += bytesRead;
        }
        outPos += readInPart;
      } finally {
        if (fh) await fh.close().catch(() => {});
      }
    }

    if (part.padNewline && start <= part.rawEnd && end > part.rawEnd) {
      out[outPos++] = 10;
    }
  }

  return outPos === length ? out : out.subarray(0, outPos);
}

export async function listProjectDataEntriesInDir(
  dataDir: string,
  meta: Record<string, string>
): Promise<
  Array<{
    name: string;
    kind: 'folder' | 'file';
    fileCount: number;
    sizeBytes: number;
    modifiedAt: number;
    timeframe?: string;
  }>
> {
  await fsp.mkdir(dataDir, { recursive: true });
  const entries = await fsp.readdir(dataDir, { withFileTypes: true });
  let realDataDir: string;
  try {
    realDataDir = await fsp.realpath(dataDir);
  } catch {
    realDataDir = dataDir;
  }
  const realBase = realDataDir.endsWith(path.sep) ? realDataDir : `${realDataDir}${path.sep}`;

  const items: Array<{
    name: string;
    kind: 'folder' | 'file';
    fileCount: number;
    sizeBytes: number;
    modifiedAt: number;
    timeframe?: string;
  }> = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const safePath = resolveSafeProjectDataEntryInDir(dataDir, entry.name);
    if (!safePath) continue;

    try {
      const realTarget = await fsp.realpath(safePath);
      if (!realTarget.startsWith(realBase)) continue;
      const st = await fsp.stat(safePath);
      const tf = meta[entry.name];
      const validTf = tf && ALLOWED_TIMEFRAMES.has(tf) ? tf : undefined;

      if (st.isDirectory()) {
        const resolved = await resolveVirtualPartsForEntry(safePath, realDataDir);
        if (!resolved || resolved.fileCount === 0) continue;
        items.push({
          name: entry.name,
          kind: 'folder',
          fileCount: resolved.fileCount,
          sizeBytes: resolved.totalBytes,
          modifiedAt: resolved.latestMtimeMs,
          timeframe: validTf,
        });
      } else if (st.isFile() && /\.(csv|txt)$/i.test(entry.name)) {
        items.push({
          name: entry.name,
          kind: 'file',
          fileCount: 1,
          sizeBytes: st.size,
          modifiedAt: st.mtimeMs,
          timeframe: validTf,
        });
      }
    } catch {
      // Skip unreadable entry
    }
  }

  items.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return items;
}

async function readTimeframeMeta(): Promise<Record<string, string>> {
  try {
    const raw = await fsp.readFile(META_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // Metadata sidecar is optional
  }
  return {};
}

async function writeTimeframeMetaEntry(fileName: string, timeframe: string): Promise<void> {
  if (!ALLOWED_TIMEFRAMES.has(timeframe)) return;
  const meta = await readTimeframeMeta();
  meta[fileName] = timeframe;
  await fsp.writeFile(META_FILE, JSON.stringify(meta, null, 2), 'utf8');
}

export function createProjectDataRouter(): express.Router {
  const router = express.Router();

  // List folders (containing CSV/TXT files) and direct CSV/TXT files inside the project's data/ directory
  router.get('/list', async (_req: Request, res: Response) => {
    try {
      const meta = await readTimeframeMeta();
      const files = await listProjectDataEntriesInDir(DATA_DIR, meta);
      res.json({ folder: 'data/', files });
    } catch {
      res.status(500).json({ error: 'Failed to inspect project data/ directory.' });
    }
  });

  // Save confirmed source timeframe for a data/ folder or CSV file
  router.post(
    '/set-timeframe',
    express.json({ limit: '64kb' }),
    async (req: Request, res: Response) => {
      const body = (req.body ?? {}) as { name?: unknown; timeframe?: unknown };
      const safePath = resolveSafeProjectDataEntry(body.name);
      if (!safePath || !fs.existsSync(safePath)) {
        res.status(400).json({ error: 'Invalid or missing data/ entry.' });
        return;
      }
      const timeframe = typeof body.timeframe === 'string' ? body.timeframe : '';
      if (!ALLOWED_TIMEFRAMES.has(timeframe)) {
        res.status(400).json({ error: 'Invalid timeframe.' });
        return;
      }
      try {
        await writeTimeframeMetaEntry(path.basename(safePath), timeframe);
        res.json({ ok: true, name: path.basename(safePath), timeframe });
      } catch {
        res.status(500).json({ error: 'Failed to save timeframe metadata.' });
      }
    }
  );

  // Read an arbitrary byte range [start, end) from a folder (all CSVs concatenated) or single CSV in data/
  router.get('/slice', async (req: Request, res: Response) => {
    const safePath = resolveSafeProjectDataEntry(req.query.name);
    if (!safePath) {
      res.status(400).json({ error: 'Invalid project data/ entry name.' });
      return;
    }

    try {
      if (!fs.existsSync(safePath)) {
        res.status(404).json({ error: 'Entry not found in data/.' });
        return;
      }

      const resolved = await resolveVirtualPartsForEntry(safePath, getRealDataDir());
      if (!resolved) {
        res.status(404).json({ error: 'No CSV files found inside this data/ folder.' });
        return;
      }

      const rawStart = Number(req.query.start ?? 0);
      const rawEnd = req.query.end !== undefined ? Number(req.query.end) : resolved.totalBytes;
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
        res.status(400).json({ error: 'Invalid byte range parameters.' });
        return;
      }

      const start = Math.max(0, Math.min(resolved.totalBytes, Math.floor(rawStart)));
      const end = Math.max(start, Math.min(resolved.totalBytes, Math.floor(rawEnd)));
      const length = end - start;
      if (length > MAX_SLICE_BYTES) {
        res.status(413).json({ error: 'Requested slice exceeds 32 MB limit.' });
        return;
      }

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      if (length === 0) {
        res.send(Buffer.alloc(0));
        return;
      }

      const chunk = await readVirtualByteRange(resolved.parts, start, end);
      res.send(chunk);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        res.status(404).json({ error: 'Project CSV entry not found in data/.' });
      } else {
        res.status(500).json({ error: 'Failed to read byte range from project data/.' });
      }
    }
  });

  // Save/append raw UTF-8 CSV bytes into data/<name>.csv in chunks (supports multi-million bar datasets)
  router.post(
    '/save-chunk',
    express.raw({ type: 'application/octet-stream', limit: '32mb' }),
    async (req: Request, res: Response) => {
      const safePath = resolveSafeProjectCsvPath(req.query.name);
      if (!safePath) {
        res.status(400).json({
          error:
            'Invalid filename. Use letters, numbers, spaces, dots, hyphens, or underscores ending in .csv.',
        });
        return;
      }

      const mode = req.query.mode === 'append' ? 'append' : 'overwrite';
      const timeframe = typeof req.query.timeframe === 'string' ? req.query.timeframe : '';
      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

      try {
        await fsp.mkdir(DATA_DIR, { recursive: true });
        if (mode === 'overwrite') {
          await fsp.writeFile(safePath, bodyBuf);
        } else {
          await fsp.appendFile(safePath, bodyBuf);
        }

        if (timeframe && ALLOWED_TIMEFRAMES.has(timeframe)) {
          await writeTimeframeMetaEntry(path.basename(safePath), timeframe);
        }

        const st = await fsp.stat(safePath);
        res.json({
          ok: true,
          name: path.basename(safePath),
          sizeBytes: st.size,
        });
      } catch {
        res.status(500).json({ error: 'Failed to write CSV file inside project data/ directory.' });
      }
    }
  );

  interface DriveImportJob {
    jobId: string;
    status: 'running' | 'done' | 'error' | 'cancelled';
    name: string;
    timeframe?: string;
    bytesWritten: number;
    totalBytes: number;
    pct: number | null;
    sizeBytes: number;
    error?: string;
    abortController: AbortController;
    createdAt: number;
    updatedAt: number;
  }

  const driveImportJobs = new Map<string, DriveImportJob>();

  function pruneOldDriveJobs(): void {
    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const [id, job] of driveImportJobs.entries()) {
      if (job.status !== 'running' && job.updatedAt < cutoff) {
        driveImportJobs.delete(id);
      }
    }
  }

  function isLikelyHtmlStart(buf: Buffer): boolean {
    const head = buf.subarray(0, Math.min(buf.length, 512)).toString('utf8').trimStart().toLowerCase();
    return (
      head.startsWith('<!doctype html') ||
      head.startsWith('<html') ||
      head.startsWith('<!--') && head.includes('<html')
    );
  }

  async function openPublicDriveStream(
    fileId: string,
    signal: AbortSignal,
    rangeStart = 0
  ): Promise<
    | { ok: true; response: globalThis.Response; resolvedUrl: string }
    | { ok: false; status: number; error: string }
  > {
    const initialUrl = buildDrivePublicDownloadUrl(fileId);
    const headers: Record<string, string> = {};
    if (rangeStart > 0) {
      headers.Range = `bytes=${rangeStart}-`;
    }

    let mediaRes = await fetch(initialUrl, {
      redirect: 'follow',
      headers,
      signal,
    });
    let resolvedUrl = initialUrl;

    const ct = (mediaRes.headers.get('content-type') ?? '').toLowerCase();
    if (rangeStart === 0 && mediaRes.ok && ct.includes('text/html') && mediaRes.body) {
      const htmlBuf = Buffer.from(await mediaRes.arrayBuffer());
      const html = htmlBuf.subarray(0, 262144).toString('utf8');
      const confirmedUrl = parseDriveVirusScanFormUrl(html, fileId);
      if (!confirmedUrl) {
        return {
          ok: false,
          status: 403,
          error:
            'This Google Drive file is private or requires permission. In Google Drive, set Share → "Anyone with the link", or open this app in a full browser tab to Sign in with Google.',
        };
      }
      resolvedUrl = confirmedUrl;
      mediaRes = await fetch(confirmedUrl, {
        redirect: 'follow',
        signal,
      });
    }

    const finalCt = (mediaRes.headers.get('content-type') ?? '').toLowerCase();
    if (mediaRes.status === 401 || mediaRes.status === 403 || finalCt.includes('text/html')) {
      return {
        ok: false,
        status: 403,
        error:
          'This Google Drive file is private or requires permission. In Google Drive, set Share → "Anyone with the link", or open this app in a full browser tab to Sign in with Google.',
      };
    }

    if (!mediaRes.ok || !mediaRes.body) {
      return {
        ok: false,
        status: mediaRes.status || 502,
        error: `Failed to download shared Google Drive file (HTTP ${mediaRes.status}).`,
      };
    }

    return { ok: true, response: mediaRes, resolvedUrl };
  }

  async function streamSinglePassToTemp(
    bodyStream: ReadableStream<Uint8Array>,
    tempPath: string,
    append: boolean,
    checkHtmlHeader: boolean,
    totalWrittenSoFar: number,
    onBytes: (delta: number) => void,
    signal: AbortSignal
  ): Promise<number> {
    let passBytes = 0;
    let checkedHeader = !checkHtmlHeader;
    let bytesSinceMemCheck = 0;
    const writeStream = fs.createWriteStream(tempPath, {
      flags: append ? 'a' : 'w',
      highWaterMark: 256 * 1024,
    });
    const nodeReadable = Readable.fromWeb(
      bodyStream as unknown as import('node:stream/web').ReadableStream<Uint8Array>
    );

    const onAbort = () => {
      nodeReadable.destroy(new Error('Google Drive import cancelled.'));
      writeStream.destroy();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    let streamError: unknown = null;
    writeStream.on('error', (err) => {
      streamError = err;
      nodeReadable.destroy(err);
    });

    try {
      for await (const rawChunk of nodeReadable) {
        if (signal.aborted) {
          throw new Error('Google Drive import cancelled.');
        }
        if (streamError) {
          throw streamError;
        }
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        if (!checkedHeader) {
          checkedHeader = true;
          if (isLikelyHtmlStart(chunk)) {
            throw new Error(
              'Google Drive returned an HTML page instead of CSV data. Set Share → "Anyone with the link" or sign in with Google.'
            );
          }
        }
        passBytes += chunk.length;
        bytesSinceMemCheck += chunk.length;
        onBytes(chunk.length);

        if (bytesSinceMemCheck >= 16 * 1024 * 1024) {
          bytesSinceMemCheck = 0;
          const mem = getContainerMemoryBudget();
          if (mem && mem.usedBytes > mem.limitBytes * 0.84) {
            const totalGb = ((totalWrittenSoFar + passBytes) / 1024 ** 3).toFixed(2);
            const limitGb = (mem.limitBytes / 1024 ** 3).toFixed(1);
            throw new Error(
              `CLOUD_CONTAINER_DISK_LIMIT: Preview container memory (${limitGb} GB total RAM/storage) nearly full after writing ${totalGb} GB. Use "Stream & Backtest Directly (No Disk Limit)" instead of saving to container data/.`
            );
          }
        }

        if (!writeStream.write(chunk)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              writeStream.off('error', onErr);
              resolve();
            };
            const onErr = (err: unknown) => {
              writeStream.off('drain', onDrain);
              reject(err);
            };
            writeStream.once('drain', onDrain);
            writeStream.once('error', onErr);
          });
        }
      }

      await new Promise<void>((resolve, reject) => {
        writeStream.once('finish', () => resolve());
        writeStream.once('error', (err) => reject(err));
        writeStream.end();
      });
    } finally {
      signal.removeEventListener('abort', onAbort);
      nodeReadable.destroy();
      writeStream.destroy();
    }

    return passBytes;
  }

  function startBackgroundDriveImport(params: {
    initialResponse: globalThis.Response;
    expectedTotalBytes: number;
    safePath: string;
    safeBase: string;
    timeframe: string;
    abortController: AbortController;
    openRangeResponse: (offset: number, signal: AbortSignal) => Promise<globalThis.Response | null>;
  }): DriveImportJob {
    pruneOldDriveJobs();
    const jobId = `drv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const tempName = `.importing_${jobId}.tmp`;
    const tempPath = path.resolve(DATA_DIR, tempName);
    const baseWithSep = DATA_DIR.endsWith(path.sep) ? DATA_DIR : `${DATA_DIR}${path.sep}`;
    if (!tempPath.startsWith(baseWithSep)) {
      throw new Error('Invalid staging path.');
    }

    const now = Date.now();
    const job: DriveImportJob = {
      jobId,
      status: 'running',
      name: params.safeBase,
      timeframe: params.timeframe || undefined,
      bytesWritten: 0,
      totalBytes: params.expectedTotalBytes,
      pct: params.expectedTotalBytes > 0 ? 0 : null,
      sizeBytes: 0,
      abortController: params.abortController,
      createdAt: now,
      updatedAt: now,
    };
    driveImportJobs.set(jobId, job);

    void (async () => {
      try {
        let currentRes: globalThis.Response | null = params.initialResponse;
        let appendMode = false;
        const MAX_RESUME_ATTEMPTS = 3;

        for (let attempt = 0; attempt <= MAX_RESUME_ATTEMPTS; attempt++) {
          if (job.abortController.signal.aborted) {
            throw new Error('Google Drive import cancelled.');
          }
          if (!currentRes || !currentRes.body) {
            throw new Error('Google Drive download stream was unavailable.');
          }

          if (attempt > 0 && currentRes.status === 200) {
            appendMode = false;
            job.bytesWritten = 0;
          }

          try {
            await streamSinglePassToTemp(
              currentRes.body,
              tempPath,
              appendMode,
              !appendMode,
              job.bytesWritten,
              (delta) => {
                job.bytesWritten += delta;
                job.updatedAt = Date.now();
                job.pct =
                  job.totalBytes > 0
                    ? Math.min(99, Math.round((job.bytesWritten / job.totalBytes) * 100))
                    : null;
              },
              job.abortController.signal
            );
          } catch (streamErr) {
            const errMsg = streamErr instanceof Error ? streamErr.message : '';
            if (
              job.abortController.signal.aborted ||
              attempt >= MAX_RESUME_ATTEMPTS ||
              job.bytesWritten === 0 ||
              errMsg.includes('CLOUD_CONTAINER_DISK_LIMIT')
            ) {
              throw streamErr;
            }
            await new Promise((r) => setTimeout(r, 450));
            currentRes = await params.openRangeResponse(
              job.bytesWritten,
              job.abortController.signal
            );
            appendMode = true;
            continue;
          }

          if (
            job.totalBytes > 0 &&
            job.bytesWritten < job.totalBytes &&
            attempt < MAX_RESUME_ATTEMPTS &&
            !job.abortController.signal.aborted
          ) {
            await new Promise((r) => setTimeout(r, 450));
            currentRes = await params.openRangeResponse(
              job.bytesWritten,
              job.abortController.signal
            );
            appendMode = true;
            continue;
          }
          break;
        }

        if (job.abortController.signal.aborted) {
          throw new Error('Google Drive import cancelled.');
        }

        if (job.bytesWritten <= 0) {
          throw new Error('Downloaded Google Drive file was empty (0 bytes).');
        }

        if (job.totalBytes > 0 && job.bytesWritten < job.totalBytes) {
          throw new Error(
            `Google Drive transfer stopped early (${job.bytesWritten.toLocaleString()} of ${job.totalBytes.toLocaleString()} bytes received). Please retry.`
          );
        }

        await fsp.rename(tempPath, params.safePath);
        if (params.timeframe) {
          await writeTimeframeMetaEntry(params.safeBase, params.timeframe);
        }
        const finalStat = await fsp.stat(params.safePath);

        job.status = 'done';
        job.bytesWritten = finalStat.size;
        job.sizeBytes = finalStat.size;
        job.totalBytes = job.totalBytes > 0 ? job.totalBytes : finalStat.size;
        job.pct = 100;
        job.updatedAt = Date.now();
      } catch (err) {
        await fsp.unlink(tempPath).catch(() => {});
        if (job.abortController.signal.aborted) {
          job.status = 'cancelled';
          job.error = 'Google Drive import cancelled.';
        } else {
          job.status = 'error';
          job.error =
            err instanceof Error ? err.message : 'Failed to import CSV file from Google Drive.';
        }
        job.updatedAt = Date.now();
      }
    })();

    return job;
  }

  interface DriveSliceSession {
    sessionId: string;
    url: string;
    accessToken?: string;
    name: string;
    sizeBytes: number;
    createdAt: number;
  }

  const driveSliceSessions = new Map<string, DriveSliceSession>();

  function pruneOldSliceSessions(): void {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [id, sess] of driveSliceSessions.entries()) {
      if (sess.createdAt < cutoff) {
        driveSliceSessions.delete(id);
      }
    }
  }

  // Probe a Google Drive file for direct byte-range streaming (uses zero container disk!)
  router.post(
    '/drive-probe',
    express.json({ limit: '64kb' }),
    async (req: Request, res: Response) => {
      pruneOldSliceSessions();
      const body = (req.body ?? {}) as {
        mode?: unknown;
        fileIdOrUrl?: unknown;
        targetName?: unknown;
      };
      const mode = body.mode === 'oauth' ? 'oauth' : 'link';
      const fileId = extractDriveFileId(body.fileIdOrUrl);
      if (!fileId) {
        res.status(400).json({ error: 'Invalid Google Drive link or file ID.' });
        return;
      }

      if (mode === 'oauth') {
        const authHeader = req.headers.authorization ?? '';
        const bearerMatch = authHeader.match(/^Bearer\s+([^\s]+)$/i);
        const accessToken = bearerMatch?.[1]?.trim() ?? '';
        if (!accessToken) {
          res.status(401).json({ error: 'Google sign-in is required for private Drive files.' });
          return;
        }
        try {
          const metaRes = await fetch(buildDriveFileMetaUrl(fileId));
          void metaRes;
        } catch {
          // handled below
        }
        try {
          const metaRes = await fetch(buildDriveFileMetaUrl(fileId), {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (metaRes.status === 401) {
            res.status(401).json({ error: 'Google Drive authorization expired. Please sign in again.' });
            return;
          }
          if (!metaRes.ok) {
            res.status(metaRes.status).json({ error: `Google Drive metadata failed (HTTP ${metaRes.status}).` });
            return;
          }
          const meta = (await metaRes.json()) as {
            name?: string;
            size?: string;
            mimeType?: string;
          };
          if (meta.mimeType && meta.mimeType.startsWith('application/vnd.google-apps.')) {
            res.status(400).json({
              error: 'Selected file is a native Google Doc/Sheet. Export it as CSV in Drive first.',
            });
            return;
          }
          const sizeBytes = meta.size ? Number(meta.size) : 0;
          if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
            res.status(400).json({ error: 'Unable to determine Google Drive file size.' });
            return;
          }
          const sessionId = `drvs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
          const name =
            typeof body.targetName === 'string' && body.targetName.trim()
              ? body.targetName.trim()
              : meta.name || `Drive_${fileId.slice(0, 10)}.csv`;
          driveSliceSessions.set(sessionId, {
            sessionId,
            url: buildDriveFileMediaUrl(fileId),
            accessToken,
            name,
            sizeBytes,
            createdAt: Date.now(),
          });
          res.json({ sessionId, name, sizeBytes });
        } catch (err) {
          res.status(500).json({
            error: err instanceof Error ? err.message : 'Failed to inspect Google Drive file.',
          });
        }
        return;
      }

      // Public / Anyone with the link probe
      const ac = new AbortController();
      try {
        const opened = await openPublicDriveStream(fileId, ac.signal, 0);
        if (!opened.ok) {
          res.status(opened.status).json({ error: opened.error });
          return;
        }
        await opened.response.body?.cancel().catch(() => {});

        // Probe exact size + Range support with a 1-byte Range request
        const rangeProbe = await fetch(opened.resolvedUrl, {
          redirect: 'follow',
          headers: { Range: 'bytes=0-0' },
          signal: ac.signal,
        });
        const probeCt = (rangeProbe.headers.get('content-type') ?? '').toLowerCase();
        await rangeProbe.body?.cancel().catch(() => {});
        if (!rangeProbe.ok || probeCt.includes('text/html')) {
          res.status(403).json({
            error: 'Could not read byte ranges from this shared Drive link. Ensure Share → "Anyone with the link" is enabled.',
          });
          return;
        }

        const totalFromRange = parseContentRangeTotalBytes(rangeProbe.headers.get('content-range'));
        const totalFromHeader = Number(opened.response.headers.get('content-length') ?? 0);
        const sizeBytes =
          totalFromRange > 0
            ? totalFromRange
            : Number.isFinite(totalFromHeader) && totalFromHeader > 0
            ? totalFromHeader
            : 0;

        if (sizeBytes <= 0) {
          res.status(400).json({
            error: 'Google Drive did not report the file size for byte-range streaming.',
          });
          return;
        }

        if (rangeProbe.status !== 206 && sizeBytes > MAX_SLICE_BYTES) {
          res.status(413).json({
            error:
              'Google Drive did not allow byte-range requests on this public link for a >32 MB file. Sign in via the Google Account tab (in a full browser tab) to stream 7+ GB files directly.',
          });
          return;
        }

        const sessionId = `drvs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        const name =
          typeof body.targetName === 'string' && body.targetName.trim()
            ? body.targetName.trim()
            : `Drive_${fileId.slice(0, 10)}.csv`;
        driveSliceSessions.set(sessionId, {
          sessionId,
          url: opened.resolvedUrl,
          name,
          sizeBytes,
          createdAt: Date.now(),
        });
        res.json({ sessionId, name, sizeBytes });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to probe Google Drive link.',
        });
      }
    }
  );

  // Proxy an arbitrary byte range [start, end) from a probed Google Drive file (zero server disk used)
  router.get('/drive-slice', async (req: Request, res: Response) => {
    const sessionId = String(req.query.sessionId ?? '').trim();
    const session = driveSliceSessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Drive streaming session expired. Please reopen from Drive.' });
      return;
    }

    const rawStart = Number(req.query.start ?? 0);
    const rawEnd = req.query.end !== undefined ? Number(req.query.end) : session.sizeBytes;
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
      res.status(400).json({ error: 'Invalid byte range.' });
      return;
    }
    const start = Math.max(0, Math.min(session.sizeBytes, Math.floor(rawStart)));
    const end = Math.max(start, Math.min(session.sizeBytes, Math.floor(rawEnd)));
    const length = end - start;
    if (length > MAX_SLICE_BYTES) {
      res.status(413).json({ error: 'Requested Drive slice exceeds 32 MB.' });
      return;
    }
    if (length === 0) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.send(Buffer.alloc(0));
      return;
    }

    try {
      const headers: Record<string, string> = {
        Range: `bytes=${start}-${end - 1}`,
      };
      if (session.accessToken) {
        headers.Authorization = `Bearer ${session.accessToken}`;
      }
      const upstream = await fetch(session.url, {
        redirect: 'follow',
        headers,
      });
      if (upstream.status === 401) {
        res.status(401).json({ error: 'Google Drive session expired. Please sign in again.' });
        return;
      }
      const ct = (upstream.headers.get('content-type') ?? '').toLowerCase();
      if (!upstream.ok || !upstream.body || ct.includes('text/html')) {
        await upstream.body?.cancel().catch(() => {});
        res.status(upstream.status || 502).json({
          error: `Google Drive slice read failed (HTTP ${upstream.status}).`,
        });
        return;
      }

      if (upstream.status === 200) {
        const cl = Number(upstream.headers.get('content-length') ?? 0);
        if (cl > MAX_SLICE_BYTES || session.sizeBytes > MAX_SLICE_BYTES) {
          await upstream.body.cancel().catch(() => {});
          res.status(413).json({
            error: 'Drive ignored Range header on large file; sign in via Google Account for range streaming.',
          });
          return;
        }
        const full = Buffer.from(await upstream.arrayBuffer());
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.send(full.subarray(start, end));
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf.length > length ? buf.subarray(0, length) : buf);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Drive byte slice.',
      });
    }
  });

  // Poll status of an active/completed Drive import job (avoids reverse-proxy POST stream timeouts)
  router.get('/import-status/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId ?? '').trim();
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(jobId)) {
      res.status(400).json({ error: 'Invalid Drive import job ID.' });
      return;
    }
    const job = driveImportJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Drive import job not found or expired.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      jobId: job.jobId,
      status: job.status,
      name: job.name,
      timeframe: job.timeframe,
      bytesWritten: job.bytesWritten,
      totalBytes: job.totalBytes,
      pct: job.pct,
      sizeBytes: job.sizeBytes,
      error: job.error,
    });
  });

  // Cancel an active Drive import job
  router.post('/import-cancel/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId ?? '').trim();
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(jobId)) {
      res.status(400).json({ error: 'Invalid Drive import job ID.' });
      return;
    }
    const job = driveImportJobs.get(jobId);
    if (!job) {
      res.json({ ok: true });
      return;
    }
    job.abortController.abort();
    res.json({ ok: true });
  });

  // Start background import of a selected Google Drive CSV into project data/<name>.csv (supports multi-GB files)
  router.post(
    '/import-from-drive',
    express.json({ limit: '64kb' }),
    async (req: Request, res: Response) => {
      const authHeader = req.headers.authorization ?? '';
      const bearerMatch = authHeader.match(/^Bearer\s+([^\s]+)$/i);
      const accessToken = bearerMatch?.[1]?.trim() ?? '';
      if (!accessToken) {
        res.status(401).json({ error: 'Google sign-in is required to import from Drive.' });
        return;
      }

      const body = (req.body ?? {}) as {
        fileId?: unknown;
        targetName?: unknown;
        timeframe?: unknown;
        overwriteConfirmed?: unknown;
      };

      if (!isValidDriveFileId(body.fileId)) {
        res.status(400).json({ error: 'Invalid Google Drive file ID.' });
        return;
      }
      const fileId = body.fileId.trim();

      const safePath = resolveSafeProjectCsvPath(body.targetName);
      if (!safePath) {
        res.status(400).json({
          error:
            'Invalid target filename. Use letters, numbers, spaces, dots, hyphens, or underscores ending in .csv or .txt.',
        });
        return;
      }

      const timeframe =
        typeof body.timeframe === 'string' && ALLOWED_TIMEFRAMES.has(body.timeframe)
          ? body.timeframe
          : '';
      const overwriteConfirmed = body.overwriteConfirmed === true;

      try {
        await fsp.mkdir(DATA_DIR, { recursive: true });
        if (!overwriteConfirmed && fs.existsSync(safePath)) {
          const existing = await fsp.stat(safePath);
          res.status(409).json({
            exists: true,
            name: path.basename(safePath),
            existingSizeBytes: existing.size,
            error: `File data/${path.basename(safePath)} already exists.`,
          });
          return;
        }
      } catch {
        res.status(500).json({ error: 'Failed to inspect project data/ directory.' });
        return;
      }

      const safeBase = path.basename(safePath);
      const abortController = new AbortController();

      try {
        // 1. Check Drive file metadata first for exact totalBytes & Google Workspace doc guard
        const metaRes = await fetch(buildDriveFileMetaUrl(fileId), {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: abortController.signal,
        });
        if (metaRes.status === 401) {
          res.status(401).json({ error: 'Google Drive authorization expired. Please sign in again.' });
          return;
        }
        if (!metaRes.ok) {
          res.status(metaRes.status).json({
            error: `Google Drive refused metadata read (HTTP ${metaRes.status}).`,
          });
          return;
        }
        const meta = (await metaRes.json()) as {
          id?: string;
          name?: string;
          size?: string;
          mimeType?: string;
        };
        if (meta.mimeType && meta.mimeType.startsWith('application/vnd.google-apps.')) {
          res.status(400).json({
            error:
              'Selected file is a native Google Doc/Sheet rather than a raw CSV file. Export it as CSV in Drive first.',
          });
          return;
        }
        const totalBytes = meta.size ? Number(meta.size) : 0;

        // 2. Open Drive media stream
        const mediaRes = await fetch(buildDriveFileMediaUrl(fileId), {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: abortController.signal,
        });
        if (mediaRes.status === 401) {
          res.status(401).json({ error: 'Google Drive authorization expired. Please sign in again.' });
          return;
        }
        if (!mediaRes.ok || !mediaRes.body) {
          res.status(mediaRes.status || 502).json({
            error: `Failed to download file stream from Google Drive (HTTP ${mediaRes.status}).`,
          });
          return;
        }

        const headerBytes = Number(mediaRes.headers.get('content-length') ?? 0);
        const expectedTotalBytes =
          Number.isFinite(totalBytes) && totalBytes > 0
            ? totalBytes
            : Number.isFinite(headerBytes) && headerBytes > 0
            ? headerBytes
            : 0;

        const memBudget = getContainerMemoryBudget();
        if (memBudget && expectedTotalBytes > memBudget.safeWriteLimitBytes) {
          await mediaRes.body.cancel().catch(() => {});
          const fileGb = (expectedTotalBytes / 1024 ** 3).toFixed(2);
          const safeGb = (memBudget.safeWriteLimitBytes / 1024 ** 3).toFixed(2);
          res.status(413).json({
            code: 'CLOUD_CONTAINER_DISK_LIMIT',
            error: `This Drive file (${fileGb} GB) exceeds the Preview container's remaining RAM/disk budget (${safeGb} GB). Click "Stream & Backtest Directly (No Disk Limit)" to load all years straight from Google Drive without saving the full file into container RAM, or run locally on your PC to save it into data/.`,
          });
          return;
        }

        const job = startBackgroundDriveImport({
          initialResponse: mediaRes,
          expectedTotalBytes,
          safePath,
          safeBase,
          timeframe,
          abortController,
          openRangeResponse: async (offset, signal) => {
            const r = await fetch(buildDriveFileMediaUrl(fileId), {
              headers: {
                Authorization: `Bearer ${accessToken}`,
                Range: `bytes=${offset}-`,
              },
              signal,
            });
            return r.ok && r.body ? r : null;
          },
        });

        res.json({
          status: 'started',
          jobId: job.jobId,
          name: job.name,
          totalBytes: job.totalBytes,
          timeframe: job.timeframe,
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to start Google Drive import.';
        res.status(500).json({ error: msg });
      }
    }
  );

  // Start background import of a public / "Anyone with the link" Google Drive CSV into project data/<name>.csv
  router.post(
    '/import-from-drive-link',
    express.json({ limit: '64kb' }),
    async (req: Request, res: Response) => {
      const body = (req.body ?? {}) as {
        fileIdOrUrl?: unknown;
        targetName?: unknown;
        timeframe?: unknown;
        overwriteConfirmed?: unknown;
      };

      const fileId = extractDriveFileId(body.fileIdOrUrl);
      if (!fileId) {
        res.status(400).json({
          error:
            'Invalid Google Drive link or file ID. Paste a link like https://drive.google.com/file/d/.../view or the Drive File ID.',
        });
        return;
      }

      const safePath = resolveSafeProjectCsvPath(body.targetName);
      if (!safePath) {
        res.status(400).json({
          error:
            'Invalid target filename. Use letters, numbers, spaces, dots, hyphens, or underscores ending in .csv or .txt.',
        });
        return;
      }

      const timeframe =
        typeof body.timeframe === 'string' && ALLOWED_TIMEFRAMES.has(body.timeframe)
          ? body.timeframe
          : '';
      const overwriteConfirmed = body.overwriteConfirmed === true;

      try {
        await fsp.mkdir(DATA_DIR, { recursive: true });
        if (!overwriteConfirmed && fs.existsSync(safePath)) {
          const existing = await fsp.stat(safePath);
          res.status(409).json({
            exists: true,
            name: path.basename(safePath),
            existingSizeBytes: existing.size,
            error: `File data/${path.basename(safePath)} already exists.`,
          });
          return;
        }
      } catch {
        res.status(500).json({ error: 'Failed to inspect project data/ directory.' });
        return;
      }

      const safeBase = path.basename(safePath);
      const abortController = new AbortController();

      try {
        const opened = await openPublicDriveStream(fileId, abortController.signal, 0);
        if (!opened.ok) {
          res.status(opened.status).json({ error: opened.error });
          return;
        }

        const headerBytes = Number(opened.response.headers.get('content-length') ?? 0);
        const expectedTotalBytes =
          Number.isFinite(headerBytes) && headerBytes > 0 ? headerBytes : 0;
        const confirmedUrl = opened.resolvedUrl;

        const memBudget = getContainerMemoryBudget();
        if (memBudget && expectedTotalBytes > memBudget.safeWriteLimitBytes) {
          await opened.response.body?.cancel().catch(() => {});
          const fileGb = (expectedTotalBytes / 1024 ** 3).toFixed(2);
          const safeGb = (memBudget.safeWriteLimitBytes / 1024 ** 3).toFixed(2);
          res.status(413).json({
            code: 'CLOUD_CONTAINER_DISK_LIMIT',
            error: `This Drive file (${fileGb} GB) exceeds the Preview container's remaining RAM/disk budget (${safeGb} GB). Click "Stream & Backtest Directly (No Disk Limit)" to load all years straight from Google Drive without saving the full file into container RAM, or run locally on your PC to save it into data/.`,
          });
          return;
        }

        const job = startBackgroundDriveImport({
          initialResponse: opened.response,
          expectedTotalBytes,
          safePath,
          safeBase,
          timeframe,
          abortController,
          openRangeResponse: async (offset, signal) => {
            const r = await fetch(confirmedUrl, {
              redirect: 'follow',
              headers: { Range: `bytes=${offset}-` },
              signal,
            });
            const ct = (r.headers.get('content-type') ?? '').toLowerCase();
            if (!r.ok || !r.body || ct.includes('text/html')) return null;
            return r;
          },
        });

        res.json({
          status: 'started',
          jobId: job.jobId,
          name: job.name,
          totalBytes: job.totalBytes,
          timeframe: job.timeframe,
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to start Google Drive link import.';
        res.status(500).json({ error: msg });
      }
    }
  );

  return router;
}

async function startServer() {
  const app = express();
  app.use('/api/project-data', createProjectDataRouter());

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const isCloudPreview = Boolean(
      process.env.K_SERVICE || process.env.APP_URL || process.env.DISABLE_HMR === 'true'
    );
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isCloudPreview ? false : undefined,
        watch: isCloudPreview
          ? null
          : {
              ignored: ['**/data/**', '**/.importing_*.tmp'],
            },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`QuantForge Terminal running at http://localhost:${PORT}`);
  });
}

const normalizeEntryPath = (p: string) => {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
