import {
  Activity,
  Award,
  BarChart3,
  Scale,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { BacktestMetrics } from '../engine/types';

interface KpiStripProps {
  metrics: BacktestMetrics;
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
  return n.toLocaleString();
}

export function KpiStrip({ metrics }: KpiStripProps) {
  const netPositive = metrics.netProfit >= 0;
  const pfPositive = metrics.profitFactor >= 1;

  const items = [
    {
      label: 'Net Profit',
      value: `${netPositive ? '+' : ''}${metrics.netProfit.toFixed(2)}`,
      sub: `${netPositive ? '+' : ''}${metrics.netProfitPercent.toFixed(2)}%`,
      color: netPositive ? 'text-[#26a69a]' : 'text-[#ef5350]',
      icon: netPositive ? TrendingUp : TrendingDown,
    },
    {
      label: 'Win Rate',
      value: `${metrics.winRate.toFixed(1)}%`,
      sub: `${metrics.winningTrades.toLocaleString()}W/${metrics.losingTrades.toLocaleString()}L`,
      color: metrics.winRate >= 50 ? 'text-[#26a69a]' : 'text-[#d1d4dc]',
      icon: Award,
    },
    {
      label: 'Profit Factor',
      value: metrics.profitFactor.toFixed(2),
      sub: `Exp ${metrics.expectancy >= 0 ? '+' : ''}${metrics.expectancy.toFixed(2)}`,
      color: pfPositive ? 'text-[#26a69a]' : 'text-[#ef5350]',
      icon: Scale,
    },
    {
      label: 'Max Drawdown',
      value: `-${metrics.maxDrawdownPercent.toFixed(2)}%`,
      sub: `-${metrics.maxDrawdownAmount.toFixed(2)}`,
      color: 'text-[#ef5350]',
      icon: TrendingDown,
    },
    {
      label: 'Closed Trades',
      value: metrics.closedTrades.toLocaleString(),
      sub: `${formatCompactCount(metrics.barsInRange)} bars`,
      color: 'text-white',
      icon: BarChart3,
    },
    {
      label: 'Sharpe / Sortino',
      value: metrics.sharpeRatio.toFixed(2),
      sub: `Sortino ${metrics.sortinoRatio.toFixed(2)}`,
      color: metrics.sharpeRatio >= 1 ? 'text-[#26a69a]' : 'text-[#d1d4dc]',
      icon: Activity,
    },
  ];

  return (
    <div
      className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 shrink-0"
      data-testid="kpi-strip"
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <div
            key={item.label}
            className="bg-[#131722] border border-[#2b2b43] rounded-lg px-3 py-2 flex flex-col justify-between min-w-0"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-medium text-[#758696] tracking-tight truncate">
                {item.label}
              </span>
              <Icon className="w-3 h-3 text-[#758696] shrink-0" />
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-1.5 min-w-0">
              <span
                className={`text-sm font-semibold font-mono-tabular whitespace-nowrap shrink-0 ${item.color}`}
              >
                {item.value}
              </span>
              <span
                className="text-[10px] text-[#758696] font-mono-tabular truncate min-w-0 text-right"
                title={item.sub}
              >
                {item.sub}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
