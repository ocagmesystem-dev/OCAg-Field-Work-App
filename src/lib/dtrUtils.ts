import { DtrDayRow, FieldActivity, FieldWorkPlan } from '../types/fieldWork';

export function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

export function formatYearMonth(year: number, monthIndex0: number): string {
  const m = String(monthIndex0 + 1).padStart(2, '0');
  return `${year}-${m}`;
}

export function formatMonthTitle(year: number, monthIndex0: number): string {
  return new Date(year, monthIndex0, 1).toLocaleDateString('en-PH', {
    month: 'long',
    year: 'numeric',
  });
}

export function formatTime12h(hhmm: string): string {
  const parts = hhmm.split(':');
  if (parts.length !== 2) return hhmm;
  const h = Number(parts[0]);
  const m = parts[1];
  if (Number.isNaN(h)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${m} ${suffix}`;
}

export function formatPlanTimeRange(
  planTime: string,
  planTimeOut?: string
): string {
  const startLabel = formatTime12h(planTime);
  if (planTimeOut && /^\d{2}:\d{2}$/.test(planTimeOut)) {
    return `${startLabel} - ${formatTime12h(planTimeOut)}`;
  }
  return startLabel;
}

export function formatGpsCoordinateStamp(
  latitude: number,
  longitude: number
): string {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return '';
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

export function buildWorkerDtrRows(
  activities: FieldActivity[],
  workerId: string,
  year: number,
  monthIndex0: number,
  plans: FieldWorkPlan[] = []
): DtrDayRow[] {
  const daysCount = getDaysInMonth(year, monthIndex0);
  const ym = formatYearMonth(year, monthIndex0);
  const workerLogs = activities.filter(
    (a) =>
      a.workerId === workerId &&
      a.activityDate.startsWith(ym) &&
      a.verificationStatus !== 'flagged'
  );
  const workerPlans = plans.filter(
    (p) => p.workerId === workerId && p.planDate.startsWith(ym)
  );

  const rows: DtrDayRow[] = [];

  for (let day = 1; day <= daysCount; day++) {
    const dateObj = new Date(year, monthIndex0, day);
    const dayOfWeek = dateObj.getDay();
    // Exclude Sundays (0) and Saturdays (6) per Itinerary of Daily Activities format
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      continue;
    }

    const dayStr = String(day).padStart(2, '0');
    const dateStr = `${ym}-${dayStr}`;
    const weekday = dateObj.toLocaleDateString('en-PH', { weekday: 'short' });

    const dayLogs = workerLogs
      .filter((a) => a.activityDate === dateStr)
      .sort((a, b) => a.timeLogged.localeCompare(b.timeLogged));

    if (dayLogs.length === 0) {
      rows.push({
        day,
        dateStr,
        weekday,
        barangays: [],
        activityCount: 0,
        activityDescriptions: '',
        departureTime: '',
        arrivalTime: '',
        gpsStamps: [],
        verifiedCount: 0,
        unverifiedActivityIds: [],
        verificationState: 'empty',
        remarks: '',
        entries: [],
      });
      continue;
    }

    const dayPlans = workerPlans
      .filter((p) => p.planDate === dateStr)
      .sort((a, b) => a.planTime.localeCompare(b.planTime));

    const barangays = Array.from(new Set(dayLogs.map((l) => l.barangay)));
    const activityDescriptions = dayLogs
      .map((l) => `${l.activityType}: ${l.description}`)
      .join(' | ');

    const departureTime = dayLogs[0].timeLogged || dayPlans[0]?.planTime || '';
    const latestPlanOut = dayPlans
      .map((p) => p.planTimeOut || '')
      .filter((t) => /^\d{2}:\d{2}$/.test(t))
      .sort()
      .pop();
    const arrivalTime =
      dayLogs.length > 1
        ? dayLogs[dayLogs.length - 1].timeLogged
        : latestPlanOut || '';

    const gpsStamps = Array.from(
      new Set(
        dayLogs
          .map((l) => formatGpsCoordinateStamp(l.latitude, l.longitude))
          .filter(Boolean)
      )
    );

    const verifiedCount = dayLogs.filter(
      (l) => l.verificationStatus === 'verified'
    ).length;
    const unverifiedActivityIds = dayLogs
      .filter((l) => l.verificationStatus !== 'verified')
      .map((l) => l.id);

    const verificationState: DtrDayRow['verificationState'] =
      verifiedCount === dayLogs.length
        ? 'verified'
        : verifiedCount > 0
          ? 'partial'
          : 'pending';

    const adminNotesList = Array.from(
      new Set(
        dayLogs
          .map((l) => (l.adminNotes || '').trim())
          .filter(Boolean)
      )
    );

    let remarks = '';
    if (verificationState === 'verified') {
      remarks =
        adminNotesList.length > 0
          ? `Verified — ${adminNotesList.join('; ')}`
          : 'Verified';
    } else if (verificationState === 'partial') {
      remarks =
        adminNotesList.length > 0
          ? `${verifiedCount}/${dayLogs.length} Verified — ${adminNotesList.join('; ')}`
          : `${verifiedCount}/${dayLogs.length} Verified`;
    } else {
      remarks =
        adminNotesList.length > 0
          ? `For Verification — ${adminNotesList.join('; ')}`
          : 'For Verification';
    }

    rows.push({
      day,
      dateStr,
      weekday,
      barangays,
      activityCount: dayLogs.length,
      activityDescriptions,
      departureTime,
      arrivalTime,
      gpsStamps,
      verifiedCount,
      unverifiedActivityIds,
      verificationState,
      remarks,
      entries: dayLogs.map((l) => ({
        id: l.id,
        barangay: l.barangay,
        activityType: l.activityType,
        description: l.description,
        timeLogged: l.timeLogged,
        latitude: l.latitude,
        longitude: l.longitude,
        gpsAccuracy: l.gpsAccuracy,
        verificationStatus: l.verificationStatus,
        adminNotes: l.adminNotes || '',
      })),
    });
  }

  return rows;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][]
) {
  const escapeCell = (val: string | number | boolean | null | undefined) => {
    if (val === null || val === undefined) return '';
    let str = String(val);
    if (
      typeof val === 'string' &&
      (/^[\t\r=+@]/.test(str) || /^-[^0-9\s]/.test(str))
    ) {
      str = `'${str}`;
    }
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
