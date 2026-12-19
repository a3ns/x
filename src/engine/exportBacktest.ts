import type { BacktestResult } from './types';

function formatExportUtc(unixSec: number): string {
  if (!Number.isFinite(unixSec)) return '';
  const d = new Date(unixSec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function sanitizeExportFilename(raw: string, ext: string): string {
  const base = raw
    .replace(/\.(csv|txt|json)$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${base || 'QuantForge_Backtest'}.${ext}`;
}

/**
 * Builds a UTF-8 CSV Blob for all executed trades in chunks so hundreds of thousands
 * of trades export without hitting JS single-string length limits.
 */
export function buildTradesCsvBlob(result: BacktestResult, precision = 5): Blob {
  const parts: BlobPart[] = [
    'Trade #,Side,Entry Time (UTC),Exit Time (UTC),Signal Time (UTC),Exact Exit Time (UTC),Entry Bar,Exit Bar,Entry Price,Exit Price,SL Price,TP Price,Qty,PnL,PnL %,Commission,Cumulative Equity,Exit Reason\n',
  ];

  const trades = result.trades;
  const CHUNK_ROWS = 4000;
  let buf: string[] = [];

  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    buf.push(
      [
        t.id,
        t.side,
        formatExportUtc(t.entryTime),
        formatExportUtc(t.exitTime),
        t.signalTime !== undefined ? formatExportUtc(t.signalTime) : '',
        t.exactExitTime !== undefined ? formatExportUtc(t.exactExitTime) : '',
        t.entryBar,
        t.exitBar,
        t.entryPrice.toFixed(precision),
        t.exitPrice.toFixed(precision),
        t.slPrice.toFixed(precision),
        t.tpPrice.toFixed(precision),
        t.qty.toFixed(4),
        t.pnl.toFixed(2),
        t.pnlPercent.toFixed(4),
        t.commission.toFixed(4),
        t.cumulativeEquity.toFixed(2),
        escapeCsvCell(t.exitReason),
      ].join(',') + '\n'
    );

    if (buf.length >= CHUNK_ROWS) {
      parts.push(buf.join(''));
      buf = [];
    }
  }

  if (buf.length > 0) {
    parts.push(buf.join(''));
  }

  return new Blob(parts, { type: 'text/csv;charset=utf-8' });
}

/**
 * Builds a UTF-8 CSV Blob containing all 48 half-hour UTC session summaries followed by all 1,440 1-minute UTC summaries.
 */
export function buildSessionStatsCsvBlob(result: BacktestResult): Blob {
  const { totalTradingDays, buckets } = result.timeAnalysis;
  const {
    winningTrades,
    losingTrades,
    longTrades,
    shortTrades,
    longWinningTrades,
    longLosingTrades,
    shortWinningTrades,
    shortLosingTrades,
    longWinRate,
    shortWinRate,
    maxConsecutiveWins,
    maxConsecutiveLosses,
  } = result.metrics;

  const parts: BlobPart[] = [
    'Resolution,Bucket Index,Label (UTC),Days With Candles,Days With Trades,0-Trade Days,1-Trade Days,2-Trade Days,3+ Trade Days,Max Trades/Day,Trade Probability %,Avg Trades/Day,Total Trades,Closed Trades,Wins,Losses,Open,Longs,Shorts,Win Rate %,Long Win Rate %,Short Win Rate %,Net PnL,Gross Profit,Gross Loss,Profit Factor,Avg PnL,Avg Win,Avg Loss,Total Trading Days,Total Winning Trades,Total Losing Trades,Max Winning Streak,Max Losing Streak,Total Buy (Long) Trades,Total Sell (Short) Trades,Buy Winning Trades,Buy Losing Trades,Buy Win Rate %,Sell Winning Trades,Sell Losing Trades,Sell Win Rate %\n',
  ];

  const rows: string[] = [];
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    rows.push(
      [
        '30m',
        b.bucketIndex,
        escapeCsvCell(b.label),
        b.daysWithCandles,
        b.daysWithTrades,
        b.daysWith0Trades,
        b.daysWith1Trade,
        b.daysWith2Trades,
        b.daysWith3PlusTrades,
        b.maxTradesInDay,
        b.tradeProbability.toFixed(2),
        b.avgTradesPerDay.toFixed(4),
        b.totalTrades,
        b.closedTrades,
        b.winningTrades,
        b.losingTrades,
        b.openTrades,
        b.longTrades,
        b.shortTrades,
        b.winRate.toFixed(2),
        b.longWinRate.toFixed(2),
        b.shortWinRate.toFixed(2),
        b.netPnl.toFixed(2),
        b.grossProfit.toFixed(2),
        b.grossLoss.toFixed(2),
        b.profitFactor.toFixed(4),
        b.avgPnl.toFixed(2),
        b.avgWin.toFixed(2),
        b.avgLoss.toFixed(2),
        i === 0 ? totalTradingDays : '',
        i === 0 ? winningTrades : '',
        i === 0 ? losingTrades : '',
        i === 0 ? maxConsecutiveWins : '',
        i === 0 ? maxConsecutiveLosses : '',
        i === 0 ? longTrades : '',
        i === 0 ? shortTrades : '',
        i === 0 ? longWinningTrades : '',
        i === 0 ? longLosingTrades : '',
        i === 0 ? longWinRate.toFixed(2) : '',
        i === 0 ? shortWinningTrades : '',
        i === 0 ? shortLosingTrades : '',
        i === 0 ? shortWinRate.toFixed(2) : '',
      ].join(',') + '\n'
    );
  }

  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    for (let j = 0; j < b.minutes.length; j++) {
      const m = b.minutes[j];
      rows.push(
        [
          '1m',
          m.minuteOfDay,
          escapeCsvCell(m.label),
          m.daysWithCandles,
          m.daysWithTrades,
          '',
          '',
          '',
          '',
          '',
          m.tradeProbability.toFixed(2),
          '',
          m.totalTrades,
          m.closedTrades,
          m.winningTrades,
          m.losingTrades,
          m.openTrades,
          m.longTrades,
          m.shortTrades,
          m.winRate.toFixed(2),
          m.longWinRate.toFixed(2),
          m.shortWinRate.toFixed(2),
          m.netPnl.toFixed(2),
          m.grossProfit.toFixed(2),
          m.grossLoss.toFixed(2),
          '',
          m.avgPnl.toFixed(2),
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
        ].join(',') + '\n'
      );
    }
  }

  parts.push(rows.join(''));
  return new Blob(parts, { type: 'text/csv;charset=utf-8' });
}

/**
 * Builds a concise strategy summary CSV Blob including winning/losing trade counts
 * and maximum winning/losing streaks.
 */
export function buildSummaryCsvBlob(
  result: BacktestResult,
  datasetName: string,
  sourceTf: string,
  targetTf: string
): Blob {
  const m = result.metrics;
  const rows: Array<[string, string | number]> = [
    ['Strategy', result.strategyTitle],
    ['Dataset', datasetName],
    ['Source Timeframe', sourceTf],
    ['Backtest Timeframe', targetTf],
    ['Total Bars', m.totalBars],
    ['Bars In Range', m.barsInRange],
    ['Initial Capital', m.initialCapital.toFixed(2)],
    ['Final Equity', m.finalEquity.toFixed(2)],
    ['Net Profit', m.netProfit.toFixed(2)],
    ['Net Profit %', m.netProfitPercent.toFixed(4)],
    ['Gross Profit', m.grossProfit.toFixed(2)],
    ['Gross Loss', m.grossLoss.toFixed(2)],
    ['Total Commission', m.totalCommission.toFixed(4)],
    ['Total Trades', m.totalTrades],
    ['Closed Trades', m.closedTrades],
    ['Open Trades', Math.max(0, m.totalTrades - m.closedTrades)],
    ['Winning Trades', m.winningTrades],
    ['Losing Trades', m.losingTrades],
    ['Win Rate %', m.winRate.toFixed(4)],
    ['Buy (Long) Trades', m.longTrades],
    ['Buy Winning Trades', m.longWinningTrades],
    ['Buy Losing Trades', m.longLosingTrades],
    ['Buy Win Rate %', m.longWinRate.toFixed(4)],
    ['Sell (Short) Trades', m.shortTrades],
    ['Sell Winning Trades', m.shortWinningTrades],
    ['Sell Losing Trades', m.shortLosingTrades],
    ['Sell Win Rate %', m.shortWinRate.toFixed(4)],
    ['Max Winning Streak', m.maxConsecutiveWins],
    ['Max Losing Streak', m.maxConsecutiveLosses],
    ['Profit Factor', m.profitFactor.toFixed(4)],
    ['Expectancy', m.expectancy.toFixed(4)],
    ['Avg Win', m.avgWin.toFixed(2)],
    ['Avg Loss', m.avgLoss.toFixed(2)],
    ['Largest Win', m.largestWin.toFixed(2)],
    ['Largest Loss', m.largestLoss.toFixed(2)],
    ['Max Drawdown ($)', m.maxDrawdownAmount.toFixed(2)],
    ['Max Drawdown %', m.maxDrawdownPercent.toFixed(4)],
    ['Sharpe Ratio', m.sharpeRatio.toFixed(4)],
    ['Sortino Ratio', m.sortinoRatio.toFixed(4)],
  ];
  const csv = ['Metric,Value', ...rows.map(([k, v]) => `${escapeCsvCell(k)},${escapeCsvCell(v)}`)].join('\n') + '\n';
  return new Blob([csv], { type: 'text/csv;charset=utf-8' });
}

/**
 * Builds a complete JSON report Blob (metrics, timeAnalysis, equityCurve, and full trade ledger)
 * serialized in chunks so very large trade arrays never overflow JSON string serialization.
 */
export function buildFullReportJsonBlob(
  result: BacktestResult,
  datasetName: string,
  sourceTf: string,
  targetTf: string
): Blob {
  const headerObj = {
    exportedAtUtc: new Date().toISOString(),
    strategyTitle: result.strategyTitle,
    datasetName,
    sourceTimeframe: sourceTf,
    backtestTimeframe: targetTf,
    metrics: result.metrics,
    dateRangeBounds: result.dateRangeBounds,
    timeAnalysis: result.timeAnalysis,
    equityCurve: result.equityCurve,
  };

  const prefixJson = JSON.stringify(headerObj, null, 2);
  // Insert `"trades": [` right before the closing brace
  const openBody = prefixJson.slice(0, prefixJson.lastIndexOf('}')) + ',\n  "trades": [\n';

  const parts: BlobPart[] = [openBody];
  const trades = result.trades;
  const CHUNK_ROWS = 2000;
  let chunkStrs: string[] = [];

  for (let i = 0; i < trades.length; i++) {
    const comma = i < trades.length - 1 ? ',' : '';
    chunkStrs.push('    ' + JSON.stringify(trades[i]) + comma + '\n');
    if (chunkStrs.length >= CHUNK_ROWS) {
      parts.push(chunkStrs.join(''));
      chunkStrs = [];
    }
  }

  if (chunkStrs.length > 0) {
    parts.push(chunkStrs.join(''));
  }

  parts.push('  ]\n}\n');
  return new Blob(parts, { type: 'application/json;charset=utf-8' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
