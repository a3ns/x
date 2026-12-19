import {
  Activity,
  Award,
  BarChart3,
  Scale,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { BacktestMetrics } from '../engine/types';
import { ChromeSparkle } from './ChromeSparkle';

interface KpiStripProps {
  metrics: BacktestMetrics;
}

export function KpiStrip({ metrics }: KpiStripProps) {
  const netPositive = metrics.netProfit >= 0;
  const pfPositive = metrics.profitFactor >= 1;

  const items = [
    {
      label: 'Net Profit',
      value: `${netPositive ? '+' : ''}${metrics.netProfit.toFixed(2)}`,
      sub: `${netPositive ? '+' : ''}${metrics.netProfitPercent.toFixed(2)}%`,
      color: netPositive ? 'text-[#C2EBFF] chrome-metric-glow' : 'text-[#FB7185]',
      icon: netPositive ? TrendingUp : TrendingDown,
      iconColor: netPositive ? 'text-[#7DD3FC]' : 'text-[#FB7185]',
      featured: true,
    },
    {
      label: 'Win Rate',
      value: `${metrics.winRate.toFixed(1)}%`,
      sub: `${metrics.winningTrades.toLocaleString()}W / ${metrics.losingTrades.toLocaleString()}L`,
      color: metrics.winRate >= 50 ? 'text-[#F4F7FB] chrome-metric-glow' : 'text-[#E6ECF5]',
      icon: Award,
      iconColor: 'text-[#E6ECF5]',
    },
    {
      label: 'Buy / Sell Trades',
      value: `${metrics.longTrades.toLocaleString()} / ${metrics.shortTrades.toLocaleString()}`,
      sub: `B ${metrics.longWinRate.toFixed(0)}% · S ${metrics.shortWinRate.toFixed(0)}%`,
      color: 'text-[#F4F7FB]',
      icon: BarChart3,
      iconColor: 'text-[#7DD3FC]',
    },
    {
      label: 'Wins / Losses',
      value: `${metrics.winningTrades.toLocaleString()} / ${metrics.losingTrades.toLocaleString()}`,
      sub: `Streak ${metrics.maxConsecutiveWins}W · ${metrics.maxConsecutiveLosses}L`,
      color: 'text-[#F4F7FB]',
      icon: BarChart3,
      iconColor: 'text-[#9FB0C7]',
    },
    {
      label: 'Profit Factor',
      value: metrics.profitFactor.toFixed(2),
      sub: `Exp ${metrics.expectancy >= 0 ? '+' : ''}${metrics.expectancy.toFixed(2)}`,
      color: pfPositive ? 'text-[#E6ECF5] chrome-metric-glow' : 'text-[#FB7185]',
      icon: Scale,
      iconColor: pfPositive ? 'text-[#9FB0C7]' : 'text-[#FB7185]',
    },
    {
      label: 'Max DD / Sharpe',
      value: `-${metrics.maxDrawdownPercent.toFixed(2)}%`,
      sub: `SR ${metrics.sharpeRatio.toFixed(2)}`,
      color: 'text-[#A9B7CC]',
      icon: Activity,
      iconColor: 'text-[#8696AD]',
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
            className="chrome-glass rounded-xl px-3 py-2 flex flex-col justify-between min-w-0 overflow-hidden transition-colors hover:bg-[#192640]/80"
          >
            {item.featured && (
              <ChromeSparkle
                size={11}
                subtle
                className="absolute top-1 right-1"
                delay="-0.8s"
              />
            )}
            <div className="flex items-center justify-between gap-1.5 pr-1">
              <span className="text-[10px] font-medium text-[#A9B7CC] tracking-tight truncate">
                {item.label}
              </span>
              <Icon className={`w-3 h-3 shrink-0 opacity-90 ${item.iconColor}`} />
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-1.5 min-w-0">
              <span
                className={`text-sm font-semibold font-mono-tabular whitespace-nowrap shrink-0 ${item.color}`}
              >
                {item.value}
              </span>
              <span
                className="text-[10px] text-[#8696AD] font-mono-tabular truncate min-w-0 text-right"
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
