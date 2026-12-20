import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Flag,
  Image as ImageIcon,
  Loader2,
  MapPin,
  X,
} from 'lucide-react';
import { safeJpegDataUrl } from '../../lib/cameraGps';
import {
  adminUpdateActivityVerification,
  fetchActivityPhotoById,
} from '../../lib/firebase';
import {
  ActivityPhoto,
  FieldActivity,
  VerificationStatus,
} from '../../types/fieldWork';

interface PhotoInspectorModalProps {
  activity: FieldActivity;
  offlineImageData?: string;
  isAdmin?: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

function getSafeFirebasePhotoUrl(url?: string): string {
  if (
    url &&
    /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//.test(
      url
    )
  ) {
    return url;
  }
  return '';
}

function getLegacyDriveImageCandidates(
  driveFileId?: string,
  primaryUrl?: string
): string[] {
  const candidates: string[] = [];
  if (
    primaryUrl &&
    (primaryUrl.startsWith('https://drive.google.com/') ||
      primaryUrl.startsWith('https://lh3.googleusercontent.com/'))
  ) {
    candidates.push(primaryUrl);
  }
  if (driveFileId && /^[a-zA-Z0-9_-]+$/.test(driveFileId)) {
    const thumb = `https://drive.google.com/thumbnail?id=${driveFileId}&sz=w1600`;
    const lh3 = `https://lh3.googleusercontent.com/d/${driveFileId}=w1600`;
    if (!candidates.includes(thumb)) candidates.push(thumb);
    if (!candidates.includes(lh3)) candidates.push(lh3);
  }
  return candidates;
}

export const PhotoInspectorModal: React.FC<PhotoInspectorModalProps> = ({
  activity,
  offlineImageData,
  isAdmin = false,
  onClose,
  onUpdated,
}) => {
  const isFirestoreStored = activity.photoStorage === 'firestore';

  const firebasePhotoUrl = getSafeFirebasePhotoUrl(activity.firebasePhotoUrl);
  const isFirebaseStored =
    !isFirestoreStored &&
    (Boolean(firebasePhotoUrl) || activity.photoStorage === 'firebase_storage');

  const legacyDriveCandidates = useMemo(
    () =>
      offlineImageData || isFirestoreStored || firebasePhotoUrl
        ? []
        : getLegacyDriveImageCandidates(
            activity.driveFileId,
            activity.driveImageUrl
          ),
    [
      offlineImageData,
      isFirestoreStored,
      firebasePhotoUrl,
      activity.driveFileId,
      activity.driveImageUrl,
    ]
  );

  const isLegacyDriveStored =
    !isFirestoreStored &&
    !isFirebaseStored &&
    (Boolean(activity.driveFileId || activity.driveWebViewLink) ||
      activity.photoStorage === 'google_drive');

  const isPendingUpload =
    !offlineImageData &&
    !isFirestoreStored &&
    !isFirebaseStored &&
    !isLegacyDriveStored &&
    (activity.photoStorage === 'pending_firebase' ||
      activity.photoStorage === 'pending_drive');

  const [photo, setPhoto] = useState<ActivityPhoto | null>(null);
  const [loading, setLoading] = useState(
    !offlineImageData &&
      !isFirebaseStored &&
      !isLegacyDriveStored &&
      !isPendingUpload
  );
  const [legacyCandidateIdx, setLegacyCandidateIdx] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [adminNotes, setAdminNotes] = useState(activity.adminNotes || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLegacyCandidateIdx(0);
    setAdminNotes(activity.adminNotes || '');
    setErrorMsg('');
  }, [activity.id, activity.adminNotes]);

  useEffect(() => {
    let active = true;
    if (
      offlineImageData ||
      isFirebaseStored ||
      isLegacyDriveStored ||
      isPendingUpload
    ) {
      setLoading(false);
      return;
    }
    if (!activity.photoId || activity.photoId === 'none') {
      setLoading(false);
      return;
    }
    setLoading(true);
    fetchActivityPhotoById(activity.photoId)
      .then((res) => {
        if (active) {
          setPhoto(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to load photo'
          );
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [
    activity.photoId,
    offlineImageData,
    isFirebaseStored,
    isLegacyDriveStored,
    isPendingUpload,
  ]);

  const localOrLegacyDocSrc = safeJpegDataUrl(offlineImageData || photo?.imageData);
  const legacyDriveImgSrc =
    !localOrLegacyDocSrc && !firebasePhotoUrl && legacyDriveCandidates.length > 0
      ? legacyDriveCandidates[legacyCandidateIdx] || null
      : null;
  const imageSrc = localOrLegacyDocSrc || firebasePhotoUrl || legacyDriveImgSrc;

  const safeLegacyViewLink =
    !firebasePhotoUrl &&
    activity.driveWebViewLink &&
    activity.driveWebViewLink.startsWith('https://drive.google.com/')
      ? activity.driveWebViewLink
      : !firebasePhotoUrl &&
          activity.driveFileId &&
          /^[a-zA-Z0-9_-]+$/.test(activity.driveFileId)
        ? `https://drive.google.com/file/d/${activity.driveFileId}/view`
        : '';

  const handleReview = async (nextStatus: VerificationStatus) => {
    if (!isAdmin) return;
    setSaving(true);
    try {
      await adminUpdateActivityVerification(activity.id, nextStatus, adminNotes);
      if (onUpdated) onUpdated();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Field Photo and GPS Inspector"
    >
      <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 truncate">
              Brgy. {activity.barangay} — Field Photo & GPS
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {activity.workerName} · {activity.employeeId} · {activity.activityDate}{' '}
              {activity.timeLogged}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            aria-label="Close inspector"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          <div className="bg-slate-900 rounded-xl overflow-hidden border border-slate-200 min-h-[240px] flex items-center justify-center">
            {loading ? (
              <div className="flex flex-col items-center gap-2 text-slate-300 py-12">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span className="text-xs">Loading GPS-stamped photo...</span>
              </div>
            ) : imageSrc ? (
              <img
                src={imageSrc}
                alt={`Field work at Barangay ${activity.barangay}`}
                referrerPolicy="no-referrer"
                onError={() => {
                  if (
                    !localOrLegacyDocSrc &&
                    !firebasePhotoUrl &&
                    legacyCandidateIdx + 1 < legacyDriveCandidates.length
                  ) {
                    setLegacyCandidateIdx((i) => i + 1);
                  } else {
                    setErrorMsg('Unable to display this photo right now.');
                  }
                }}
                className="w-full max-h-[400px] object-contain"
              />
            ) : (
              <div className="text-center py-12 px-4 text-slate-300 text-sm space-y-2">
                <p>
                  {isPendingUpload
                    ? 'Record saved in Field Activities. Compressed photo is queued on the worker device and pending sync to Firebase.'
                    : errorMsg || 'No photo attached to this record.'}
                </p>
                {safeLegacyViewLink && (
                  <a
                    href={safeLegacyViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-semibold hover:bg-slate-100"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Archived Photo
                  </a>
                )}
              </div>
            )}
          </div>

          {!offlineImageData && localOrLegacyDocSrc && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0 flex items-start gap-2.5">
                <ImageIcon className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-emerald-950">
                    Stored in Firebase (Free Firestore Tier)
                  </div>
                  <div className="text-[11px] font-mono text-emerald-800 truncate">
                    activity_photos/{activity.photoId}
                  </div>
                </div>
              </div>
              <a
                href={localOrLegacyDocSrc}
                download={`Brgy_${activity.barangay.replace(/\s+/g, '_')}_${activity.activityDate}_${activity.timeLogged.replace(':', '')}.jpg`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-xs font-semibold text-emerald-900 hover:bg-emerald-100/70 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download Photo
              </a>
            </div>
          )}

          {!offlineImageData && isFirebaseStored && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0 flex items-start gap-2.5">
                <ImageIcon className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-emerald-950">
                    Stored in Firebase Cloud Storage
                  </div>
                  <div className="text-[11px] font-mono text-emerald-800 truncate">
                    {activity.firebaseStoragePath || `field_photos/${activity.workerId}/${activity.id}.jpg`}
                  </div>
                </div>
              </div>
              {firebasePhotoUrl && (
                <a
                  href={firebasePhotoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-xs font-semibold text-emerald-900 hover:bg-emerald-100/70 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Full Photo
                </a>
              )}
            </div>
          )}

          {!offlineImageData && !isFirebaseStored && isLegacyDriveStored && safeLegacyViewLink && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0 flex items-start gap-2.5">
                <ImageIcon className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-800">
                    Archived Pre-Migration Photo
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 truncate">
                    {activity.driveFilePath || safeLegacyViewLink}
                  </div>
                </div>
              </div>
              <a
                href={safeLegacyViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Archived Photo
              </a>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="text-xs font-medium text-slate-500">
                GPS Coordinates
              </div>
              <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {activity.latitude.toFixed(6)}, {activity.longitude.toFixed(6)}
              </div>
              <div className="text-xs text-slate-600 tabular-nums">
                {activity.gpsSource === 'gps'
                  ? `Device GPS Fix (±${activity.gpsAccuracy}m${
                      activity.gpsAccuracy > 0 && activity.gpsAccuracy <= 5
                        ? ' · High Precision ≤ ±5m'
                        : ' · Low Precision > ±5m'
                    })`
                  : 'Barangay Reference Coordinate'}
              </div>
              <a
                href={`https://maps.google.com/?q=${activity.latitude},${activity.longitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:text-teal-800 pt-1"
              >
                <MapPin className="w-3.5 h-3.5" />
                Open Coordinates in Maps
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="text-xs font-medium text-slate-500">
                Activity Details
              </div>
              <div className="font-semibold text-slate-900">
                {activity.activityType}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {activity.description}
              </p>
              <div className="text-xs text-slate-500 pt-1">
                Status:{' '}
                <span className="font-semibold text-slate-800 capitalize">
                  {activity.verificationStatus}
                </span>
              </div>
            </div>
          </div>

          {activity.verificationStatus === 'flagged' && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3">
              <Flag className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1">
                <div className="text-xs font-bold text-red-900">
                  Flagged for Verification Review
                </div>
                <p className="text-xs text-red-800 leading-relaxed">
                  {activity.adminNotes?.trim() ||
                    'Flagged by administrator. Please review the activity details and contact your supervisor if corrections are needed.'}
                </p>
              </div>
            </div>
          )}

          {!isAdmin &&
            activity.verificationStatus === 'verified' &&
            activity.adminNotes?.trim() && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-bold text-emerald-900">
                    Administrator Note
                  </div>
                  <p className="text-xs text-emerald-800 leading-relaxed">
                    {activity.adminNotes.trim()}
                  </p>
                </div>
              </div>
            )}

          {isAdmin && !offlineImageData && (
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <label className="block text-xs font-medium text-slate-700">
                Admin Verification Notes
              </label>
              <textarea
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder="Add optional verification or discrepancy notes..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleReview('verified')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-medium hover:bg-teal-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Mark Verified
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleReview('flagged')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium hover:bg-red-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Flag className="w-4 h-4" />
                  Flag Entry
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
