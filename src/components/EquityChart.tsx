import { useEffect, useRef } from 'react';
import {
  AreaSeries,
  ColorType,
  createChart,
  HistogramSeries,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts';
import type { EquityPoint } from '../engine/types';

interface EquityChartProps {
  equityCurve: EquityPoint[];
  initialCapital: number;
}

export function EquityChart({ equityCurve, initialCapital }: EquityChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const equitySeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const ddSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const syncedLenRef = useRef<number>(0);
  const syncedLastTimeRef = useRef<number | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      width: Math.max(1, container.clientWidth),
      height: Math.max(1, container.clientHeight),
      layout: {
        background: { type: ColorType.Solid, color: '#131722' },
        textColor: '#d1d4dc',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#2b2b43' },
        horzLines: { color: '#2b2b43' },
      },
      crosshair: {
        mode: 1,
        vertLine: { color: '#758696', style: 1 },
        horzLine: { color: '#758696', style: 1 },
      },
      timeScale: {
        borderColor: '#2b2b43',
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        borderColor: '#2b2b43',
      },
    });

    const equitySeries = chart.addSeries(AreaSeries, {
      lineColor: '#2962FF',
      topColor: 'rgba(41, 98, 255, 0.28)',
      bottomColor: 'rgba(41, 98, 255, 0.02)',
      lineWidth: 2,
      title: 'Equity',
    });

    const ddSeries = chart.addSeries(HistogramSeries, {
      color: 'rgba(239, 83, 80, 0.45)',
      priceScaleId: 'dd',
      title: 'Drawdown %',
      priceFormat: {
        type: 'custom',
        formatter: (v: number) => `${v.toFixed(1)}%`,
      },
    });

    chart.priceScale('dd').applyOptions({
      scaleMargins: {
        top: 0.78,
        bottom: 0,
      },
    });

    chartRef.current = chart;
    equitySeriesRef.current = equitySeries;
    ddSeriesRef.current = ddSeries;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({
            width: Math.floor(width),
            height: Math.floor(height),
          });
        }
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      equitySeriesRef.current = null;
      ddSeriesRef.current = null;
      syncedLenRef.current = 0;
      syncedLastTimeRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    const equitySeries = equitySeriesRef.current;
    const ddSeries = ddSeriesRef.current;
    if (!chart || !equitySeries || !ddSeries) return;

    const prevLen = syncedLenRef.current;
    const prevLastTime = syncedLastTimeRef.current;
    const curLen = equityCurve.length;

    if (
      prevLen > 0 &&
      prevLastTime !== null &&
      curLen >= prevLen &&
      curLen - prevLen <= 16
    ) {
      const startFrom = Math.max(0, prevLen - 1);
      let ok = true;
      let lastT = prevLastTime;
      for (let i = startFrom; i < curLen; i++) {
        const pt = equityCurve[i];
        if (!Number.isFinite(pt.time) || !Number.isFinite(pt.equity) || !Number.isFinite(pt.drawdownPercent)) {
          continue;
        }
        if (pt.time < lastT) {
          ok = false;
          break;
        }
        try {
          equitySeries.update({
            time: pt.time as Time,
            value: Number(pt.equity.toFixed(2)),
          });
          ddSeries.update({
            time: pt.time as Time,
            value: Number((-pt.drawdownPercent).toFixed(2)),
          });
          lastT = pt.time;
        } catch {
          ok = false;
          break;
        }
      }
      if (ok) {
        syncedLenRef.current = curLen;
        syncedLastTimeRef.current = lastT;
        if (curLen > prevLen) {
          try {
            chart.timeScale().fitContent();
          } catch {
            // Ignore transient resize race
          }
        }
        return;
      }
    }

    const eqData: Array<{ time: Time; value: number }> = [];
    const ddData: Array<{ time: Time; value: number }> = [];
    for (let i = 0; i < equityCurve.length; i++) {
      const pt = equityCurve[i];
      if (!Number.isFinite(pt.time) || !Number.isFinite(pt.equity) || !Number.isFinite(pt.drawdownPercent)) {
        continue;
      }
      eqData.push({
        time: pt.time as Time,
        value: Number(pt.equity.toFixed(2)),
      });
      ddData.push({
        time: pt.time as Time,
        value: Number((-pt.drawdownPercent).toFixed(2)),
      });
    }

    equitySeries.setData(eqData);
    ddSeries.setData(ddData);
    syncedLenRef.current = curLen;
    syncedLastTimeRef.current =
      eqData.length > 0 ? Number(eqData[eqData.length - 1].time) : null;

    if (eqData.length >= 2) {
      try {
        chart.timeScale().fitContent();
      } catch {
        // Ignore transient resize race
      }
    }
    void initialCapital;
  }, [equityCurve, initialCapital]);

  return (
    <div className="relative w-full h-full" data-testid="equity-curve-chart">
      <div ref={containerRef} className="w-full h-full" />
    </div>
  );
}
