import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { MAASIN_BARANGAYS } from '../../data/maasinBarangays';

export const MAX_COVERAGE_BARANGAYS = 5;

const BARANGAY_NAME_SET = new Set(MAASIN_BARANGAYS.map((b) => b.name));

export function parseBarangayCoverage(assignedZone?: string): string[] {
  if (!assignedZone) return [];
  return assignedZone
    .split(',')
    .map((s) => s.trim())
    .filter((name) => BARANGAY_NAME_SET.has(name))
    .slice(0, MAX_COVERAGE_BARANGAYS);
}

interface BarangayCoverageDropdownProps {
  selectedBarangays: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

export const BarangayCoverageDropdown: React.FC<
  BarangayCoverageDropdownProps
> = ({ selectedBarangays, onChange, disabled = false }) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return MAASIN_BARANGAYS;
    return MAASIN_BARANGAYS.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.classification.toLowerCase().includes(q)
    );
  }, [search]);

  const atLimit = selectedBarangays.length >= MAX_COVERAGE_BARANGAYS;

  const toggleBarangay = (name: string) => {
    if (disabled) return;
    if (selectedBarangays.includes(name)) {
      onChange(selectedBarangays.filter((b) => b !== name));
      return;
    }
    if (atLimit) return;
    onChange([...selectedBarangays, name]);
  };

  return (
    <div ref={containerRef} className="relative space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-medium text-slate-700">
          Area Coverage (70 Maasin City Barangays)
        </label>
        <span className="text-xs font-mono text-slate-500 tabular-nums">
          {selectedBarangays.length} / {MAX_COVERAGE_BARANGAYS} max
        </span>
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        aria-expanded={open}
        className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-left text-sm flex items-center justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-teal-600 ${
          disabled
            ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
            : 'bg-white text-slate-900 hover:border-slate-400'
        }`}
      >
        <span className="truncate">
          {selectedBarangays.length === 0
            ? 'Select up to 5 barangays...'
            : selectedBarangays.join(', ')}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {selectedBarangays.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedBarangays.map((name) => (
            <button
              key={name}
              type="button"
              disabled={disabled}
              onClick={() => toggleBarangay(name)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium ${
                disabled
                  ? 'border-slate-200 bg-slate-100 text-slate-600 cursor-not-allowed'
                  : 'border-teal-300 bg-teal-50 text-teal-900 hover:bg-teal-100'
              }`}
            >
              <span>{name}</span>
              {!disabled && <X className="w-3 h-3 text-teal-700" />}
            </button>
          ))}
        </div>
      )}

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-40 mt-1 rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
          <div className="p-2.5 border-b border-slate-100 space-y-2 bg-slate-50">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search any of the 70 barangays..."
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-600 px-1">
              <span>
                {atLimit
                  ? 'Maximum of 5 barangays selected. Uncheck one to change.'
                  : 'Select 1 to 5 barangays for your coverage area.'}
              </span>
              {selectedBarangays.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="font-semibold text-teal-700 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">
                No matching barangays found.
              </div>
            ) : (
              filtered.map((b) => {
                const checked = selectedBarangays.includes(b.name);
                const disabled = !checked && atLimit;
                return (
                  <button
                    key={b.name}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleBarangay(b.name)}
                    className={`w-full min-h-[44px] px-3.5 py-2 text-left text-xs flex items-center justify-between gap-3 transition-colors ${
                      checked
                        ? 'bg-teal-50/80 text-teal-950 font-semibold'
                        : disabled
                          ? 'text-slate-400 bg-slate-50/60 cursor-not-allowed'
                          : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                      <span className="truncate">{b.name}</span>
                    </div>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {b.classification}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
