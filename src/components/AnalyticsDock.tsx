import { useEffect, useState } from 'react';
import {
  BarChart2,
  LineChart,
  ListOrdered,
  ArrowUpRight,
  ArrowDownRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  Download,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type { BacktestResult, Trade } from '../engine/types';
import {
  buildFullReportJsonBlob,
  buildSessionStatsCsvBlob,
  buildSummaryCsvBlob,
  buildTradesCsvBlob,
  sanitizeExportFilename,
  triggerBlobDownload,
} from '../engine/exportBacktest';
import { EquityChart } from './EquityChart';
import { TimeAnalysisView } from './TimeAnalysisView';

interface AnalyticsDockProps {
  result: BacktestResult;
  precision: number;
  datasetName?: string;
  sourceTimeframe?: string;
  activeTimeframe?: string;
  onSelectTrade: (trade: Trade) => void;
  heightPx?: number;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

type DockTab = 'overview' | 'equity' | 'trades' | 'time';

const TRADE_PAGE_SIZE = 200;

function formatShortUtc(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCFullYear()}.${mm}.${dd} ${hh}:${min}`;
}

export function AnalyticsDock({
  result,
  precision,
  datasetName = 'Dataset',
  sourceTimeframe = '',
  activeTimeframe = '',
  onSelectTrade,
  heightPx = 235,
  isCollapsed = false,
  onToggleCollapse,
}: AnalyticsDockProps) {
  const [activeTab, setActiveTab] = useState<DockTab>('trades');
  const [page, setPage] = useState<number>(0);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const { metrics, trades, equityCurve, timeAnalysis } = result;

  const selectTab = (tab: DockTab) => {
    setActiveTab(tab);
    if (isCollapsed && onToggleCollapse) {
      onToggleCollapse();
    }
  };

  const baseExportName = `${datasetName}_${activeTimeframe || sourceTimeframe || 'bt'}`;

  const handleExportTradesCsv = () => {
    const blob = buildTradesCsvBlob(result, precision);
    triggerBlobDownload(blob, sanitizeExportFilename(`${baseExportName}_Trades`, 'csv'));
  };

  const handleExportSessionCsv = () => {
    const blob = buildSessionStatsCsvBlob(result);
    triggerBlobDownload(blob, sanitizeExportFilename(`${baseExportName}_SessionStats`, 'csv'));
  };

  const handleExportFullJson = () => {
    const blob = buildFullReportJsonBlob(
      result,
      datasetName,
      sourceTimeframe || activeTimeframe,
      activeTimeframe || sourceTimeframe
    );
    triggerBlobDownload(blob, sanitizeExportFilename(`${baseExportName}_Report`, 'json'));
  };

  const handleExportSummaryCsv = () => {
    const blob = buildSummaryCsvBlob(
      result,
      datasetName,
      sourceTimeframe || activeTimeframe,
      activeTimeframe || sourceTimeframe
    );
    triggerBlobDownload(blob, sanitizeExportFilename(`${baseExportName}_Summary`, 'csv'));
  };

  useEffect(() => {
    const nextPages = Math.max(1, Math.ceil(trades.length / TRADE_PAGE_SIZE));
    setPage((prev) => (prev >= nextPages ? nextPages - 1 : prev));
  }, [trades.length]);

  useEffect(() => {
    if (!isExpanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isExpanded]);

  const totalPages = Math.max(1, Math.ceil(trades.length / TRADE_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const startIdx = safePage * TRADE_PAGE_SIZE;
  const endIdx = Math.min(trades.length, startIdx + TRADE_PAGE_SIZE);
  const visibleTrades = trades.slice(startIdx, endIdx);

  return (
    <>
      {isExpanded && (
        <div
          className="fixed inset-0 z-30 bg-[#050408]/78 backdrop-blur-xs"
          onClick={() => setIsExpanded(false)}
          aria-hidden="true"
        />
      )}
      <section
        style={!isExpanded && !isCollapsed ? { height: `${heightPx}px` } : undefined}
        className={
          isExpanded
            ? 'fixed inset-2 sm:inset-4 z-40 chrome-glass-strong rounded-xl flex flex-col overflow-hidden'
            : isCollapsed
              ? 'h-[38px] shrink-0 chrome-glass rounded-xl flex flex-col overflow-hidden'
              : 'shrink-0 chrome-glass rounded-xl flex flex-col overflow-hidden'
        }
        aria-label="Strategy Backtest Analytics"
        data-testid="analytics-dock"
      >
        {/* Tab Header */}
        <div className="h-[38px] shrink-0 px-2 sm:px-3 border-b border-[rgba(184,174,208,0.2)] bg-[#0D0A14]/60 flex items-center justify-between gap-2 min-w-0">
          <div
            className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto no-scrollbar"
            role="tablist"
            aria-label="Analytics Views"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'trades'}
              onClick={() => selectTab('trades')}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'trades'
                  ? 'chrome-tab-active'
                  : 'text-[#A79FB8] hover:text-[#F8F4FF] hover:bg-[rgba(124,58,237,0.34)]'
              }`}
            >
              <ListOrdered className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Trade Ledger</span>
              <span className="xl:hidden">Trades</span>
              <span className="font-mono-tabular opacity-85">({trades.length.toLocaleString()})</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'time'}
              onClick={() => selectTab('time')}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'time'
                  ? 'chrome-tab-active'
                  : 'text-[#A79FB8] hover:text-[#F8F4FF] hover:bg-[rgba(124,58,237,0.34)]'
              }`}
              data-testid="tab-time-analysis"
            >
              <Clock className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">30m Session Stats</span>
              <span className="xl:hidden">30m</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'equity'}
              onClick={() => selectTab('equity')}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'equity'
                  ? 'chrome-tab-active'
                  : 'text-[#A79FB8] hover:text-[#F8F4FF] hover:bg-[rgba(124,58,237,0.34)]'
              }`}
            >
              <LineChart className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Equity Curve</span>
              <span className="xl:hidden">Equity</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              onClick={() => selectTab('overview')}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'overview'
                  ? 'chrome-tab-active'
                  : 'text-[#A79FB8] hover:text-[#F8F4FF] hover:bg-[rgba(124,58,237,0.34)]'
              }`}
            >
              <BarChart2 className="w-3.5 h-3.5" />
              <span className="hidden 2xl:inline">Performance Summary</span>
              <span className="2xl:hidden">Summary</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-[#A79FB8] font-mono-tabular whitespace-nowrap shrink-0">
            <span className="hidden 2xl:inline max-w-[140px] truncate" title={result.strategyTitle}>
              {result.strategyTitle}
            </span>
            <span className="hidden 2xl:inline text-[rgba(184,174,208,0.3)]" aria-hidden="true">·</span>
            <span className={`hidden xl:inline font-semibold ${metrics.netProfit >= 0 ? 'text-[#FFE5B4]' : 'text-[#FF2A85]'}`}>
              {metrics.finalEquity.toFixed(2)}
            </span>
            <div className="flex items-center gap-1 pl-1.5 border-l border-[rgba(184,174,208,0.2)]">
              <button
                type="button"
                onClick={handleExportSummaryCsv}
                data-testid="export-summary-csv-btn"
                title="Download Strategy Summary (incl. Winning/Losing Trades & Max Streaks) as CSV"
                className="btn-chrome-secondary flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#F2E9FF]" />
                <span className="hidden sm:inline">Summary</span>
              </button>
              <button
                type="button"
                onClick={handleExportTradesCsv}
                data-testid="export-trades-csv-btn"
                title="Download full Trade Ledger as CSV"
                className="btn-chrome-secondary flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#D946EF]" />
                <span className="hidden sm:inline">Trades</span>
              </button>
              <button
                type="button"
                onClick={handleExportSessionCsv}
                data-testid="export-session-csv-btn"
                title="Download 30m & 1m Session Stats as CSV"
                className="btn-chrome-secondary hidden md:flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#F2E9FF]" />
                <span>30m</span>
              </button>
              <button
                type="button"
                onClick={handleExportFullJson}
                data-testid="export-report-json-btn"
                title="Download complete strategy report (metrics, equity, session stats, all trades) as JSON"
                className="btn-chrome-secondary hidden lg:flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#B8AED0]" />
                <span>JSON</span>
              </button>
            </div>
            {onToggleCollapse && !isExpanded && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={isCollapsed ? 'Show analytics dock' : 'Hide analytics dock'}
                title={isCollapsed ? 'Show analytics dock' : 'Collapse dock to give chart more height'}
                data-testid="toggle-dock-collapse-btn"
                className="btn-chrome-secondary p-1 rounded cursor-pointer"
              >
                {isCollapsed ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[#D946EF]" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isCollapsed && onToggleCollapse) onToggleCollapse();
                setIsExpanded((v) => !v);
              }}
              aria-label={isExpanded ? 'Collapse analytics dock' : 'Expand analytics dock'}
              title={isExpanded ? 'Restore dock height (Esc)' : 'Expand analytics dock'}
              className="btn-chrome-secondary p-1 rounded cursor-pointer"
            >
              {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Tab Content */}
        <div className={isCollapsed && !isExpanded ? 'hidden' : 'flex-1 min-h-0 overflow-hidden'}>
          {activeTab === 'time' && (
            <TimeAnalysisView
              analysis={timeAnalysis}
              isExpanded={isExpanded}
              onToggleExpand={() => setIsExpanded((v) => !v)}
            />
          )}

          {activeTab === 'trades' && (
            <div className="w-full h-full flex flex-col overflow-hidden">
              {trades.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-[#A79FB8]">
                  No trades executed under current date range and strategy parameters.
                </div>
              ) : (
              <>
                <div className="flex-1 min-h-0 overflow-auto">
                  <table className="w-full text-left border-collapse text-[11px] font-mono-tabular">
                    <thead className="sticky top-0 bg-[#120E1E]/96 backdrop-blur-md border-b border-[rgba(184,174,208,0.2)] text-[10px] text-[#A79FB8] z-10">
                      <tr>
                        <th className="py-2 px-3 font-medium">#</th>
                        <th className="py-2 px-2 font-medium">Side</th>
                        <th className="py-2 px-2 font-medium">Entry UTC</th>
                        <th className="py-2 px-2 font-medium">Exit UTC</th>
                        <th className="py-2 px-2 font-medium text-right">Entry</th>
                        <th className="py-2 px-2 font-medium text-right">Exit</th>
                        <th className="py-2 px-2 font-medium text-right">SL</th>
                        <th className="py-2 px-2 font-medium text-right">TP</th>
                        <th className="py-2 px-2 font-medium text-right">Qty</th>
                        <th className="py-2 px-2 font-medium text-right">PnL</th>
                        <th className="py-2 px-2 font-medium text-right">Equity</th>
                        <th className="py-2 px-3 font-medium text-right">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[rgba(184,174,208,0.11)]">
                      {visibleTrades.map((t) => {
                        const isWin = t.pnl >= 0;
                        const isLong = t.side === 'long';
                        return (
                          <tr
                            key={t.id}
                            onClick={() => onSelectTrade(t)}
                            className="h-9 hover:bg-[rgba(184,174,208,0.10)] transition-colors cursor-pointer"
                            title="Click to zoom chart to this trade"
                          >
                            <td className="px-3 text-[#968CAD]">{t.id}</td>
                            <td className="px-2">
                              <span
                                className={`inline-flex items-center gap-0.5 font-medium ${
                                  isLong ? 'text-[#D946EF]' : 'text-[#FF2A85]'
                                }`}
                              >
                                {isLong ? (
                                  <ArrowUpRight className="w-3 h-3" />
                                ) : (
                                  <ArrowDownRight className="w-3 h-3" />
                                )}
                                {isLong ? 'Long' : 'Short'}
                              </span>
                            </td>
                            <td className="px-2 text-[#E4DCF0] whitespace-nowrap">
                              {formatShortUtc(t.entryTime)}
                            </td>
                            <td className="px-2 text-[#E4DCF0] whitespace-nowrap">
                              {formatShortUtc(t.exitTime)}
                            </td>
                            <td className="px-2 text-right text-[#E4DCF0]">
                              {t.entryPrice.toFixed(precision)}
                            </td>
                            <td className="px-2 text-right text-[#E4DCF0]">
                              {t.exitPrice.toFixed(precision)}
                            </td>
                            <td className="px-2 text-right text-[#FF2A85]">
                              {t.slPrice.toFixed(precision)}
                            </td>
                            <td className="px-2 text-right text-[#D946EF]">
                              {t.tpPrice.toFixed(precision)}
                            </td>
                            <td className="px-2 text-right text-[#A79FB8]">
                              {t.qty.toFixed(2)}
                            </td>
                            <td
                              className={`px-2 text-right font-medium ${
                                isWin ? 'text-[#D946EF]' : 'text-[#FF2A85]'
                              }`}
                            >
                              {isWin ? '+' : ''}
                              {t.pnl.toFixed(2)}
                            </td>
                            <td className="px-2 text-right text-[#F8F4FF]">
                              {t.cumulativeEquity.toFixed(2)}
                            </td>
                            <td
                              className={`px-3 text-right whitespace-nowrap ${
                                t.exitReason === 'TP Hit'
                                  ? 'text-[#D946EF]'
                                  : t.exitReason === 'SL Hit'
                                    ? 'text-[#FF2A85]'
                                    : 'text-[#A79FB8]'
                              }`}
                            >
                              {t.exitReason}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {trades.length > TRADE_PAGE_SIZE && (
                  <div
                    className="h-8 shrink-0 px-3 border-t border-[rgba(184,174,208,0.16)] bg-[#0D0A14]/78 flex items-center justify-between gap-3 text-[11px] font-mono-tabular"
                    data-testid="trade-ledger-pagination"
                  >
                    <span className="text-[#A79FB8] whitespace-nowrap">
                      Showing {(startIdx + 1).toLocaleString()}–{endIdx.toLocaleString()} of{' '}
                      {trades.length.toLocaleString()} trades
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPage(0)}
                        disabled={safePage === 0}
                        aria-label="First trade page"
                        className="btn-chrome-secondary p-1 rounded disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronsLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                        disabled={safePage === 0}
                        aria-label="Previous trade page"
                        className="btn-chrome-secondary p-1 rounded disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2 text-[#F8F4FF] whitespace-nowrap">
                        Page {(safePage + 1).toLocaleString()} / {totalPages.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                        disabled={safePage >= totalPages - 1}
                        aria-label="Next trade page"
                        className="btn-chrome-secondary p-1 rounded disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPage(totalPages - 1)}
                        disabled={safePage >= totalPages - 1}
                        aria-label="Last trade page"
                        className="btn-chrome-secondary p-1 rounded disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronsRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === 'equity' && (
          <EquityChart
            equityCurve={equityCurve}
            initialCapital={metrics.initialCapital}
          />
        )}

        {activeTab === 'overview' && (
          <div className="h-full overflow-auto p-3 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="chrome-surface-inset rounded-xl p-3">
              <div className="text-[11px] font-semibold text-[#F8F4FF] mb-2">
                Returns & Profitability
              </div>
              <dl className="space-y-1.5 font-mono-tabular text-[11px]">
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Initial Capital</dt>
                  <dd className="text-[#E4DCF0]">{metrics.initialCapital.toFixed(2)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Final Equity</dt>
                  <dd className="text-[#F8F4FF] font-semibold chrome-metric-glow">{metrics.finalEquity.toFixed(2)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Gross Profit</dt>
                  <dd className="text-[#D946EF]">+{metrics.grossProfit.toFixed(2)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Gross Loss</dt>
                  <dd className="text-[#FF2A85]">-{metrics.grossLoss.toFixed(2)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Commission Paid</dt>
                  <dd className="text-[#E4DCF0]">{metrics.totalCommission.toFixed(2)}</dd>
                </div>
              </dl>
            </div>

            <div className="chrome-surface-inset rounded-xl p-3">
              <div className="text-[11px] font-semibold text-[#F8F4FF] mb-2">
                Risk & Drawdown
              </div>
              <dl className="space-y-1.5 font-mono-tabular text-[11px]">
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Max Drawdown ($)</dt>
                  <dd className="text-[#B8AED0]">-{metrics.maxDrawdownAmount.toFixed(2)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Max Drawdown (%)</dt>
                  <dd className="text-[#B8AED0]">-{metrics.maxDrawdownPercent.toFixed(2)}%</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Sharpe Ratio</dt>
                  <dd className="text-[#E4DCF0]">{metrics.sharpeRatio.toFixed(2)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Sortino Ratio</dt>
                  <dd className="text-[#E4DCF0]">{metrics.sortinoRatio.toFixed(2)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Expectancy / Trade</dt>
                  <dd className={metrics.expectancy >= 0 ? 'text-[#D946EF]' : 'text-[#FF2A85]'}>
                    {metrics.expectancy >= 0 ? '+' : ''}
                    {metrics.expectancy.toFixed(2)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="chrome-surface-inset rounded-xl p-3">
              <div className="text-[11px] font-semibold text-[#F8F4FF] mb-2">
                Wins, Losses, Buy / Sell &amp; Streaks
              </div>
              <dl className="space-y-1.5 font-mono-tabular text-[11px]">
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Winning / Losing</dt>
                  <dd className="font-semibold">
                    <span className="text-[#D946EF]" data-testid="summary-winning-trades">
                      {metrics.winningTrades.toLocaleString()}W
                    </span>
                    <span className="text-[#968CAD]"> / </span>
                    <span className="text-[#FF2A85]" data-testid="summary-losing-trades">
                      {metrics.losingTrades.toLocaleString()}L
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Buy (Long) Trades</dt>
                  <dd className="font-semibold" data-testid="summary-long-trades">
                    <span className="text-[#D946EF]">{metrics.longTrades.toLocaleString()}</span>
                    <span className="text-[#968CAD] font-normal">
                      {' '}({metrics.longWinningTrades}W/{metrics.longLosingTrades}L · {metrics.longWinRate.toFixed(1)}%)
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Sell (Short) Trades</dt>
                  <dd className="font-semibold" data-testid="summary-short-trades">
                    <span className="text-[#FF2A85]">{metrics.shortTrades.toLocaleString()}</span>
                    <span className="text-[#968CAD] font-normal">
                      {' '}({metrics.shortWinningTrades}W/{metrics.shortLosingTrades}L · {metrics.shortWinRate.toFixed(1)}%)
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Max Win / Loss Streak</dt>
                  <dd className="font-semibold">
                    <span className="text-[#D946EF]" data-testid="summary-max-win-streak">
                      {metrics.maxConsecutiveWins.toLocaleString()}W
                    </span>
                    <span className="text-[#968CAD]"> · </span>
                    <span className="text-[#FF2A85]" data-testid="summary-max-loss-streak">
                      {metrics.maxConsecutiveLosses.toLocaleString()}L
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#A79FB8]">Avg Win / Loss</dt>
                  <dd className="text-[#E4DCF0]">
                    <span className="text-[#D946EF]">+{metrics.avgWin.toFixed(2)}</span>
                    <span className="text-[#968CAD]"> / </span>
                    <span className="text-[#FF2A85]">{metrics.avgLoss.toFixed(2)}</span>
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        )}
      </div>
    </section>
    </>
  );
}
