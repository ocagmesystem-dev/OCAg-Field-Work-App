import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  FileText,
  MapPin,
  Plus,
  Trash2,
  User,
} from 'lucide-react';
import {
  formatMonthTitle,
  formatPlanTimeRange,
  formatYearMonth,
  getDaysInMonth,
} from '../../lib/dtrUtils';
import { FieldWorkPlan, WorkerProfile } from '../../types/fieldWork';
import { WeeklyFieldWorkPlanView } from './WeeklyFieldWorkPlanView';

export interface DisplayFieldWorkPlan extends FieldWorkPlan {
  isQueuedOffline?: boolean;
}

export type PlanCalendarViewMode = 'calendar' | 'weekly-pdf';

interface FieldWorkPlanCalendarProps {
  plans: DisplayFieldWorkPlan[];
  workers?: WorkerProfile[];
  currentWorker?: WorkerProfile | null;
  showWorkerName?: boolean;
  canDeletePlan?: (plan: DisplayFieldWorkPlan) => boolean;
  onDeletePlan?: (plan: DisplayFieldWorkPlan) => Promise<void>;
  onAddPlan?: (selectedDateStr: string) => void;
  viewMode?: PlanCalendarViewMode;
  onViewModeChange?: (mode: PlanCalendarViewMode) => void;
  focusedDateStr?: string;
  title?: string;
  subtitle?: string;
}

export const FieldWorkPlanCalendar: React.FC<FieldWorkPlanCalendarProps> = ({
  plans,
  workers,
  currentWorker = null,
  showWorkerName = false,
  canDeletePlan,
  onDeletePlan,
  onAddPlan,
  viewMode: controlledViewMode,
  onViewModeChange,
  focusedDateStr,
  title = 'Calendar of Activities',
  subtitle = 'Scheduled field work plans across Maasin City.',
}) => {
  const today = useMemo(() => new Date(), []);
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(today.getDate()).padStart(2, '0')}`;

  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth());
  const [selectedDateStr, setSelectedDateStr] = useState(todayStr);
  const [workerFilter, setWorkerFilter] = useState('all');
  const [scheduleScope, setScheduleScope] = useState<'day' | 'month'>('day');
  const [internalViewMode, setInternalViewMode] =
    useState<PlanCalendarViewMode>('calendar');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');

  const activeViewMode = controlledViewMode ?? internalViewMode;
  const setActiveViewMode = (mode: PlanCalendarViewMode) => {
    setInternalViewMode(mode);
    onViewModeChange?.(mode);
  };

  useEffect(() => {
    if (!focusedDateStr) return;
    const parts = focusedDateStr.split('-').map(Number);
    if (parts.length === 3 && !parts.some(Number.isNaN)) {
      setCalYear(parts[0]);
      setCalMonth(parts[1] - 1);
      setSelectedDateStr(focusedDateStr);
    }
  }, [focusedDateStr]);

  useEffect(() => {
    if (
      workerFilter !== 'all' &&
      workers &&
      !workers.some((w) => w.uid === workerFilter)
    ) {
      setWorkerFilter('all');
    }
  }, [workers, workerFilter]);

  const weeklyPdfWorker = useMemo(() => {
    if (currentWorker) return currentWorker;
    if (!workers || workers.length === 0) return null;
    if (workerFilter !== 'all') {
      return workers.find((w) => w.uid === workerFilter) || workers[0];
    }
    return workers[0];
  }, [currentWorker, workers, workerFilter]);

  const currentYm = formatYearMonth(calYear, calMonth);

  const filteredPlans = useMemo(() => {
    const list = plans.filter((p) => {
      if (workerFilter !== 'all' && p.workerId !== workerFilter) return false;
      return true;
    });
    return [...list].sort((a, b) =>
      `${a.planDate} ${a.planTime}`.localeCompare(`${b.planDate} ${b.planTime}`)
    );
  }, [plans, workerFilter]);

  const monthPlans = useMemo(
    () => filteredPlans.filter((p) => p.planDate.startsWith(currentYm)),
    [filteredPlans, currentYm]
  );

  const plansByDate = useMemo(() => {
    const map = new Map<string, DisplayFieldWorkPlan[]>();
    for (const p of monthPlans) {
      const list = map.get(p.planDate) || [];
      list.push(p);
      map.set(p.planDate, list);
    }
    return map;
  }, [monthPlans]);

  const calendarDays = useMemo(() => {
    const daysCount = getDaysInMonth(calYear, calMonth);
    const firstWeekday = new Date(calYear, calMonth, 1).getDay();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysCount; d++) cells.push(d);
    return cells;
  }, [calYear, calMonth]);

  const selectedDayPlans = plansByDate.get(selectedDateStr) || [];
  const displayedList = scheduleScope === 'day' ? selectedDayPlans : monthPlans;

  const shiftMonth = (delta: number) => {
    const next = new Date(calYear, calMonth + delta, 1);
    setCalYear(next.getFullYear());
    setCalMonth(next.getMonth());
    setSelectedDateStr(
      `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`
    );
  };

  const jumpToToday = () => {
    setCalYear(today.getFullYear());
    setCalMonth(today.getMonth());
    setSelectedDateStr(todayStr);
  };

  const handleConfirmDelete = async (plan: DisplayFieldWorkPlan) => {
    if (!onDeletePlan) return;
    setDeleteError('');
    setDeletingId(plan.id);
    try {
      await onDeletePlan(plan);
      setConfirmDeleteId(null);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Could not delete field work plan.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="no-print bg-white border border-[#D9E2D6] rounded-2xl p-5 sm:p-6">
        <div
          className={`flex flex-wrap items-center justify-between gap-4 ${
            activeViewMode === 'calendar' ? 'mb-5' : ''
          }`}
        >
          <div>
            <h2 className="text-lg font-bold text-[#0F1F14]">{title}</h2>
            <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-[#EFF4EC] rounded-xl">
              <button
                type="button"
                onClick={() => setActiveViewMode('calendar')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeViewMode === 'calendar'
                    ? 'bg-[#166B1A] text-white shadow-xs'
                    : 'text-[#145318] hover:bg-white/70'
                }`}
              >
                <CalendarIcon className="w-3.5 h-3.5" />
                Calendar
              </button>
              <button
                type="button"
                onClick={() => setActiveViewMode('weekly-pdf')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeViewMode === 'weekly-pdf'
                    ? 'bg-[#166B1A] text-white shadow-xs'
                    : 'text-[#145318] hover:bg-white/70'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                Weekly Plan PDF
              </button>
            </div>

            {workers && workers.length > 0 && (
              <select
                value={
                  activeViewMode === 'weekly-pdf'
                    ? weeklyPdfWorker?.uid || ''
                    : workerFilter
                }
                onChange={(e) => setWorkerFilter(e.target.value)}
                aria-label="Filter field worker"
                className="min-h-[40px] rounded-xl border border-[#CBDAC7] px-3 py-1.5 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              >
                {activeViewMode === 'calendar' && (
                  <option value="all">All Field Workers</option>
                )}
                {workers.map((w) => (
                  <option key={w.uid} value={w.uid}>
                    {w.fullName} ({w.employeeId})
                  </option>
                ))}
              </select>
            )}

            {activeViewMode === 'calendar' && (
              <>
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-[#E9CA79] bg-[#FEF9E7] text-xs font-semibold text-[#784905] hover:bg-[#FCF0C7]"
                >
                  Today
                </button>

                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CBDAC7] hover:bg-[#F5F9F2]"
                    aria-label="Previous month"
                  >
                    <ChevronLeft className="w-4 h-4 text-[#145318]" />
                  </button>
                  <span className="px-2.5 text-sm font-bold text-[#0F1F14] min-w-[130px] text-center">
                    {formatMonthTitle(calYear, calMonth)}
                  </span>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CBDAC7] hover:bg-[#F5F9F2]"
                    aria-label="Next month"
                  >
                    <ChevronRight className="w-4 h-4 text-[#145318]" />
                  </button>
                </div>
              </>
            )}

            {onAddPlan && (
              <button
                type="button"
                onClick={() => onAddPlan(selectedDateStr)}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#115515] whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Field Work Plan
              </button>
            )}
          </div>
        </div>

        {activeViewMode === 'calendar' && (
          <>
            {/* Monthly Calendar Grid */}
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-500 mb-2">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <div key={d} className="py-1">
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {calendarDays.map((dayNum, idx) => {
            if (!dayNum) {
              return <div key={`empty-${idx}`} className="h-16 sm:h-24" />;
            }
            const dateStr = `${currentYm}-${String(dayNum).padStart(2, '0')}`;
            const dayPlans = plansByDate.get(dateStr) || [];
            const isSelected = selectedDateStr === dateStr;
            const isToday = dateStr === todayStr;

            return (
              <button
                key={dateStr}
                type="button"
                onClick={() => {
                  setSelectedDateStr(dateStr);
                  setScheduleScope('day');
                }}
                className={`h-16 sm:h-24 rounded-xl border p-1.5 sm:p-2 text-left flex flex-col justify-between transition-colors overflow-hidden tabular-nums ${
                  isSelected
                    ? 'border-[#166B1A] bg-[#EFF7EF] text-[#0C3B1A]'
                    : isToday
                      ? 'border-[#D99B06] bg-[#FEF9E7]/70 text-[#0F1F14]'
                      : 'border-[#D9E2D6] bg-white text-slate-800 hover:bg-[#F5F9F2]'
                }`}
              >
                <div className="w-full flex items-center justify-between gap-1">
                  <span
                    className={`text-xs font-bold ${
                      isToday ? 'text-[#784905]' : isSelected ? 'text-[#145318]' : 'text-slate-900'
                    }`}
                  >
                    {dayNum}
                  </span>
                  {dayPlans.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-[#166B1A] text-white text-[10px] font-bold leading-none">
                      {dayPlans.length}
                    </span>
                  )}
                </div>

                {dayPlans.length > 0 ? (
                  <div className="w-full space-y-0.5">
                    {dayPlans.slice(0, 2).map((p) => {
                      const timeRange = formatPlanTimeRange(p.planTime, p.planTimeOut);
                      return (
                        <div
                          key={p.id}
                          className="hidden sm:block text-[10px] leading-tight truncate px-1 py-0.5 rounded bg-[#DCEFD9] text-[#145318] font-medium"
                          title={`${timeRange} · ${p.activity} (${p.location})`}
                        >
                          {timeRange} {p.activity}
                        </div>
                      );
                    })}
                    {dayPlans.length > 2 && (
                      <div className="hidden sm:block text-[10px] font-semibold text-[#166B1A] px-1">
                        +{dayPlans.length - 2} more
                      </div>
                    )}
                    <div className="sm:hidden text-[10px] font-semibold text-[#166B1A] truncate">
                      {dayPlans.length} {dayPlans.length === 1 ? 'plan' : 'plans'}
                    </div>
                  </div>
                ) : (
                  <span className="text-[10px] text-slate-300">—</span>
                )}
              </button>
            );
          })}
        </div>
          </>
        )}
      </section>

      {activeViewMode === 'weekly-pdf' ? (
        <WeeklyFieldWorkPlanView
          worker={weeklyPdfWorker}
          plans={plans}
          anchorDateStr={selectedDateStr}
          onChangeAnchorDate={(nextDateStr) => {
            setSelectedDateStr(nextDateStr);
            const parts = nextDateStr.split('-').map(Number);
            if (parts.length === 3 && !parts.some(Number.isNaN)) {
              setCalYear(parts[0]);
              setCalMonth(parts[1] - 1);
            }
          }}
        />
      ) : (
        /* Activity Schedule List */
        <section className="no-print bg-white border border-[#D9E2D6] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0F1F14] tabular-nums">
              {scheduleScope === 'day'
                ? `Planned Activities on ${selectedDateStr} (${selectedDayPlans.length})`
                : `All Planned Activities for ${formatMonthTitle(calYear, calMonth)} (${monthPlans.length})`}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {scheduleScope === 'day'
                ? 'Showing scheduled field activities for the selected date.'
                : 'Chronological schedule for the active month.'}
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-[#EFF4EC] rounded-xl">
            <button
              type="button"
              onClick={() => setScheduleScope('day')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                scheduleScope === 'day'
                  ? 'bg-[#166B1A] text-white shadow-xs'
                  : 'text-[#145318] hover:bg-white/70'
              }`}
            >
              Selected Date ({selectedDayPlans.length})
            </button>
            <button
              type="button"
              onClick={() => setScheduleScope('month')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                scheduleScope === 'month'
                  ? 'bg-[#166B1A] text-white shadow-xs'
                  : 'text-[#145318] hover:bg-white/70'
              }`}
            >
              Whole Month ({monthPlans.length})
            </button>
          </div>
        </div>

        {deleteError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-center justify-between gap-2">
            <span>{deleteError}</span>
            <button
              type="button"
              onClick={() => setDeleteError('')}
              className="font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {displayedList.length === 0 ? (
          <div className="text-center py-8 px-4 border border-dashed border-[#CBDAC7] bg-[#FAFCF8] rounded-xl">
            <CalendarIcon className="w-6 h-6 text-[#166B1A] mx-auto mb-2" />
            <p className="text-xs text-slate-600">
              {scheduleScope === 'day'
                ? `No field work activities planned for ${selectedDateStr}.`
                : `No field work plans logged for ${formatMonthTitle(calYear, calMonth)} yet.`}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#E5ECE2] border border-[#D9E2D6] rounded-xl overflow-hidden">
            {displayedList.map((plan) => {
              const allowDelete =
                Boolean(onDeletePlan) &&
                (!canDeletePlan || canDeletePlan(plan));

              return (
                <div
                  key={plan.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white hover:bg-[#F7FAF5]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#145318] bg-[#EFF7EF] border border-[#BBD9BC] px-2 py-0.5 rounded-md">
                        <CalendarIcon className="w-3 h-3" />
                        {plan.planDate}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#784905] bg-[#FEF9E7] border border-[#E9CA79] px-2 py-0.5 rounded-md">
                        <Clock className="w-3 h-3 text-[#925808]" />
                        {formatPlanTimeRange(plan.planTime, plan.planTimeOut)}
                      </span>
                      {plan.isQueuedOffline && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5C3422] bg-[#FBF5F0] border border-[#E0C6B4] px-2 py-0.5 rounded-md">
                          <CloudOff className="w-3 h-3" />
                          Pending Sync
                        </span>
                      )}
                    </div>

                    <div className="text-sm font-bold text-[#0F1F14]">
                      {plan.activity}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-[#0891C7] shrink-0" />
                        {plan.location}
                      </span>
                      {showWorkerName && (
                        <span className="inline-flex items-center gap-1.5 text-slate-600">
                          <User className="w-3.5 h-3.5 text-[#8B5A3C] shrink-0" />
                          <span>
                            {plan.workerName} ({plan.employeeId})
                          </span>
                          {(plan.department ||
                            workers?.find((w) => w.uid === plan.workerId)
                              ?.department) && (
                            <span className="px-1.5 py-0.5 rounded bg-[#EFF8FC] border border-[#BAE0F0] text-[10px] font-semibold text-[#075985]">
                              {plan.department ||
                                workers?.find((w) => w.uid === plan.workerId)
                                  ?.department}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  {allowDelete && (
                    <div className="shrink-0">
                      {confirmDeleteId === plan.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === plan.id}
                            onClick={() => handleConfirmDelete(plan)}
                            className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
                          >
                            {deletingId === plan.id ? 'Removing...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(plan.id)}
                          className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:text-red-700 hover:border-red-200 hover:bg-red-50 transition-colors"
                          aria-label="Delete field work plan"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}
    </div>
  );
};
