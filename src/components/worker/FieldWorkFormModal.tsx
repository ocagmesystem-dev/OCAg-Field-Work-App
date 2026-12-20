import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  Camera,
  Car,
  CheckCircle2,
  Clock,
  Compass,
  Edit3,
  FolderOpen,
  Loader2,
  MapPin,
  PlusCircle,
  RefreshCw,
  Upload,
  Utensils,
  X,
} from 'lucide-react';
import {
  FIELD_ACTIVITY_TYPES,
  MAASIN_BARANGAYS,
} from '../../data/maasinBarangays';
import {
  captureRawVideoFrame,
  formatLocalActivityDate,
  formatLocalTimeLogged,
  getCurrentGpsPosition,
  GPS_ACQUIRE_TIMEOUT_MS,
  GpsPosition,
  isGpsAccuracyWithinTarget,
  MAX_PHOTO_FILE_SIZE_MB,
  readImageFileAsDataUrl,
  stampDataUrlWithGps,
  TARGET_GPS_ACCURACY_METERS,
  validatePhotoFile,
} from '../../lib/cameraGps';
import { formatPlanTimeRange } from '../../lib/dtrUtils';
import { BOOTSTRAP_ADMIN_EMAIL } from '../../lib/firebase';
import { GOOGLE_DRIVE_FOLDER_NAME } from '../../lib/googleDrive';
import {
  DriveStorageConfig,
  PendingFieldWorkPlan,
  QueuedFieldActivity,
  TRANSPORTATION_MODES,
  WorkerProfile,
} from '../../types/fieldWork';
import { DisplayFieldWorkPlan } from '../shared/FieldWorkPlanCalendar';

interface FieldWorkFormModalProps {
  worker: WorkerProfile;
  isOnline: boolean;
  plans?: DisplayFieldWorkPlan[];
  mainDriveConfig?: DriveStorageConfig | null;
  centralDriveReady?: boolean;
  onClose: () => void;
  onSubmitActivity: (activity: QueuedFieldActivity) => Promise<void>;
  onUpdatePlan?: (
    plan: DisplayFieldWorkPlan,
    updates: {
      planDate: string;
      planTime: string;
      planTimeOut?: string;
      activity: string;
      location: string;
      transportationMode?: string;
      transportationRate?: number;
      mealAllowance?: number;
    }
  ) => Promise<void>;
  onCreatePlan?: (plan: PendingFieldWorkPlan) => Promise<void>;
}

const BARANGAYS_BY_NAME_LENGTH = [...MAASIN_BARANGAYS].sort(
  (a, b) => b.name.length - a.name.length
);

function matchBarangayFromLocation(location: string): string | null {
  const normalized = location
    .toLowerCase()
    .replace(/^brgy\.?\s*/i, '')
    .replace(/^barangay\s*/i, '')
    .trim();
  if (!normalized) return null;
  const match = BARANGAYS_BY_NAME_LENGTH.find((b) =>
    normalized.includes(b.name.toLowerCase())
  );
  return match ? match.name : null;
}

export const FieldWorkFormModal: React.FC<FieldWorkFormModalProps> = ({
  worker,
  isOnline,
  plans = [],
  mainDriveConfig = null,
  centralDriveReady = false,
  onClose,
  onSubmitActivity,
  onUpdatePlan,
  onCreatePlan,
}) => {
  const todayStr = useMemo(() => formatLocalActivityDate(new Date()), []);

  const sortedPlans = useMemo(() => {
    const todays = plans.filter((p) => p.planDate === todayStr);
    const upcoming = plans.filter((p) => p.planDate > todayStr);
    const past = plans
      .filter((p) => p.planDate < todayStr)
      .sort((a, b) => `${b.planDate} ${b.planTime}`.localeCompare(`${a.planDate} ${a.planTime}`));
    return [...todays, ...upcoming, ...past];
  }, [plans, todayStr]);

  const [entryMode, setEntryMode] = useState<'unplanned' | 'planned'>(() =>
    plans.some((p) => p.planDate === todayStr) ? 'planned' : 'unplanned'
  );
  const [selectedPlanId, setSelectedPlanId] = useState<string>(() => {
    const todayPlan = plans.find((p) => p.planDate === todayStr);
    return todayPlan ? todayPlan.id : '';
  });
  const [isChangingPlan, setIsChangingPlan] = useState(false);
  const [draftPlanDate, setDraftPlanDate] = useState(todayStr);
  const [draftPlanTime, setDraftPlanTime] = useState('08:00');
  const [draftPlanTimeOut, setDraftPlanTimeOut] = useState('17:00');
  const [draftPlanActivity, setDraftPlanActivity] = useState('');
  const [draftPlanLocation, setDraftPlanLocation] = useState(
    `Brgy. ${MAASIN_BARANGAYS[0].name}`
  );
  const [savingPlan, setSavingPlan] = useState(false);
  const [planError, setPlanError] = useState('');
  const [planNotice, setPlanNotice] = useState('');

  // Transportation & Meal Allowance (Log Field Work card)
  const [transportModeSelect, setTransportModeSelect] = useState<string>(() => {
    const todayPlan = plans.find((p) => p.planDate === todayStr);
    const existing = (todayPlan?.transportationMode || '').trim().toUpperCase();
    if (
      existing &&
      TRANSPORTATION_MODES.includes(
        existing as (typeof TRANSPORTATION_MODES)[number]
      )
    ) {
      return existing;
    }
    return existing ? 'OTHER' : TRANSPORTATION_MODES[0];
  });
  const [customTransportMode, setCustomTransportMode] = useState<string>(() => {
    const todayPlan = plans.find((p) => p.planDate === todayStr);
    const existing = (todayPlan?.transportationMode || '').trim().toUpperCase();
    if (
      existing &&
      !TRANSPORTATION_MODES.includes(
        existing as (typeof TRANSPORTATION_MODES)[number]
      )
    ) {
      return existing;
    }
    return '';
  });
  const [transportRateInput, setTransportRateInput] = useState<string>(() => {
    const todayPlan = plans.find((p) => p.planDate === todayStr);
    return todayPlan?.transportationRate && todayPlan.transportationRate > 0
      ? String(todayPlan.transportationRate)
      : '';
  });
  const [mealAllowanceInput, setMealAllowanceInput] = useState<string>(() => {
    const todayPlan = plans.find((p) => p.planDate === todayStr);
    return todayPlan?.mealAllowance && todayPlan.mealAllowance > 0
      ? String(todayPlan.mealAllowance)
      : '';
  });

  const parsedTransportRate = useMemo(() => {
    const num = Number.parseFloat(transportRateInput);
    return Number.isFinite(num) && num >= 0 ? Math.min(50000, num) : 0;
  }, [transportRateInput]);

  const parsedMealAllowance = useMemo(() => {
    const num = Number.parseFloat(mealAllowanceInput);
    return Number.isFinite(num) && num >= 0 ? Math.min(50000, num) : 0;
  }, [mealAllowanceInput]);

  const estimatedDailyTotal = parsedTransportRate + parsedMealAllowance;

  const [selectedBarangay, setSelectedBarangay] = useState(() => {
    const todayPlan = plans.find((p) => p.planDate === todayStr);
    const matched = todayPlan ? matchBarangayFromLocation(todayPlan.location) : null;
    return matched || MAASIN_BARANGAYS[0].name;
  });
  const [activityType, setActivityType] = useState(() => {
    const todayPlan = plans.find((p) => p.planDate === todayStr);
    if (todayPlan && todayPlan.activity.toLowerCase().includes('extension')) {
      return 'Extension';
    }
    return FIELD_ACTIVITY_TYPES[0];
  });
  const [description, setDescription] = useState(() => {
    const todayPlan = plans.find((p) => p.planDate === todayStr);
    return todayPlan ? todayPlan.activity : '';
  });

  // Camera + GPS states
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gpsAbortRef = useRef<AbortController | null>(null);
  const gpsPromiseRef = useRef<Promise<GpsPosition | null> | null>(null);
  const liveGpsBestRef = useRef<GpsPosition | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<
    'idle' | 'acquiring' | 'ready' | 'low-accuracy' | 'error'
  >('idle');
  const [gpsPosition, setGpsPosition] = useState<GpsPosition | null>(null);
  const [liveGpsPreview, setLiveGpsPreview] = useState<GpsPosition | null>(null);
  const [gpsError, setGpsError] = useState('');
  const [rawPhotoDataUrl, setRawPhotoDataUrl] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [capturedAt, setCapturedAt] = useState<Date | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [formError, setFormError] = useState('');

  const selectedPlan = useMemo(
    () => sortedPlans.find((p) => p.id === selectedPlanId) || null,
    [sortedPlans, selectedPlanId]
  );

  const applyPlanToForm = (plan: {
    activity: string;
    location: string;
    transportationMode?: string;
    transportationRate?: number;
    mealAllowance?: number;
  }) => {
    const matchedBrgy = matchBarangayFromLocation(plan.location);
    if (matchedBrgy) {
      setSelectedBarangay(matchedBrgy);
    }
    const lowerAct = plan.activity.toLowerCase();
    if (lowerAct.includes('extension')) {
      setActivityType('Extension');
    } else if (lowerAct.includes('technical')) {
      setActivityType('Technical');
    }
    setDescription(plan.activity);

    if (plan.transportationMode) {
      const existingMode = plan.transportationMode.trim().toUpperCase();
      if (
        TRANSPORTATION_MODES.includes(
          existingMode as (typeof TRANSPORTATION_MODES)[number]
        )
      ) {
        setTransportModeSelect(existingMode);
        setCustomTransportMode('');
      } else {
        setTransportModeSelect('OTHER');
        setCustomTransportMode(existingMode);
      }
    }
    if (plan.transportationRate !== undefined && plan.transportationRate > 0) {
      setTransportRateInput(String(plan.transportationRate));
    }
    if (plan.mealAllowance !== undefined && plan.mealAllowance > 0) {
      setMealAllowanceInput(String(plan.mealAllowance));
    }
  };

  const handleSelectPlan = (planId: string) => {
    setSelectedPlanId(planId);
    setPlanNotice('');
    setPlanError('');
    setIsChangingPlan(false);
    const chosen = sortedPlans.find((p) => p.id === planId);
    if (chosen) {
      applyPlanToForm(chosen);
    }
  };

  const handleSelectUnplannedMode = () => {
    setEntryMode('unplanned');
    setIsChangingPlan(false);
    setPlanError('');
    setPlanNotice('');
    if (selectedPlanId) {
      setSelectedPlanId('');
      setDescription('');
    }
  };

  const handleSelectPlannedMode = () => {
    setEntryMode('planned');
    setPlanError('');
    setPlanNotice('');
    if (!selectedPlanId && sortedPlans.length > 0) {
      const todayPlan = sortedPlans.find((p) => p.planDate === todayStr) || sortedPlans[0];
      if (todayPlan) {
        setSelectedPlanId(todayPlan.id);
        applyPlanToForm(todayPlan);
      }
    }
  };

  const handleOpenChangePlan = () => {
    setPlanError('');
    setPlanNotice('');
    if (selectedPlan) {
      setDraftPlanDate(selectedPlan.planDate);
      setDraftPlanTime(selectedPlan.planTime);
      setDraftPlanTimeOut(selectedPlan.planTimeOut || '17:00');
      setDraftPlanActivity(selectedPlan.activity);
      setDraftPlanLocation(selectedPlan.location);
    } else {
      setDraftPlanDate(todayStr);
      setDraftPlanTime('08:00');
      setDraftPlanTimeOut('17:00');
      setDraftPlanActivity(description.trim());
      setDraftPlanLocation(`Brgy. ${selectedBarangay}`);
    }
    setIsChangingPlan(true);
  };

  const handleSavePlanChange = async () => {
    setPlanError('');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draftPlanDate)) {
      setPlanError('Please enter a valid plan date.');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(draftPlanTime)) {
      setPlanError('Please enter a valid Time In.');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(draftPlanTimeOut)) {
      setPlanError('Please enter a valid Time Out.');
      return;
    }
    if (draftPlanTimeOut <= draftPlanTime) {
      setPlanError('Time Out must be after Time In.');
      return;
    }
    if (draftPlanActivity.trim().length < 2) {
      setPlanError('Please enter the planned activity.');
      return;
    }
    if (draftPlanLocation.trim().length < 2) {
      setPlanError('Please enter the planned location.');
      return;
    }

    setSavingPlan(true);
    try {
      const updates = {
        planDate: draftPlanDate,
        planTime: draftPlanTime,
        planTimeOut: draftPlanTimeOut,
        activity: draftPlanActivity.trim().slice(0, 300),
        location: draftPlanLocation.trim().slice(0, 150),
      };

      if (selectedPlan && onUpdatePlan) {
        await onUpdatePlan(selectedPlan, updates);
        applyPlanToForm(updates);
        setIsChangingPlan(false);
        setPlanNotice('Field Work Plan updated and applied to this form.');
      } else if (onCreatePlan) {
        const newPlan: PendingFieldWorkPlan = {
          id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          workerId: worker.uid,
          workerName: worker.fullName,
          employeeId: worker.employeeId,
          department: worker.department,
          ...updates,
          queuedAtIso: new Date().toISOString(),
        };
        await onCreatePlan(newPlan);
        setSelectedPlanId(newPlan.id);
        applyPlanToForm(updates);
        setIsChangingPlan(false);
        setPlanNotice('New Field Work Plan saved and applied to this form.');
      }
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : 'Could not update Field Work Plan.'
      );
    } finally {
      setSavingPlan(false);
    }
  };


  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    // Begin acquiring high-accuracy (±5m) GPS immediately when the Log Field Work form opens
    void acquireGps();
    return () => {
      gpsAbortRef.current?.abort();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const acquireGps = (): Promise<GpsPosition | null> => {
    gpsAbortRef.current?.abort();
    const controller = new AbortController();
    gpsAbortRef.current = controller;
    liveGpsBestRef.current = null;
    setLiveGpsPreview(null);
    setGpsStatus('acquiring');
    setGpsError('');
    setFormError('');

    const run = (async () => {
      try {
        const pos = await getCurrentGpsPosition({
          targetAccuracyMeters: TARGET_GPS_ACCURACY_METERS,
          maxWaitMs: GPS_ACQUIRE_TIMEOUT_MS,
          signal: controller.signal,
          onProgress: (best) => {
            if (!controller.signal.aborted) {
              liveGpsBestRef.current = best;
              setLiveGpsPreview(best);
            }
          },
        });
        if (controller.signal.aborted) return null;
        setLiveGpsPreview(null);
        setGpsPosition(pos);
        setGpsStatus(isGpsAccuracyWithinTarget(pos) ? 'ready' : 'low-accuracy');
        return pos;
      } catch (err) {
        if (controller.signal.aborted) return null;
        setLiveGpsPreview(null);
        setGpsStatus('error');
        setGpsError(err instanceof Error ? err.message : 'GPS failed');
        return null;
      }
    })();

    gpsPromiseRef.current = run;
    return run;
  };

  const handleOpenCamera = async () => {
    setFormError('');
    // Trigger GPS acquisition if not already locked within ±5m or actively acquiring
    if (!isGpsAccuracyWithinTarget(gpsPosition) && gpsStatus !== 'acquiring') {
      void acquireGps();
    }

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        streamRef.current = stream;
        setCameraOpen(true);
        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {});
          }
        });
        return;
      } catch {
        // Fallback to native file/camera input if live getUserMedia is unavailable or denied
      }
    }
    fileInputRef.current?.click();
  };

  const ensureCoordinatesForStamp = async (): Promise<GpsPosition> => {
    if (isGpsAccuracyWithinTarget(gpsPosition) && gpsPosition) {
      return gpsPosition;
    }

    const pendingPromise =
      gpsStatus === 'acquiring' && gpsPromiseRef.current
        ? gpsPromiseRef.current
        : acquireGps();

    // Wait up to 2.5s when snapping a photo before falling back to best live GPS reading seen
    const live = await Promise.race<GpsPosition | null>([
      pendingPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    if (live) return live;

    if (liveGpsBestRef.current) {
      const best = liveGpsBestRef.current;
      gpsAbortRef.current?.abort();
      setLiveGpsPreview(null);
      setGpsPosition(best);
      setGpsStatus(isGpsAccuracyWithinTarget(best) ? 'ready' : 'low-accuracy');
      return best;
    }

    if (gpsPosition) return gpsPosition;

    throw new Error(
      `Unable to acquire GPS fix (target ≤ ±${TARGET_GPS_ACCURACY_METERS}m). Enable device GPS and tap Refresh GPS before capturing.`
    );
  };

  // Keep photo watermark synced with selectedBarangay & activityType while preserving exact capture timestamp & GPS
  useEffect(() => {
    if (!rawPhotoDataUrl || !gpsPosition || !capturedAt) return;
    let cancelled = false;
    stampDataUrlWithGps(rawPhotoDataUrl, {
      barangay: selectedBarangay,
      workerName: worker.fullName,
      activityType,
      latitude: gpsPosition.latitude,
      longitude: gpsPosition.longitude,
      accuracy: gpsPosition.accuracy,
      gpsSource: gpsPosition.source,
      capturedAt,
    })
      .then((stamped) => {
        if (!cancelled) setPhotoDataUrl(stamped);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rawPhotoDataUrl, selectedBarangay, activityType, worker.fullName, gpsPosition, capturedAt]);

  const handleCaptureLiveFrame = async () => {
    if (!videoRef.current) return;
    setPhotoError('');
    try {
      const coords = await ensureCoordinatesForStamp();
      const captureTime = new Date();
      const rawDataUrl = captureRawVideoFrame(videoRef.current);
      const stamped = await stampDataUrlWithGps(rawDataUrl, {
        barangay: selectedBarangay,
        workerName: worker.fullName,
        activityType,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        gpsSource: coords.source,
        capturedAt: captureTime,
      });
      setRawPhotoDataUrl(rawDataUrl);
      setCapturedAt(captureTime);
      setPhotoDataUrl(stamped);
      stopCameraStream();
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : 'Unable to capture GPS photo.'
      );
    }
  };

  const handleFileCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError('');
    setPhotoError('');
    try {
      validatePhotoFile(file);
      const coords = await ensureCoordinatesForStamp();
      const captureTime = new Date();
      const rawDataUrl = await readImageFileAsDataUrl(file);
      const stamped = await stampDataUrlWithGps(rawDataUrl, {
        barangay: selectedBarangay,
        workerName: worker.fullName,
        activityType,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        gpsSource: coords.source,
        capturedAt: captureTime,
      });
      setRawPhotoDataUrl(rawDataUrl);
      setCapturedAt(captureTime);
      setPhotoDataUrl(stamped);
      stopCameraStream();
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : 'Failed to process captured photo.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!selectedBarangay) {
      setFormError('Select a barangay in Maasin City.');
      return;
    }
    if (description.trim().length < 3) {
      setFormError('Please enter field activity notes.');
      return;
    }
    const resolvedTransportMode =
      transportModeSelect === 'OTHER'
        ? customTransportMode.trim().toUpperCase().slice(0, 60)
        : transportModeSelect;
    if (transportModeSelect === 'OTHER' && resolvedTransportMode.length < 2) {
      setFormError('Please specify the transportation mode.');
      return;
    }
    if (
      transportRateInput.trim() !== '' &&
      (!Number.isFinite(Number.parseFloat(transportRateInput)) ||
        Number.parseFloat(transportRateInput) < 0 ||
        Number.parseFloat(transportRateInput) > 50000)
    ) {
      setFormError('Transportation rate must be between ₱0 and ₱50,000.');
      return;
    }
    if (
      mealAllowanceInput.trim() !== '' &&
      (!Number.isFinite(Number.parseFloat(mealAllowanceInput)) ||
        Number.parseFloat(mealAllowanceInput) < 0 ||
        Number.parseFloat(mealAllowanceInput) > 50000)
    ) {
      setFormError('Meal allowance must be between ₱0 and ₱50,000.');
      return;
    }
    if (gpsStatus === 'acquiring') {
      setFormError(
        `GPS accuracy is still loading (target ≤ ±${TARGET_GPS_ACCURACY_METERS}m). Please wait a moment for satellite lock.`
      );
      return;
    }
    if (!photoDataUrl || !gpsPosition || !capturedAt) {
      setFormError('Please capture a GPS-embedded field photo using the Camera button.');
      return;
    }
    if (!isGpsAccuracyWithinTarget(gpsPosition)) {
      setFormError(
        `GPS accuracy is ±${gpsPosition.accuracy}m, which exceeds the required ±${TARGET_GPS_ACCURACY_METERS}m accuracy. Move to an open area and tap "Refine GPS (≤ ±${TARGET_GPS_ACCURACY_METERS}m)" before submitting.`
      );
      return;
    }

    const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const activityId = `act_${uniqueSuffix}`;
    const photoId = `pho_${uniqueSuffix}`;
    const stampedDate = formatLocalActivityDate(capturedAt);
    const stampedTime = formatLocalTimeLogged(capturedAt);
    const stampedIso = capturedAt.toISOString();

    const item: QueuedFieldActivity = {
      id: activityId,
      workerId: worker.uid,
      workerName: worker.fullName,
      employeeId: worker.employeeId,
      department: worker.department,
      barangay: selectedBarangay,
      activityType,
      description: description.trim(),
      activityDate: stampedDate,
      timeLogged: stampedTime,
      latitude: gpsPosition.latitude,
      longitude: gpsPosition.longitude,
      gpsAccuracy: gpsPosition.accuracy,
      gpsSource: gpsPosition.source,
      photoId,
      capturedAtIso: stampedIso,
      imageData: photoDataUrl,
      queuedAtIso: new Date().toISOString(),
      ...(resolvedTransportMode.length >= 2
        ? { transportationMode: resolvedTransportMode }
        : {}),
      ...(parsedTransportRate > 0
        ? { transportationRate: Math.round(parsedTransportRate * 100) / 100 }
        : {}),
      ...(parsedMealAllowance > 0
        ? { mealAllowance: Math.round(parsedMealAllowance * 100) / 100 }
        : {}),
    };

    setSubmitting(true);
    try {
      await onSubmitActivity(item);
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save field work entry.'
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
      aria-label="Log Field Work Form"
    >
      <div className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[94vh] flex flex-col overflow-hidden">
        {/* Drag handle on mobile */}
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />

        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Log Field Work</h2>
            <p className="text-xs text-slate-500">
              Maasin City, Southern Leyte ·{' '}
              {isOnline
                ? 'Online — uploads immediately'
                : 'Offline — queues for automatic upload'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCameraStream();
              onClose();
            }}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Close form"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-5">
          {/* Entry Mode: Add Field Work (Unplanned) vs Change (Planned / From Plan) */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Field work mode">
              <button
                type="button"
                onClick={handleSelectUnplannedMode}
                aria-pressed={entryMode === 'unplanned'}
                className={`text-left p-3.5 rounded-2xl border transition-colors flex flex-col gap-1.5 min-h-[78px] ${
                  entryMode === 'unplanned'
                    ? 'border-teal-700 bg-teal-50 ring-1 ring-teal-700 text-teal-950'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                }`}
              >
                <div className="flex items-center gap-2">
                  <PlusCircle
                    className={`w-4 h-4 shrink-0 ${
                      entryMode === 'unplanned' ? 'text-teal-700' : 'text-slate-500'
                    }`}
                  />
                  <span className="text-xs sm:text-sm font-bold leading-tight">
                    Add Field Work
                  </span>
                </div>
                <span className="text-[11px] text-slate-600 leading-snug">
                  Log unplanned field work
                </span>
              </button>

              <button
                type="button"
                onClick={handleSelectPlannedMode}
                aria-pressed={entryMode === 'planned'}
                className={`text-left p-3.5 rounded-2xl border transition-colors flex flex-col gap-1.5 min-h-[78px] ${
                  entryMode === 'planned'
                    ? 'border-teal-700 bg-teal-50 ring-1 ring-teal-700 text-teal-950'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                }`}
              >
                <div className="flex items-center gap-2">
                  <CalendarCheck2
                    className={`w-4 h-4 shrink-0 ${
                      entryMode === 'planned' ? 'text-teal-700' : 'text-slate-500'
                    }`}
                  />
                  <span className="text-xs sm:text-sm font-bold leading-tight">
                    Change
                  </span>
                </div>
                <span className="text-[11px] text-slate-600 leading-snug">
                  Choose or edit planned work
                </span>
              </button>
            </div>

            {entryMode === 'planned' && (
              <div className="p-3.5 rounded-2xl border border-teal-200 bg-teal-50/60 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CalendarCheck2 className="w-4 h-4 text-teal-700 shrink-0" />
                    <span className="text-xs font-bold text-slate-900">
                      Logged Field Work Plans
                    </span>
                  </div>
                  {!isChangingPlan && (
                    <button
                      type="button"
                      onClick={handleOpenChangePlan}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-700 bg-white text-xs font-semibold text-teal-800 hover:bg-teal-50 transition-colors shrink-0"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      {selectedPlan ? 'Edit Plan' : 'New Plan'}
                    </button>
                  )}
                </div>

                {!isChangingPlan ? (
                  <div className="space-y-2">
                    <select
                      value={selectedPlanId}
                      onChange={(e) => handleSelectPlan(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      <option value="">
                        {sortedPlans.length > 0
                          ? '-- Select from Field Work Plan --'
                          : '-- No Field Work Plan yet (tap New Plan) --'}
                      </option>
                      {sortedPlans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.planDate === todayStr ? 'Today' : p.planDate} ·{' '}
                          {formatPlanTimeRange(p.planTime, p.planTimeOut)} — {p.activity} ({p.location})
                        </option>
                      ))}
                    </select>

                    {selectedPlan && (
                      <div className="text-[11px] text-slate-700 bg-white border border-teal-100 rounded-xl px-3 py-2 space-y-0.5">
                        <div className="font-semibold text-teal-900">
                          {selectedPlan.planDate} ·{' '}
                          {formatPlanTimeRange(selectedPlan.planTime, selectedPlan.planTimeOut)} ·{' '}
                          {selectedPlan.location}
                        </div>
                        <div className="text-slate-600">{selectedPlan.activity}</div>
                        {(selectedPlan.transportationMode ||
                          (selectedPlan.transportationRate ?? 0) > 0 ||
                          (selectedPlan.mealAllowance ?? 0) > 0) && (
                          <div className="text-[10.5px] text-teal-800 font-medium tabular-nums pt-0.5">
                            {selectedPlan.transportationMode || 'Transport'}
                            {(selectedPlan.transportationRate ?? 0) > 0
                              ? ` · Rate ₱${selectedPlan.transportationRate!.toFixed(2)}`
                              : ''}
                            {(selectedPlan.mealAllowance ?? 0) > 0
                              ? ` · Meal ₱${selectedPlan.mealAllowance!.toFixed(2)}`
                              : ''}
                          </div>
                        )}
                      </div>
                    )}

                    {planNotice && (
                      <div className="text-[11px] font-medium text-emerald-800">
                        {planNotice}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="bg-white border border-teal-200 rounded-xl p-3.5 space-y-3">
                    <div className="text-xs font-semibold text-slate-900">
                      {selectedPlan ? 'Change Selected Field Work Plan' : 'Add New Field Work Plan'}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Date
                        </label>
                        <input
                          type="date"
                          value={draftPlanDate}
                          onChange={(e) => setDraftPlanDate(e.target.value)}
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Time In
                        </label>
                        <input
                          type="time"
                          value={draftPlanTime}
                          onChange={(e) => setDraftPlanTime(e.target.value)}
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Time Out
                        </label>
                        <input
                          type="time"
                          value={draftPlanTimeOut}
                          onChange={(e) => setDraftPlanTimeOut(e.target.value)}
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 tabular-nums"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Activity
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={draftPlanActivity}
                        onChange={(e) => setDraftPlanActivity(e.target.value)}
                        placeholder="Planned field activity..."
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Location
                      </label>
                      <select
                        value={
                          MAASIN_BARANGAYS.some(
                            (b) => `Brgy. ${b.name}` === draftPlanLocation
                          )
                            ? draftPlanLocation
                            : ''
                        }
                        onChange={(e) => {
                          if (e.target.value) setDraftPlanLocation(e.target.value);
                        }}
                        className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2 text-xs text-slate-900 bg-slate-50 mb-1.5"
                      >
                        <option value="">Quick-pick Maasin City Barangay...</option>
                        {MAASIN_BARANGAYS.map((b) => (
                          <option key={b.name} value={`Brgy. ${b.name}`}>
                            Brgy. {b.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        maxLength={150}
                        value={draftPlanLocation}
                        onChange={(e) => setDraftPlanLocation(e.target.value)}
                        placeholder="Barangay or exact venue..."
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                      />
                    </div>

                    {planError && (
                      <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                        {planError}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsChangingPlan(false);
                          setPlanError('');
                        }}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingPlan}
                        onClick={handleSavePlanChange}
                        className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50"
                      >
                        {savingPlan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Save Plan Change
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Barangay Selector (All 70 Maasin City Barangays) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-800">
                Barangay (70 Barangays in Maasin City)
              </label>
              <span className="text-xs text-slate-500 tabular-nums">
                Selected: Brgy. {selectedBarangay}
              </span>
            </div>

            <select
              value={selectedBarangay}
              onChange={(e) => setSelectedBarangay(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {MAASIN_BARANGAYS.map((b) => (
                <option key={b.name} value={b.name}>
                  Brgy. {b.name}
                </option>
              ))}
            </select>
          </div>

          {/* Field Activity */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-800">
              Field Activity
            </label>
            <select
              value={activityType}
              onChange={(e) => setActivityType(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {FIELD_ACTIVITY_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              {capturedAt ? (
                <span className="font-mono tabular-nums text-emerald-800">
                  Auto-stamped: {formatLocalActivityDate(capturedAt)} {formatLocalTimeLogged(capturedAt)}
                </span>
              ) : (
                <span>
                  Date, time &amp; GPS are automatically stamped on the photo and record upon capture.
                </span>
              )}
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-800 mb-1.5">
              Activity Description / Field Notes
            </label>
            <textarea
              required
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe inspection findings, households assisted, or site status..."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {/* Transportation & Meal Allowance Card */}
          <div className="p-4 rounded-2xl border border-teal-200 bg-teal-50/50 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Car className="w-4 h-4 text-teal-700 shrink-0" />
                <span className="text-xs font-bold text-slate-900">
                  Transportation &amp; Meal Allowance
                </span>
              </div>
              {estimatedDailyTotal > 0 && (
                <span className="text-xs font-bold text-teal-900 tabular-nums">
                  Total: ₱{' '}
                  {estimatedDailyTotal.toLocaleString('en-PH', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                Transportation Mode
              </label>
              <select
                value={transportModeSelect}
                onChange={(e) => setTransportModeSelect(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {TRANSPORTATION_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
                <option value="OTHER">Other (Specify)</option>
              </select>
              {transportModeSelect === 'OTHER' && (
                <input
                  type="text"
                  maxLength={60}
                  value={customTransportMode}
                  onChange={(e) => setCustomTransportMode(e.target.value)}
                  placeholder="Enter transportation mode..."
                  className="mt-2 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                  Rate (₱)
                </label>
                <div className="relative">
                  <span className="text-xs font-semibold text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
                    ₱
                  </span>
                  <input
                    type="number"
                    min="0"
                    max="50000"
                    step="0.01"
                    inputMode="decimal"
                    value={transportRateInput}
                    onChange={(e) => setTransportRateInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full min-h-[44px] pl-7 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                  Meal Allowance (₱)
                </label>
                <div className="relative">
                  <Utensils className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="number"
                    min="0"
                    max="50000"
                    step="0.01"
                    inputMode="decimal"
                    value={mealAllowanceInput}
                    onChange={(e) => setMealAllowanceInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full min-h-[44px] pl-8 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-600">
              Automatically fills your Itinerary / DTR Form for this date.
            </p>
          </div>

          {/* Camera & Embedded GPS Section */}
          <div className="border border-slate-200 rounded-2xl p-4 bg-slate-50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-teal-700" />
                <span className="text-xs font-semibold text-slate-800">
                  Camera with Embedded GPS
                </span>
              </div>
              <button
                type="button"
                onClick={acquireGps}
                className="text-xs font-medium text-teal-700 hover:text-teal-800 inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh GPS
              </button>
            </div>

            {/* GPS status & ±5m accuracy validation readout */}
            <div
              className={`text-xs rounded-xl px-3 py-2.5 border space-y-2 ${
                gpsStatus === 'low-accuracy'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : gpsStatus === 'error'
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : gpsPosition && isGpsAccuracyWithinTarget(gpsPosition)
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                {gpsStatus === 'acquiring' ? (
                  <div className="flex items-center gap-2 text-slate-700">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
                    <span>
                      {liveGpsPreview
                        ? `Refining GPS accuracy: ±${liveGpsPreview.accuracy}m (waiting for ≤ ±${TARGET_GPS_ACCURACY_METERS}m)...`
                        : `Loading GPS satellite lock (target ≤ ±${TARGET_GPS_ACCURACY_METERS}m)...`}
                    </span>
                  </div>
                ) : gpsStatus === 'low-accuracy' && gpsPosition ? (
                  <div className="flex items-center gap-2 font-mono tabular-nums text-amber-950">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      {gpsPosition.latitude.toFixed(6)}, {gpsPosition.longitude.toFixed(6)}{' '}
                      · <strong>±{gpsPosition.accuracy}m</strong> (Exceeds ±{TARGET_GPS_ACCURACY_METERS}m)
                    </span>
                  </div>
                ) : gpsPosition ? (
                  <div className="flex items-center gap-2 font-mono tabular-nums text-emerald-900">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      {gpsPosition.latitude.toFixed(6)}, {gpsPosition.longitude.toFixed(6)}{' '}
                      (±{gpsPosition.accuracy}m · Validated ≤ ±{TARGET_GPS_ACCURACY_METERS}m)
                    </span>
                  </div>
                ) : (
                  <span className="text-red-800">
                    {gpsError ||
                      `GPS coordinates will lock automatically within ±${TARGET_GPS_ACCURACY_METERS}m when Camera opens.`}
                  </span>
                )}

                {gpsStatus === 'low-accuracy' && (
                  <button
                    type="button"
                    onClick={() => void acquireGps()}
                    className="px-2.5 py-1 rounded-lg bg-amber-700 text-white text-[11px] font-semibold hover:bg-amber-800 whitespace-nowrap shrink-0"
                  >
                    Refine GPS (≤ ±{TARGET_GPS_ACCURACY_METERS}m)
                  </button>
                )}

                {gpsStatus === 'error' && (
                  <button
                    type="button"
                    onClick={() => void acquireGps()}
                    className="px-2.5 py-1 rounded-lg bg-red-700 text-white text-[11px] font-semibold hover:bg-red-800 whitespace-nowrap shrink-0"
                  >
                    Retry GPS (≤ ±{TARGET_GPS_ACCURACY_METERS}m)
                  </button>
                )}
              </div>

              {gpsStatus === 'low-accuracy' && (
                <div className="text-[11px] text-amber-900 pt-0.5 border-t border-amber-200/80">
                  Validation requires ≤ ±{TARGET_GPS_ACCURACY_METERS}m GPS accuracy. Move outdoors to open sky and tap Refine GPS.
                </div>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileCapture}
              className="hidden"
            />

            {cameraOpen ? (
              <div className="space-y-3">
                <div className="relative rounded-xl overflow-hidden bg-slate-900 aspect-video">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCaptureLiveFrame}
                    className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 transition-colors"
                  >
                    <Camera className="w-4 h-4" />
                    Snap GPS Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[48px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
                  >
                    <Upload className="w-4 h-4" />
                    Upload
                  </button>
                  <button
                    type="button"
                    onClick={stopCameraStream}
                    className="min-h-[48px] px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : photoDataUrl ? (
              <div className="space-y-2.5">
                <img
                  src={photoDataUrl}
                  alt="GPS watermarked field capture"
                  className="w-full rounded-xl border border-slate-200 max-h-[240px] object-contain bg-slate-900"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    GPS, date &amp; time stamped on photo &amp; record
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenCamera}
                    className="text-xs font-semibold text-teal-700 hover:text-teal-800"
                  >
                    Retake Photo
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleOpenCamera}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
                >
                  <Camera className="w-4 h-4" />
                  Open GPS Camera
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-100 transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  Choose / Device Cam
                </button>
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              Max uploaded photo size: {MAX_PHOTO_FILE_SIZE_MB} MB (JPG, PNG, or WEBP).
            </p>

            {photoError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700"
              >
                {photoError}
              </div>
            )}
          </div>

          {/* Main Account Google Drive Photo Storage Status */}
          {isOnline && (
            <div
              className={`rounded-xl border p-3.5 text-xs space-y-1 ${
                centralDriveReady
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                {centralDriveReady
                  ? `Central Main-Account Photo Storage Ready (${
                      mainDriveConfig?.ownerEmail || BOOTSTRAP_ADMIN_EMAIL
                    })`
                  : 'Central Main-Account Photo Storage Pending Activation'}
              </div>
              <p className="text-[11px] opacity-90">
                {centralDriveReady
                  ? `Photo uploads directly via the backend into ${
                      mainDriveConfig?.ownerEmail || BOOTSTRAP_ADMIN_EMAIL
                    }'s "${
                      mainDriveConfig?.folderName || GOOGLE_DRIVE_FOLDER_NAME
                    }" folder; only the link is stored in Firebase.`
                  : `All photos store exclusively in ${BOOTSTRAP_ADMIN_EMAIL}'s Google Drive. Submit now to queue safely offline—your photo will auto-upload once the Main Admin activates central storage.`}
              </p>
            </div>
          )}

          {formError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="pt-1 flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                stopCameraStream();
                onClose();
              }}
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
              {isOnline ? 'Submit Field Work' : 'Save to Offline Queue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
