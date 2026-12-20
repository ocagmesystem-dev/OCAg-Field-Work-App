import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Printer,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  buildWorkerDtrRows,
  downloadCsv,
  formatMonthTitle,
  formatYearMonth,
} from '../../lib/dtrUtils';
import { adminUpdateActivityVerification } from '../../lib/firebase';
import {
  FieldActivity,
  FieldWorkPlan,
  WorkerProfile,
} from '../../types/fieldWork';

interface DtrFormViewProps {
  worker: WorkerProfile;
  activities: FieldActivity[];
  plans?: FieldWorkPlan[];
  year: number;
  monthIndex0: number;
  canVerify?: boolean;
}

type DtrFormVariant = 'form1' | 'form2';

interface DayClaimOverride {
  dep?: string;
  arr?: string;
  mode?: string;
  rate?: string;
  meal?: string;
  authorizedBy?: string;
  routeFrom?: string;
  routeTo?: string;
}

interface ItineraryMetaSettings {
  appendix: string;
  cityProvince: string;
  authorizedBy: string;
  defaultRouteFrom: string;
  transportMode: string;
  certifyingOfficer: string;
  certifyingTitle: string;
  claimantLabel: string;
}

const DEFAULT_META_KEY = 'oca_itinerary_meta_defaults_v1';
const FORM_VARIANT_KEY = 'oca_dtr_form_variant_v1';

function loadFormVariant(): DtrFormVariant {
  try {
    const raw = localStorage.getItem(FORM_VARIANT_KEY);
    return raw === 'form2' ? 'form2' : 'form1';
  } catch {
    return 'form1';
  }
}

function saveFormVariant(variant: DtrFormVariant): void {
  try {
    localStorage.setItem(FORM_VARIANT_KEY, variant);
  } catch {
    // Ignore storage quota errors
  }
}

function loadDefaultOfficeMeta(): Partial<ItineraryMetaSettings> {
  try {
    const raw = localStorage.getItem(DEFAULT_META_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<ItineraryMetaSettings>;
  } catch {
    return {};
  }
}

function saveDefaultOfficeMeta(meta: Partial<ItineraryMetaSettings>): void {
  try {
    localStorage.setItem(DEFAULT_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors
  }
}

function getClaimStorageKey(workerUid: string, ym: string): string {
  return `oca_itinerary_claims_v1_${workerUid}_${ym}`;
}

function loadDayClaims(
  workerUid: string,
  ym: string
): Record<number, DayClaimOverride> {
  try {
    const raw = localStorage.getItem(getClaimStorageKey(workerUid, ym));
    if (!raw) return {};
    return JSON.parse(raw) as Record<number, DayClaimOverride>;
  } catch {
    return {};
  }
}

function saveDayClaims(
  workerUid: string,
  ym: string,
  claims: Record<number, DayClaimOverride>
): void {
  try {
    localStorage.setItem(
      getClaimStorageKey(workerUid, ym),
      JSON.stringify(claims)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function parseAmount(val?: string): number {
  if (!val) return 0;
  const cleaned = val.replace(/[^0-9.]/g, '');
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function formatCurrencyCell(amount: number): string {
  if (amount <= 0) return '';
  return amount.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const DtrFormView: React.FC<DtrFormViewProps> = ({
  worker,
  activities,
  plans = [],
  year,
  monthIndex0,
  canVerify = false,
}) => {
  const ym = formatYearMonth(year, monthIndex0);
  const monthTitle = formatMonthTitle(year, monthIndex0);
  const monthUpper = new Date(year, monthIndex0, 1)
    .toLocaleString('en-US', { month: 'long' })
    .toUpperCase()
    .concat(` ${year}`);

  const rows = useMemo(
    () => buildWorkerDtrRows(activities, worker.uid, year, monthIndex0, plans),
    [activities, worker.uid, year, monthIndex0, plans]
  );

  const [formVariant, setFormVariant] = useState<DtrFormVariant>(() =>
    loadFormVariant()
  );
  const [showFormOptions, setShowFormOptions] = useState(false);
  const [verifyingDay, setVerifyingDay] = useState<number | 'all' | null>(null);
  const [verifyError, setVerifyError] = useState('');

  const handleSelectVariant = (variant: DtrFormVariant) => {
    setFormVariant(variant);
    saveFormVariant(variant);
  };

  const [dayClaims, setDayClaims] = useState<Record<number, DayClaimOverride>>(
    () => loadDayClaims(worker.uid, ym)
  );

  const [meta, setMeta] = useState<ItineraryMetaSettings>(() => {
    const saved = loadDefaultOfficeMeta();
    return {
      appendix: saved.appendix ?? '',
      cityProvince: saved.cityProvince ?? 'MAASIN CITY, SO. LEYTE',
      authorizedBy: saved.authorizedBy ?? 'CITY MAYOR',
      defaultRouteFrom: saved.defaultRouteFrom ?? 'OFFICE',
      transportMode: saved.transportMode ?? '',
      certifyingOfficer: saved.certifyingOfficer ?? 'ENGR. JULIUS B. MONGE',
      certifyingTitle: saved.certifyingTitle ?? 'CITY AGRICULTURIST',
      claimantLabel: worker.fullName.toUpperCase(),
    };
  });

  useEffect(() => {
    setDayClaims(loadDayClaims(worker.uid, ym));
  }, [worker.uid, ym]);

  useEffect(() => {
    setMeta((prev) => ({
      ...prev,
      claimantLabel: worker.fullName.toUpperCase(),
    }));
  }, [worker.uid, worker.fullName]);

  const updateMeta = (
    field: keyof ItineraryMetaSettings,
    value: string
  ): void => {
    setMeta((prev) => {
      const next = { ...prev, [field]: value };
      if (field !== 'claimantLabel') {
        saveDefaultOfficeMeta({
          appendix: next.appendix,
          cityProvince: next.cityProvince,
          authorizedBy: next.authorizedBy,
          defaultRouteFrom: next.defaultRouteFrom,
          transportMode: next.transportMode,
          certifyingOfficer: next.certifyingOfficer,
          certifyingTitle: next.certifyingTitle,
        });
      }
      return next;
    });
  };

  const updateDayClaim = (
    day: number,
    field: keyof DayClaimOverride,
    value: string
  ): void => {
    setDayClaims((prev) => {
      const next = {
        ...prev,
        [day]: {
          ...prev[day],
          [field]: value,
        },
      };
      saveDayClaims(worker.uid, ym, next);
      return next;
    });
  };

  const excludedFlaggedActivities = useMemo(
    () =>
      activities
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
        ),
    [activities, worker.uid, ym]
  );

  const weekendExcludedCount = useMemo(
    () =>
      activities.filter((a) => {
        if (
          a.workerId !== worker.uid ||
          !a.activityDate.startsWith(ym) ||
          a.verificationStatus === 'flagged'
        ) {
          return false;
        }
        const parts = a.activityDate.split('-').map(Number);
        if (parts.length !== 3) return false;
        const w = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
        return w === 0 || w === 6;
      }).length,
    [activities, worker.uid, ym]
  );

  const activeDays = rows.filter((r) => r.activityCount > 0).length;
  const totalLogs = rows.reduce((sum, r) => sum + r.activityCount, 0);
  const verifiedLogsCount = rows.reduce((sum, r) => sum + r.verifiedCount, 0);
  const allUnverifiedIds = useMemo(
    () => rows.flatMap((r) => r.unverifiedActivityIds),
    [rows]
  );

  const hasManualOverrides = Object.keys(dayClaims).length > 0;

  const handleResetToPlanValues = () => {
    setDayClaims({});
    try {
      localStorage.removeItem(getClaimStorageKey(worker.uid, ym));
    } catch {
      // Ignore storage errors
    }
  };

  const getResolvedRowValues = (row: (typeof rows)[number]) => {
    const claim = dayClaims[row.day] || {};
    const depValue = claim.dep !== undefined ? claim.dep : row.departureTime;
    const arrValue = claim.arr !== undefined ? claim.arr : row.arrivalTime;
    const defaultPlanOrFallbackMode =
      row.transportationMode ||
      (row.hasPlan || row.activityCount > 0 ? meta.transportMode.trim() : '');
    const modeValue =
      claim.mode !== undefined ? claim.mode : defaultPlanOrFallbackMode;
    const rateNum =
      claim.rate !== undefined ? parseAmount(claim.rate) : row.transportationRate;
    const mealNum =
      claim.meal !== undefined ? parseAmount(claim.meal) : row.mealAllowance;
    const rateInputValue =
      claim.rate !== undefined
        ? claim.rate
        : row.transportationRate > 0
          ? row.transportationRate.toFixed(2)
          : '';
    const mealInputValue =
      claim.meal !== undefined
        ? claim.meal
        : row.mealAllowance > 0
          ? row.mealAllowance.toFixed(2)
          : '';
    const rowTotal = rateNum + mealNum;
    const isActiveOrPlanned = row.activityCount > 0 || row.hasPlan;
    const authByValue =
      claim.authorizedBy !== undefined ? claim.authorizedBy : '';
    const routeFromValue =
      claim.routeFrom !== undefined
        ? claim.routeFrom
        : isActiveOrPlanned
          ? meta.defaultRouteFrom.trim()
          : '';
    const routeToValue =
      claim.routeTo !== undefined ? claim.routeTo : row.barangays.join(', ');
    return {
      depValue,
      arrValue,
      modeValue,
      rateNum,
      mealNum,
      rateInputValue,
      mealInputValue,
      rowTotal,
      authByValue,
      routeFromValue,
      routeToValue,
    };
  };

  const autoFilledPlanDays = useMemo(
    () => rows.filter((r) => r.hasPlan).length,
    [rows]
  );

  const { totalRateClaim, totalMealClaim, grandTotalClaim } = useMemo(() => {
    let rateSum = 0;
    let mealSum = 0;
    for (const row of rows) {
      const claim = dayClaims[row.day] || {};
      const rateNum =
        claim.rate !== undefined
          ? parseAmount(claim.rate)
          : row.transportationRate;
      const mealNum =
        claim.meal !== undefined ? parseAmount(claim.meal) : row.mealAllowance;
      rateSum += rateNum;
      mealSum += mealNum;
    }
    return {
      totalRateClaim: rateSum,
      totalMealClaim: mealSum,
      grandTotalClaim: rateSum + mealSum,
    };
  }, [rows, dayClaims]);

  const handleVerifyDay = async (day: number, activityIds: string[]) => {
    if (!canVerify || activityIds.length === 0) return;
    setVerifyingDay(day);
    setVerifyError('');
    try {
      await Promise.all(
        activityIds.map((id) =>
          adminUpdateActivityVerification(id, 'verified', '')
        )
      );
    } catch (err) {
      setVerifyError(
        err instanceof Error
          ? err.message
          : 'Unable to verify field activity.'
      );
    } finally {
      setVerifyingDay(null);
    }
  };

  const handleVerifyAllMonth = async () => {
    if (!canVerify || allUnverifiedIds.length === 0) return;
    setVerifyingDay('all');
    setVerifyError('');
    try {
      await Promise.all(
        allUnverifiedIds.map((id) =>
          adminUpdateActivityVerification(id, 'verified', '')
        )
      );
    } catch (err) {
      setVerifyError(
        err instanceof Error
          ? err.message
          : 'Unable to verify pending field activities.'
      );
    } finally {
      setVerifyingDay(null);
    }
  };

  const handleExportCsv = () => {
    if (formVariant === 'form2') {
      const headers = [
        'DATE',
        'DESTINATION',
        'PURPOSE',
        'AUTHORIZED BY',
        'TIME DEPAR.',
        'TIME ARRL.',
        'ROUTE FROM',
        'ROUTE TO',
        'TRANSPORTATION MODE',
        'TRANSPORTATION RATE',
        'MEAL ALLOW.',
        'TOTAL (P)',
        'REMARKS',
      ];
      const csvRows = rows.map((r) => {
        const resolved = getResolvedRowValues(r);
        return [
          r.day,
          r.barangays.join(', '),
          r.activityDescriptions,
          resolved.authByValue,
          resolved.depValue,
          resolved.arrValue,
          resolved.routeFromValue,
          resolved.routeToValue,
          resolved.modeValue,
          resolved.rateNum > 0 ? resolved.rateNum.toFixed(2) : '',
          resolved.mealNum > 0 ? resolved.mealNum.toFixed(2) : '',
          resolved.rowTotal > 0 ? resolved.rowTotal.toFixed(2) : '',
          r.remarks,
        ];
      });
      csvRows.push([
        'TOTAL',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        totalRateClaim > 0 ? totalRateClaim.toFixed(2) : '',
        totalMealClaim > 0 ? totalMealClaim.toFixed(2) : '',
        grandTotalClaim > 0 ? grandTotalClaim.toFixed(2) : '',
        '',
      ]);
      downloadCsv(
        `DTR_Form_2_Itinerary_${worker.employeeId}_${ym}.csv`,
        headers,
        csvRows
      );
      return;
    }

    const headers = [
      'DATE',
      'DESTINATION',
      'PURPOSE',
      'AUTHORIZED BY',
      'TIME DEPAR.',
      'TIME ARRL.',
      'GPS COORDINATE STAMP',
      'TRANSPORTATION MODE',
      'TRANSPORTATION RATE',
      'MEAL ALLOW.',
      'TOTAL (P)',
      'REMARKS',
    ];
    const csvRows = rows.map((r) => {
      const resolved = getResolvedRowValues(r);
      return [
        r.day,
        r.barangays.join(', '),
        r.activityDescriptions,
        meta.authorizedBy,
        resolved.depValue,
        resolved.arrValue,
        r.gpsStamps.join(' | '),
        resolved.modeValue,
        resolved.rateNum > 0 ? resolved.rateNum.toFixed(2) : '',
        resolved.mealNum > 0 ? resolved.mealNum.toFixed(2) : '',
        resolved.rowTotal > 0 ? resolved.rowTotal.toFixed(2) : '',
        r.remarks,
      ];
    });
    csvRows.push([
      'TOTAL',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      totalRateClaim > 0 ? totalRateClaim.toFixed(2) : '',
      totalMealClaim > 0 ? totalMealClaim.toFixed(2) : '',
      grandTotalClaim > 0 ? grandTotalClaim.toFixed(2) : '',
      '',
    ]);
    downloadCsv(
      `Itinerary_Daily_Activities_${worker.employeeId}_${ym}.csv`,
      headers,
      csvRows
    );
  };

  const officeStationLabel = (
    worker.department || 'OFFICE OF THE CITY AGRICULTURIST'
  ).toUpperCase();
  const positionLabel = (worker.designation || '').toUpperCase();

  return (
    <div className="space-y-4">
      {/* Action & Summary Toolbar (Screen Only) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
        <div className="text-xs sm:text-sm text-slate-700 tabular-nums space-y-0.5">
          <div>
            <span className="font-semibold text-slate-900">
              {worker.fullName}
            </span>
            {' · '}
            {rows.length} weekdays (Mon–Fri) · {activeDays} active days ·{' '}
            {totalLogs} logs · {verifiedLogsCount}/{totalLogs} verified
            {excludedFlaggedActivities.length > 0 && (
              <span className="text-amber-800 font-medium">
                {' · '}
                {excludedFlaggedActivities.length} flagged excluded
              </span>
            )}
            {weekendExcludedCount > 0 && (
              <span className="text-slate-500">
                {' · '}
                {weekendExcludedCount} Sat/Sun log
                {weekendExcludedCount === 1 ? '' : 's'} omitted
              </span>
            )}
            {autoFilledPlanDays > 0 && (
              <span className="text-teal-800 font-medium">
                {' · '}
                Auto-filled from {autoFilledPlanDays} plan day
                {autoFilledPlanDays === 1 ? '' : 's'}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-500">
            {formVariant === 'form2'
              ? 'DTR Form 2 (8.5 × 13" Landscape) · Saturdays & Sundays excluded · Click ROUTE, AUTHORIZED BY, MODE, RATE, MEAL ALLOW., or TIME cells to edit'
              : 'Saturdays & Sundays excluded · Auto-populated from Field Work logs & plans · Click MODE, RATE, MEAL ALLOW., or TIME cells to override'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* DTR Form 1 / DTR Form 2 Switcher */}
          <div
            className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#E6EFE3] border border-[#CBDAC7]"
            role="tablist"
            aria-label="Select DTR form layout"
          >
            <button
              type="button"
              role="tab"
              aria-selected={formVariant === 'form1'}
              onClick={() => handleSelectVariant('form1')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                formVariant === 'form1'
                  ? 'bg-[#166B1A] text-white shadow-xs'
                  : 'text-[#145318] hover:bg-white/70'
              }`}
            >
              DTR Form 1
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={formVariant === 'form2'}
              onClick={() => handleSelectVariant('form2')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                formVariant === 'form2'
                  ? 'bg-[#166B1A] text-white shadow-xs'
                  : 'text-[#145318] hover:bg-white/70'
              }`}
            >
              DTR Form 2
            </button>
          </div>

          {canVerify && allUnverifiedIds.length > 0 && (
            <button
              type="button"
              disabled={verifyingDay !== null}
              onClick={() => void handleVerifyAllMonth()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#125615] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {verifyingDay === 'all' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              Verify All ({allUnverifiedIds.length})
            </button>
          )}
          {hasManualOverrides && (
            <button
              type="button"
              onClick={handleResetToPlanValues}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset to Plan Values
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowFormOptions((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {showFormOptions ? 'Hide Form Options' : 'Form Options'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            {formVariant === 'form2'
              ? 'Print Form 2 (8.5×13")'
              : 'Print Itinerary'}
          </button>
        </div>
      </div>

      {verifyError && (
        <div className="no-print rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          {verifyError}
        </div>
      )}

      {/* Optional Form Header / Signatory Customizer (Screen Only) */}
      {showFormOptions && (
        <div className="no-print rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="block font-semibold text-slate-700">Appendix</span>
            <input
              type="text"
              value={meta.appendix}
              onChange={(e) => updateMeta('appendix', e.target.value)}
              placeholder="e.g. Appendix A"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="block font-semibold text-slate-700">
              City / Province
            </span>
            <input
              type="text"
              value={meta.cityProvince}
              onChange={(e) => updateMeta('cityProvince', e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="block font-semibold text-slate-700">
              {formVariant === 'form2'
                ? 'Default Route "From" (Form 2)'
                : 'Authorized By (Vertical)'}
            </span>
            {formVariant === 'form2' ? (
              <input
                type="text"
                value={meta.defaultRouteFrom}
                onChange={(e) => updateMeta('defaultRouteFrom', e.target.value)}
                placeholder="e.g. OFFICE"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
              />
            ) : (
              <input
                type="text"
                value={meta.authorizedBy}
                onChange={(e) => updateMeta('authorizedBy', e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
              />
            )}
          </label>
          <label className="space-y-1">
            <span className="block font-semibold text-slate-700">
              Default Transport Mode (Fallback)
            </span>
            <input
              type="text"
              value={meta.transportMode}
              onChange={(e) => updateMeta('transportMode', e.target.value)}
              placeholder="Optional fallback if plan has none"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="block font-semibold text-slate-700">
              Claimant Signature Name
            </span>
            <input
              type="text"
              value={meta.claimantLabel}
              onChange={(e) => updateMeta('claimantLabel', e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="block font-semibold text-slate-700">
              Certifying Supervisor Name
            </span>
            <input
              type="text"
              value={meta.certifyingOfficer}
              onChange={(e) => updateMeta('certifyingOfficer', e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="block font-semibold text-slate-700">
              Certifying Supervisor Title
            </span>
            <input
              type="text"
              value={meta.certifyingTitle}
              onChange={(e) => updateMeta('certifyingTitle', e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
            />
          </label>
        </div>
      )}

      {excludedFlaggedActivities.length > 0 && (
        <div className="no-print rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {excludedFlaggedActivities.length} Flagged{' '}
              {excludedFlaggedActivities.length === 1
                ? 'Activity'
                : 'Activities'}{' '}
              Excluded from Itinerary ({monthTitle})
            </span>
          </div>
          <p className="text-xs text-amber-800">
            Flagged field submissions are automatically omitted from the
            Itinerary of Daily Activities and CSV export until verified by an
            administrator.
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

      {/* Printable Itinerary of Daily Activities Sheet */}
      {formVariant === 'form2' ? (
        /* DTR FORM 2 — Landscape 8.5 x 13 inch (13in x 8.5in) with ROUTE (FROM/TO) & REMARKS */
        <div className="print-itinerary-form2 bg-white border border-slate-300 rounded-xl p-4 sm:p-5 text-[#111111] overflow-x-auto print:border-0 print:rounded-none print:p-0 print:overflow-visible">
          <div className="min-w-[1120px] max-w-[1280px] mx-auto print:min-w-0 print:max-w-none font-[Arial,Helvetica,sans-serif] text-[10.5px] leading-snug">
            <h1 className="font-bold text-[12.5px] tracking-tight mb-2.5 font-[Arial,Helvetica,sans-serif] text-[#111111]">
              ITINERARY OF DAILY ACTIVITIES OF FIELD EMPLOYEE:
            </h1>

            {/* Top Metadata Grid */}
            <div className="grid grid-cols-[1.1fr_1.15fr_0.95fr] gap-x-4 gap-y-1 text-[10.5px] mb-2">
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">NAME:</span>
                <span className="flex-1 border-b border-[#111111] text-center font-bold px-1 uppercase">
                  {worker.fullName}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">OFFICE STATION:</span>
                <span className="flex-1 border-b border-[#111111] text-center font-bold px-1 uppercase">
                  {officeStationLabel}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">APPENDIX:</span>
                <span className="flex-1 border-b border-[#111111] text-center font-bold px-1 min-h-[14px]">
                  {meta.appendix || '\u00A0'}
                </span>
              </div>

              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">MONTH:</span>
                <span className="flex-1 border-b border-[#111111] text-center font-bold px-1 uppercase">
                  {monthUpper}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">POSITION:</span>
                <span className="flex-1 border-b border-[#111111] text-center font-bold px-1 uppercase">
                  {positionLabel || '\u00A0'}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">CITY/PROVINCE:</span>
                <span className="flex-1 border-b border-[#111111] text-center font-bold px-1 uppercase">
                  {meta.cityProvince}
                </span>
              </div>
            </div>

            {/* Main 13-Column Table (DATE, DESTINATION, PURPOSE, AUTHORIZED BY, TIME[DEPAR.,ARRL.], ROUTE[FROM,TO], TRANSPORTATION[MODE,RATE], MEAL ALLOW., TOTAL (P), REMARKS) */}
            <table className="w-full border-collapse table-fixed font-[Arial,Helvetica,sans-serif] text-[#111111]">
              <colgroup>
                <col className="w-[3.2%]" />
                <col className="w-[9.5%]" />
                <col className="w-[20.5%]" />
                <col className="w-[6.3%]" />
                <col className="w-[4.2%]" />
                <col className="w-[4.2%]" />
                <col className="w-[6.3%]" />
                <col className="w-[7%]" />
                <col className="w-[6.8%]" />
                <col className="w-[5%]" />
                <col className="w-[5.5%]" />
                <col className="w-[5.5%]" />
                <col className="w-[16%]" />
              </colgroup>
              <thead>
                <tr>
                  <th
                    rowSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-1 text-[9.5px] leading-tight"
                  >
                    DATE
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-1 text-[9.5px] leading-tight"
                  >
                    DESTINATION
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-1 text-[9.5px] leading-tight"
                  >
                    PURPOSE
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-1 text-[9px] leading-tight"
                  >
                    AUTHORIZED
                    <br />
                    BY
                  </th>
                  <th
                    colSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-0.5 text-[9.5px] leading-tight"
                  >
                    TIME
                  </th>
                  <th
                    colSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-0.5 text-[9.5px] leading-tight"
                  >
                    ROUTE
                  </th>
                  <th
                    colSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-0.5 text-[9px] leading-tight"
                  >
                    TRANSPORTATION
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-1 text-[9px] leading-tight"
                  >
                    MEAL
                    <br />
                    ALLOW.
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-1 text-[9.5px] leading-tight"
                  >
                    TOTAL
                    <br />
                    (P)
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#111111] font-bold text-center px-1 py-1 text-[9.5px] leading-tight"
                  >
                    REMARKS
                  </th>
                </tr>
                <tr>
                  <th className="border border-[#111111] font-bold text-center px-0.5 py-0.5 text-[8.5px] leading-tight">
                    DEPAR.
                  </th>
                  <th className="border border-[#111111] font-bold text-center px-0.5 py-0.5 text-[8.5px] leading-tight">
                    ARRL.
                  </th>
                  <th className="border border-[#111111] font-bold text-center px-0.5 py-0.5 text-[8.5px] leading-tight">
                    FROM
                  </th>
                  <th className="border border-[#111111] font-bold text-center px-0.5 py-0.5 text-[8.5px] leading-tight">
                    TO
                  </th>
                  <th className="border border-[#111111] font-bold text-center px-0.5 py-0.5 text-[8.5px] leading-tight">
                    MODE
                  </th>
                  <th className="border border-[#111111] font-bold text-center px-0.5 py-0.5 text-[8.5px] leading-tight">
                    RATE
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const {
                    depValue,
                    arrValue,
                    modeValue,
                    rateNum,
                    mealNum,
                    rateInputValue,
                    mealInputValue,
                    rowTotal,
                    authByValue,
                    routeFromValue,
                    routeToValue,
                  } = getResolvedRowValues(row);

                  return (
                    <tr
                      key={row.day}
                      className={`align-middle ${
                        row.hasPlan && row.activityCount === 0
                          ? 'bg-teal-50/35 print:bg-transparent'
                          : ''
                      }`}
                    >
                      {/* DATE */}
                      <td className="border border-[#111111] px-1 py-0.5 text-right font-['Times_New_Roman',Times,serif] text-[10.5px] h-[18px] tabular-nums">
                        {row.day}
                      </td>

                      {/* DESTINATION */}
                      <td className="border border-[#111111] px-1 py-0.5 text-[9.5px] leading-tight break-words">
                        {row.barangays.length > 0
                          ? row.barangays.join(', ')
                          : ''}
                      </td>

                      {/* PURPOSE */}
                      <td className="border border-[#111111] px-1 py-0.5 text-[9.5px] leading-tight break-words">
                        {row.entries.length > 0 ? (
                          <div className="space-y-0.5">
                            {row.entries.map((entry) => (
                              <div key={entry.id}>
                                <span className="font-semibold">
                                  {entry.activityType}:
                                </span>{' '}
                                {entry.description}
                              </div>
                            ))}
                          </div>
                        ) : (
                          ''
                        )}
                      </td>

                      {/* AUTHORIZED BY */}
                      <td className="border border-[#111111] px-0.5 py-0.5 text-center text-[8.5px] leading-tight uppercase break-words">
                        <input
                          type="text"
                          aria-label={`Authorized by for day ${row.day}`}
                          value={authByValue}
                          onChange={(e) =>
                            updateDayClaim(
                              row.day,
                              'authorizedBy',
                              e.target.value
                            )
                          }
                          className="no-print w-full bg-transparent text-center text-[8.5px] uppercase focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline uppercase">
                          {authByValue}
                        </span>
                      </td>

                      {/* TIME - DEPAR. */}
                      <td className="border border-[#111111] px-0.5 py-0.5 text-center text-[9px] tabular-nums">
                        <input
                          type="text"
                          aria-label={`Departure time for day ${row.day}`}
                          value={depValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'dep', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-center text-[9px] focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline">{depValue}</span>
                      </td>

                      {/* TIME - ARRL. */}
                      <td className="border border-[#111111] px-0.5 py-0.5 text-center text-[9px] tabular-nums">
                        <input
                          type="text"
                          aria-label={`Arrival time for day ${row.day}`}
                          value={arrValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'arr', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-center text-[9px] focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline">{arrValue}</span>
                      </td>

                      {/* ROUTE - FROM */}
                      <td className="border border-[#111111] px-0.5 py-0.5 text-center text-[8.5px] leading-tight uppercase break-words">
                        <input
                          type="text"
                          aria-label={`Route from for day ${row.day}`}
                          value={routeFromValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'routeFrom', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-center text-[8.5px] uppercase focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline uppercase">
                          {routeFromValue}
                        </span>
                      </td>

                      {/* ROUTE - TO */}
                      <td className="border border-[#111111] px-0.5 py-0.5 text-center text-[8.5px] leading-tight uppercase break-words">
                        <input
                          type="text"
                          aria-label={`Route to for day ${row.day}`}
                          value={routeToValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'routeTo', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-center text-[8.5px] uppercase focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline uppercase">
                          {routeToValue}
                        </span>
                      </td>

                      {/* TRANSPORTATION - MODE */}
                      <td className="border border-[#111111] px-0.5 py-0.5 text-center text-[8.5px] leading-tight uppercase break-words">
                        <input
                          type="text"
                          aria-label={`Transportation mode for day ${row.day}`}
                          value={modeValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'mode', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-center text-[8.5px] uppercase focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline uppercase">
                          {modeValue}
                        </span>
                      </td>

                      {/* TRANSPORTATION - RATE */}
                      <td className="border border-[#111111] px-0.5 py-0.5 text-right text-[9px] tabular-nums">
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Transportation rate for day ${row.day}`}
                          value={rateInputValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'rate', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-right text-[9px] focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline">
                          {formatCurrencyCell(rateNum)}
                        </span>
                      </td>

                      {/* MEAL ALLOW. */}
                      <td className="border border-[#111111] px-0.5 py-0.5 text-right text-[9px] tabular-nums">
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Meal allowance for day ${row.day}`}
                          value={mealInputValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'meal', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-right text-[9px] focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline">
                          {formatCurrencyCell(mealNum)}
                        </span>
                      </td>

                      {/* TOTAL (P) */}
                      <td className="border border-[#111111] px-1 py-0.5 text-right text-[9px] font-medium tabular-nums">
                        {formatCurrencyCell(rowTotal)}
                      </td>

                      {/* REMARKS (Logged by Verification — replaces Appearance Attested By) */}
                      <td className="border border-[#111111] px-1 py-0.5 text-[9px] leading-tight break-words">
                        {row.activityCount > 0 ? (
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={
                                row.verificationState === 'verified'
                                  ? 'font-semibold text-[#145318] print:text-[#111111]'
                                  : 'text-amber-800 print:text-[#111111]'
                              }
                            >
                              {row.remarks}
                            </span>
                            {canVerify &&
                              row.unverifiedActivityIds.length > 0 && (
                                <button
                                  type="button"
                                  disabled={verifyingDay !== null}
                                  onClick={() =>
                                    void handleVerifyDay(
                                      row.day,
                                      row.unverifiedActivityIds
                                    )
                                  }
                                  className="no-print shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#166B1A] text-white text-[8.5px] font-semibold hover:bg-[#125615] disabled:opacity-50 cursor-pointer"
                                >
                                  {verifyingDay === row.day ? (
                                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-2.5 h-2.5" />
                                  )}
                                  Verify
                                </button>
                              )}
                          </div>
                        ) : row.hasPlan ? (
                          <span className="italic text-teal-800 print:text-[#444444]">
                            {row.remarks || 'Planned (Awaiting Log)'}
                          </span>
                        ) : (
                          ''
                        )}
                      </td>
                    </tr>
                  );
                })}
                {/* Trailing blank rows matching official 8.5 x 13" landscape template */}
                {rows.length <= 22 &&
                  Array.from({ length: 25 - rows.length }).map((_, bIdx) => (
                    <tr key={`blank-${bIdx}`}>
                      {Array.from({ length: 13 }).map((__, cIdx) => (
                        <td
                          key={cIdx}
                          className="border border-[#111111] h-[16px] px-1 py-0.5"
                        >
                          {'\u00A0'}
                        </td>
                      ))}
                    </tr>
                  ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold print:bg-transparent">
                  <td
                    colSpan={9}
                    className="border border-[#111111] px-2 py-0.5 text-right text-[9.5px] uppercase tracking-wide"
                  >
                    Total
                  </td>
                  <td className="border border-[#111111] px-1 py-0.5 text-right text-[9px] tabular-nums">
                    {formatCurrencyCell(totalRateClaim)}
                  </td>
                  <td className="border border-[#111111] px-1 py-0.5 text-right text-[9px] tabular-nums">
                    {formatCurrencyCell(totalMealClaim)}
                  </td>
                  <td className="border border-[#111111] px-1 py-0.5 text-right text-[9px] tabular-nums">
                    {formatCurrencyCell(grandTotalClaim)}
                  </td>
                  <td className="border border-[#111111] px-1 py-0.5 text-[8.5px] text-slate-600 print:text-[#111111]">
                    {grandTotalClaim > 0 ? 'Auto-computed' : ''}
                  </td>
                </tr>
              </tfoot>
            </table>

            {/* Official 3-Column Footer matching DTR Form 2 template */}
            <div className="grid grid-cols-[1.15fr_1.05fr_0.9fr] gap-4 mt-2 text-[10px] font-[Arial,Helvetica,sans-serif]">
              <div>
                <div className="font-bold">CERTIFIED CORRECT:</div>
                <div className="mt-5 flex items-end gap-4">
                  <div className="min-w-[180px] flex-1">
                    <div className="font-bold border-b border-[#111111] text-center uppercase text-[10px] pb-0.5">
                      {meta.claimantLabel}
                    </div>
                    <small className="block text-center text-[9px] mt-0.5">
                      Claimant
                    </small>
                  </div>
                  <div className="w-[120px] shrink-0">
                    <div className="border-b border-[#111111] h-[14px]">
                      {'\u00A0'}
                    </div>
                    <small className="block text-center text-[9px] mt-0.5">
                      Date
                    </small>
                  </div>
                </div>
                <div className="mt-3 w-fit min-w-[180px]">
                  <div className="font-bold border-b border-[#111111] uppercase text-[9.5px] pb-0.5">
                    {positionLabel || '\u00A0'}
                  </div>
                  <small className="block text-center text-[9px] mt-0.5">
                    Designation
                  </small>
                </div>
              </div>

              <div>
                <div className="font-bold text-[9.5px]">
                  2. THIS IS TO CERTIFY THAT THE TRAVEL
                </div>
                <div className="ml-1 text-[9.5px] leading-snug">
                  Is authorized and the activities were correlated under my
                  supervision.
                </div>
                <div className="mt-7 font-bold text-[#5b2a9e] uppercase leading-snug text-[10px]">
                  {meta.certifyingOfficer}
                  <br />
                  {meta.certifyingTitle}
                </div>
              </div>

              <div>
                <div className="flex items-baseline gap-1.5 font-bold tabular-nums text-[10px]">
                  <span className="whitespace-nowrap">TOTAL CLAIM:</span>
                  <span className="flex-1 border-b border-[#111111] text-right px-1 min-h-[14px]">
                    {grandTotalClaim > 0
                      ? `₱ ${formatCurrencyCell(grandTotalClaim)}`
                      : '\u00A0'}
                  </span>
                </div>
                <div className="mt-10 font-bold text-[10px]">
                  APPROVED FOR PAYMENTS:
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* DTR FORM 1 — Landscape with GPS Coordinate Stamp & Vertical Authorized By */
        <div className="print-itinerary bg-white border border-slate-300 rounded-xl p-4 sm:p-6 text-[#111111] overflow-x-auto print:border-0 print:rounded-none print:p-0 print:overflow-visible">
          <div className="min-w-[1040px] max-w-[1200px] mx-auto print:min-w-0 print:max-w-none font-[Arial,Helvetica,sans-serif] text-[11px] leading-snug">
            <h1 className="font-bold text-[13px] tracking-tight mb-3.5 font-[Arial,Helvetica,sans-serif] text-[#111111]">
              ITINERARY OF DAILY ACTIVITIES OF FIELD EMPLOYEE:
            </h1>

            {/* Top Metadata Grid */}
            <div className="grid grid-cols-[1.1fr_1.1fr_1fr] gap-x-4 gap-y-1.5 text-[11px] mb-2">
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">NAME:</span>
                <span className="flex-1 border-b border-[#222222] text-center font-bold px-1 uppercase">
                  {worker.fullName}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">OFFICE STATION:</span>
                <span className="flex-1 border-b border-[#222222] text-center font-bold px-1 uppercase">
                  {officeStationLabel}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">APPENDIX:</span>
                <span className="flex-1 border-b border-[#222222] text-center font-bold px-1 min-h-[15px]">
                  {meta.appendix || '\u00A0'}
                </span>
              </div>

              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">MONTH:</span>
                <span className="flex-1 border-b border-[#222222] text-center font-bold px-1 uppercase">
                  {monthUpper}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">POSITION:</span>
                <span className="flex-1 border-b border-[#222222] text-center font-bold px-1 uppercase">
                  {positionLabel || '\u00A0'}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="whitespace-nowrap">CITY/PROVINCE:</span>
                <span className="flex-1 border-b border-[#222222] text-center font-bold px-1 uppercase">
                  {meta.cityProvince}
                </span>
              </div>
            </div>

            {/* Main 12-Column Weekday Itinerary Table */}
            <table className="w-full border-collapse table-fixed font-[Arial,Helvetica,sans-serif] text-[#111111]">
              <colgroup>
                <col className="w-[3.5%]" />
                <col className="w-[10.5%]" />
                <col className="w-[18%]" />
                <col className="w-[5.5%]" />
                <col className="w-[4.5%]" />
                <col className="w-[4.5%]" />
                <col className="w-[14%]" />
                <col className="w-[7.5%]" />
                <col className="w-[5%]" />
                <col className="w-[5.5%]" />
                <col className="w-[6%]" />
                <col className="w-[15.5%]" />
              </colgroup>
              <thead>
                <tr>
                  <th
                    rowSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    DATE
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    DESTINATION
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    PURPOSE
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    AUTHORIZED BY
                  </th>
                  <th
                    colSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    TIME
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    GPS COORDINATE STAMP
                  </th>
                  <th
                    colSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    TRANSPORTATION
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    MEAL ALLOW.
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    TOTAL (P)
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-[#222222] font-bold text-center px-1 py-1 text-[10px] leading-tight"
                  >
                    REMARKS
                  </th>
                </tr>
                <tr>
                  <th className="border border-[#222222] font-bold text-center px-0.5 py-1 text-[9.5px] leading-tight">
                    DEPAR.
                  </th>
                  <th className="border border-[#222222] font-bold text-center px-0.5 py-1 text-[9.5px] leading-tight">
                    ARRL.
                  </th>
                  <th className="border border-[#222222] font-bold text-center px-0.5 py-1 text-[9.5px] leading-tight">
                    MODE
                  </th>
                  <th className="border border-[#222222] font-bold text-center px-0.5 py-1 text-[9.5px] leading-tight">
                    RATE
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => {
                  const {
                    depValue,
                    arrValue,
                    modeValue,
                    rateNum,
                    mealNum,
                    rateInputValue,
                    mealInputValue,
                    rowTotal,
                  } = getResolvedRowValues(row);

                  return (
                    <tr
                      key={row.day}
                      className={`align-middle ${
                        row.hasPlan && row.activityCount === 0
                          ? 'bg-teal-50/35 print:bg-transparent'
                          : ''
                      }`}
                    >
                      {/* DATE (Weekday only, right-aligned Times New Roman) */}
                      <td className="border border-[#222222] px-1 py-0.5 text-right font-['Times_New_Roman',Times,serif] text-[11px] h-[20px] tabular-nums">
                        {row.day}
                      </td>

                      {/* DESTINATION */}
                      <td className="border border-[#222222] px-1 py-0.5 text-[10px] leading-tight break-words">
                        {row.barangays.length > 0
                          ? row.barangays.join(', ')
                          : ''}
                      </td>

                      {/* PURPOSE */}
                      <td className="border border-[#222222] px-1 py-0.5 text-[10px] leading-tight break-words">
                        {row.entries.length > 0 ? (
                          <div className="space-y-0.5">
                            {row.entries.map((entry) => (
                              <div key={entry.id}>
                                <span className="font-semibold">
                                  {entry.activityType}:
                                </span>{' '}
                                {entry.description}
                              </div>
                            ))}
                          </div>
                        ) : (
                          ''
                        )}
                      </td>

                      {/* AUTHORIZED BY (Vertical merged across all weekday rows) */}
                      {idx === 0 && (
                        <td
                          rowSpan={rows.length}
                          className="border border-[#222222] text-center p-0 align-middle"
                        >
                          <div className="itinerary-vertical-text font-['Times_New_Roman',Times,serif] font-bold text-[30px] tracking-[2px] uppercase">
                            {meta.authorizedBy}
                          </div>
                        </td>
                      )}

                      {/* TIME - DEPAR. */}
                      <td className="border border-[#222222] px-0.5 py-0.5 text-center text-[9.5px] tabular-nums">
                        <input
                          type="text"
                          aria-label={`Departure time for day ${row.day}`}
                          value={depValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'dep', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-center text-[9.5px] focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline">{depValue}</span>
                      </td>

                      {/* TIME - ARRL. */}
                      <td className="border border-[#222222] px-0.5 py-0.5 text-center text-[9.5px] tabular-nums">
                        <input
                          type="text"
                          aria-label={`Arrival time for day ${row.day}`}
                          value={arrValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'arr', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-center text-[9.5px] focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline">{arrValue}</span>
                      </td>

                      {/* GPS COORDINATE STAMP */}
                      <td className="border border-[#222222] px-1 py-0.5 text-center font-mono text-[9px] leading-tight tabular-nums break-words">
                        {row.gpsStamps.length > 0 ? (
                          <div className="space-y-0.5">
                            {row.gpsStamps.map((stamp, sIdx) => (
                              <div key={sIdx}>{stamp}</div>
                            ))}
                          </div>
                        ) : (
                          ''
                        )}
                      </td>

                      {/* TRANSPORTATION - MODE (Auto-filled per row from Field Work Plan, editable) */}
                      <td className="border border-[#222222] px-0.5 py-0.5 text-center text-[9px] leading-tight uppercase break-words">
                        <input
                          type="text"
                          aria-label={`Transportation mode for day ${row.day}`}
                          value={modeValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'mode', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-center text-[9px] uppercase focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline uppercase">
                          {modeValue}
                        </span>
                      </td>

                      {/* TRANSPORTATION - RATE */}
                      <td className="border border-[#222222] px-0.5 py-0.5 text-right text-[9.5px] tabular-nums">
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Transportation rate for day ${row.day}`}
                          value={rateInputValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'rate', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-right text-[9.5px] focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline">
                          {formatCurrencyCell(rateNum)}
                        </span>
                      </td>

                      {/* MEAL ALLOW. */}
                      <td className="border border-[#222222] px-0.5 py-0.5 text-right text-[9.5px] tabular-nums">
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Meal allowance for day ${row.day}`}
                          value={mealInputValue}
                          onChange={(e) =>
                            updateDayClaim(row.day, 'meal', e.target.value)
                          }
                          className="no-print w-full bg-transparent text-right text-[9.5px] focus:outline-none focus:bg-amber-50 rounded"
                        />
                        <span className="hidden print:inline">
                          {formatCurrencyCell(mealNum)}
                        </span>
                      </td>

                      {/* TOTAL (P) */}
                      <td className="border border-[#222222] px-1 py-0.5 text-right text-[9.5px] font-medium tabular-nums">
                        {formatCurrencyCell(rowTotal)}
                      </td>

                      {/* REMARKS (Verification Status, Planned Status & Admin Verify Action) */}
                      <td className="border border-[#222222] px-1 py-0.5 text-[9.5px] leading-tight break-words">
                        {row.activityCount > 0 ? (
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={
                                row.verificationState === 'verified'
                                  ? 'font-semibold text-[#145318] print:text-[#111111]'
                                  : 'text-amber-800 print:text-[#111111]'
                              }
                            >
                              {row.remarks}
                            </span>
                            {canVerify &&
                              row.unverifiedActivityIds.length > 0 && (
                                <button
                                  type="button"
                                  disabled={verifyingDay !== null}
                                  onClick={() =>
                                    void handleVerifyDay(
                                      row.day,
                                      row.unverifiedActivityIds
                                    )
                                  }
                                  className="no-print shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#166B1A] text-white text-[9px] font-semibold hover:bg-[#125615] disabled:opacity-50 cursor-pointer"
                                >
                                  {verifyingDay === row.day ? (
                                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-2.5 h-2.5" />
                                  )}
                                  Verify
                                </button>
                              )}
                          </div>
                        ) : row.hasPlan ? (
                          <span className="italic text-teal-800 print:text-[#444444]">
                            {row.remarks || 'Planned (Awaiting Log)'}
                          </span>
                        ) : (
                          ''
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold print:bg-transparent">
                  <td
                    colSpan={8}
                    className="border border-[#222222] px-2 py-1 text-right text-[10px] uppercase tracking-wide"
                  >
                    Total
                  </td>
                  <td className="border border-[#222222] px-1 py-1 text-right text-[9.5px] tabular-nums">
                    {formatCurrencyCell(totalRateClaim)}
                  </td>
                  <td className="border border-[#222222] px-1 py-1 text-right text-[9.5px] tabular-nums">
                    {formatCurrencyCell(totalMealClaim)}
                  </td>
                  <td className="border border-[#222222] px-1 py-1 text-right text-[9.5px] tabular-nums">
                    {formatCurrencyCell(grandTotalClaim)}
                  </td>
                  <td className="border border-[#222222] px-1 py-1 text-[9px] text-slate-600 print:text-[#111111]">
                    {grandTotalClaim > 0 ? 'Auto-computed' : ''}
                  </td>
                </tr>
              </tfoot>
            </table>

            {/* Official 3-Column Footer */}
            <div className="grid grid-cols-[1fr_1.1fr_1fr] gap-3 mt-2 text-[11px] font-[Arial,Helvetica,sans-serif]">
              <div>
                <div>CERTIFIED CORRECT:</div>
                <div className="mt-5 font-bold border-b border-[#222222] inline-block min-w-[210px] uppercase">
                  {meta.claimantLabel}
                </div>
                <small className="block ml-9 text-[10px]">Claimant</small>
                <div className="mt-3.5 underline uppercase">
                  {positionLabel || '\u00A0'}
                </div>
                <small className="block ml-9 text-[10px]">Designation</small>
              </div>

              <div>
                <div className="font-bold">
                  2. THIS IS TO CERTIFY THAT THE TRAVEL
                </div>
                <div className="ml-1">
                  Is authorized and the activities were correlated under my
                  supervision.
                </div>
                <div className="mt-8 font-bold text-[#5b2a9e] uppercase leading-snug">
                  {meta.certifyingOfficer}
                  <br />
                  {meta.certifyingTitle}
                </div>
              </div>

              <div>
                <div className="flex items-baseline gap-1.5 font-bold tabular-nums">
                  <span className="whitespace-nowrap">TOTAL CLAIM:</span>
                  <span className="flex-1 border-b border-[#222222] text-right px-1 min-h-[14px]">
                    {grandTotalClaim > 0
                      ? `₱ ${formatCurrencyCell(grandTotalClaim)}`
                      : '\u00A0'}
                  </span>
                </div>
                <div className="mt-9 font-bold">APPROVED FOR PAYMENTS:</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
