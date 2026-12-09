import React, { useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Printer,
} from 'lucide-react';
import { formatPlanTimeRange } from '../../lib/dtrUtils';
import { FieldWorkPlan, WorkerProfile } from '../../types/fieldWork';

export interface DisplayPlanForWeekly extends FieldWorkPlan {
  isQueuedOffline?: boolean;
}

interface WeeklyFieldWorkPlanViewProps {
  worker: WorkerProfile | null;
  plans: DisplayPlanForWeekly[];
  anchorDateStr: string;
  onChangeAnchorDate?: (nextDateStr: string) => void;
}

interface WeekDayRow {
  dayLabel: string;
  dateStr: string;
  shortDate: string;
  isWeekend: boolean;
  plans: DisplayPlanForWeekly[];
}

const WEEKDAY_NAMES = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;

const REMARKS_STORAGE_KEY = 'oca_weekly_plan_remarks_v1';
const SIGNATORIES_STORAGE_KEY = 'oca_weekly_plan_signatories_v1';

interface SignatoriesConfig {
  approvedName: string;
  approvedTitle: string;
  notedName: string;
  notedTitle1: string;
  notedTitle2: string;
  mayorName: string;
  mayorTitle: string;
}

const DEFAULT_SIGNATORIES: SignatoriesConfig = {
  approvedName: 'ENGR. JULIUS B. MONGE',
  approvedTitle: 'Head of Office/Unit/Section',
  notedName: 'CHALYN A. CANDOLE',
  notedTitle1: 'AO IV- CHRMO II',
  notedTitle2: 'ICO-CHRMO',
  mayorName: 'LUZ V. MERCADO',
  mayorTitle: 'City Mayor',
};

function parseYmd(ymd: string): Date {
  const parts = ymd.split('-').map(Number);
  if (parts.length === 3 && !parts.some(Number.isNaN)) {
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }
  return new Date();
}

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toShortDate(d: Date): string {
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const yy = String(d.getFullYear()).slice(-2);
  return `${m}/${day}/${yy}`;
}

function getMondayOfWeek(ymd: string): Date {
  const d = parseYmd(ymd);
  const dow = d.getDay(); // 0=Sun..6=Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + diffToMonday);
  return d;
}

function formatWeekRangeLabel(monday: Date): string {
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const monLabel = monday.toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
  });
  const sunLabel = sunday.toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return `${monLabel} – ${sunLabel}`;
}

function loadRemarksMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(REMARKS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function loadSignatories(): SignatoriesConfig {
  try {
    const raw = localStorage.getItem(SIGNATORIES_STORAGE_KEY);
    if (!raw) return DEFAULT_SIGNATORIES;
    return { ...DEFAULT_SIGNATORIES, ...(JSON.parse(raw) as Partial<SignatoriesConfig>) };
  } catch {
    return DEFAULT_SIGNATORIES;
  }
}

export const WeeklyFieldWorkPlanView: React.FC<WeeklyFieldWorkPlanViewProps> = ({
  worker,
  plans,
  anchorDateStr,
  onChangeAnchorDate,
}) => {
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>(() =>
    loadRemarksMap()
  );
  const [signatories, setSignatories] = useState<SignatoriesConfig>(() =>
    loadSignatories()
  );
  const [editingSignatories, setEditingSignatories] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(REMARKS_STORAGE_KEY, JSON.stringify(remarksMap));
    } catch {
      // Ignore storage quota restrictions
    }
  }, [remarksMap]);

  useEffect(() => {
    try {
      localStorage.setItem(SIGNATORIES_STORAGE_KEY, JSON.stringify(signatories));
    } catch {
      // Ignore storage quota restrictions
    }
  }, [signatories]);

  const mondayDate = useMemo(
    () => getMondayOfWeek(anchorDateStr),
    [anchorDateStr]
  );

  const weekRows = useMemo<WeekDayRow[]>(() => {
    const byDate = new Map<string, DisplayPlanForWeekly[]>();
    for (const p of plans) {
      if (worker && p.workerId !== worker.uid) continue;
      const list = byDate.get(p.planDate) || [];
      list.push(p);
      byDate.set(p.planDate, list);
    }
    byDate.forEach((list) =>
      list.sort((a, b) => a.planTime.localeCompare(b.planTime))
    );

    return WEEKDAY_NAMES.map((dayLabel, idx) => {
      const d = new Date(mondayDate);
      d.setDate(mondayDate.getDate() + idx);
      const dateStr = toYmd(d);
      return {
        dayLabel,
        dateStr,
        shortDate: toShortDate(d),
        isWeekend: idx >= 5,
        plans: byDate.get(dateStr) || [],
      };
    });
  }, [mondayDate, plans, worker]);

  const shiftWeek = (deltaWeeks: number) => {
    const next = new Date(mondayDate);
    next.setDate(mondayDate.getDate() + deltaWeeks * 7);
    onChangeAnchorDate?.(toYmd(next));
  };

  const jumpToThisWeek = () => {
    onChangeAnchorDate?.(toYmd(new Date()));
  };

  const getRemarkKey = (dateStr: string) =>
    `${worker?.uid || 'anon'}_${dateStr}`;

  const handleRemarkChange = (dateStr: string, val: string) => {
    const key = getRemarkKey(dateStr);
    setRemarksMap((prev) => ({ ...prev, [key]: val }));
  };

  const handleDownloadPdf = () => {
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'letter',
    });

    const pageW = doc.internal.pageSize.getWidth(); // 279.4mm
    const marginX = 16;
    const contentW = pageW - marginX * 2; // 247.4mm

    // Header
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.text('OFFICE OF THE CITY AGRICULTURIST', pageW / 2, 16, {
      align: 'center',
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('WEEKLY FIELD WORK PLAN', pageW / 2, 23, {
      align: 'center',
    });

    // Worker metadata block with underlined values matching form
    const labelX = marginX + 6;
    const valueX = pageW / 2 - 6;
    const lineEndX = pageW - marginX - 18;
    const metaRows = [
      { label: 'NAME:', value: (worker?.fullName || '').toUpperCase() },
      { label: 'DESIGNATION:', value: worker?.designation || '' },
      { label: 'AREA OF ASSIGNMENT:', value: worker?.assignedZone || '' },
    ];

    doc.setFontSize(9.5);
    let metaY = 32;
    for (const row of metaRows) {
      doc.setFont('helvetica', 'normal');
      doc.text(row.label, labelX, metaY);
      doc.setFont('helvetica', 'bold');
      const truncatedVal = doc.splitTextToSize(
        row.value || ' ',
        lineEndX - valueX - 2
      )[0];
      doc.text(truncatedVal || '', valueX + 1, metaY);
      doc.setLineWidth(0.3);
      doc.line(valueX, metaY + 1.2, lineEndX, metaY + 1.2);
      metaY += 5.5;
    }

    // Table structure
    const tableTopY = 50;
    const colWidths = [23, 35, 28, 43, 83, contentW - (23 + 35 + 28 + 43 + 83)];
    const headers = [
      'DATE',
      'TIME',
      'DAY',
      'PLACE TO BE\nVISITED',
      'ACTIVITY TO BE CONDUCTED',
      'REMARKS',
    ];

    const headerH = 12;
    doc.setLineWidth(0.35);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);

    let x = marginX;
    headers.forEach((h, i) => {
      doc.rect(x, tableTopY, colWidths[i], headerH);
      const lines = h.split('\n');
      if (lines.length === 2) {
        doc.text(lines[0], x + colWidths[i] / 2, tableTopY + 4.8, {
          align: 'center',
        });
        doc.text(lines[1], x + colWidths[i] / 2, tableTopY + 9.2, {
          align: 'center',
        });
      } else {
        doc.text(lines[0], x + colWidths[i] / 2, tableTopY + 7.2, {
          align: 'center',
        });
      }
      x += colWidths[i];
    });

    // Compute dynamic row heights so multi-line activities never overflow
    let cursorY = tableTopY + headerH;
    const minRowH = 11.5;

    doc.setFontSize(9);
    for (const row of weekRows) {
      const remarkVal = (remarksMap[getRemarkKey(row.dateStr)] || '').trim();
      const hasEntries = row.plans.length > 0;
      const showDate = !row.isWeekend || hasEntries || remarkVal !== '';

      const dateText = showDate ? row.shortDate : '';
      const timeLines: string[] = hasEntries
        ? row.plans.flatMap(
            (p) =>
              doc.splitTextToSize(
                formatPlanTimeRange(p.planTime, p.planTimeOut),
                colWidths[1] - 3
              ) as string[]
          )
        : row.isWeekend
          ? []
          : ['-'];
      const placeLines: string[] = hasEntries
        ? row.plans.flatMap(
            (p) => doc.splitTextToSize(p.location, colWidths[3] - 4) as string[]
          )
        : [];
      const activityLines: string[] = hasEntries
        ? row.plans.flatMap(
            (p) => doc.splitTextToSize(p.activity, colWidths[4] - 4) as string[]
          )
        : row.isWeekend
          ? []
          : ['-'];
      const remarkLines: string[] = remarkVal
        ? (doc.splitTextToSize(remarkVal, colWidths[5] - 4) as string[])
        : row.isWeekend
          ? []
          : hasEntries
            ? []
            : ['-'];

      const maxLines = Math.max(
        1,
        timeLines.length,
        placeLines.length,
        activityLines.length,
        remarkLines.length
      );
      const rowH = Math.max(minRowH, maxLines * 4.4 + 4.2);

      let colX = marginX;
      for (let c = 0; c < colWidths.length; c++) {
        doc.rect(colX, cursorY, colWidths[c], rowH);
        colX += colWidths[c];
      }

      // Col 0: DATE
      doc.setFont('helvetica', 'normal');
      if (dateText) {
        doc.text(dateText, marginX + colWidths[0] / 2, cursorY + rowH / 2 + 1.2, {
          align: 'center',
        });
      }

      // Col 1: TIME
      if (timeLines.length > 0) {
        const startY =
          cursorY + (rowH - timeLines.length * 4.2) / 2 + 3.2;
        timeLines.forEach((line: string, idx: number) => {
          doc.text(
            line,
            marginX + colWidths[0] + colWidths[1] / 2,
            startY + idx * 4.2,
            { align: 'center' }
          );
        });
      }

      // Col 2: DAY
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(
        row.dayLabel,
        marginX + colWidths[0] + colWidths[1] + colWidths[2] / 2,
        cursorY + rowH / 2 + 1.2,
        { align: 'center' }
      );
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);

      // Col 3: PLACE TO BE VISITED
      const placeX = marginX + colWidths[0] + colWidths[1] + colWidths[2] + 2;
      if (placeLines.length > 0) {
        const startY =
          cursorY + (rowH - placeLines.length * 4.2) / 2 + 3.2;
        placeLines.forEach((line: string, idx: number) => {
          doc.text(line, placeX, startY + idx * 4.2);
        });
      }

      // Col 4: ACTIVITY TO BE CONDUCTED
      const actX =
        marginX + colWidths[0] + colWidths[1] + colWidths[2] + colWidths[3] + 2;
      if (activityLines.length > 0) {
        const startY =
          cursorY + (rowH - activityLines.length * 4.2) / 2 + 3.2;
        activityLines.forEach((line: string, idx: number) => {
          doc.text(line, actX, startY + idx * 4.2);
        });
      }

      // Col 5: REMARKS
      const remX =
        marginX +
        colWidths[0] +
        colWidths[1] +
        colWidths[2] +
        colWidths[3] +
        colWidths[4];
      if (remarkLines.length > 0) {
        const startY =
          cursorY + (rowH - remarkLines.length * 4.2) / 2 + 3.2;
        remarkLines.forEach((line: string, idx: number) => {
          doc.text(line, remX + colWidths[5] / 2, startY + idx * 4.2, {
            align: 'center',
          });
        });
      }

      cursorY += rowH;
    }

    // Signatories section
    const sigTopY = Math.max(cursorY + 9, 154);
    const leftBlockCenterX = marginX + contentW * 0.25;
    const rightBlockCenterX = marginX + contentW * 0.72;

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.text('SUBMITTED BY:', marginX + 4, sigTopY);
    doc.text('APPROVED:', marginX + contentW * 0.5, sigTopY);

    // Employee name & signature line
    const empName = (worker?.fullName || 'NAME OF EMPLOYEE').toUpperCase();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(empName, leftBlockCenterX, sigTopY + 12, { align: 'center' });
    doc.setLineWidth(0.35);
    doc.line(
      leftBlockCenterX - 34,
      sigTopY + 13.5,
      leftBlockCenterX + 34,
      sigTopY + 13.5
    );
    doc.setFont('helvetica', 'normal');
    doc.text('Name of Employee', leftBlockCenterX, sigTopY + 18, {
      align: 'center',
    });

    // Approved Head of Office
    doc.setFont('helvetica', 'bold');
    doc.text(signatories.approvedName, rightBlockCenterX, sigTopY + 12, {
      align: 'center',
    });
    const approvedW = Math.max(
      46,
      doc.getTextWidth(signatories.approvedName) + 6
    );
    doc.line(
      rightBlockCenterX - approvedW / 2,
      sigTopY + 13.5,
      rightBlockCenterX + approvedW / 2,
      sigTopY + 13.5
    );
    doc.setFont('helvetica', 'normal');
    doc.text(signatories.approvedTitle, rightBlockCenterX, sigTopY + 18, {
      align: 'center',
    });

    // Row 2: NOTED + Mayor
    const row2Y = sigTopY + 28;
    doc.setFont('helvetica', 'bold');
    doc.text('NOTED:', marginX + 4, row2Y);

    doc.text(signatories.notedName, leftBlockCenterX, row2Y + 8, {
      align: 'center',
    });
    doc.setFont('helvetica', 'normal');
    doc.text(signatories.notedTitle1, leftBlockCenterX, row2Y + 12.8, {
      align: 'center',
    });
    doc.text(signatories.notedTitle2, leftBlockCenterX, row2Y + 17.6, {
      align: 'center',
    });

    doc.setFont('helvetica', 'bold');
    doc.text(signatories.mayorName, rightBlockCenterX, row2Y + 8, {
      align: 'center',
    });
    const mayorW = Math.max(36, doc.getTextWidth(signatories.mayorName) + 6);
    doc.line(
      rightBlockCenterX - mayorW / 2,
      row2Y + 9.2,
      rightBlockCenterX + mayorW / 2,
      row2Y + 9.2
    );
    doc.setFont('helvetica', 'normal');
    doc.text(signatories.mayorTitle, rightBlockCenterX, row2Y + 13.8, {
      align: 'center',
    });

    const safeName = (worker?.fullName || 'Worker')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    const weekStartYmd = toYmd(mondayDate);
    doc.save(`Weekly_Field_Work_Plan_${safeName}_${weekStartYmd}.pdf`);
  };

  const totalWeekPlans = weekRows.reduce((sum, r) => sum + r.plans.length, 0);

  return (
    <div className="space-y-4">
      {/* Toolbar (hidden when printing) */}
      <div className="no-print bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => shiftWeek(-1)}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-50"
              aria-label="Previous week"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs sm:text-sm font-bold text-slate-900 px-1 tabular-nums">
              Week of {formatWeekRangeLabel(mondayDate)}
            </span>
            <button
              type="button"
              onClick={() => shiftWeek(1)}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-50"
              aria-label="Next week"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={jumpToThisWeek}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              This Week
            </button>
            <span className="text-xs text-slate-500 tabular-nums ml-1">
              ({totalWeekPlans} scheduled {totalWeekPlans === 1 ? 'entry' : 'entries'})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingSignatories((v) => !v)}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Edit3 className="w-3.5 h-3.5" />
              {editingSignatories ? 'Hide Signatories' : 'Edit Signatories'}
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Form
            </button>
          </div>
        </div>

        {editingSignatories && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700">Approved By</div>
              <input
                type="text"
                value={signatories.approvedName}
                onChange={(e) =>
                  setSignatories({ ...signatories, approvedName: e.target.value })
                }
                placeholder="Head of Office Name"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={signatories.approvedTitle}
                onChange={(e) =>
                  setSignatories({ ...signatories, approvedTitle: e.target.value })
                }
                placeholder="Title"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700">Noted By</div>
              <input
                type="text"
                value={signatories.notedName}
                onChange={(e) =>
                  setSignatories({ ...signatories, notedName: e.target.value })
                }
                placeholder="HRMO Name"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={signatories.notedTitle1}
                  onChange={(e) =>
                    setSignatories({ ...signatories, notedTitle1: e.target.value })
                  }
                  placeholder="Title line 1"
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={signatories.notedTitle2}
                  onChange={(e) =>
                    setSignatories({ ...signatories, notedTitle2: e.target.value })
                  }
                  placeholder="Title line 2"
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700">City Mayor</div>
              <input
                type="text"
                value={signatories.mayorName}
                onChange={(e) =>
                  setSignatories({ ...signatories, mayorName: e.target.value })
                }
                placeholder="City Mayor Name"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={signatories.mayorTitle}
                onChange={(e) =>
                  setSignatories({ ...signatories, mayorTitle: e.target.value })
                }
                placeholder="Title"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
        )}
      </div>

      {/* Printable Official Form Sheet */}
      <div className="print-landscape bg-white border border-slate-300 rounded-xl p-5 sm:p-8 text-black overflow-x-auto print:border-0 print:rounded-none print:p-0">
        <div className="min-w-[780px] max-w-[1000px] mx-auto">
          {/* Form Title */}
          <div className="text-center mb-5">
            <div className="text-xs font-medium tracking-wide uppercase">
              OFFICE OF THE CITY AGRICULTURIST
            </div>
            <h2 className="text-xl font-bold tracking-wide uppercase mt-0.5">
              WEEKLY FIELD WORK PLAN
            </h2>
          </div>

          {/* Employee Metadata Block */}
          <div className="grid grid-cols-1 gap-1.5 text-xs mb-4 px-2">
            <div className="grid grid-cols-[200px_1fr] sm:grid-cols-[360px_1fr] items-end gap-4">
              <span className="uppercase">NAME:</span>
              <span className="border-b border-black pb-0.5 font-semibold uppercase min-h-[18px]">
                {worker?.fullName || ''}
              </span>
            </div>
            <div className="grid grid-cols-[200px_1fr] sm:grid-cols-[360px_1fr] items-end gap-4">
              <span className="uppercase">DESIGNATION:</span>
              <span className="border-b border-black pb-0.5 font-medium min-h-[18px]">
                {worker?.designation || ''}
              </span>
            </div>
            <div className="grid grid-cols-[200px_1fr] sm:grid-cols-[360px_1fr] items-end gap-4">
              <span className="uppercase">AREA OF ASSIGNMENT:</span>
              <span className="border-b border-black pb-0.5 font-medium min-h-[18px]">
                {worker?.assignedZone || ''}
              </span>
            </div>
          </div>

          {/* Weekly Schedule Table (MONDAY - SUNDAY) */}
          <table className="w-full border-collapse text-xs tabular-nums">
            <thead>
              <tr>
                <th className="border border-black px-2 py-2.5 text-center font-bold uppercase w-[9%]">
                  DATE
                </th>
                <th className="border border-black px-2 py-2.5 text-center font-bold uppercase w-[16%]">
                  TIME
                </th>
                <th className="border border-black px-2 py-2.5 text-center font-bold uppercase w-[12%]">
                  DAY
                </th>
                <th className="border border-black px-2 py-2.5 text-center font-bold uppercase w-[18%]">
                  PLACE TO BE VISITED
                </th>
                <th className="border border-black px-2 py-2.5 text-center font-bold uppercase w-[31%]">
                  ACTIVITY TO BE CONDUCTED
                </th>
                <th className="border border-black px-2 py-2.5 text-center font-bold uppercase w-[14%]">
                  REMARKS
                </th>
              </tr>
            </thead>
            <tbody>
              {weekRows.map((row) => {
                const remarkVal = remarksMap[getRemarkKey(row.dateStr)] || '';
                const hasEntries = row.plans.length > 0;
                const showDate =
                  !row.isWeekend || hasEntries || remarkVal.trim() !== '';

                return (
                  <tr key={row.dateStr} className="align-middle">
                    <td className="border border-black px-2 py-2 text-center font-mono h-10">
                      {showDate ? row.shortDate : ''}
                    </td>
                    <td className="border border-black px-2 py-2 text-center font-mono">
                      {hasEntries ? (
                        <div className="space-y-1">
                          {row.plans.map((p) => (
                            <div key={p.id}>
                              {formatPlanTimeRange(p.planTime, p.planTimeOut)}
                            </div>
                          ))}
                        </div>
                      ) : row.isWeekend ? (
                        ''
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="border border-black px-2 py-2 text-center font-semibold">
                      {row.dayLabel}
                    </td>
                    <td className="border border-black px-2.5 py-2 text-left">
                      {hasEntries ? (
                        <div className="space-y-1">
                          {row.plans.map((p) => (
                            <div key={p.id}>{p.location}</div>
                          ))}
                        </div>
                      ) : (
                        ''
                      )}
                    </td>
                    <td className="border border-black px-2.5 py-2 text-left">
                      {hasEntries ? (
                        <div className="space-y-1">
                          {row.plans.map((p) => (
                            <div key={p.id}>{p.activity}</div>
                          ))}
                        </div>
                      ) : row.isWeekend ? (
                        ''
                      ) : (
                        <span className="block text-center">—</span>
                      )}
                    </td>
                    <td className="border border-black px-2 py-1.5 text-center">
                      <input
                        type="text"
                        value={remarkVal}
                        onChange={(e) =>
                          handleRemarkChange(row.dateStr, e.target.value)
                        }
                        placeholder={row.isWeekend || hasEntries ? '' : '—'}
                        aria-label={`Remarks for ${row.dayLabel}`}
                        className="no-print w-full text-center text-xs bg-transparent border-0 focus:outline-none focus:bg-slate-50 rounded px-1 py-0.5 placeholder:text-black"
                      />
                      <span className="hidden print:inline">
                        {remarkVal || (row.isWeekend || hasEntries ? '' : '—')}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Signatories Block */}
          <div className="mt-7 grid grid-cols-2 gap-x-12 gap-y-8 text-xs">
            {/* Row 1 Left: SUBMITTED BY */}
            <div>
              <div className="font-bold uppercase">SUBMITTED BY:</div>
              <div className="mt-7 text-center max-w-[260px] mx-auto">
                <div className="border-b border-black pb-0.5 font-bold uppercase min-h-[18px]">
                  {worker?.fullName || ''}
                </div>
                <div className="mt-1">Name of Employee</div>
              </div>
            </div>

            {/* Row 1 Right: APPROVED */}
            <div>
              <div className="font-bold uppercase">APPROVED:</div>
              <div className="mt-7 text-center max-w-[260px] mx-auto">
                <div className="border-b border-black pb-0.5 font-bold uppercase">
                  {signatories.approvedName}
                </div>
                <div className="mt-1">{signatories.approvedTitle}</div>
              </div>
            </div>

            {/* Row 2 Left: NOTED */}
            <div>
              <div className="font-bold uppercase">NOTED:</div>
              <div className="mt-5 text-center max-w-[260px] mx-auto leading-snug">
                <div className="font-bold uppercase">{signatories.notedName}</div>
                <div>{signatories.notedTitle1}</div>
                <div>{signatories.notedTitle2}</div>
              </div>
            </div>

            {/* Row 2 Right: City Mayor */}
            <div className="flex items-end justify-center">
              <div className="mt-5 text-center w-full max-w-[260px] mx-auto">
                <div className="border-b border-black pb-0.5 font-bold uppercase inline-block px-6">
                  {signatories.mayorName}
                </div>
                <div className="mt-1">{signatories.mayorTitle}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
