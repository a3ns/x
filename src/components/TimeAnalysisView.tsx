import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Award,
  BarChart3,
  Clock,
  Flame,
  Maximize2,
  Minimize2,
  Percent,
} from 'lucide-react';
import type {
  HalfHourBucketStats,
  MinuteTimeStats,
  TimeSessionAnalysis,
} from '../engine/types';

interface TimeAnalysisViewProps {
  analysis: TimeSessionAnalysis;
  isExpanded: boolean;
  onToggleExpand?: () => void;
}

type RangeSortKey = 'time' | 'trades' | 'winRate' | 'prob' | 'avgPerDay' | 'pnl';
type MinuteSortKey = 'time' | 'trades' | 'winRate' | 'prob' | 'pnl';
type ChartMetric = 'winRate' | 'trades' | 'prob' | 'pnl';
type RightPaneMode = 'rangeMinutes' | 'topAllMinutes';

function formatSigned(v: number, decimals = 2): string {
  return `${v >= 0 ? '+' : ''}${v.toFixed(decimals)}`;
}

export function TimeAnalysisView({
  analysis,
  isExpanded,
  onToggleExpand,
}: TimeAnalysisViewProps) {
  const { totalTradingDays, buckets } = analysis;

  const [selectedBucketIdx, setSelectedBucketIdx] = useState<number>(() => {
    const firstActive = buckets.find((b) => b.totalTrades > 0);
    return firstActive ? firstActive.bucketIndex : 0;
  });
  const [rangeSort, setRangeSort] = useState<RangeSortKey>('time');
  const [rangeSortAsc, setRangeSortAsc] = useState<boolean>(true);
  const [activeOnly, setActiveOnly] = useState<boolean>(false);

  const [minuteSort, setMinuteSort] = useState<MinuteSortKey>('time');
  const [minuteSortAsc, setMinuteSortAsc] = useState<boolean>(true);
  const [chartMetric, setChartMetric] = useState<ChartMetric>('trades');
  const [rightMode, setRightMode] = useState<RightPaneMode>('rangeMinutes');

  // Keep selectedBucketIdx pointing to an active bucket if current one has 0 trades on new run
  useEffect(() => {
    if (buckets[selectedBucketIdx]?.totalTrades > 0) return;
    const firstActive = buckets.find((b) => b.totalTrades > 0);
    if (firstActive) setSelectedBucketIdx(firstActive.bucketIndex);
  }, [buckets, selectedBucketIdx]);

  const selectedBucket: HalfHourBucketStats =
    buckets[selectedBucketIdx] ?? buckets[0];

  const highlights = useMemo(() => {
    let bestWinRate: HalfHourBucketStats | null = null;
    let mostTrades: HalfHourBucketStats | null = null;
    let highestProb: HalfHourBucketStats | null = null;
    let topMinute: MinuteTimeStats | null = null;

    for (const b of buckets) {
      if (b.totalTrades > 0) {
        if (!mostTrades || b.totalTrades > mostTrades.totalTrades) {
          mostTrades = b;
        }
        if (!highestProb || b.tradeProbability > highestProb.tradeProbability) {
          highestProb = b;
        }
        if (
          b.closedTrades >= 1 &&
          (!bestWinRate ||
            b.winRate > bestWinRate.winRate ||
            (b.winRate === bestWinRate.winRate && b.closedTrades > bestWinRate.closedTrades))
        ) {
          bestWinRate = b;
        }
      }
      for (const m of b.minutes) {
        if (m.totalTrades > 0) {
          if (
            !topMinute ||
            m.totalTrades > topMinute.totalTrades ||
            (m.totalTrades === topMinute.totalTrades && m.winRate > topMinute.winRate)
          ) {
            topMinute = m;
          }
        }
      }
    }
    return { bestWinRate, mostTrades, highestProb, topMinute };
  }, [buckets]);

  const sortedBuckets = useMemo(() => {
    const base = activeOnly ? buckets.filter((b) => b.totalTrades > 0) : [...buckets];
    const dir = rangeSortAsc ? 1 : -1;
    base.sort((a, b) => {
      switch (rangeSort) {
        case 'time':
          return (a.bucketIndex - b.bucketIndex) * dir;
        case 'trades':
          return (a.totalTrades - b.totalTrades) * dir || a.bucketIndex - b.bucketIndex;
        case 'winRate':
          return (a.winRate - b.winRate) * dir || b.closedTrades - a.closedTrades;
        case 'prob':
          return (a.tradeProbability - b.tradeProbability) * dir || a.bucketIndex - b.bucketIndex;
        case 'avgPerDay':
          return (a.avgTradesPerDay - b.avgTradesPerDay) * dir || a.bucketIndex - b.bucketIndex;
        case 'pnl':
          return (a.netPnl - b.netPnl) * dir || a.bucketIndex - b.bucketIndex;
      }
    });
    return base;
  }, [buckets, activeOnly, rangeSort, rangeSortAsc]);

  const sortedMinutes = useMemo(() => {
    const list = [...selectedBucket.minutes];
    const dir = minuteSortAsc ? 1 : -1;
    list.sort((a, b) => {
      switch (minuteSort) {
        case 'time':
          return (a.minuteOfDay - b.minuteOfDay) * dir;
        case 'trades':
          return (a.totalTrades - b.totalTrades) * dir || a.minuteOfDay - b.minuteOfDay;
        case 'winRate':
          return (a.winRate - b.winRate) * dir || b.closedTrades - a.closedTrades;
        case 'prob':
          return (a.tradeProbability - b.tradeProbability) * dir || a.minuteOfDay - b.minuteOfDay;
        case 'pnl':
          return (a.netPnl - b.netPnl) * dir || a.minuteOfDay - b.minuteOfDay;
      }
    });
    return list;
  }, [selectedBucket, minuteSort, minuteSortAsc]);

  const topAllMinutes = useMemo(() => {
    const all: MinuteTimeStats[] = [];
    for (const b of buckets) {
      for (const m of b.minutes) {
        if (m.totalTrades > 0) all.push(m);
      }
    }
    const dir = minuteSortAsc ? 1 : -1;
    all.sort((a, b) => {
      switch (minuteSort) {
        case 'time':
          return (a.minuteOfDay - b.minuteOfDay) * dir;
        case 'trades':
          return (a.totalTrades - b.totalTrades) * dir || b.winRate - a.winRate;
        case 'winRate':
          return (a.winRate - b.winRate) * dir || b.totalTrades - a.totalTrades;
        case 'prob':
          return (a.tradeProbability - b.tradeProbability) * dir || b.totalTrades - a.totalTrades;
        case 'pnl':
          return (a.netPnl - b.netPnl) * dir || b.totalTrades - a.totalTrades;
      }
    });
    return all.slice(0, 120);
  }, [buckets, minuteSort, minuteSortAsc]);

  const maxBucketMetricVal = useMemo(() => {
    let maxV = 1;
    for (const b of buckets) {
      const v =
        chartMetric === 'trades'
          ? b.totalTrades
          : chartMetric === 'winRate'
            ? b.winRate
            : chartMetric === 'prob'
              ? b.tradeProbability
              : Math.abs(b.netPnl);
      if (v > maxV) maxV = v;
    }
    return maxV;
  }, [buckets, chartMetric]);

  const maxMinuteTradesInSelected = useMemo(() => {
    let maxV = 1;
    for (const m of selectedBucket.minutes) {
      if (m.totalTrades > maxV) maxV = m.totalTrades;
    }
    return maxV;
  }, [selectedBucket]);

  const handleToggleRangeSort = (key: RangeSortKey) => {
    if (rangeSort === key) {
      setRangeSortAsc((v) => !v);
    } else {
      setRangeSort(key);
      setRangeSortAsc(key === 'time');
    }
  };

  const handleToggleMinuteSort = (key: MinuteSortKey) => {
    if (minuteSort === key) {
      setMinuteSortAsc((v) => !v);
    } else {
      setMinuteSort(key);
      setMinuteSortAsc(key === 'time');
    }
  };

  const probDenom =
    selectedBucket.daysWithCandles > 0
      ? selectedBucket.daysWithCandles
      : selectedBucket.daysWithTrades;
  const pct1 =
    probDenom > 0 ? ((selectedBucket.daysWith1Trade / probDenom) * 100).toFixed(1) : '0.0';
  const pct2 =
    probDenom > 0 ? ((selectedBucket.daysWith2Trades / probDenom) * 100).toFixed(1) : '0.0';
  const pct3Plus =
    probDenom > 0
      ? ((selectedBucket.daysWith3PlusTrades / probDenom) * 100).toFixed(1)
      : '0.0';

  return (
    <div
      className="w-full h-full flex flex-col overflow-hidden bg-[#131722]"
      data-testid="time-analysis-view"
    >
      {/* Top Highlights & Controls Bar */}
      <div className="shrink-0 px-2.5 py-1.5 border-b border-[#2b2b43] bg-[#0E1015]/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2 font-mono-tabular">
          <span className="text-[#758696]">
            Days: <span className="text-white font-semibold">{totalTradingDays.toLocaleString()}</span>
          </span>

          {highlights.bestWinRate && (
            <button
              type="button"
              onClick={() => {
                setSelectedBucketIdx(highlights.bestWinRate!.bucketIndex);
                setRightMode('rangeMinutes');
              }}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#131722] border border-[#2b2b43] hover:border-[#26a69a] text-[#d1d4dc] cursor-pointer"
              title="Jump to best Win Rate 30m range"
            >
              <Award className="w-3 h-3 text-[#26a69a]" />
              <span className="text-[#758696]">Best WR:</span>
              <span className="text-[#26a69a] font-semibold">
                {highlights.bestWinRate.startLabel} ({highlights.bestWinRate.winRate.toFixed(1)}%)
              </span>
            </button>
          )}

          {highlights.mostTrades && (
            <button
              type="button"
              onClick={() => {
                setSelectedBucketIdx(highlights.mostTrades!.bucketIndex);
                setRightMode('rangeMinutes');
              }}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#131722] border border-[#2b2b43] hover:border-[#2962FF] text-[#d1d4dc] cursor-pointer"
              title="Jump to 30m range with most trades"
            >
              <BarChart3 className="w-3 h-3 text-[#2962FF]" />
              <span className="text-[#758696]">Most Trades:</span>
              <span className="text-white font-semibold">
                {highlights.mostTrades.startLabel} ({highlights.mostTrades.totalTrades.toLocaleString()})
              </span>
            </button>
          )}

          {highlights.highestProb && (
            <button
              type="button"
              onClick={() => {
                setSelectedBucketIdx(highlights.highestProb!.bucketIndex);
                setRightMode('rangeMinutes');
              }}
              className="hidden sm:flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#131722] border border-[#2b2b43] hover:border-[#2962FF] text-[#d1d4dc] cursor-pointer"
              title="Jump to 30m range with highest daily trade probability"
            >
              <Percent className="w-3 h-3 text-[#f59e0b]" />
              <span className="text-[#758696]">Top Prob:</span>
              <span className="text-[#f59e0b] font-semibold">
                {highlights.highestProb.startLabel} ({highlights.highestProb.tradeProbability.toFixed(1)}%)
              </span>
            </button>
          )}

          {highlights.topMinute && (
            <button
              type="button"
              onClick={() => {
                setSelectedBucketIdx(highlights.topMinute!.bucketIndex);
                setRightMode('rangeMinutes');
              }}
              className="hidden xl:flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#131722] border border-[#2b2b43] hover:border-[#2962FF] text-[#d1d4dc] cursor-pointer"
              title="Jump to the most active single minute candle"
            >
              <Flame className="w-3 h-3 text-[#fb923c]" />
              <span className="text-[#758696]">Top Min:</span>
              <span className="text-white font-semibold">
                {highlights.topMinute.label} ({highlights.topMinute.totalTrades.toLocaleString()} ·{' '}
                {highlights.topMinute.winRate.toFixed(1)}% WR)
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveOnly((v) => !v)}
            aria-pressed={activeOnly}
            className={`px-2 py-0.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
              activeOnly
                ? 'bg-[#2962FF] border-[#2962FF] text-white'
                : 'bg-[#131722] border-[#2b2b43] text-[#d1d4dc] hover:text-white'
            }`}
          >
            {activeOnly ? 'Active Ranges Only' : 'All 48 Ranges'}
          </button>

          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#131722] border border-[#2b2b43] hover:border-[#2962FF] text-[10px] font-medium text-[#d1d4dc] hover:text-white cursor-pointer"
              title={isExpanded ? 'Restore dock height (Esc)' : 'Expand 30m & Minute Session Explorer'}
              data-testid="time-analysis-expand-btn"
            >
              {isExpanded ? (
                <>
                  <Minimize2 className="w-3 h-3" />
                  <span>Collapse</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3 h-3 text-[#2962FF]" />
                  <span>Full Explorer</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* 24-Hour 48-Bucket Interactive Bar Strip (visible in Full Explorer mode) */}
      {isExpanded && (
        <div className="shrink-0 px-3 py-2 border-b border-[#2b2b43] bg-[#0E1015]/40">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-semibold text-white flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#2962FF]" />
              <span>24-Hour Distribution (48 × 30m UTC Windows) — Click any bar to inspect every minute</span>
            </span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'trades', label: 'Trades' },
                  { id: 'winRate', label: 'Win Rate %' },
                  { id: 'prob', label: 'Trade Prob %' },
                  { id: 'pnl', label: 'Net PnL' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setChartMetric(m.id)}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                    chartMetric === m.id
                      ? 'bg-[#2962FF] text-white'
                      : 'bg-[#131722] text-[#758696] hover:text-white border border-[#2b2b43]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-16 flex items-end gap-[2px]">
            {buckets.map((b) => {
              const rawVal =
                chartMetric === 'trades'
                  ? b.totalTrades
                  : chartMetric === 'winRate'
                    ? b.winRate
                    : chartMetric === 'prob'
                      ? b.tradeProbability
                      : b.netPnl;
              const pctHeight =
                chartMetric === 'winRate' || chartMetric === 'prob'
                  ? Math.max(b.totalTrades > 0 ? 6 : 2, rawVal)
                  : Math.max(b.totalTrades > 0 ? 6 : 2, (Math.abs(rawVal) / maxBucketMetricVal) * 100);
              const isSelected = b.bucketIndex === selectedBucket.bucketIndex;

              let barColor = 'bg-[#2b2b43]';
              if (b.totalTrades > 0) {
                if (chartMetric === 'pnl') {
                  barColor = b.netPnl >= 0 ? 'bg-[#26a69a]' : 'bg-[#ef5350]';
                } else if (chartMetric === 'winRate') {
                  barColor = b.winRate >= 50 ? 'bg-[#26a69a]' : 'bg-[#ef5350]';
                } else if (chartMetric === 'prob') {
                  barColor = 'bg-[#f59e0b]';
                } else {
                  barColor = b.winRate >= 50 ? 'bg-[#2962FF]' : 'bg-[#2962FF]/70';
                }
              }

              return (
                <button
                  key={b.bucketIndex}
                  type="button"
                  onClick={() => {
                    setSelectedBucketIdx(b.bucketIndex);
                    setRightMode('rangeMinutes');
                  }}
                  title={`${b.label} UTC\nTrades: ${b.totalTrades.toLocaleString()}\nWin Rate: ${b.winRate.toFixed(1)}% (${b.winningTrades}W/${b.losingTrades}L)\nProb: ${b.tradeProbability.toFixed(1)}% (${b.daysWithTrades}/${b.daysWithCandles} days)\nAvg/Day: ${b.avgTradesPerDay.toFixed(2)}\nNet PnL: ${formatSigned(b.netPnl)}`}
                  className={`flex-1 h-full flex flex-col justify-end items-center group cursor-pointer rounded-t ${
                    isSelected ? 'ring-1 ring-white bg-white/5' : 'hover:bg-white/5'
                  }`}
                >
                  <div
                    className={`w-full rounded-t-[2px] transition-all ${barColor} ${
                      isSelected ? 'opacity-100' : 'opacity-80 group-hover:opacity-100'
                    }`}
                    style={{ height: `${Math.min(100, pctHeight)}%` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="flex justify-between text-[9px] font-mono-tabular text-[#758696] mt-0.5">
            <span>00:00</span>
            <span>04:00</span>
            <span>08:00</span>
            <span>12:00</span>
            <span>16:00</span>
            <span>20:00</span>
            <span>23:59</span>
          </div>
        </div>
      )}

      {/* Main Two-Pane Explorer: Left = 48 x 30m Ranges | Right = Selected Range & Every Minute */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#2b2b43] overflow-hidden">
        {/* Left Pane: All 48 Thirty-Minute Ranges */}
        <div className="lg:col-span-7 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-auto">
            <table
              className="w-full text-left border-collapse text-[11px] font-mono-tabular"
              data-testid="half-hour-table"
            >
              <thead className="sticky top-0 bg-[#131722] border-b border-[#2b2b43] text-[10px] text-[#758696] z-10">
                <tr>
                  <th className="py-1.5 px-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => handleToggleRangeSort('time')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>30m UTC</span>
                      {rangeSort === 'time' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleRangeSort('trades')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Trades</span>
                      {rangeSort === 'trades' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleRangeSort('winRate')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Win Rate</span>
                      {rangeSort === 'winRate' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th
                    className="py-1.5 px-2 font-medium text-right"
                    title="Probability of getting at least 1 trade in this 30m range on a trading day"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleRangeSort('prob')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Prob %</span>
                      {rangeSort === 'prob' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th
                    className="py-1.5 px-2 font-medium text-right"
                    title="Average trades per day in this 30m range"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleRangeSort('avgPerDay')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>/Day</span>
                      {rangeSort === 'avgPerDay' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th
                    className="py-1.5 px-2 font-medium text-right hidden sm:table-cell"
                    title="Days with 1 trade / 2 trades / 3+ trades in this 30m range"
                  >
                    1 / 2 / 3+d
                  </th>
                  <th className="py-1.5 px-2.5 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleRangeSort('pnl')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Net PnL</span>
                      {rangeSort === 'pnl' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2b2b43]/50">
                {sortedBuckets.map((b) => {
                  const isSelected = b.bucketIndex === selectedBucket.bucketIndex;
                  const hasTrades = b.totalTrades > 0;
                  return (
                    <tr
                      key={b.bucketIndex}
                      onClick={() => {
                        setSelectedBucketIdx(b.bucketIndex);
                        setRightMode('rangeMinutes');
                      }}
                      className={`h-7 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[#2962FF]/20 text-white'
                          : hasTrades
                            ? 'hover:bg-[#0E1015]/80 text-[#d1d4dc]'
                            : 'hover:bg-[#0E1015]/50 text-[#758696]/70'
                      }`}
                    >
                      <td className="px-2.5 whitespace-nowrap font-medium">
                        <span
                          className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 ${
                            isSelected
                              ? 'bg-[#2962FF]'
                              : hasTrades
                                ? b.winRate >= 50
                                  ? 'bg-[#26a69a]'
                                  : 'bg-[#ef5350]'
                                : 'bg-[#2b2b43]'
                          }`}
                        />
                        {b.label}
                      </td>
                      <td className="px-2 text-right whitespace-nowrap">
                        {b.totalTrades.toLocaleString()}
                      </td>
                      <td className="px-2 text-right whitespace-nowrap">
                        {b.closedTrades > 0 ? (
                          <span className={b.winRate >= 50 ? 'text-[#26a69a]' : 'text-[#ef5350]'}>
                            {b.winRate.toFixed(1)}%
                            <span className="text-[9px] text-[#758696] ml-1 hidden md:inline">
                              ({b.winningTrades}/{b.losingTrades})
                            </span>
                          </span>
                        ) : (
                          <span className="text-[#758696]">—</span>
                        )}
                      </td>
                      <td className="px-2 text-right whitespace-nowrap">
                        <span className={b.tradeProbability > 0 ? 'text-[#f59e0b]' : 'text-[#758696]'}>
                          {b.tradeProbability.toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-2 text-right whitespace-nowrap">
                        {b.avgTradesPerDay.toFixed(2)}
                      </td>
                      <td className="px-2 text-right whitespace-nowrap hidden sm:table-cell text-[10px]">
                        <span className="text-[#d1d4dc]">{b.daysWith1Trade}</span>
                        <span className="text-[#758696]"> / </span>
                        <span className="text-[#2962FF]">{b.daysWith2Trades}</span>
                        <span className="text-[#758696]"> / </span>
                        <span className="text-[#26a69a]">{b.daysWith3PlusTrades}</span>
                      </td>
                      <td
                        className={`px-2.5 text-right whitespace-nowrap font-medium ${
                          !hasTrades
                            ? 'text-[#758696]'
                            : b.netPnl >= 0
                              ? 'text-[#26a69a]'
                              : 'text-[#ef5350]'
                        }`}
                      >
                        {hasTrades ? formatSigned(b.netPnl) : '0.00'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Pane: Selected 30m Deep-Dive + Every Minute Candle Breakdown */}
        <div
          className="lg:col-span-5 min-h-0 flex flex-col overflow-hidden bg-[#0E1015]/30"
          data-testid="minute-breakdown-pane"
        >
          {/* Selected Range Header & Daily Distribution Summary */}
          <div className="shrink-0 px-2.5 py-2 border-b border-[#2b2b43] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold font-mono-tabular text-white">
                  {selectedBucket.label} UTC
                </span>
                <span className="text-[10px] font-mono-tabular text-[#758696]">
                  PF {selectedBucket.profitFactor.toFixed(2)} · Exp {formatSigned(selectedBucket.avgPnl)}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setRightMode('rangeMinutes')}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                    rightMode === 'rangeMinutes'
                      ? 'bg-[#2962FF] text-white'
                      : 'bg-[#131722] border border-[#2b2b43] text-[#d1d4dc]'
                  }`}
                >
                  30 Minutes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRightMode('topAllMinutes');
                    setMinuteSort('trades');
                    setMinuteSortAsc(false);
                  }}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                    rightMode === 'topAllMinutes'
                      ? 'bg-[#2962FF] text-white'
                      : 'bg-[#131722] border border-[#2b2b43] text-[#d1d4dc]'
                  }`}
                >
                  Top 24h Min
                </button>
              </div>
            </div>

            {/* Daily frequency & L/S stats strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono-tabular">
              <div className="bg-[#131722] border border-[#2b2b43] rounded px-2 py-1">
                <div className="text-[#758696]">Trade Prob</div>
                <div className="text-[#f59e0b] font-semibold">
                  {selectedBucket.tradeProbability.toFixed(1)}%{' '}
                  <span className="text-[#758696] font-normal">
                    ({selectedBucket.daysWithTrades}/{selectedBucket.daysWithCandles}d)
                  </span>
                </div>
              </div>

              <div className="bg-[#131722] border border-[#2b2b43] rounded px-2 py-1">
                <div className="text-[#758696]">1 / 2 / 3+ Trades/Day</div>
                <div className="text-white font-semibold truncate" title={`0 trades: ${selectedBucket.daysWith0Trades}d | 1 trade: ${selectedBucket.daysWith1Trade}d (${pct1}%) | 2 trades: ${selectedBucket.daysWith2Trades}d (${pct2}%) | 3+ trades: ${selectedBucket.daysWith3PlusTrades}d (${pct3Plus}%) | Max in 1 day: ${selectedBucket.maxTradesInDay}`}>
                  {selectedBucket.daysWith1Trade} ({pct1}%) · {selectedBucket.daysWith2Trades} ({pct2}%) ·{' '}
                  {selectedBucket.daysWith3PlusTrades} ({pct3Plus}%)
                </div>
              </div>

              <div className="bg-[#131722] border border-[#2b2b43] rounded px-2 py-1">
                <div className="text-[#758696]">Avg/Day (Active)</div>
                <div className="text-white font-semibold">
                  {selectedBucket.avgTradesPerDay.toFixed(2)}{' '}
                  <span className="text-[#758696] font-normal">
                    ({selectedBucket.avgTradesOnActiveDays.toFixed(2)} · max {selectedBucket.maxTradesInDay})
                  </span>
                </div>
              </div>

              <div className="bg-[#131722] border border-[#2b2b43] rounded px-2 py-1">
                <div className="text-[#758696]">Long / Short WR</div>
                <div className="text-white font-semibold">
                  <span className="text-[#26a69a]">{selectedBucket.longWinRate.toFixed(0)}%</span>
                  <span className="text-[#758696]"> ({selectedBucket.longTrades}) / </span>
                  <span className="text-[#ef5350]">{selectedBucket.shortWinRate.toFixed(0)}%</span>
                  <span className="text-[#758696]"> ({selectedBucket.shortTrades})</span>
                </div>
              </div>
            </div>

            {/* 30-Minute Mini Bar Visual when viewing rangeMinutes in Expanded mode */}
            {isExpanded && rightMode === 'rangeMinutes' && (
              <div className="pt-1">
                <div className="h-10 flex items-end gap-[2px]">
                  {selectedBucket.minutes.map((m) => {
                    const hPct =
                      m.totalTrades > 0
                        ? Math.max(10, (m.totalTrades / maxMinuteTradesInSelected) * 100)
                        : 4;
                    const color =
                      m.totalTrades === 0
                        ? 'bg-[#2b2b43]/60'
                        : m.winRate >= 50
                          ? 'bg-[#26a69a]'
                          : 'bg-[#ef5350]';
                    return (
                      <div
                        key={m.minuteOfDay}
                        title={`${m.label} UTC\nTrades: ${m.totalTrades.toLocaleString()}\nWin Rate: ${m.winRate.toFixed(1)}% (${m.winningTrades}W/${m.losingTrades}L)\nProb: ${m.tradeProbability.toFixed(1)}%\nNet PnL: ${formatSigned(m.netPnl)}`}
                        className="flex-1 h-full flex items-end"
                      >
                        <div
                          className={`w-full rounded-t-[2px] ${color}`}
                          style={{ height: `${hPct}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between text-[9px] font-mono-tabular text-[#758696] mt-0.5">
                  <span>{selectedBucket.startLabel}</span>
                  <span>+15m</span>
                  <span>{selectedBucket.endLabel}</span>
                </div>
              </div>
            )}
          </div>

          {/* Per-Minute Candle Table */}
          <div className="flex-1 min-h-0 overflow-auto">
            <table
              className="w-full text-left border-collapse text-[11px] font-mono-tabular"
              data-testid="minute-candles-table"
            >
              <thead className="sticky top-0 bg-[#131722] border-b border-[#2b2b43] text-[10px] text-[#758696] z-10">
                <tr>
                  <th className="py-1.5 px-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => handleToggleMinuteSort('time')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Candle</span>
                      {minuteSort === 'time' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleMinuteSort('trades')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Trades</span>
                      {minuteSort === 'trades' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleMinuteSort('winRate')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Win Rate</span>
                      {minuteSort === 'winRate' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium text-right">W / L</th>
                  <th className="py-1.5 px-2 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleMinuteSort('prob')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Prob %</span>
                      {minuteSort === 'prob' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                  <th className="py-1.5 px-2.5 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleMinuteSort('pnl')}
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <span>Net PnL</span>
                      {minuteSort === 'pnl' && <ArrowDownUp className="w-2.5 h-2.5 text-[#2962FF]" />}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2b2b43]/50">
                {(rightMode === 'rangeMinutes' ? sortedMinutes : topAllMinutes).map((m) => {
                  const hasTrades = m.totalTrades > 0;
                  return (
                    <tr
                      key={m.minuteOfDay}
                      onClick={
                        rightMode === 'topAllMinutes'
                          ? () => {
                              setSelectedBucketIdx(m.bucketIndex);
                              setRightMode('rangeMinutes');
                            }
                          : undefined
                      }
                      className={`h-7 ${
                        rightMode === 'topAllMinutes' ? 'cursor-pointer' : ''
                      } ${
                        hasTrades
                          ? 'hover:bg-[#131722] text-[#d1d4dc]'
                          : 'text-[#758696]/55'
                      }`}
                      title={`Candle ${m.label} UTC · L: ${m.longTrades}, S: ${m.shortTrades} · Days w/ trade: ${m.daysWithTrades}/${m.daysWithCandles} · Avg PnL: ${formatSigned(m.avgPnl)}`}
                    >
                      <td className="px-2.5 whitespace-nowrap font-medium">{m.label}</td>
                      <td className="px-2 text-right whitespace-nowrap text-white">
                        {m.totalTrades.toLocaleString()}
                      </td>
                      <td className="px-2 text-right whitespace-nowrap">
                        {m.closedTrades > 0 ? (
                          <span className={m.winRate >= 50 ? 'text-[#26a69a]' : 'text-[#ef5350]'}>
                            {m.winRate.toFixed(1)}%
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 text-right whitespace-nowrap text-[10px]">
                        <span className="text-[#26a69a]">{m.winningTrades}</span>
                        <span className="text-[#758696]">/</span>
                        <span className="text-[#ef5350]">{m.losingTrades}</span>
                      </td>
                      <td className="px-2 text-right whitespace-nowrap">
                        <span className={m.tradeProbability > 0 ? 'text-[#f59e0b]' : ''}>
                          {m.tradeProbability.toFixed(1)}%
                        </span>
                      </td>
                      <td
                        className={`px-2.5 text-right whitespace-nowrap font-medium ${
                          !hasTrades
                            ? ''
                            : m.netPnl >= 0
                              ? 'text-[#26a69a]'
                              : 'text-[#ef5350]'
                        }`}
                      >
                        {hasTrades ? formatSigned(m.netPnl) : '0.00'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
