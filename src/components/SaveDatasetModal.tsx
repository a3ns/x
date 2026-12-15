import { useEffect, useState } from 'react';
import { Clock, FolderGit2, HardDrive, Save, X } from 'lucide-react';
import type { ParsedDataset } from '../engine/types';
import {
  TIMEFRAME_OPTIONS,
  normalizeTimeframe,
  type TimeframeGroup,
  type TimeframeId,
} from '../engine/timeframe';
import { formatBytesCompact } from '../engine/candleLibrary';

export type SaveDestination = 'project' | 'browser';

interface SaveDatasetModalProps {
  open: boolean;
  dataset: ParsedDataset;
  initialTimeframe: TimeframeId;
  isSaving: boolean;
  saveProgress?: number | null;
  projectDataAvailable?: boolean;
  onCancel: () => void;
  onConfirmSave: (
    name: string,
    confirmedTimeframe: TimeframeId,
    destination: SaveDestination
  ) => void;
}

const GROUPS: TimeframeGroup[] = ['Seconds', 'Minutes', 'Hours', 'Days / Weeks / Months'];

function formatUtcShort(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd} ${hh}:${min}`;
}

export function SaveDatasetModal({
  open,
  dataset,
  initialTimeframe,
  isSaving,
  saveProgress = null,
  projectDataAvailable = false,
  onCancel,
  onConfirmSave,
}: SaveDatasetModalProps) {
  const [name, setName] = useState(dataset.name);
  const [selectedTf, setSelectedTf] = useState<TimeframeId>(initialTimeframe);
  const [destination, setDestination] = useState<SaveDestination>(
    projectDataAvailable ? 'project' : 'browser'
  );

  useEffect(() => {
    if (!open) return;
    setName(dataset.name);
    setSelectedTf(initialTimeframe || normalizeTimeframe(dataset.timeframeLabel));
    setDestination(projectDataAvailable ? 'project' : 'browser');
  }, [open, dataset.name, dataset.timeframeLabel, initialTimeframe, projectDataAvailable]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isSaving, onCancel]);

  if (!open) return null;

  const estBytes = dataset.candles.length * 48;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-csv-modal-title"
      data-testid="save-dataset-modal"
    >
      <div className="w-full max-w-lg bg-[#131722] border border-[#2b2b43] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#2b2b43] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Save className="w-4 h-4 text-[#2962FF]" />
            <h2 id="save-csv-modal-title" className="text-sm font-semibold text-white">
              Save Candle CSV to Library
            </h2>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            aria-label="Close save dialog"
            className="p-1 rounded text-[#758696] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-auto">
          <div className="text-xs text-[#d1d4dc] leading-relaxed">
            Save this candle dataset as a real <strong className="text-white">.csv</strong> file
            inside the project&apos;s <code className="text-[#26a69a]">data/</code> folder so
            anyone with the project can load it immediately, or save a fast copy to browser
            storage.
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isSaving || !projectDataAvailable}
              onClick={() => setDestination('project')}
              data-testid="save-dest-project"
              className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                destination === 'project'
                  ? 'bg-[#26a69a]/12 border-[#26a69a] text-white'
                  : 'bg-[#0E1015] border-[#2b2b43] text-[#d1d4dc] hover:border-[#758696]'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <FolderGit2 className="w-3.5 h-3.5 text-[#26a69a]" />
                <span>Project data/ Folder (.csv)</span>
              </div>
              <p className="text-[10px] text-[#758696] mt-1 leading-relaxed">
                {projectDataAvailable
                  ? 'Saves inside project data/ folder so anyone sharing the project can use it.'
                  : 'Requires running locally or via the app server.'}
              </p>
            </button>

            <button
              type="button"
              disabled={isSaving}
              onClick={() => setDestination('browser')}
              data-testid="save-dest-browser"
              className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                destination === 'browser'
                  ? 'bg-[#2962FF]/12 border-[#2962FF] text-white'
                  : 'bg-[#0E1015] border-[#2b2b43] text-[#d1d4dc] hover:border-[#758696]'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <HardDrive className="w-3.5 h-3.5 text-[#2962FF]" />
                <span>Browser Library</span>
              </div>
              <p className="text-[10px] text-[#758696] mt-1 leading-relaxed">
                Fast local binary cache inside this browser only (OPFS / IndexedDB).
              </p>
            </button>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="save-dataset-name" className="text-xs font-medium text-[#d1d4dc] block">
              {destination === 'project' ? 'CSV File Name (in data/)' : 'Dataset Name'}
            </label>
            <input
              id="save-dataset-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. XAUUSD_1s_2025.csv"
              className="w-full px-3 py-2 rounded-lg bg-[#0E1015] border border-[#2b2b43] text-xs font-mono-tabular text-white focus:outline-none focus:border-[#2962FF]"
            />
          </div>

          {/* Summary Row */}
          <div className="grid grid-cols-3 gap-2 text-[11px] font-mono-tabular bg-[#0E1015] border border-[#2b2b43] rounded-lg p-2.5">
            <div>
              <div className="text-[#758696]">Candles</div>
              <div className="text-white font-semibold">
                {dataset.candles.length.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[#758696]">Range (UTC)</div>
              <div className="text-[#d1d4dc] truncate" title={`${formatUtcShort(dataset.startTime)} - ${formatUtcShort(dataset.endTime)}`}>
                {formatUtcShort(dataset.startTime).slice(0, 10)} →{' '}
                {formatUtcShort(dataset.endTime).slice(0, 10)}
              </div>
            </div>
            <div>
              <div className="text-[#758696]">Storage Size</div>
              <div className="text-[#d1d4dc]">{formatBytesCompact(estBytes)}</div>
            </div>
          </div>

          {/* Mandatory Source Timeframe Confirmation */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#2962FF]" />
                <span>What is the timeframe of this CSV file?</span>
              </span>
              <span className="text-[11px] font-mono-tabular text-[#2962FF] font-semibold">
                Selected: {selectedTf}
              </span>
            </div>

            <div className="space-y-2.5 bg-[#0E1015] border border-[#2b2b43] rounded-lg p-3">
              {GROUPS.map((grp) => {
                const items = TIMEFRAME_OPTIONS.filter((t) => t.group === grp);
                return (
                  <div key={grp} className="space-y-1">
                    <div className="text-[10px] font-medium text-[#758696]">{grp}</div>
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-1">
                      {items.map((opt) => {
                        const active = selectedTf === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSelectedTf(opt.id)}
                            data-testid={`save-tf-${opt.id}`}
                            className={`px-2 py-1 rounded text-[11px] font-mono-tabular transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#2962FF] text-white font-semibold'
                                : 'bg-[#131722] border border-[#2b2b43] text-[#d1d4dc] hover:text-white hover:border-[#2962FF]'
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
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#2b2b43] bg-[#0E1015]/60 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-lg bg-[#131722] border border-[#2b2b43] text-xs font-medium text-[#d1d4dc] hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSaving || !name.trim()}
            onClick={() => onConfirmSave(name.trim(), selectedTf, destination)}
            data-testid="confirm-save-dataset-btn"
            className="px-4 py-1.5 rounded-lg bg-[#2962FF] hover:bg-[#1e53e5] disabled:opacity-60 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {isSaving
                ? `Saving${saveProgress !== null ? ` ${saveProgress}%` : '...'}`
                : destination === 'project'
                ? `Save to data/ as ${selectedTf}`
                : `Save as ${selectedTf}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
