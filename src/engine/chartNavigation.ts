import type { Candle } from './types';

export function formatUtcDateInput(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatUtcTimeInput(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatUtcDateTimeShort(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd} ${hh}:${min}`;
}

export function parseTimeOfDay(
  timeStr: string
): { hour: number; minute: number; second: number } | null {
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] !== undefined ? Number(match[3]) : 0;
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isInteger(second) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }
  return { hour, minute, second };
}

/**
 * Binary search returning the index of the first candle with time >= targetUnixSec,
 * or the closest candle if targetUnixSec is beyond the dataset end.
 */
export function findNearestCandleIndexByTime(candles: Candle[], targetUnixSec: number): number {
  const len = candles.length;
  if (len === 0) return -1;
  if (targetUnixSec <= candles[0].time) return 0;
  if (targetUnixSec >= candles[len - 1].time) return len - 1;

  let lo = 0;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (candles[mid].time < targetUnixSec) lo = mid + 1;
    else hi = mid;
  }

  // Pick closer of lo and lo - 1 if exact match not found
  if (candles[lo].time === targetUnixSec || lo === 0) return lo;
  const prevDiff = Math.abs(targetUnixSec - candles[lo - 1].time);
  const nextDiff = Math.abs(candles[lo].time - targetUnixSec);
  return prevDiff <= nextDiff ? lo - 1 : lo;
}

/**
 * Binary search returning first index with candles[idx].time >= targetUnixSec (or candles.length).
 */
export function lowerBoundCandleTime(candles: Candle[], targetUnixSec: number): number {
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (candles[mid].time < targetUnixSec) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Finds the best candle matching YYYY-MM-DD and optional HH:MM or HH:MM:SS (UTC).
 */
export function findCandleIndexForDateTime(
  candles: Candle[],
  dateStr: string,
  timeStr?: string
): number {
  if (candles.length === 0) return -1;
  const dateMatch = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateMatch) return -1;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const parsedTime = timeStr ? parseTimeOfDay(timeStr) : null;
  const hour = parsedTime?.hour ?? 0;
  const minute = parsedTime?.minute ?? 0;
  const second = parsedTime?.second ?? 0;

  const targetUnix = Math.floor(Date.UTC(year, month - 1, day, hour, minute, second) / 1000);
  return findNearestCandleIndexByTime(candles, targetUnix);
}

function getUtcDayStart(unixSec: number): number {
  return Math.floor(unixSec / 86400) * 86400;
}

/**
 * Finds the matching candle index on that specific UTC day closest to targetUnix,
 * preferring candles >= targetUnix if available on the same UTC day, or closest on that day.
 */
function findSessionCandleOnUtcDay(
  candles: Candle[],
  dayStartSec: number,
  targetUnix: number
): number | null {
  const dayEndSec = dayStartSec + 86400;
  const startIdx = lowerBoundCandleTime(candles, dayStartSec);
  if (startIdx >= candles.length || candles[startIdx].time >= dayEndSec) {
    return null;
  }

  // Find first candle at/after targetUnix on the same day
  const atOrAfter = lowerBoundCandleTime(candles, targetUnix);
  const hasAfter = atOrAfter < candles.length && candles[atOrAfter].time < dayEndSec;
  const hasBefore = atOrAfter - 1 >= 0 && candles[atOrAfter - 1].time >= dayStartSec;

  if (hasAfter && hasBefore) {
    const afterDiff = candles[atOrAfter].time - targetUnix;
    const beforeDiff = targetUnix - candles[atOrAfter - 1].time;
    return afterDiff <= beforeDiff ? atOrAfter : atOrAfter - 1;
  }
  if (hasAfter) return atOrAfter;
  if (hasBefore) return atOrAfter - 1;
  return null;
}

/**
 * Jumps to the next (direction = 1) or previous (direction = -1) trading day at the specified UTC time (e.g. "06:30" or "06:30:15").
 * Automatically skips weekend/holiday gaps where no candles exist on that calendar day.
 */
export function findNextDayAtTimeIndex(
  candles: Candle[],
  currentIdx: number,
  timeStr: string,
  direction: 1 | -1 = 1
): number {
  const len = candles.length;
  if (len === 0) return -1;
  const clampedIdx = Math.max(0, Math.min(len - 1, currentIdx));
  const parsed = parseTimeOfDay(timeStr);
  if (!parsed) return clampedIdx;

  const offsetSec = parsed.hour * 3600 + parsed.minute * 60 + parsed.second;
  const curTime = candles[clampedIdx].time;
  const curDayStart = getUtcDayStart(curTime);
  const curDayTarget = curDayStart + offsetSec;

  if (direction === 1) {
    // If current candle is strictly earlier than today's target time, start checking today; otherwise tomorrow
    let candidateDayStart = curTime < curDayTarget ? curDayStart : curDayStart + 86400;
    const lastDayStart = getUtcDayStart(candles[len - 1].time);

    let steps = 0;
    while (candidateDayStart <= lastDayStart && steps < 10000) {
      const found = findSessionCandleOnUtcDay(
        candles,
        candidateDayStart,
        candidateDayStart + offsetSec
      );
      if (found !== null && candles[found].time > curTime) {
        return found;
      }
      // If there's a large gap in the CSV, jump directly to the day of the next candle
      const nextCandleIdx = lowerBoundCandleTime(candles, candidateDayStart + 86400);
      if (nextCandleIdx >= len) break;
      const nextAvailableDay = getUtcDayStart(candles[nextCandleIdx].time);
      candidateDayStart = Math.max(candidateDayStart + 86400, nextAvailableDay);
      steps++;
    }
    return len - 1;
  }

  // Backward search (direction === -1)
  let candidateDayStart = curTime > curDayTarget ? curDayStart : curDayStart - 86400;
  const firstDayStart = getUtcDayStart(candles[0].time);

  let steps = 0;
  while (candidateDayStart >= firstDayStart && steps < 10000) {
    const found = findSessionCandleOnUtcDay(
      candles,
      candidateDayStart,
      candidateDayStart + offsetSec
    );
    if (found !== null && candles[found].time < curTime) {
      return found;
    }
    const prevCandleIdx = lowerBoundCandleTime(candles, candidateDayStart) - 1;
    if (prevCandleIdx < 0) break;
    const prevAvailableDay = getUtcDayStart(candles[prevCandleIdx].time);
    candidateDayStart = Math.min(candidateDayStart - 86400, prevAvailableDay);
    steps++;
  }
  return 0;
}
