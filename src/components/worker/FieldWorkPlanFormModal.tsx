import React, { useMemo, useState } from 'react';
import { Calendar, Clock, Loader2, MapPin, Search, X } from 'lucide-react';
import { MAASIN_BARANGAYS } from '../../data/maasinBarangays';
import { formatLocalActivityDate } from '../../lib/cameraGps';
import { formatPlanTimeRange } from '../../lib/dtrUtils';
import { PendingFieldWorkPlan, WorkerProfile } from '../../types/fieldWork';

interface FieldWorkPlanFormModalProps {
  worker: WorkerProfile;
  isOnline: boolean;
  defaultDate?: string;
  onClose: () => void;
  onSubmitPlan: (plan: PendingFieldWorkPlan) => Promise<void>;
}

export const FieldWorkPlanFormModal: React.FC<FieldWorkPlanFormModalProps> = ({
  worker,
  isOnline,
  defaultDate,
  onClose,
  onSubmitPlan,
}) => {
  const [planDate, setPlanDate] = useState(
    defaultDate || formatLocalActivityDate(new Date())
  );
  const [planTime, setPlanTime] = useState('08:00');
  const [planTimeOut, setPlanTimeOut] = useState('17:00');
  const [activity, setActivity] = useState('');
  const [barangaySearch, setBarangaySearch] = useState('');
  const [location, setLocation] = useState(`Brgy. ${MAASIN_BARANGAYS[0].name}`);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const filteredBarangays = useMemo(() => {
    const q = barangaySearch.trim().toLowerCase();
    if (!q) return MAASIN_BARANGAYS;
    return MAASIN_BARANGAYS.filter((b) => b.name.toLowerCase().includes(q));
  }, [barangaySearch]);

  const handleSelectBarangay = (name: string) => {
    if (!name) return;
    setLocation(`Brgy. ${name}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!/^\d{4}-\d{2}-\d{2}$/.test(planDate)) {
      setFormError('Please select a valid date.');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(planTime)) {
      setFormError('Please select a valid Time In.');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(planTimeOut)) {
      setFormError('Please select a valid Time Out.');
      return;
    }
    if (planTimeOut <= planTime) {
      setFormError('Time Out must be after Time In.');
      return;
    }
    if (activity.trim().length < 2) {
      setFormError('Please enter the planned field activity.');
      return;
    }
    if (location.trim().length < 2) {
      setFormError('Please specify the field location.');
      return;
    }

    const planId = `plan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newPlan: PendingFieldWorkPlan = {
      id: planId,
      workerId: worker.uid,
      workerName: worker.fullName,
      employeeId: worker.employeeId,
      department: worker.department,
      planDate,
      planTime,
      planTimeOut,
      activity: activity.trim().slice(0, 300),
      location: location.trim().slice(0, 150),
      queuedAtIso: new Date().toISOString(),
    };

    setSubmitting(true);
    try {
      await onSubmitPlan(newPlan);
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not save field work plan.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Log Field Work Plan Form"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[94vh] flex flex-col overflow-hidden">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />

        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Log Field Work Plan
            </h2>
            <p className="text-xs text-slate-500">
              Schedule upcoming activity ·{' '}
              {isOnline
                ? 'Online — syncs to calendar'
                : 'Offline — queues for automatic sync'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Close form"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-4">
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                Date
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  required
                  value={planDate}
                  onChange={(e) => setPlanDate(e.target.value)}
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                  Time In
                </label>
                <div className="relative">
                  <Clock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="time"
                    required
                    value={planTime}
                    onChange={(e) => setPlanTime(e.target.value)}
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                  Time Out
                </label>
                <div className="relative">
                  <Clock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="time"
                    required
                    value={planTimeOut}
                    onChange={(e) => setPlanTimeOut(e.target.value)}
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>
            </div>

            {planTime && planTimeOut && (
              <div className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 tabular-nums">
                Schedule Time:{' '}
                <span className="font-semibold">
                  {formatPlanTimeRange(planTime, planTimeOut)}
                </span>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-800 mb-1.5">
              Activity
            </label>
            <textarea
              required
              rows={3}
              maxLength={300}
              value={activity}
              onChange={(e) => setActivity(e.target.value)}
              placeholder="e.g., Technical inspection of rice fields, Extension seminar for farmers..."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-800">
              Location
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                required
                maxLength={150}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Enter barangay, sitio, or exact venue in Maasin City..."
                className="w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="text-[11px] font-medium text-slate-600">
                Quick-pick from Maasin City Barangays:
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={barangaySearch}
                  onChange={(e) => setBarangaySearch(e.target.value)}
                  placeholder="Filter 70 barangays..."
                  className="w-full min-h-[36px] pl-8 pr-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <select
                value=""
                onChange={(e) => handleSelectBarangay(e.target.value)}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="">Select a barangay to fill location...</option>
                {filteredBarangays.map((b) => (
                  <option key={b.name} value={b.name}>
                    Brgy. {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {formError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="pt-1 flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 transition-colors"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {isOnline ? 'Save Field Work Plan' : 'Queue Plan Offline'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
