import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clock } from 'lucide-react';
import {
  TIMEFRAME_OPTIONS,
  canAggregateTo,
  getTicksPerBarEstimate,
  type TimeframeGroup,
  type TimeframeId,
} from '../engine/timeframe';

interface TimeframeSelectorProps {
  value: TimeframeId;
  sourceTimeframe: TimeframeId;
  minTimeframe?: TimeframeId;
  onChange: (tf: TimeframeId) => void;
  disabled?: boolean;
}

const GROUPS: TimeframeGroup[] = ['Seconds', 'Minutes', 'Hours', 'Days / Weeks / Months'];

export function TimeframeSelector({
  value,
  sourceTimeframe,
  minTimeframe,
  onChange,
  disabled = false,
}: TimeframeSelectorProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const effectiveMinTf = minTimeframe ?? sourceTimeframe;
  const activeTicksPerBar = getTicksPerBarEstimate(sourceTimeframe, value);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid="timeframe-selector-btn"
        title={
          activeTicksPerBar !== null
            ? `Strategy & Chart TF (${value}) · ${activeTicksPerBar.toLocaleString()} × ${sourceTimeframe} live ticks per bar`
            : `Chart & Backtest Timeframe (${value}) · Source data: ${effectiveMinTf}`
        }
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#131722] border border-[#2b2b43] hover:border-[#2962FF] disabled:opacity-50 text-[11px] font-mono-tabular font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Clock className="w-3 h-3 text-[#2962FF]" />
        <span>{value}</span>
        {sourceTimeframe !== value && (
          <span className="text-[10px] font-normal text-[#26a69a]">
            {activeTicksPerBar !== null
              ? `(${activeTicksPerBar.toLocaleString()}× ${sourceTimeframe})`
              : `(${sourceTimeframe})`}
          </span>
        )}
        <ChevronDown className="w-3 h-3 text-[#758696]" />
      </button>

      {open && (
        <div
          className="absolute left-0 top-full mt-1.5 z-50 w-[300px] sm:w-[340px] bg-[#131722] border border-[#2b2b43] rounded-xl shadow-2xl p-3 space-y-2.5"
          role="listbox"
          aria-label="Select Chart and Strategy Timeframe"
          data-testid="timeframe-selector-menu"
        >
          <div className="border-b border-[#2b2b43] pb-1.5 space-y-0.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-white">Chart &amp; Strategy Timeframe</span>
              <span className="text-[#26a69a] font-mono-tabular">File: {effectiveMinTf}</span>
            </div>
            <p className="text-[10px] text-[#758696] leading-snug">
              Pick any TF ≥ {effectiveMinTf} to chart and backtest.
            </p>
          </div>

          {GROUPS.map((grp) => {
            const items = TIMEFRAME_OPTIONS.filter((t) => t.group === grp);
            return (
              <div key={grp} className="space-y-1">
                <div className="text-[10px] font-medium text-[#758696]">{grp}</div>
                <div className="grid grid-cols-4 gap-1">
                  {items.map((opt) => {
                    const allowed = canAggregateTo(effectiveMinTf, opt.id);
                    const isSelected = value === opt.id;
                    const optTicks = canAggregateTo(sourceTimeframe, opt.id)
                      ? getTicksPerBarEstimate(sourceTimeframe, opt.id)
                      : null;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={!allowed}
                        onClick={() => {
                          if (!allowed) return;
                          onChange(opt.id);
                          setOpen(false);
                        }}
                        title={
                          allowed
                            ? optTicks !== null
                              ? `${opt.label} (${opt.id}) — ${optTicks.toLocaleString()} × ${sourceTimeframe} ticks/bar`
                              : `${opt.label} (${opt.id})`
                            : `File timeframe is ${effectiveMinTf}; load ${opt.id} or smaller candles to view ${opt.id}`
                        }
                        className={`px-2 py-1 rounded text-[11px] font-mono-tabular transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'bg-[#2962FF] text-white font-semibold'
                            : allowed
                              ? 'bg-[#0E1015] border border-[#2b2b43] text-[#d1d4dc] hover:text-white hover:border-[#2962FF]'
                              : 'bg-[#0E1015]/50 border border-[#2b2b43]/40 text-[#758696]'
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
