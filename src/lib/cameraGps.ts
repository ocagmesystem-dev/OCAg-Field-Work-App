import { GpsSource } from '../types/fieldWork';

export interface GpsPosition {
  latitude: number;
  longitude: number;
  accuracy: number;
  source: GpsSource;
}

export const TARGET_GPS_ACCURACY_METERS = 5;
export const GPS_ACQUIRE_TIMEOUT_MS = 12000;

export function isGpsAccuracyWithinTarget(
  position: GpsPosition | null | undefined,
  maxMeters: number = TARGET_GPS_ACCURACY_METERS
): boolean {
  return Boolean(
    position &&
      position.source === 'gps' &&
      Number.isFinite(position.accuracy) &&
      position.accuracy > 0 &&
      position.accuracy <= maxMeters
  );
}

export interface GpsAcquireOptions {
  targetAccuracyMeters?: number;
  maxWaitMs?: number;
  onProgress?: (bestSoFar: GpsPosition) => void;
  signal?: AbortSignal;
}

export function getCurrentGpsPosition(
  options: GpsAcquireOptions = {}
): Promise<GpsPosition> {
  const targetAccuracy =
    options.targetAccuracyMeters ?? TARGET_GPS_ACCURACY_METERS;
  const maxWaitMs = options.maxWaitMs ?? GPS_ACQUIRE_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported by this browser.'));
      return;
    }

    if (options.signal?.aborted) {
      reject(new Error('GPS acquisition cancelled.'));
      return;
    }

    let settled = false;
    let watchId: number | null = null;
    let bestPosition: GpsPosition | null = null;

    const cleanup = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      clearTimeout(timerId);
      options.signal?.removeEventListener('abort', handleAbort);
    };

    const finishSuccess = (pos: GpsPosition) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(pos);
    };

    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const handleAbort = () => {
      finishError(new Error('GPS acquisition cancelled.'));
    };

    options.signal?.addEventListener('abort', handleAbort, { once: true });

    const timerId = window.setTimeout(() => {
      if (bestPosition) {
        finishSuccess(bestPosition);
      } else {
        finishError(
          new Error(
            `GPS signal timed out waiting for ±${targetAccuracy}m accuracy. Move to an open area and tap Refresh GPS.`
          )
        );
      }
    }, maxWaitMs);

    const onFix = (position: GeolocationPosition) => {
      const rawAcc = position.coords.accuracy;
      const accuracy =
        typeof rawAcc === 'number' && Number.isFinite(rawAcc) && rawAcc > 0
          ? Math.max(1, Math.round(rawAcc))
          : 999;

      const candidate: GpsPosition = {
        latitude: Number(position.coords.latitude.toFixed(6)),
        longitude: Number(position.coords.longitude.toFixed(6)),
        accuracy,
        source: 'gps',
      };

      if (!bestPosition || candidate.accuracy <= bestPosition.accuracy) {
        bestPosition = candidate;
      }

      options.onProgress?.(bestPosition);

      if (candidate.accuracy <= targetAccuracy) {
        finishSuccess(candidate);
      }
    };

    const onWatchError = (err: GeolocationPositionError) => {
      if (bestPosition) {
        finishSuccess(bestPosition);
        return;
      }
      if (err.code === err.PERMISSION_DENIED) {
        finishError(
          new Error(
            'Location permission denied. Enable device GPS / Location access and tap Refresh GPS.'
          )
        );
      } else if (err.code === err.TIMEOUT) {
        finishError(
          new Error(
            `GPS signal timed out waiting for ±${targetAccuracy}m accuracy. Move to an open area and tap Refresh GPS.`
          )
        );
      } else {
        finishError(new Error('Unable to acquire GPS fix right now.'));
      }
    };

    if (typeof navigator.geolocation.watchPosition === 'function') {
      watchId = navigator.geolocation.watchPosition(onFix, onWatchError, {
        enableHighAccuracy: true,
        timeout: maxWaitMs,
        maximumAge: 0,
      });
    } else {
      navigator.geolocation.getCurrentPosition(onFix, onWatchError, {
        enableHighAccuracy: true,
        timeout: maxWaitMs,
        maximumAge: 0,
      });
    }
  });
}

export interface StampOptions {
  barangay: string;
  workerName: string;
  activityType: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  gpsSource: GpsSource;
  capturedAt: Date;
}

export function formatLocalActivityDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatLocalTimeLogged(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function formatPhotoTimestamp(date: Date): string {
  const datePart = formatLocalActivityDate(date);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `${datePart} ${hours}:${minutes}:${seconds}`;
}

function drawGpsWatermarkAndExport(
  source: HTMLVideoElement | HTMLImageElement,
  srcWidth: number,
  srcHeight: number,
  options: StampOptions
): string {
  const maxWidth = 840;
  const scale = srcWidth > maxWidth ? maxWidth / srcWidth : 1;
  const width = Math.max(320, Math.round(srcWidth * scale));
  const height = Math.max(240, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image canvas.');
  }

  ctx.drawImage(source, 0, 0, width, height);

  // Dark semi-transparent GPS & timestamp strip at bottom
  const barHeight = Math.max(76, Math.round(height * 0.19));
  const barY = height - barHeight;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
  ctx.fillRect(0, barY, width, barHeight);

  // Teal accent rule at top of telemetry strip
  ctx.fillStyle = '#0d9488';
  ctx.fillRect(0, barY, width, 3);

  const padX = Math.max(12, Math.round(width * 0.025));
  const titleSize = Math.max(12, Math.round(width * 0.022));
  const monoSize = Math.max(11, Math.round(width * 0.019));

  const stampedDateTime = formatPhotoTimestamp(options.capturedAt);

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#5eead4';
  ctx.font = `600 ${titleSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(
    `Brgy. ${options.barangay}, Maasin City, Southern Leyte`,
    padX,
    barY + 10
  );

  ctx.fillStyle = '#f8fafc';
  ctx.font = `500 ${monoSize}px "JetBrains Mono", monospace`;
  const gpsLabel =
    options.gpsSource === 'gps'
      ? `GPS: ${options.latitude.toFixed(6)}, ${options.longitude.toFixed(6)} (±${options.accuracy}m)`
      : `APPROX PIN: ${options.latitude.toFixed(6)}, ${options.longitude.toFixed(6)}`;
  ctx.fillText(gpsLabel, padX, barY + 10 + titleSize + 6);

  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(
    `${stampedDateTime} · ${options.workerName} · ${options.activityType}`,
    padX,
    barY + 10 + titleSize + monoSize + 12
  );

  // Compress cleanly under 260KB for free Firestore activity_photos & IndexedDB storage
  let quality = 0.72;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 260000 && quality > 0.35) {
    quality -= 0.08;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  let targetCanvas: HTMLCanvasElement = canvas;
  let shrinkAttempts = 0;
  while (dataUrl.length > 280000 && shrinkAttempts < 3) {
    shrinkAttempts++;
    const nextW = Math.max(320, Math.round(targetCanvas.width * 0.78));
    const nextH = Math.max(240, Math.round(targetCanvas.height * 0.78));
    const nextCanvas = document.createElement('canvas');
    nextCanvas.width = nextW;
    nextCanvas.height = nextH;
    const nextCtx = nextCanvas.getContext('2d');
    if (!nextCtx) break;
    nextCtx.drawImage(targetCanvas, 0, 0, nextW, nextH);
    targetCanvas = nextCanvas;
    dataUrl = targetCanvas.toDataURL('image/jpeg', 0.48);
  }
  return dataUrl;
}

export function captureRawVideoFrame(video: HTMLVideoElement): string {
  const srcWidth = video.videoWidth || 640;
  const srcHeight = video.videoHeight || 480;
  const maxWidth = 840;
  const scale = srcWidth > maxWidth ? maxWidth / srcWidth : 1;
  const width = Math.max(320, Math.round(srcWidth * scale));
  const height = Math.max(240, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image canvas.');
  }
  ctx.drawImage(video, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.9);
}

export const MAX_PHOTO_FILE_SIZE_MB = 5;
export const MAX_PHOTO_FILE_SIZE_BYTES = MAX_PHOTO_FILE_SIZE_MB * 1024 * 1024;

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i;

export function validatePhotoFile(file: File): void {
  const isImageMime = file.type.startsWith('image/');
  const hasImageExt = IMAGE_EXT_REGEX.test(file.name);
  if (file.type ? !isImageMime : !hasImageExt) {
    throw new Error('Please select a valid image file (JPG, PNG, or WEBP).');
  }
  if (file.size <= 0) {
    throw new Error('Selected photo file is empty.');
  }
  if (file.size > MAX_PHOTO_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    throw new Error(
      `Photo size (${sizeMb} MB) exceeds the ${MAX_PHOTO_FILE_SIZE_MB} MB limit. Please upload a smaller photo.`
    );
  }
}

export function safeJpegDataUrl(value?: string | null): string {
  if (typeof value !== 'string') return '';
  return value.startsWith('data:image/jpeg;base64,') ? value : '';
}

export function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      validatePhotoFile(file);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Invalid photo file.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read captured image file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export function stampDataUrlWithGps(
  rawDataUrl: string,
  options: StampOptions
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('Invalid image file.'));
    img.onload = () => {
      try {
        const stamped = drawGpsWatermarkAndExport(
          img,
          img.naturalWidth || 800,
          img.naturalHeight || 600,
          options
        );
        resolve(stamped);
      } catch (err) {
        reject(err);
      }
    };
    img.src = rawDataUrl;
  });
}

export function stampVideoFrameWithGps(
  video: HTMLVideoElement,
  options: StampOptions
): string {
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
  return drawGpsWatermarkAndExport(video, vw, vh, options);
}

export function stampImageFileWithGps(
  file: File,
  options: StampOptions
): Promise<string> {
  return readImageFileAsDataUrl(file).then((dataUrl) =>
    stampDataUrlWithGps(dataUrl, options)
  );
}

export function compressProfilePhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      validatePhotoFile(file);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Invalid photo file.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not initialize image processor.'));
          return;
        }
        const srcW = img.naturalWidth || size;
        const srcH = img.naturalHeight || size;
        const minSide = Math.min(srcW, srcH);
        const sx = Math.floor((srcW - minSide) / 2);
        const sy = Math.floor((srcH - minSide) / 2);

        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

        let quality = 0.8;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > 95000 && quality > 0.35) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
