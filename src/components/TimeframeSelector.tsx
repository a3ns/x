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
        className="btn-chrome-secondary flex items-center gap-1.5 px-2.5 py-1 rounded-md disabled:opacity-50 text-[11px] font-mono-tabular font-semibold text-[#F8F4FF] whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Clock className="w-3 h-3 text-[#F2E9FF]" />
        <span>{value}</span>
        {sourceTimeframe !== value && (
          <span className="text-[10px] font-normal text-[#D946EF]">
            {activeTicksPerBar !== null
              ? `(${activeTicksPerBar.toLocaleString()}× ${sourceTimeframe})`
              : `(${sourceTimeframe})`}
          </span>
        )}
        <ChevronDown className="w-3 h-3 text-[#A79FB8]" />
      </button>

      {open && (
        <div
          className="chrome-glass-strong absolute left-0 top-full mt-1.5 z-50 w-[300px] sm:w-[340px] rounded-xl p-3 space-y-2.5"
          role="listbox"
          aria-label="Select Chart and Strategy Timeframe"
          data-testid="timeframe-selector-menu"
        >
          <div className="border-b border-[rgba(184, 174, 208,0.2)] pb-1.5 space-y-0.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#F8F4FF]">Chart &amp; Strategy Timeframe</span>
              <span className="text-[#D946EF] font-mono-tabular">File: {effectiveMinTf}</span>
            </div>
            <p className="text-[10px] text-[#A79FB8] leading-snug">
              Pick any TF ≥ {effectiveMinTf} to chart and backtest.
            </p>
          </div>

          {GROUPS.map((grp) => {
            const items = TIMEFRAME_OPTIONS.filter((t) => t.group === grp);
            return (
              <div key={grp} className="space-y-1">
                <div className="text-[10px] font-medium text-[#A79FB8]">{grp}</div>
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
                            ? 'chrome-tab-active'
                            : allowed
                              ? 'bg-[#0D0A14]/78 border border-[rgba(184, 174, 208,0.18)] text-[#E4DCF0] hover:text-[#F8F4FF] hover:border-[#F2E9FF]/55'
                              : 'bg-[#0D0A14]/38 border border-[rgba(184, 174, 208,0.08)] text-[#968CAD]'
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
