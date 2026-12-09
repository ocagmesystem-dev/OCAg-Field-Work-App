import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Crosshair,
  MapPin,
  Users,
} from 'lucide-react';
import { FieldActivity } from '../../types/fieldWork';

interface ReportsAnalyticsPanelProps {
  activities: FieldActivity[];
  loading: boolean;
  filterOffice: string;
  resolveActivityOffice: (activity: FieldActivity) => string;
  onSelectOffice?: (office: string) => void;
  onSelectBarangay?: (barangay: string) => void;
  onSelectWorker?: (workerId: string) => void;
}

type BreakdownTab = 'office' | 'worker' | 'barangay';

interface DailyBucket {
  date: string;
  shortLabel: string;
  total: number;
  verified: number;
  submitted: number;
  flagged: number;
}

function addDaysYmd(ymd: string, delta: number): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return ymd;
  const d = new Date(parts[0], parts[1] - 1, parts[2] + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatShortDateLabel(ymd: string): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return ymd;
  return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
  });
}

export const ReportsAnalyticsPanel: React.FC<ReportsAnalyticsPanelProps> = ({
  activities,
  loading,
  filterOffice,
  resolveActivityOffice,
  onSelectOffice,
  onSelectBarangay,
  onSelectWorker,
}) => {
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>(() =>
    filterOffice === 'all' ? 'office' : 'worker'
  );
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  const analytics = useMemo(() => {
    const total = activities.length;
    let verified = 0;
    let submitted = 0;
    let flagged = 0;

    let highPrecisionGps = 0; // <= 5m
    let standardGps = 0; // 6-25m
    let lowPrecisionGps = 0; // > 25m
    let accuracySum = 0;

    const workerCounts = new Map<
      string,
      {
        workerId: string;
        workerName: string;
        employeeId: string;
        office: string;
        total: number;
        verified: number;
        flagged: number;
        barangays: Set<string>;
      }
    >();
    const officeCounts = new Map<
      string,
      { office: string; total: number; verified: number; flagged: number; workers: Set<string> }
    >();
    const barangayCounts = new Map<
      string,
      { barangay: string; total: number; verified: number; flagged: number; workers: Set<string> }
    >();
    const typeCounts = new Map<string, number>();
    const dayCounts = new Map<string, DailyBucket>();

    let latestDate = '';

    for (const act of activities) {
      if (act.verificationStatus === 'verified') verified++;
      else if (act.verificationStatus === 'flagged') flagged++;
      else submitted++;

      const acc = typeof act.gpsAccuracy === 'number' ? act.gpsAccuracy : 0;
      accuracySum += acc;
      if (acc <= 5) highPrecisionGps++;
      else if (acc <= 25) standardGps++;
      else lowPrecisionGps++;

      if (!latestDate || act.activityDate > latestDate) {
        latestDate = act.activityDate;
      }

      const office = resolveActivityOffice(act);
      const offEntry = officeCounts.get(office) || {
        office,
        total: 0,
        verified: 0,
        flagged: 0,
        workers: new Set<string>(),
      };
      offEntry.total++;
      if (act.verificationStatus === 'verified') offEntry.verified++;
      if (act.verificationStatus === 'flagged') offEntry.flagged++;
      offEntry.workers.add(act.workerId);
      officeCounts.set(office, offEntry);

      const wrkEntry = workerCounts.get(act.workerId) || {
        workerId: act.workerId,
        workerName: act.workerName,
        employeeId: act.employeeId,
        office,
        total: 0,
        verified: 0,
        flagged: 0,
        barangays: new Set<string>(),
      };
      wrkEntry.total++;
      if (act.verificationStatus === 'verified') wrkEntry.verified++;
      if (act.verificationStatus === 'flagged') wrkEntry.flagged++;
      wrkEntry.barangays.add(act.barangay);
      workerCounts.set(act.workerId, wrkEntry);

      const brgyEntry = barangayCounts.get(act.barangay) || {
        barangay: act.barangay,
        total: 0,
        verified: 0,
        flagged: 0,
        workers: new Set<string>(),
      };
      brgyEntry.total++;
      if (act.verificationStatus === 'verified') brgyEntry.verified++;
      if (act.verificationStatus === 'flagged') brgyEntry.flagged++;
      brgyEntry.workers.add(act.workerId);
      barangayCounts.set(act.barangay, brgyEntry);

      typeCounts.set(act.activityType, (typeCounts.get(act.activityType) || 0) + 1);

      const existingDay = dayCounts.get(act.activityDate) || {
        date: act.activityDate,
        shortLabel: formatShortDateLabel(act.activityDate),
        total: 0,
        verified: 0,
        submitted: 0,
        flagged: 0,
      };
      existingDay.total++;
      if (act.verificationStatus === 'verified') existingDay.verified++;
      else if (act.verificationStatus === 'flagged') existingDay.flagged++;
      else existingDay.submitted++;
      dayCounts.set(act.activityDate, existingDay);
    }

    // Build continuous 14-day window ending on latest activity date (or today)
    const today = new Date();
    const fallbackToday = `${today.getFullYear()}-${String(
      today.getMonth() + 1
    ).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const anchorEnd = latestDate || fallbackToday;

    const dailySeries: DailyBucket[] = [];
    for (let offset = -13; offset <= 0; offset++) {
      const ymd = addDaysYmd(anchorEnd, offset);
      const bucket = dayCounts.get(ymd) || {
        date: ymd,
        shortLabel: formatShortDateLabel(ymd),
        total: 0,
        verified: 0,
        submitted: 0,
        flagged: 0,
      };
      dailySeries.push(bucket);
    }

    const maxDailyTotal = Math.max(1, ...dailySeries.map((d) => d.total));
    const windowSum = dailySeries.reduce((sum, d) => sum + d.total, 0);
    const dailyAvg14 = windowSum / 14;
    const peakDay = dailySeries.reduce<DailyBucket>(
      (best, cur) => (cur.total > best.total ? cur : best),
      dailySeries[0]
    );

    const byType = Array.from(typeCounts.entries())
      .map(([type, count]) => ({
        type,
        count,
        pct: total > 0 ? Math.round((count / total) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const byOffice = Array.from(officeCounts.values()).sort(
      (a, b) => b.total - a.total
    );
    const byWorker = Array.from(workerCounts.values()).sort(
      (a, b) => b.total - a.total
    );
    const byBarangay = Array.from(barangayCounts.values()).sort(
      (a, b) => b.total - a.total
    );

    return {
      total,
      verified,
      submitted,
      flagged,
      verifiedRate: total > 0 ? Math.round((verified / total) * 100) : 0,
      flaggedRate: total > 0 ? Math.round((flagged / total) * 100) : 0,
      submittedRate: total > 0 ? Math.round((submitted / total) * 100) : 0,
      avgAccuracyMeters: total > 0 ? accuracySum / total : 0,
      highPrecisionGps,
      standardGps,
      lowPrecisionGps,
      dailySeries,
      maxDailyTotal,
      dailyAvg14,
      peakDay,
      byType,
      byOffice,
      byWorker,
      byBarangay,
      activeDayCount: dayCounts.size,
    };
  }, [activities, resolveActivityOffice]);

  const activeDayDetail = useMemo(() => {
    if (hoveredDay) {
      return analytics.dailySeries.find((d) => d.date === hoveredDay) || null;
    }
    return analytics.peakDay;
  }, [hoveredDay, analytics.dailySeries, analytics.peakDay]);

  if (loading) {
    return (
      <section className="no-print bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="h-5 w-48 rounded bg-slate-100 animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="h-56 rounded-xl bg-slate-100 animate-pulse" />
          <div className="h-56 rounded-xl bg-slate-100 animate-pulse" />
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Real-Time Field Activity Analytics"
      className="no-print space-y-4"
    >
      {/* Analytics Overview Strip */}
      <div className="bg-white border border-[#D9E2D6] rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5ECE2] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#EFF7EF] border border-[#BBD9BC] flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4 text-[#166B1A]" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F1F14]">
                Real-Time Reports Analytics
              </h2>
              <p className="text-xs text-slate-600 tabular-nums">
                Live breakdown across {analytics.total} logs ·{' '}
                {analytics.byWorker.length} active workers ·{' '}
                {analytics.byBarangay.length} barangays ·{' '}
                {analytics.activeDayCount} active field days
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
            <div className="flex items-center gap-1.5 text-[#145318] font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#166B1A]" />
              <span>{analytics.verifiedRate}% Verified</span>
            </div>
            <div className="flex items-center gap-1.5 text-[#075985] font-medium">
              <Clock className="w-3.5 h-3.5 text-[#0891C7]" />
              <span>{analytics.submitted} Pending Review</span>
            </div>
            <div className="flex items-center gap-1.5 text-red-700 font-semibold">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{analytics.flagged} Flagged</span>
            </div>
          </div>
        </div>

        {analytics.total === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-[#CBDAC7] rounded-xl bg-[#FAFCF8]">
            No field activity records match your current filters to compute analytics.
          </div>
        ) : (
          <>
            {/* Row 1: 14-Day Activity Trend + Verification & GPS Precision */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Daily Activity Volume Chart */}
              <div className="lg:col-span-7 bg-[#F5FAF4] border border-[#C6DEC4] rounded-xl p-4 flex flex-col justify-between space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#0F3D15] flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-[#166B1A]" />
                      14-Day Field Submission Trend
                    </div>
                    <p className="text-[11px] text-[#2F5E34] mt-0.5 tabular-nums">
                      Avg {analytics.dailyAvg14.toFixed(1)} logs/day · Peak{' '}
                      {analytics.peakDay.total} on {analytics.peakDay.shortLabel}
                    </p>
                  </div>

                  {activeDayDetail && (
                    <div className="text-[11px] font-mono bg-white border border-[#C6DEC4] rounded-lg px-2.5 py-1 text-slate-700 tabular-nums">
                      <span className="font-semibold text-[#0F3D15]">
                        {activeDayDetail.date}
                      </span>
                      {' · '}
                      {activeDayDetail.total} total (
                      <span className="text-[#166B1A]">
                        {activeDayDetail.verified}V
                      </span>
                      /
                      <span className="text-[#075985]">
                        {activeDayDetail.submitted}S
                      </span>
                      /
                      <span className="text-red-700">
                        {activeDayDetail.flagged}F
                      </span>
                      )
                    </div>
                  )}
                </div>

                {/* Stacked Bar Chart */}
                <div className="pt-2">
                  <div className="h-36 flex items-end gap-1.5 sm:gap-2 border-b border-[#C6DEC4] pb-1">
                    {analytics.dailySeries.map((day) => {
                      const heightPct =
                        day.total > 0
                          ? Math.max(8, Math.round((day.total / analytics.maxDailyTotal) * 100))
                          : 0;
                      const verifiedPct =
                        day.total > 0 ? (day.verified / day.total) * 100 : 0;
                      const submittedPct =
                        day.total > 0 ? (day.submitted / day.total) * 100 : 0;
                      const flaggedPct =
                        day.total > 0 ? (day.flagged / day.total) * 100 : 0;
                      const isHovered = hoveredDay === day.date;

                      return (
                        <button
                          key={day.date}
                          type="button"
                          onMouseEnter={() => setHoveredDay(day.date)}
                          onFocus={() => setHoveredDay(day.date)}
                          onMouseLeave={() => setHoveredDay(null)}
                          aria-label={`${day.date}: ${day.total} logs (${day.verified} verified, ${day.submitted} submitted, ${day.flagged} flagged)`}
                          className="flex-1 h-full flex flex-col items-center justify-end group focus:outline-none"
                        >
                          <span className="text-[10px] font-mono text-[#2F5E34] mb-1 tabular-nums opacity-80 group-hover:opacity-100">
                            {day.total > 0 ? day.total : ''}
                          </span>
                          <div
                            style={{ height: `${heightPct}%` }}
                            className={`w-full max-w-[26px] rounded-t-md overflow-hidden flex flex-col-reverse transition-opacity ${
                              day.total === 0 ? 'bg-[#DCEAD9] min-h-[2px]' : ''
                            } ${isHovered ? 'ring-2 ring-[#F0B418] ring-offset-1' : ''}`}
                          >
                            {day.verified > 0 && (
                              <div
                                style={{ height: `${verifiedPct}%` }}
                                className="w-full bg-[#166B1A]"
                              />
                            )}
                            {day.submitted > 0 && (
                              <div
                                style={{ height: `${submittedPct}%` }}
                                className="w-full bg-[#0891C7]"
                              />
                            )}
                            {day.flagged > 0 && (
                              <div
                                style={{ height: `${flaggedPct}%` }}
                                className="w-full bg-red-600"
                              />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#2F5E34] mt-1.5 tabular-nums">
                    <span>{analytics.dailySeries[0]?.shortLabel}</span>
                    <span>
                      {analytics.dailySeries[Math.floor(analytics.dailySeries.length / 2)]?.shortLabel}
                    </span>
                    <span>
                      {analytics.dailySeries[analytics.dailySeries.length - 1]?.shortLabel}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#0F3D15] pt-1">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#166B1A] inline-block" />
                    Verified
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#0891C7] inline-block" />
                    Pending Review
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
                    Flagged
                  </span>
                </div>
              </div>

              {/* Verification Status & GPS Accuracy Quality */}
              <div className="lg:col-span-5 bg-[#F2F8FC] border border-[#C0DFEE] rounded-xl p-4 space-y-5">
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-[#0C4A6E]">
                    Verification Breakdown
                  </div>

                  {/* Proportional Stacked Bar */}
                  <div className="h-3 w-full rounded-md overflow-hidden bg-white border border-[#CBE4F1] flex">
                    {analytics.verified > 0 && (
                      <div
                        style={{ width: `${(analytics.verified / analytics.total) * 100}%` }}
                        className="bg-[#166B1A] h-full"
                        title={`Verified: ${analytics.verified}`}
                      />
                    )}
                    {analytics.submitted > 0 && (
                      <div
                        style={{ width: `${(analytics.submitted / analytics.total) * 100}%` }}
                        className="bg-[#0891C7] h-full"
                        title={`Pending Review: ${analytics.submitted}`}
                      />
                    )}
                    {analytics.flagged > 0 && (
                      <div
                        style={{ width: `${(analytics.flagged / analytics.total) * 100}%` }}
                        className="bg-red-600 h-full"
                        title={`Flagged: ${analytics.flagged}`}
                      />
                    )}
                  </div>

                  <div className="divide-y divide-[#D8ECF5] text-xs tabular-nums">
                    <div className="py-1.5 flex items-center justify-between">
                      <span className="text-slate-700 font-medium">Verified</span>
                      <span className="font-mono font-semibold text-[#145318]">
                        {analytics.verified} ({analytics.verifiedRate}%)
                      </span>
                    </div>
                    <div className="py-1.5 flex items-center justify-between">
                      <span className="text-slate-700 font-medium">
                        Submitted (Pending Review)
                      </span>
                      <span className="font-mono font-semibold text-[#075985]">
                        {analytics.submitted} ({analytics.submittedRate}%)
                      </span>
                    </div>
                    <div className="py-1.5 flex items-center justify-between">
                      <span className="text-slate-700 font-medium">
                        Flagged (Excluded from DTR)
                      </span>
                      <span className="font-mono font-semibold text-red-700">
                        {analytics.flagged} ({analytics.flaggedRate}%)
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#C0DFEE] space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#0C4A6E] flex items-center gap-1.5">
                      <Crosshair className="w-3.5 h-3.5 text-[#0891C7]" />
                      GPS Capture Precision
                    </span>
                    <span className="font-mono text-[11px] text-[#075985] tabular-nums">
                      Avg ±{analytics.avgAccuracyMeters.toFixed(1)} m
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
                    <div className="rounded-lg border border-[#BBD9BC] bg-[#EFF7EF] px-2 py-2">
                      <div className="text-sm font-bold font-mono text-[#145318]">
                        {analytics.highPrecisionGps}
                      </div>
                      <div className="text-[10px] text-[#166B1A] font-semibold">
                        ±5 m High
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#BAE0F0] bg-white px-2 py-2">
                      <div className="text-sm font-bold font-mono text-[#0C4A6E]">
                        {analytics.standardGps}
                      </div>
                      <div className="text-[10px] text-[#075985] font-semibold">
                        6–25 m Std
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#E9CA79] bg-[#FEF9E7] px-2 py-2">
                      <div className="text-sm font-bold font-mono text-[#784905]">
                        {analytics.lowPrecisionGps}
                      </div>
                      <div className="text-[10px] text-[#925808] font-semibold">
                        &gt;25 m Low
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Row 2: Activity Types + Segregated Office/Worker/Barangay Rankings */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Activity Type Breakdown */}
              <div className="lg:col-span-5 bg-[#FEFBF0] border border-[#E9CA79] rounded-xl p-4 space-y-3">
                <div className="text-xs font-bold text-[#683E04]">
                  Field Activity Categories
                </div>
                <div className="space-y-2.5">
                  {analytics.byType.map((item) => (
                    <div key={item.type} className="space-y-1">
                      <div className="flex items-center justify-between text-xs tabular-nums">
                        <span className="font-medium text-[#4A2C04] truncate pr-2">
                          {item.type}
                        </span>
                        <span className="font-mono text-[#784905] shrink-0">
                          {item.count} ({item.pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F3E8C8] overflow-hidden">
                        <div
                          style={{ width: `${item.pct}%` }}
                          className="h-full bg-[#D99B06] rounded-full"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Ranked Office / Personnel / Barangay Breakdown */}
              <div className="lg:col-span-7 bg-[#FCF7F3] border border-[#E0C6B4] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#5C3422] flex items-center gap-1.5">
                    {breakdownTab === 'barangay' ? (
                      <MapPin className="w-3.5 h-3.5 text-[#8B5A3C]" />
                    ) : (
                      <Users className="w-3.5 h-3.5 text-[#8B5A3C]" />
                    )}
                    Performance & Coverage Breakdown
                  </div>

                  <div className="inline-flex items-center gap-1 p-0.5 bg-[#EFE3D9] rounded-lg">
                    <button
                      type="button"
                      onClick={() => setBreakdownTab('office')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        breakdownTab === 'office'
                          ? 'bg-[#5C3422] text-white shadow-xs'
                          : 'text-[#5C3422] hover:bg-white/60'
                      }`}
                    >
                      By Office ({analytics.byOffice.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownTab('worker')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        breakdownTab === 'worker'
                          ? 'bg-[#0891C7] text-white shadow-xs'
                          : 'text-[#5C3422] hover:bg-white/60'
                      }`}
                    >
                      Top Personnel ({analytics.byWorker.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownTab('barangay')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        breakdownTab === 'barangay'
                          ? 'bg-[#166B1A] text-white shadow-xs'
                          : 'text-[#5C3422] hover:bg-white/60'
                      }`}
                    >
                      Top Barangays ({analytics.byBarangay.length})
                    </button>
                  </div>
                </div>

                {breakdownTab === 'office' && (
                  <div className="divide-y divide-[#EADBD0] max-h-56 overflow-y-auto pr-1">
                    {analytics.byOffice.map((item) => {
                      const pct = Math.round((item.total / analytics.total) * 100);
                      return (
                        <button
                          key={item.office}
                          type="button"
                          onClick={() => onSelectOffice?.(item.office)}
                          className="w-full text-left py-2 hover:bg-white/70 rounded-lg px-1.5 transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                            <span className="font-semibold text-[#4A2819] truncate">
                              {item.office}
                            </span>
                            <span className="font-mono text-[#7A4A31] shrink-0">
                              {item.total} logs · {item.workers.size} staff ({pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#EBDCD1] overflow-hidden">
                            <div
                              style={{ width: `${pct}%` }}
                              className="h-full bg-[#8B5A3C] rounded-full"
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {breakdownTab === 'worker' && (
                  <div className="divide-y divide-[#EADBD0] max-h-56 overflow-y-auto pr-1">
                    {analytics.byWorker.slice(0, 12).map((item) => {
                      const maxWorker = analytics.byWorker[0]?.total || 1;
                      const widthPct = Math.round((item.total / maxWorker) * 100);
                      return (
                        <button
                          key={item.workerId}
                          type="button"
                          onClick={() => onSelectWorker?.(item.workerId)}
                          className="w-full text-left py-2 hover:bg-white/70 rounded-lg px-1.5 transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                            <span className="font-semibold text-[#0C4A6E] truncate">
                              {item.workerName}{' '}
                              <span className="font-mono font-normal text-slate-500">
                                ({item.employeeId})
                              </span>
                            </span>
                            <span className="font-mono text-[#075985] shrink-0">
                              {item.total} logs · {item.barangays.size} brgys
                              {item.flagged > 0 ? ` · ${item.flagged}F` : ''}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#DCEBF3] overflow-hidden">
                            <div
                              style={{ width: `${widthPct}%` }}
                              className="h-full bg-[#0891C7] rounded-full"
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {breakdownTab === 'barangay' && (
                  <div className="divide-y divide-[#EADBD0] max-h-56 overflow-y-auto pr-1">
                    {analytics.byBarangay.slice(0, 15).map((item) => {
                      const maxBrgy = analytics.byBarangay[0]?.total || 1;
                      const widthPct = Math.round((item.total / maxBrgy) * 100);
                      return (
                        <button
                          key={item.barangay}
                          type="button"
                          onClick={() => onSelectBarangay?.(item.barangay)}
                          className="w-full text-left py-2 hover:bg-white/70 rounded-lg px-1.5 transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                            <span className="font-semibold text-[#145318] truncate">
                              Brgy. {item.barangay}
                            </span>
                            <span className="font-mono text-[#2E6B34] shrink-0">
                              {item.total} logs · {item.workers.size} staff
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#DCEAD9] overflow-hidden">
                            <div
                              style={{ width: `${widthPct}%` }}
                              className="h-full bg-[#166B1A] rounded-full"
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
};
