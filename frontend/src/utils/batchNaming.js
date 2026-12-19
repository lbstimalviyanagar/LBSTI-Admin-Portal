/**
 * Shared Batch Naming & Status Helpers (Phase 5)
 * Ensures consistent batch naming (Course · Level · Timing) and uniform
 * status chips across BatchesPage, attendance, and unit tests.
 */

export const BATCH_LEVELS = [
  'Foundation',
  'Intermediate',
  'Advanced',
  'Crash Course',
  'Certification'
];

export const BATCH_STATUSES = [
  'Ongoing',
  'Upcoming',
  'Completed',
  'Draft',
  'Inactive'
];

/**
 * Composes a standardized batch name from structured form fields.
 * Example: composeBatchName({ courseName: 'ADCA', batchLevel: 'Foundation', batchTime: '09:00 AM - 10:00 AM' })
 *          -> 'ADCA · Foundation · 09:00 AM - 10:00 AM'
 */
export function composeBatchName({ courseName = '', batchLevel = '', batchTime = '' } = {}) {
  const parts = [
    String(courseName || '').trim(),
    String(batchLevel || '').trim(),
    String(batchTime || '').trim()
  ].filter(Boolean);
  return parts.join(' · ');
}

/**
 * Detects placeholder / draft-candidate batch names (e.g. "We can start new batch").
 */
export function isPlaceholderBatchName(name = '') {
  const normalized = String(name || '').trim().toLowerCase();
  if (!normalized) return false;
  const markers = [
    'we can start new batch',
    'start new batch',
    'new batch tbd',
    'placeholder',
    'test batch',
    'demo batch',
    'dummy batch',
    'to be decided'
  ];
  return markers.some((m) => normalized.includes(m)) || normalized === 'tbd' || normalized === 'test';
}

/**
 * Consistent color palette for all batch statuses.
 */
export function getBatchStatusMeta(status = 'Upcoming') {
  const key = String(status || '').trim().toLowerCase();
  if (key === 'ongoing') {
    return { label: 'Ongoing', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0', dot: '#16a34a' };
  }
  if (key === 'completed') {
    return { label: 'Completed', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1', dot: '#64748b' };
  }
  if (key === 'draft') {
    return { label: 'Draft', bg: '#f3e8ff', color: '#6b21a8', border: '#d8b4fe', dot: '#9333ea' };
  }
  if (key === 'inactive' || key === 'cancelled' || key === 'archived') {
    return { label: key === 'cancelled' ? 'Cancelled' : 'Inactive', bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1', dot: '#94a3b8' };
  }
  return { label: status || 'Upcoming', bg: '#fef9c3', color: '#854d0e', border: '#fef08a', dot: '#ca8a04' };
}

/**
 * Groups unmarked ongoing batches by teacher (sorted highest unmarked count first).
 */
export function groupUnmarkedBatchesByTeacher(batches = []) {
  const map = new Map();
  (Array.isArray(batches) ? batches : []).forEach((b) => {
    const teacherName = String(b?.instructor_name || b?.teacherName || 'Unassigned').trim() || 'Unassigned';
    const teacherId = b?.instructor_id ?? b?.teacherId ?? null;
    const key = teacherId != null && teacherId !== '' ? `id:${teacherId}` : `name:${teacherName.toLowerCase()}`;
    if (!map.has(key)) {
      map.set(key, { teacherId, teacherName, unmarkedCount: 0, batches: [] });
    }
    const bucket = map.get(key);
    bucket.batches.push(b);
    bucket.unmarkedCount += 1;
  });
  return Array.from(map.values()).sort((a, b) => {
    if (b.unmarkedCount !== a.unmarkedCount) return b.unmarkedCount - a.unmarkedCount;
    return a.teacherName.localeCompare(b.teacherName, undefined, { sensitivity: 'base' });
  });
}

/**
 * Formats an IST DATETIME string or ISO timestamp to 12-hour AM/PM time.
 * Example: "2026-12-19 14:35:00" -> "19 Dec 2026, 2:35 PM"
 */
export function formatMarkedTimestamp(raw) {
  if (!raw) return 'Not saved yet';
  const str = String(raw).trim();
  const parsed = new Date(str.includes('T') ? str : str.replace(' ', 'T') + '+05:30');
  if (Number.isNaN(parsed.getTime()) || parsed.getFullYear() <= 1900) return 'Not saved yet';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }).format(parsed);
  } catch {
    return str;
  }
}

/**
 * Validates optional student email address.
 */
export function validateOptionalEmail(email = '') {
  const trimmed = String(email || '').trim();
  if (!trimmed) return { valid: true, value: '' };
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
  return {
    valid: ok,
    value: trimmed,
    error: ok ? '' : 'Please enter a valid email address (or leave Email blank).'
  };
}
