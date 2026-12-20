export type WorkerStatus = 'pending' | 'approved' | 'suspended';
export type VerificationStatus = 'submitted' | 'verified' | 'flagged';
export type GpsSource = 'gps' | 'approximate';
export type AdminRole = 'main' | 'office_admin';
export type PhotoStorageProvider = 'pending_drive' | 'google_drive';
export type DriveFolderSharingMode = 'anyone_writer' | 'approved_workers';

export interface DriveStorageConfig {
  id: 'drive_storage';
  ownerEmail: string;
  folderId: string;
  folderName: string;
  folderUrl: string;
  sharingMode: DriveFolderSharingMode;
  updatedByUid: string;
  updatedByEmail: string;
  updatedAt?: unknown;
}

export interface AdminUser {
  uid: string;
  email: string;
  name: string;
  role?: AdminRole;
  assignedOffice?: string;
  officeId?: string;
  createdAt?: unknown;
}

export interface OfficeRecord {
  id: string;
  name: string;
  description?: string;
  adminUid?: string;
  adminEmail: string;
  adminName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminAccessContext {
  isAdmin: boolean;
  role: AdminRole | null;
  assignedOffice: string | null;
  officeId: string | null;
}

export interface WorkerProfile {
  uid: string;
  email: string;
  fullName: string;
  employeeId: string;
  designation: string;
  department: string;
  contactNumber: string;
  assignedZone: string;
  status: WorkerStatus;
  profilePhotoData?: string;
  legacyUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FieldActivity {
  id: string;
  workerId: string;
  workerName: string;
  employeeId: string;
  department?: string;
  barangay: string;
  activityType: string;
  description: string;
  activityDate: string; // YYYY-MM-DD
  timeLogged: string; // HH:mm (24h)
  latitude: number;
  longitude: number;
  gpsAccuracy: number;
  gpsSource: GpsSource;
  photoId: string;
  hasPhoto: boolean;
  photoStorage?: PhotoStorageProvider;
  driveFolderId?: string;
  driveFileId?: string;
  driveFilePath?: string;
  driveWebViewLink?: string;
  driveImageUrl?: string;
  verificationStatus: VerificationStatus;
  adminNotes: string;
  transportationMode?: string;
  transportationRate?: number;
  mealAllowance?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityPhoto {
  id: string;
  activityId: string;
  workerId: string;
  barangay: string;
  latitude: number;
  longitude: number;
  capturedAtIso: string;
  imageData: string;
  createdAt?: unknown;
}

export interface QueuedFieldActivity {
  id: string;
  workerId: string;
  workerName: string;
  employeeId: string;
  department?: string;
  barangay: string;
  activityType: string;
  description: string;
  activityDate: string;
  timeLogged: string;
  latitude: number;
  longitude: number;
  gpsAccuracy: number;
  gpsSource: GpsSource;
  photoId: string;
  capturedAtIso: string;
  imageData: string;
  queuedAtIso: string;
  transportationMode?: string;
  transportationRate?: number;
  mealAllowance?: number;
  lastError?: string;
  lastErrorAtIso?: string;
}

export interface FieldWorkDayEntry {
  id: string;
  barangay: string;
  activityType: string;
  description: string;
  timeLogged: string;
  latitude: number;
  longitude: number;
  gpsAccuracy: number;
  verificationStatus: VerificationStatus;
  adminNotes: string;
}

export const TRANSPORTATION_MODES = [
  'MOTORCYCLE',
  'TRICYCLE / HABAL-HABAL',
  'PUBLIC UTILITY VEHICLE',
  'OFFICE VEHICLE',
  'HIRED VEHICLE',
  'BOAT / MOTORBANCA',
  'WALKING / ON FOOT',
] as const;

export interface DtrDayRow {
  day: number;
  dateStr: string;
  weekday: string;
  barangays: string[];
  activityCount: number;
  activityDescriptions: string;
  departureTime: string;
  arrivalTime: string;
  gpsStamps: string[];
  transportationMode: string;
  transportationRate: number;
  mealAllowance: number;
  totalClaim: number;
  hasPlan: boolean;
  verifiedCount: number;
  unverifiedActivityIds: string[];
  verificationState: 'empty' | 'verified' | 'partial' | 'pending';
  remarks: string;
  entries: FieldWorkDayEntry[];
}

export interface FieldWorkPlan {
  id: string;
  workerId: string;
  workerName: string;
  employeeId: string;
  department?: string;
  planDate: string; // YYYY-MM-DD
  planTime: string; // HH:mm (Time In)
  planTimeOut?: string; // HH:mm (Time Out)
  activity: string;
  location: string;
  transportationMode?: string;
  transportationRate?: number;
  mealAllowance?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PendingFieldWorkPlan extends FieldWorkPlan {
  queuedAtIso: string;
  lastError?: string;
}
