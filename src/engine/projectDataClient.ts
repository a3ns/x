import type { ByteReadableSource } from './largeCsvEngine';
import type { TimeframeId } from './timeframe';
import type { ParsedDataset } from './types';

export interface ProjectDataFileMeta {
  name: string;
  kind?: 'folder' | 'file';
  fileCount?: number;
  sizeBytes: number;
  modifiedAt: number;
  timeframe?: TimeframeId;
  localFiles?: File[];
}

export interface ProjectFileDescriptor {
  name: string;
  size: number;
  origin: string;
  fileCount?: number;
  driveSessionId?: string;
}

export interface PickedDirectoryFileLike {
  name: string;
  size: number;
  lastModified?: number;
  webkitRelativePath?: string;
}

/**
 * Groups files selected via a browser directory picker into folder entries showing just the folder name.
 * If subfolders contain CSVs, each subfolder becomes its own folder entry; otherwise the root picked folder is listed.
 */
export function groupPickedDirectoryFiles<T extends PickedDirectoryFileLike>(
  fileList: Iterable<T>
): Array<Omit<ProjectDataFileMeta, 'localFiles'> & { localFiles: T[] }> {
  const groups = new Map<string, { files: T[]; rels: Map<T, string> }>();

  for (const file of fileList) {
    if (!file || file.size <= 0) continue;
    const rawRel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    const parts = rawRel.split('/').filter(Boolean);
    if (parts.length === 0) continue;
    if (parts.some((p) => p.startsWith('.'))) continue;
    if (!/\.(csv|txt)$/i.test(file.name)) continue;

    const folderName = parts.length >= 3 ? parts[1] : parts.length === 2 ? parts[0] : 'Local Folder';
    let grp = groups.get(folderName);
    if (!grp) {
      grp = { files: [], rels: new Map() };
      groups.set(folderName, grp);
    }
    grp.files.push(file);
    grp.rels.set(file, rawRel);
  }

  const result: Array<Omit<ProjectDataFileMeta, 'localFiles'> & { localFiles: T[] }> = [];
  for (const [folderName, grp] of groups.entries()) {
    grp.files.sort((a, b) =>
      (grp.rels.get(a) ?? a.name).localeCompare(grp.rels.get(b) ?? b.name, undefined, {
        numeric: true,
        sensitivity: 'base',
      })
    );
    let sizeBytes = 0;
    let modifiedAt = 0;
    for (const f of grp.files) {
      sizeBytes += f.size;
      if ((f.lastModified ?? 0) > modifiedAt) {
        modifiedAt = f.lastModified ?? 0;
      }
    }
    result.push({
      name: folderName,
      kind: 'folder',
      fileCount: grp.files.length,
      sizeBytes,
      modifiedAt: modifiedAt || Date.now(),
      localFiles: grp.files,
    });
  }

  result.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return result;
}

export function sanitizeProjectCsvName(rawName: string): string {
  const base = rawName
    .trim()
    .replace(/[/\\]+/g, '_')
    .replace(/\.\.+/g, '.')
    .replace(/[^a-zA-Z0-9 ._-]/g, '_')
    .replace(/^\.+/, '');
  const cleaned = base || 'QuantForge_Candles';
  return /\.(csv|txt)$/i.test(cleaned) ? cleaned : `${cleaned}.csv`;
}

export function createProjectDataByteSource(
  fileName: string,
  fileSize: number,
  baseOrigin?: string,
  driveSessionId?: string
): ByteReadableSource {
  const origin =
    baseOrigin ??
    (typeof self !== 'undefined' && self.location?.origin ? self.location.origin : '');
  const baseUrl = driveSessionId
    ? `${origin}/api/project-data/drive-slice`
    : `${origin}/api/project-data/slice`;

  return {
    name: fileName,
    size: fileSize,
    slice(start = 0, end = fileSize) {
      const safeStart = Math.max(0, Math.min(fileSize, Math.floor(start)));
      const safeEnd = Math.max(safeStart, Math.min(fileSize, Math.floor(end)));
      return {
        async arrayBuffer(): Promise<ArrayBuffer> {
          if (safeEnd <= safeStart) return new ArrayBuffer(0);
          const url = driveSessionId
            ? `${baseUrl}?sessionId=${encodeURIComponent(driveSessionId)}&start=${safeStart}&end=${safeEnd}`
            : `${baseUrl}?name=${encodeURIComponent(fileName)}&start=${safeStart}&end=${safeEnd}`;
          const res = await fetch(url);
          if (!res.ok) {
            let msg = `Failed to read ${fileName} (${res.status}).`;
            try {
              const j = (await res.json()) as { error?: string };
              if (j.error) msg = j.error;
            } catch {
              // ignore
            }
            throw new Error(msg);
          }
          return res.arrayBuffer();
        },
      };
    },
  };
}

const IS_STATIC_HOST =
  typeof import.meta !== 'undefined' &&
  Boolean((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_STATIC_HOST === 'true');

export async function listProjectDataFiles(): Promise<{
  available: boolean;
  files: ProjectDataFileMeta[];
}> {
  if (IS_STATIC_HOST) {
    return { available: false, files: [] };
  }
  try {
    const res = await fetch('/api/project-data/list', { cache: 'no-store' });
    if (!res.ok) return { available: false, files: [] };
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { available: false, files: [] };
    const body = (await res.json()) as { files?: ProjectDataFileMeta[] };
    return {
      available: true,
      files: Array.isArray(body.files) ? body.files : [],
    };
  } catch {
    return { available: false, files: [] };
  }
}

export async function saveProjectEntryTimeframe(
  name: string,
  timeframe: TimeframeId
): Promise<void> {
  if (IS_STATIC_HOST) return;
  try {
    await fetch('/api/project-data/set-timeframe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, timeframe }),
    });
  } catch {
    // Non-fatal if metadata write is skipped
  }
}

export async function readFullProjectCsvText(
  fileName: string,
  fileSize: number,
  baseOrigin?: string,
  driveSessionId?: string
): Promise<string> {
  const src = createProjectDataByteSource(fileName, fileSize, baseOrigin, driveSessionId);
  const chunkLimit = 16 * 1024 * 1024;
  if (fileSize <= chunkLimit) {
    const ab = await src.slice(0, fileSize).arrayBuffer();
    return new TextDecoder('utf-8').decode(ab);
  }
  const decoder = new TextDecoder('utf-8');
  const parts: string[] = [];
  for (let offset = 0; offset < fileSize; offset += chunkLimit) {
    const end = Math.min(fileSize, offset + chunkLimit);
    const ab = await src.slice(offset, end).arrayBuffer();
    parts.push(decoder.decode(new Uint8Array(ab), { stream: end < fileSize }));
  }
  return parts.join('');
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatCsvUtcTimestamp(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  return `${d.getUTCFullYear()}.${pad2(d.getUTCMonth() + 1)}.${pad2(d.getUTCDate())} ${pad2(
    d.getUTCHours()
  )}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

/**
 * Streams any loaded ParsedDataset directly into `data/<name>.csv` in 50k-row chunks
 * so multi-million-bar datasets save cleanly with ~3 MB peak RAM and become usable by anyone with the project.
 */
export async function saveDatasetToProjectDataFolder(
  dataset: ParsedDataset,
  confirmedTimeframe: TimeframeId,
  customName: string,
  onProgress?: (pct: number) => void
): Promise<{ name: string; sizeBytes: number }> {
  const safeFileName = sanitizeProjectCsvName(customName || dataset.name);
  const candles = dataset.candles;
  const total = candles.length;
  const precision = Math.max(0, Math.min(8, dataset.precision ?? 5));
  const CHUNK_ROWS = 50_000;
  const encoder = new TextEncoder();

  let finalSizeBytes = 0;
  const numChunks = Math.max(1, Math.ceil(total / CHUNK_ROWS));

  for (let cIdx = 0; cIdx < numChunks; cIdx++) {
    const start = cIdx * CHUNK_ROWS;
    const end = Math.min(total, start + CHUNK_ROWS);
    const lines: string[] = [];
    if (cIdx === 0) {
      lines.push('Time (UTC),Open,High,Low,Close,Volume');
    }
    for (let i = start; i < end; i++) {
      const c = candles[i];
      lines.push(
        `${formatCsvUtcTimestamp(c.time)},${c.open.toFixed(precision)},${c.high.toFixed(
          precision
        )},${c.low.toFixed(precision)},${c.close.toFixed(precision)},${c.volume}`
      );
    }
    const payloadStr = `${lines.join('\n')}\n`;
    const bytes = encoder.encode(payloadStr);
    const mode = cIdx === 0 ? 'overwrite' : 'append';
    const tfParam =
      cIdx === numChunks - 1 ? `&timeframe=${encodeURIComponent(confirmedTimeframe)}` : '';
    const res = await fetch(
      `/api/project-data/save-chunk?name=${encodeURIComponent(safeFileName)}&mode=${mode}${tfParam}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes,
      }
    );
    if (!res.ok) {
      let msg = `Failed to save ${safeFileName} to project data/ folder.`;
      try {
        const j = (await res.json()) as { error?: string };
        if (j.error) msg = j.error;
      } catch {
        // Keep default message
      }
      throw new Error(msg);
    }
    const data = (await res.json()) as { name: string; sizeBytes: number };
    finalSizeBytes = data.sizeBytes;
    if (onProgress) {
      onProgress(Math.round(((cIdx + 1) / numChunks) * 100));
    }
  }

  return { name: safeFileName, sizeBytes: finalSizeBytes };
}
