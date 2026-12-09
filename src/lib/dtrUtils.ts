import { DtrDayRow, FieldActivity } from '../types/fieldWork';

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

export function buildWorkerDtrRows(
  activities: FieldActivity[],
  workerId: string,
  year: number,
  monthIndex0: number
): DtrDayRow[] {
  const daysCount = getDaysInMonth(year, monthIndex0);
  const ym = formatYearMonth(year, monthIndex0);
  const workerLogs = activities.filter(
    (a) =>
      a.workerId === workerId &&
      a.activityDate.startsWith(ym) &&
      a.verificationStatus !== 'flagged'
  );

  const rows: DtrDayRow[] = [];

  for (let day = 1; day <= daysCount; day++) {
    const dayStr = String(day).padStart(2, '0');
    const dateStr = `${ym}-${dayStr}`;
    const dateObj = new Date(year, monthIndex0, day);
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
        remarks: '',
        entries: [],
      });
      continue;
    }

    const barangays = Array.from(new Set(dayLogs.map((l) => l.barangay)));
    const activityDescriptions = dayLogs
      .map((l) => `${l.activityType}: ${l.description}`)
      .join(' | ');

    const remarkParts = dayLogs
      .map((l) => {
        if (l.adminNotes && l.adminNotes.trim()) {
          return l.adminNotes.trim();
        }
        if (l.verificationStatus === 'verified') return 'Verified';
        if (l.verificationStatus === 'flagged') return 'Flagged';
        return '';
      })
      .filter(Boolean);

    const remarks = Array.from(new Set(remarkParts)).join('; ');

    rows.push({
      day,
      dateStr,
      weekday,
      barangays,
      activityCount: dayLogs.length,
      activityDescriptions,
      remarks,
      entries: dayLogs.map((l) => ({
        barangay: l.barangay,
        activityType: l.activityType,
        description: l.description,
        timeLogged: l.timeLogged,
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
