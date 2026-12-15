import type { Candle, ParsedDataset } from './types';
import type { TimeframeId } from './timeframe';

const DB_NAME = 'QuantForgeCandleLibrary';
const DB_VERSION = 2;
const STORE_META = 'datasetMeta';
const STORE_DATA = 'datasetColumns'; // Legacy v1 single-blob records
const STORE_CHUNKS = 'datasetChunks'; // v2 chunked records (500k bars/chunk = 24 MB)
const CHUNK_ROWS = 500_000;
const OPFS_DIR = 'quantforge_candles';
export const MAX_LIBRARY_BARS = 12_000_000;

export interface SavedDatasetMeta {
  id: string;
  name: string;
  timeframe: TimeframeId;
  candleCount: number;
  startTime: number;
  endTime: number;
  mintick: number;
  precision: number;
  approxBytes: number;
  savedAt: number;
  storageBackend?: 'opfs' | 'idb-chunked' | 'idb-v1';
  chunkCount?: number;
}

export function reconcileSavedDatasetMeta(
  meta: SavedDatasetMeta,
  actualCount: number,
  actualStartTime: number,
  actualEndTime: number,
  actualBytes: number
): { meta: SavedDatasetMeta; changed: boolean } {
  const safeCount = Math.max(0, Math.floor(actualCount));
  const safeBytes = Math.max(0, Math.floor(actualBytes));
  const safeStart = Number.isFinite(actualStartTime) ? actualStartTime : meta.startTime;
  const safeEnd = Number.isFinite(actualEndTime) ? actualEndTime : meta.endTime;

  const changed =
    safeCount !== meta.candleCount ||
    safeStart !== meta.startTime ||
    safeEnd !== meta.endTime ||
    safeBytes !== meta.approxBytes;

  if (!changed) {
    return { meta, changed: false };
  }

  return {
    meta: {
      ...meta,
      candleCount: safeCount,
      startTime: safeStart,
      endTime: safeEnd,
      approxBytes: safeBytes,
    },
    changed: true,
  };
}

interface StoredDatasetColumns {
  id: string;
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

interface StoredDatasetChunk {
  key: string; // `${id}:${chunkIdx}`
  id: string;
  chunkIdx: number;
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

export function isCandleLibrarySupported(): boolean {
  return typeof indexedDB !== 'undefined';
}

function isOpfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function'
  );
}

async function getOpfsDir(): Promise<FileSystemDirectoryHandle | null> {
  if (!isOpfsSupported()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_DIR, { create: true });
  } catch {
    return null;
  }
}

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isCandleLibrarySupported()) {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DATA)) {
        db.createObjectStore(STORE_DATA, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
        const chunkStore = db.createObjectStore(STORE_CHUNKS, { keyPath: 'key' });
        chunkStore.createIndex('byDatasetId', 'id', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open saved CSV library.'));
  });
}

async function probeOpfsBounds(
  id: string
): Promise<{ candleCount: number; startTime: number; endTime: number; approxBytes: number } | null> {
  const dir = await getOpfsDir();
  if (!dir) return null;
  try {
    const fileHandle = await dir.getFileHandle(`${id}.bin`, { create: false });
    const file = await fileHandle.getFile();
    const totalRows = Math.floor(file.size / 48);
    if (totalRows <= 0) return null;

    const usableRows = Math.min(MAX_LIBRARY_BARS, totalRows);
    const firstBuf = await file.slice(0, 48).arrayBuffer();
    const firstFloats = new Float64Array(firstBuf);
    const lastOffset = (usableRows - 1) * 48;
    const lastBuf =
      lastOffset === 0 ? firstBuf : await file.slice(lastOffset, lastOffset + 48).arrayBuffer();
    const lastFloats = new Float64Array(lastBuf);

    return {
      candleCount: usableRows,
      startTime: firstFloats[0],
      endTime: lastFloats[0],
      approxBytes: usableRows * 48,
    };
  } catch {
    return null;
  }
}

async function putMetaToDb(db: IDBDatabase, meta: SavedDatasetMeta): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put(meta);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to update dataset metadata.'));
  });
}

export async function listSavedDatasets(): Promise<SavedDatasetMeta[]> {
  if (!isCandleLibrarySupported()) return [];
  const db = await openLibraryDb();
  try {
    const rawList = await new Promise<SavedDatasetMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const store = tx.objectStore(STORE_META);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as SavedDatasetMeta[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list saved datasets.'));
    });

    const reconciledList: SavedDatasetMeta[] = [];
    for (const meta of rawList) {
      if (meta.storageBackend === 'opfs') {
        const bounds = await probeOpfsBounds(meta.id);
        if (bounds) {
          const { meta: updated, changed } = reconcileSavedDatasetMeta(
            meta,
            bounds.candleCount,
            bounds.startTime,
            bounds.endTime,
            bounds.approxBytes
          );
          if (changed) {
            await putMetaToDb(db, updated).catch(() => undefined);
          }
          reconciledList.push(updated);
          continue;
        }
      }
      reconciledList.push(meta);
    }

    reconciledList.sort((a, b) => b.savedAt - a.savedAt);
    return reconciledList;
  } finally {
    db.close();
  }
}

async function saveViaOpfs(id: string, candles: Candle[]): Promise<boolean> {
  const dir = await getOpfsDir();
  if (!dir) return false;
  try {
    const fileHandle = await dir.getFileHandle(`${id}.bin`, { create: true });
    if (typeof fileHandle.createWritable !== 'function') {
      return false;
    }
    const writable = await fileHandle.createWritable();
    const n = candles.length;
    // Write in 500k-bar binary blocks (6 floats = 48 bytes/candle) so peak buffer is <= 24 MB
    for (let start = 0; start < n; start += CHUNK_ROWS) {
      const count = Math.min(CHUNK_ROWS, n - start);
      const buf = new Float64Array(count * 6);
      for (let i = 0; i < count; i++) {
        const c = candles[start + i];
        const base = i * 6;
        buf[base] = c.time;
        buf[base + 1] = c.open;
        buf[base + 2] = c.high;
        buf[base + 3] = c.low;
        buf[base + 4] = c.close;
        buf[base + 5] = c.volume;
      }
      await writable.write(buf);
    }
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

async function loadViaOpfs(id: string): Promise<Candle[] | null> {
  const dir = await getOpfsDir();
  if (!dir) return null;
  try {
    const fileHandle = await dir.getFileHandle(`${id}.bin`, { create: false });
    const file = await fileHandle.getFile();
    const totalRows = Math.floor(file.size / 48);
    if (totalRows <= 0) return null;
    const targetRows = Math.min(MAX_LIBRARY_BARS, totalRows);
    const candles: Candle[] = new Array(targetRows);
    const blockBytes = CHUNK_ROWS * 48;
    const maxBytesToRead = targetRows * 48;
    let writeIdx = 0;
    for (let offset = 0; offset < maxBytesToRead && writeIdx < targetRows; offset += blockBytes) {
      const ab = await file
        .slice(offset, Math.min(maxBytesToRead, offset + blockBytes))
        .arrayBuffer();
      const floats = new Float64Array(ab);
      const count = Math.floor(floats.length / 6);
      for (let i = 0; i < count && writeIdx < targetRows; i++) {
        const base = i * 6;
        candles[writeIdx++] = {
          time: floats[base],
          open: floats[base + 1],
          high: floats[base + 2],
          low: floats[base + 3],
          close: floats[base + 4],
          volume: floats[base + 5],
        };
      }
    }
    candles.length = writeIdx;
    return candles;
  } catch {
    return null;
  }
}

async function deleteOpfsFile(id: string): Promise<void> {
  const dir = await getOpfsDir();
  if (!dir) return;
  try {
    await dir.removeEntry(`${id}.bin`);
  } catch {
    // Ignore if already absent
  }
}

async function putChunkToIdb(db: IDBDatabase, chunk: StoredDatasetChunk): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CHUNKS, 'readwrite');
    tx.objectStore(STORE_CHUNKS).put(chunk);
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(
          new Error(
            'Browser storage quota exceeded for this large file. Delete old saved datasets or free disk space and try again.'
          )
        );
        return;
      }
      reject(err ?? new Error('Failed to write dataset chunk to library.'));
    };
  });
}

export async function saveDatasetToLibrary(
  dataset: ParsedDataset,
  confirmedTimeframe: TimeframeId,
  customName?: string
): Promise<SavedDatasetMeta> {
  const id = `ds_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const candles = dataset.candles;
  const n = candles.length;
  const cleanName = (customName ?? dataset.name).trim() || dataset.name;
  const chunkCount = Math.max(1, Math.ceil(n / CHUNK_ROWS));

  // Prefer OPFS binary storage for fast multi-hundred-MB persistence without IDB blob caps
  const storedInOpfs = await saveViaOpfs(id, candles);
  const db = await openLibraryDb();

  if (storedInOpfs) {
    const meta: SavedDatasetMeta = {
      id,
      name: cleanName,
      timeframe: confirmedTimeframe,
      candleCount: n,
      startTime: dataset.startTime,
      endTime: dataset.endTime,
      mintick: dataset.mintick,
      precision: dataset.precision,
      approxBytes: n * 6 * 8,
      savedAt: Date.now(),
      storageBackend: 'opfs',
    };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put(meta);
      tx.oncomplete = () => {
        db.close();
        resolve(meta);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to save dataset metadata.'));
      };
    });
  }

  // Fallback: Chunked IndexedDB writes (24 MB per chunk)
  try {
    for (let cIdx = 0; cIdx < chunkCount; cIdx++) {
      const start = cIdx * CHUNK_ROWS;
      const count = Math.min(CHUNK_ROWS, n - start);
      const time = new Float64Array(count);
      const open = new Float64Array(count);
      const high = new Float64Array(count);
      const low = new Float64Array(count);
      const close = new Float64Array(count);
      const volume = new Float64Array(count);
      for (let i = 0; i < count; i++) {
        const c = candles[start + i];
        time[i] = c.time;
        open[i] = c.open;
        high[i] = c.high;
        low[i] = c.low;
        close[i] = c.close;
        volume[i] = c.volume;
      }
      await putChunkToIdb(db, {
        key: `${id}:${cIdx}`,
        id,
        chunkIdx: cIdx,
        time,
        open,
        high,
        low,
        close,
        volume,
      });
    }

    const meta: SavedDatasetMeta = {
      id,
      name: cleanName,
      timeframe: confirmedTimeframe,
      candleCount: n,
      startTime: dataset.startTime,
      endTime: dataset.endTime,
      mintick: dataset.mintick,
      precision: dataset.precision,
      approxBytes: n * 6 * 8,
      savedAt: Date.now(),
      storageBackend: 'idb-chunked',
      chunkCount,
    };

    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put(meta);
      tx.oncomplete = () => {
        db.close();
        resolve(meta);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to save dataset metadata.'));
      };
    });
  } catch (err) {
    db.close();
    throw err;
  }
}

function getMetaFromDb(db: IDBDatabase, id: string): Promise<SavedDatasetMeta | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(id);
    req.onsuccess = () => resolve(req.result as SavedDatasetMeta | undefined);
    req.onerror = () => reject(req.error ?? new Error('Failed to read metadata.'));
  });
}

function getChunkFromDb(db: IDBDatabase, key: string): Promise<StoredDatasetChunk | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CHUNKS, 'readonly');
    const req = tx.objectStore(STORE_CHUNKS).get(key);
    req.onsuccess = () => resolve(req.result as StoredDatasetChunk | undefined);
    req.onerror = () => reject(req.error ?? new Error('Failed to read dataset chunk.'));
  });
}

function getLegacyV1FromDb(db: IDBDatabase, id: string): Promise<StoredDatasetColumns | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DATA, 'readonly');
    const req = tx.objectStore(STORE_DATA).get(id);
    req.onsuccess = () => resolve(req.result as StoredDatasetColumns | undefined);
    req.onerror = () => reject(req.error ?? new Error('Failed to read dataset columns.'));
  });
}

export async function loadDatasetFromLibrary(
  id: string
): Promise<{ dataset: ParsedDataset; meta: SavedDatasetMeta } | null> {
  const db = await openLibraryDb();
  try {
    const meta = await getMetaFromDb(db, id);
    if (!meta) return null;

    if (meta.storageBackend === 'opfs') {
      const opfsCandles = await loadViaOpfs(id);
      if (opfsCandles && opfsCandles.length > 0) {
        const { meta: syncedMeta, changed } = reconcileSavedDatasetMeta(
          meta,
          opfsCandles.length,
          opfsCandles[0].time,
          opfsCandles[opfsCandles.length - 1].time,
          opfsCandles.length * 48
        );
        if (changed) {
          await putMetaToDb(db, syncedMeta).catch(() => undefined);
        }
        return {
          meta: syncedMeta,
          dataset: {
            name: syncedMeta.name,
            candles: opfsCandles,
            mintick: syncedMeta.mintick,
            precision: syncedMeta.precision,
            startTime: syncedMeta.startTime,
            endTime: syncedMeta.endTime,
            timeframeLabel: syncedMeta.timeframe,
          },
        };
      }
    }

    if (meta.storageBackend === 'idb-chunked' && (meta.chunkCount ?? 0) > 0) {
      const candles: Candle[] = new Array(meta.candleCount);
      let writeIdx = 0;
      const chunkCount = meta.chunkCount ?? 1;
      for (let cIdx = 0; cIdx < chunkCount; cIdx++) {
        const chunk = await getChunkFromDb(db, `${id}:${cIdx}`);
        if (!chunk) continue;
        const len = chunk.time.length;
        for (let i = 0; i < len && writeIdx < candles.length; i++) {
          candles[writeIdx++] = {
            time: chunk.time[i],
            open: chunk.open[i],
            high: chunk.high[i],
            low: chunk.low[i],
            close: chunk.close[i],
            volume: chunk.volume[i],
          };
        }
      }
      candles.length = writeIdx;
      return {
        meta,
        dataset: {
          name: meta.name,
          candles,
          mintick: meta.mintick,
          precision: meta.precision,
          startTime: meta.startTime,
          endTime: meta.endTime,
          timeframeLabel: meta.timeframe,
        },
      };
    }

    // Legacy v1 single-record fallback
    const data = await getLegacyV1FromDb(db, id);
    if (!data) return null;
    const n = data.time.length;
    const candles: Candle[] = new Array(n);
    for (let i = 0; i < n; i++) {
      candles[i] = {
        time: data.time[i],
        open: data.open[i],
        high: data.high[i],
        low: data.low[i],
        close: data.close[i],
        volume: data.volume[i],
      };
    }
    return {
      meta,
      dataset: {
        name: meta.name,
        candles,
        mintick: meta.mintick,
        precision: meta.precision,
        startTime: meta.startTime,
        endTime: meta.endTime,
        timeframeLabel: meta.timeframe,
      },
    };
  } finally {
    db.close();
  }
}

export async function updateSavedDatasetTimeframe(
  id: string,
  newTimeframe: TimeframeId
): Promise<SavedDatasetMeta | null> {
  const db = await openLibraryDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    const req = store.get(id);
    let updated: SavedDatasetMeta | null = null;
    req.onsuccess = () => {
      const existing = req.result as SavedDatasetMeta | undefined;
      if (!existing) return;
      updated = { ...existing, timeframe: newTimeframe };
      store.put(updated);
    };
    tx.oncomplete = () => {
      db.close();
      resolve(updated);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to update timeframe.'));
    };
  });
}

export async function deleteDatasetFromLibrary(id: string): Promise<void> {
  await deleteOpfsFile(id);
  const db = await openLibraryDb();
  return new Promise((resolve, reject) => {
    const stores = [STORE_META, STORE_DATA, STORE_CHUNKS];
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(STORE_META).delete(id);
    tx.objectStore(STORE_DATA).delete(id);

    const chunkStore = tx.objectStore(STORE_CHUNKS);
    const idx = chunkStore.index('byDatasetId');
    const cursorReq = idx.openKeyCursor(IDBKeyRange.only(id));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        chunkStore.delete(cursor.primaryKey);
        cursor.continue();
      }
    };

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to delete saved dataset.'));
    };
  });
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
