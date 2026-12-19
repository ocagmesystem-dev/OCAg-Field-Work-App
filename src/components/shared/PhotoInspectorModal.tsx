import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Flag,
  FolderOpen,
  Link2,
  Loader2,
  MapPin,
  Search,
  X,
} from 'lucide-react';
import { safeJpegDataUrl } from '../../lib/cameraGps';
import {
  adminUpdateActivityVerification,
  fetchActivityPhotoById,
  linkExistingDrivePhotoToActivity,
} from '../../lib/firebase';
import {
  getDriveImageCandidateUrls,
  parseDriveFileId,
  relinkActivityPhotoFromDrive,
} from '../../lib/googleDrive';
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

export const PhotoInspectorModal: React.FC<PhotoInspectorModalProps> = ({
  activity,
  offlineImageData,
  isAdmin = false,
  onClose,
  onUpdated,
}) => {
  const [linkedPatch, setLinkedPatch] = useState<Partial<FieldActivity> | null>(
    null
  );
  const displayActivity = useMemo(
    () => (linkedPatch ? { ...activity, ...linkedPatch } : activity),
    [activity, linkedPatch]
  );

  const driveCandidates = useMemo(
    () =>
      offlineImageData
        ? []
        : getDriveImageCandidateUrls(
            displayActivity.driveFileId,
            displayActivity.driveImageUrl
          ),
    [offlineImageData, displayActivity.driveFileId, displayActivity.driveImageUrl]
  );
  const isDriveStored =
    Boolean(displayActivity.driveFileId || displayActivity.driveWebViewLink) ||
    displayActivity.photoStorage === 'google_drive';
  const isPendingDriveUpload =
    !offlineImageData &&
    !isDriveStored &&
    displayActivity.photoStorage === 'pending_drive';

  const [photo, setPhoto] = useState<ActivityPhoto | null>(null);
  const [loading, setLoading] = useState(
    !offlineImageData && !isDriveStored && !isPendingDriveUpload
  );
  const [driveCandidateIdx, setDriveCandidateIdx] = useState(0);
  const [useDrivePreviewFrame, setUseDrivePreviewFrame] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [relinkInput, setRelinkInput] = useState('');
  const [relinking, setRelinking] = useState(false);
  const [relinkError, setRelinkError] = useState('');
  const [relinkSuccess, setRelinkSuccess] = useState('');
  const [adminNotes, setAdminNotes] = useState(activity.adminNotes || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLinkedPatch(null);
    setRelinkInput('');
    setRelinkError('');
    setRelinkSuccess('');
  }, [activity.id]);

  useEffect(() => {
    setDriveCandidateIdx(0);
    setUseDrivePreviewFrame(false);
  }, [displayActivity.id, displayActivity.driveFileId]);

  useEffect(() => {
    let active = true;
    if (offlineImageData || isDriveStored || isPendingDriveUpload) {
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
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load photo');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [activity.photoId, offlineImageData, isDriveStored, isPendingDriveUpload]);

  const localOrLegacySrc = safeJpegDataUrl(offlineImageData || photo?.imageData);
  const activeDriveImgSrc =
    !offlineImageData && driveCandidates.length > 0
      ? driveCandidates[driveCandidateIdx] || null
      : null;
  const imageSrc = localOrLegacySrc || activeDriveImgSrc;
  const safeDriveFileId =
    displayActivity.driveFileId &&
    /^[a-zA-Z0-9_-]+$/.test(displayActivity.driveFileId)
      ? displayActivity.driveFileId
      : '';
  const safeDriveViewLink =
    displayActivity.driveWebViewLink &&
    displayActivity.driveWebViewLink.startsWith('https://drive.google.com/')
      ? displayActivity.driveWebViewLink
      : safeDriveFileId
        ? `https://drive.google.com/file/d/${safeDriveFileId}/view`
        : '';

  const handleAutoRelinkFromDrive = async () => {
    setRelinking(true);
    setRelinkError('');
    setRelinkSuccess('');
    try {
      const result = await relinkActivityPhotoFromDrive(activity.id);
      setLinkedPatch({
        hasPhoto: true,
        photoStorage: 'google_drive',
        ...(result.driveFolderId ? { driveFolderId: result.driveFolderId } : {}),
        driveFileId: result.driveFileId,
        driveFilePath: result.driveFilePath,
        driveWebViewLink: result.driveWebViewLink,
        driveImageUrl: result.driveImageUrl,
      });
      setRelinkSuccess('Google Drive photo found and linked to this activity.');
      if (onUpdated) onUpdated();
    } catch (err) {
      setRelinkError(
        err instanceof Error
          ? err.message
          : 'Could not find the photo automatically in Google Drive.'
      );
    } finally {
      setRelinking(false);
    }
  };

  const handleManualAttachDriveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setRelinkError('');
    setRelinkSuccess('');
    const parsedId = parseDriveFileId(relinkInput);
    if (!parsedId) {
      setRelinkError(
        'Paste a valid Google Drive file link (e.g. https://drive.google.com/file/d/.../view) or file ID.'
      );
      return;
    }
    setRelinking(true);
    try {
      const linked = await linkExistingDrivePhotoToActivity(activity, parsedId);
      setLinkedPatch(linked);
      setRelinkInput('');
      setRelinkSuccess('Google Drive photo link saved to this activity.');
      if (onUpdated) onUpdated();
    } catch (err) {
      setRelinkError(
        err instanceof Error ? err.message : 'Failed to attach Google Drive link.'
      );
    } finally {
      setRelinking(false);
    }
  };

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
            ) : useDrivePreviewFrame && safeDriveFileId ? (
              <iframe
                title={`Field work photo preview at Barangay ${activity.barangay}`}
                src={`https://drive.google.com/file/d/${safeDriveFileId}/preview`}
                className="w-full h-[360px] border-0 bg-slate-950"
                allow="autoplay"
              />
            ) : imageSrc ? (
              <img
                src={imageSrc}
                alt={`Field work at Barangay ${activity.barangay}`}
                referrerPolicy="no-referrer"
                onError={() => {
                  if (!localOrLegacySrc && driveCandidateIdx + 1 < driveCandidates.length) {
                    setDriveCandidateIdx((i) => i + 1);
                  } else if (!localOrLegacySrc && safeDriveFileId) {
                    setUseDrivePreviewFrame(true);
                  }
                }}
                className="w-full max-h-[400px] object-contain"
              />
            ) : (
              <div className="text-center py-12 px-4 text-slate-300 text-sm space-y-2">
                <p>
                  {isPendingDriveUpload
                    ? 'Record saved in Field Activities. Photo is queued on the worker device and pending upload to their Google Drive folder.'
                    : errorMsg || 'No photo attached to this record.'}
                </p>
                {safeDriveViewLink && (
                  <a
                    href={safeDriveViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-semibold hover:bg-slate-100"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Photo in Google Drive
                  </a>
                )}
              </div>
            )}
          </div>

          {!offlineImageData && isDriveStored && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0 flex items-start gap-2.5">
                <FolderOpen className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-emerald-950">
                    Stored in Main Account Google Drive (Link Saved in Firebase)
                  </div>
                  <div className="text-[11px] font-mono text-emerald-800 truncate">
                    {displayActivity.driveFilePath || safeDriveViewLink}
                  </div>
                </div>
              </div>
              {safeDriveViewLink && (
                <a
                  href={safeDriveViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-xs font-semibold text-emerald-900 hover:bg-emerald-100/70 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open in Google Drive
                </a>
              )}
            </div>
          )}

          {isPendingDriveUpload && (
            <div className="p-4 rounded-xl bg-[#FEF9E7] border border-[#E9CA79] space-y-3">
              <div className="space-y-1">
                <div className="text-xs font-bold text-[#784905]">
                  Photo Already in Google Drive? Link It Here
                </div>
                <p className="text-[11px] text-[#784905]/90 leading-relaxed">
                  Activity ID:{' '}
                  <span className="font-mono font-semibold">{activity.id}</span>
                  . Try auto-finding the file in Google Drive, or paste its Google
                  Drive share link below.
                </p>
              </div>
              <button
                type="button"
                disabled={relinking}
                onClick={() => void handleAutoRelinkFromDrive()}
                className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] disabled:opacity-50 transition-colors"
              >
                {relinking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                Auto-Find in Google Drive
              </button>
              <form
                onSubmit={(e) => void handleManualAttachDriveLink(e)}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={relinkInput}
                  onChange={(e) => setRelinkInput(e.target.value)}
                  placeholder="Paste Google Drive photo link (drive.google.com/file/d/...)"
                  className="min-h-[40px] flex-1 rounded-lg border border-[#E9CA79] bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                />
                <button
                  type="submit"
                  disabled={relinking || !relinkInput.trim()}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E9CA79] bg-white text-xs font-semibold text-[#784905] hover:bg-[#FEF3C7] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Attach Link
                </button>
              </form>
              {relinkError && (
                <p className="text-xs text-red-700 font-medium">{relinkError}</p>
              )}
            </div>
          )}

          {relinkSuccess && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900">
              {relinkSuccess}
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
