import React from 'react';
import { AlertTriangle, Download, Printer } from 'lucide-react';
import {
  buildWorkerDtrRows,
  downloadCsv,
  formatMonthTitle,
  formatYearMonth,
} from '../../lib/dtrUtils';
import { FieldActivity, WorkerProfile } from '../../types/fieldWork';

interface DtrFormViewProps {
  worker: WorkerProfile;
  activities: FieldActivity[];
  year: number;
  monthIndex0: number;
}

export const DtrFormView: React.FC<DtrFormViewProps> = ({
  worker,
  activities,
  year,
  monthIndex0,
}) => {
  const rows = buildWorkerDtrRows(activities, worker.uid, year, monthIndex0);
  const monthTitle = formatMonthTitle(year, monthIndex0);
  const ym = formatYearMonth(year, monthIndex0);

  const excludedFlaggedActivities = activities
    .filter(
      (a) =>
        a.workerId === worker.uid &&
        a.activityDate.startsWith(ym) &&
        a.verificationStatus === 'flagged'
    )
    .sort((a, b) =>
      `${a.activityDate} ${a.timeLogged}`.localeCompare(
        `${b.activityDate} ${b.timeLogged}`
      )
    );

  const activeDays = rows.filter((r) => r.activityCount > 0).length;
  const totalLogs = rows.reduce((sum, r) => sum + r.activityCount, 0);
  const uniqueBarangays = Array.from(
    new Set(rows.flatMap((r) => r.barangays))
  ).sort();

  const handleExportCsv = () => {
    const headers = [
      'Day',
      'Date',
      'Weekday',
      'Barangay',
      'Activity Description / Field Notes',
      'Remarks',
    ];
    const csvRows = rows.map((r) => [
      r.day,
      r.dateStr,
      r.weekday,
      r.barangays.join(' / ') || '-',
      r.activityDescriptions || '-',
      r.remarks || '',
    ]);
    downloadCsv(
      `FieldWorkActivities_${worker.employeeId}_${ym}.csv`,
      headers,
      csvRows
    );
  };

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
        <div className="text-sm text-slate-700 tabular-nums">
          <span className="font-semibold text-slate-900">{worker.fullName}</span>
          {' · '}
          {activeDays} active field days · {totalLogs} logs ·{' '}
          {uniqueBarangays.length} barangays covered
          {excludedFlaggedActivities.length > 0 && (
            <span className="text-amber-800 font-medium">
              {' · '}
              {excludedFlaggedActivities.length} flagged excluded
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" />
            Print Field Work Activities
          </button>
        </div>
      </div>

      {excludedFlaggedActivities.length > 0 && (
        <div className="no-print rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {excludedFlaggedActivities.length} Flagged{' '}
              {excludedFlaggedActivities.length === 1 ? 'Activity' : 'Activities'}{' '}
              Excluded from DTR ({monthTitle})
            </span>
          </div>
          <p className="text-xs text-amber-800">
            Flagged field submissions are automatically omitted from the DTR table,
            day counts, and CSV export until verified by an administrator.
          </p>
          <div className="divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white overflow-hidden">
            {excludedFlaggedActivities.map((act) => (
              <div
                key={act.id}
                className="px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
              >
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {act.activityDate} {act.timeLogged}
                  </span>
                  <span className="text-slate-400"> · </span>
                  <span className="font-semibold text-slate-800">
                    Brgy. {act.barangay}
                  </span>
                  <span className="text-slate-400"> · </span>
                  <span className="text-slate-700">{act.activityType}</span>
                </div>
                <span className="text-red-700 font-medium truncate max-w-md">
                  {act.adminNotes?.trim() || 'Flagged for verification review'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Printable Field Work Activities Form */}
      <div className="bg-white border border-slate-300 rounded-xl p-6 sm:p-8 text-slate-900 overflow-x-auto">
        <div className="min-w-[680px]">
          <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4 mb-4">
            <div className="flex items-center gap-3.5">
              <img
                src="/logo.png"
                alt="Office of the City Agriculturist Seal"
                className="w-12 h-12 rounded-full object-cover shrink-0"
              />
              <div>
                <div className="text-xs font-medium text-slate-600">
                  Monthly Field Operations Accomplishment Report
                </div>
                <h2 className="text-xl font-bold tracking-tight text-slate-900 mt-0.5">
                  FIELD WORK ACTIVITIES
                </h2>
                <div className="text-xs text-slate-600 mt-0.5">
                  Office of the City Agriculturist · City Government of Maasin · Southern Leyte
                </div>
              </div>
            </div>
            <div className="text-right text-xs tabular-nums space-y-0.5">
              <div className="font-semibold text-slate-900">
                For the Month of {monthTitle}
              </div>
              <div className="text-slate-600">
                Employee ID: {worker.employeeId}
              </div>
              <div className="text-slate-600">
                Area Coverage: {worker.assignedZone}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 text-xs mb-4 pb-3 border-b border-slate-200">
            <div>
              <span className="text-slate-500">Employee Name: </span>
              <span className="font-semibold text-slate-900">
                {worker.fullName}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Designation: </span>
              <span className="font-semibold text-slate-900">
                {worker.designation}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Office: </span>
              <span className="font-semibold text-slate-900">
                {worker.department}
              </span>
            </div>
          </div>

          <table className="w-full border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-100 text-slate-800">
                <th className="border border-slate-300 px-2 py-2 text-center w-16">
                  Day
                </th>
                <th className="border border-slate-300 px-3 py-2 text-left w-44">
                  Barangay
                </th>
                <th className="border border-slate-300 px-3 py-2 text-left">
                  Activity Description / Field Notes
                </th>
                <th className="border border-slate-300 px-3 py-2 text-left w-40">
                  Remarks
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.day}
                  className={
                    row.activityCount > 0
                      ? 'bg-white text-slate-900 align-top'
                      : 'bg-slate-50/40 text-slate-400'
                  }
                >
                  <td className="border border-slate-300 px-2 py-1.5 text-center font-mono">
                    {row.day} <span className="text-[10px]">{row.weekday}</span>
                  </td>
                  <td className="border border-slate-300 px-3 py-1.5 text-left">
                    {row.entries.length > 0 ? (
                      <div className="space-y-1">
                        {row.entries.map((entry, idx) => (
                          <div key={idx} className="text-slate-800 font-medium">
                            {entry.barangay}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span>—</span>
                    )}
                  </td>
                  <td className="border border-slate-300 px-3 py-1.5 text-left">
                    {row.entries.length > 0 ? (
                      <div className="space-y-1">
                        {row.entries.map((entry, idx) => (
                          <div key={idx} className="text-slate-800">
                            <span className="font-semibold">
                              {entry.activityType}:
                            </span>{' '}
                            {entry.description}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span>No field log</span>
                    )}
                  </td>
                  <td className="border border-slate-300 px-3 py-1.5 text-left text-slate-700">
                    {row.remarks || ''}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 font-semibold text-slate-900">
                <td
                  colSpan={2}
                  className="border border-slate-300 px-3 py-2 text-right"
                >
                  TOTAL FOR {monthTitle}
                </td>
                <td className="border border-slate-300 px-3 py-2 text-left">
                  {activeDays} active days · {totalLogs} geotagged logs ·{' '}
                  {uniqueBarangays.length} barangays covered
                </td>
                <td className="border border-slate-300 px-3 py-2 text-left">
                  &nbsp;
                </td>
              </tr>
            </tfoot>
          </table>

          <p className="text-[11px] text-slate-600 mt-4 leading-relaxed">
            I CERTIFY on my honor that the above is a true and correct report of
            the field work activities and barangay deployments performed,
            generated from GPS-timestamped photo submissions.
          </p>

          <div className="grid grid-cols-2 gap-12 mt-8 pt-4 text-xs">
            <div className="text-center">
              <div className="border-b border-slate-900 pb-1 font-semibold text-slate-900">
                {worker.fullName}
              </div>
              <div className="text-slate-600 mt-1">
                Signature of Field Employee
              </div>
            </div>
            <div className="text-center">
              <div className="border-b border-slate-900 pb-1 font-semibold text-slate-900">
                &nbsp;
              </div>
              <div className="text-slate-600 mt-1">
                Verified by Admin / Department Head
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
