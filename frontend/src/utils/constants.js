/**
 * LBSTIMN Admin Portal — Unified Constants & Display Formatters (Phase 6)
 *
 * Single source of truth for:
 * - Status labels & colored chip styles across Leads, Students, Batches, Tasks, Content Planner, and Blog
 * - Standardized date formatting: DD MMM YYYY (e.g. 19 Dec 2026)
 * - Standardized time formatting: 12-hour AM/PM (e.g. 2:35 PM)
 * - Standardized pagination labels: "Showing 1–20 of 153 leads"
 */

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const LEAD_STATUSES = [
  'New Enquiry',
  'Pending Approval',
  'In Discussion',
  'Campus Visit Booked',
  'Verification',
  'Deferred / Follow-up',
  'Admission Confirmed',
  'Lost / Closed'
];

export const STUDENT_STATUSES = ['Active', 'Completed', 'Dropped', 'Inactive'];
export const BATCH_STATUSES = ['Ongoing', 'Upcoming', 'Completed', 'Draft', 'Inactive'];
export const TASK_STATUSES = ['Pending', 'In Progress', 'Submitted', 'Completed', 'Cancelled'];
export const TASK_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
export const CONTENT_STATUSES = ['Idea', 'Draft', 'Scheduled', 'Published', 'Archived'];
export const BLOG_STATUSES = ['Draft', 'Published'];

export const CONTENT_PLATFORMS = [
  { id: 'Instagram', name: 'Instagram', color: '#be185d', bg: '#fdf2f8', border: '#fbcfe8' },
  { id: 'Facebook', name: 'Facebook', color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
  { id: 'YouTube', name: 'YouTube', color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' },
  { id: 'LinkedIn', name: 'LinkedIn', color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' },
  { id: 'X', name: 'X / Twitter', color: '#0f172a', bg: '#f1f5f9', border: '#cbd5e1' },
  { id: 'Website', name: 'Website Blog', color: '#0f766e', bg: '#f0fdfa', border: '#99f6e4' }
];

export const STATUS_CHIP_META = {
  // Lead statuses
  'new enquiry': { label: 'New Enquiry', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  'pending approval': { label: 'Pending Approval', bg: '#fffbeb', color: '#b45309', border: '#fde68a' },
  'in discussion': { label: 'In Discussion', bg: '#eef2ff', color: '#4338ca', border: '#c7d2fe' },
  'campus visit booked': { label: 'Campus Visit Booked', bg: '#f5f3ff', color: '#6d28d9', border: '#ddd6fe' },
  'verification': { label: 'Verification', bg: '#f0fdfa', color: '#0f766e', border: '#99f6e4' },
  'deferred / follow-up': { label: 'Deferred / Follow-up', bg: '#fff7ed', color: '#c2410c', border: '#fed7aa' },
  'admission confirmed': { label: 'Admission Confirmed', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  'lost / closed': { label: 'Lost / Closed', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
  // Student / Batch / Enrollment statuses
  'active': { label: 'Active', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  'ongoing': { label: 'Ongoing', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  'upcoming': { label: 'Upcoming', bg: '#fef9c3', color: '#854d0e', border: '#fef08a' },
  'completed': { label: 'Completed', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
  'dropped': { label: 'Dropped', bg: '#fee2e2', color: '#b91c1c', border: '#fecaca' },
  'inactive': { label: 'Inactive', bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1' },
  // Task & Content Planner statuses
  'idea': { label: 'Idea', bg: '#f5f3ff', color: '#6d28d9', border: '#ddd6fe' },
  'draft': { label: 'Draft', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
  'scheduled': { label: 'Scheduled', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  'published': { label: 'Published', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  'archived': { label: 'Archived', bg: '#f8fafc', color: '#64748b', border: '#e2e8f0' },
  'pending': { label: 'Pending', bg: '#fffbeb', color: '#b45309', border: '#fde68a' },
  'in progress': { label: 'In Progress', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  'submitted': { label: 'Submitted', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  'cancelled': { label: 'Cancelled', bg: '#fee2e2', color: '#b91c1c', border: '#fecaca' }
};

export const PRIORITY_CHIP_META = {
  low: { label: 'Low', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
  medium: { label: 'Medium', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  high: { label: 'High', bg: '#fff7ed', color: '#c2410c', border: '#fed7aa' },
  urgent: { label: 'Urgent', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' }
};

export function getStatusChipMeta(status) {
  const key = String(status || '').trim().toLowerCase();
  return STATUS_CHIP_META[key] || {
    label: status ? String(status).trim() : 'Unknown',
    bg: '#f1f5f9',
    color: '#475569',
    border: '#cbd5e1'
  };
}

export function getPriorityChipMeta(priority) {
  const key = String(priority || 'Medium').trim().toLowerCase();
  return PRIORITY_CHIP_META[key] || PRIORITY_CHIP_META.medium;
}

function parseSafeDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime()) || value.getFullYear() <= 1900) return null;
    return value;
  }
  const raw = String(value).trim();
  if (!raw || raw.startsWith('0000-00-00') || raw.startsWith('1899-')) return null;
  const isoOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoOnly) {
    const y = Number(isoOnly[1]);
    if (y <= 1900) return null;
    const d = new Date(y, Number(isoOnly[2]) - 1, Number(isoOnly[3]), 12, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime()) || d.getFullYear() <= 1900) return null;
  return d;
}

/**
 * Unified date format: DD MMM YYYY (example: "19 Dec 2026")
 */
export function formatDisplayDate(value, fallback = 'Not set') {
  const d = parseSafeDate(value);
  if (!d) return fallback;
  const day = String(d.getDate()).padStart(2, '0');
  return `${day} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * Unified time format: 12-hour with AM/PM (example: "2:35 PM")
 */
export function formatDisplayTime12h(value, fallback = '') {
  if (!value) return fallback;
  const raw = String(value).trim();
  const timeMatch = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(am|pm))?$/i);
  if (timeMatch) {
    let h = Number(timeMatch[1]);
    const m = timeMatch[2];
    const meridian = (timeMatch[3] || '').toUpperCase();
    if (meridian === 'PM' && h < 12) h += 12;
    if (meridian === 'AM' && h === 12) h = 0;
    const ampm = h < 12 ? 'AM' : 'PM';
    const h12 = h % 12 || 12;
    return `${h12}:${m} ${ampm}`;
  }
  const d = parseSafeDate(value);
  if (!d) return fallback;
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h < 12 ? 'AM' : 'PM';
  return `${h % 12 || 12}:${m} ${ampm}`;
}

/**
 * Unified date + time format: "19 Dec 2026, 2:35 PM"
 */
export function formatDisplayDateTime(value, fallback = 'Not set') {
  const d = parseSafeDate(value);
  if (!d) return fallback;
  return `${formatDisplayDate(d)}, ${formatDisplayTime12h(d)}`;
}

/**
 * Standardized pagination text: "Showing 1–20 of 153 leads"
 */
export function formatPaginationLabel({ page = 1, pageSize = 20, total = 0, noun = 'records' } = {}) {
  const safeTotal = Math.max(0, Number(total) || 0);
  if (safeTotal === 0) return `Showing 0 of 0 ${noun}`;
  const safeSize = Math.max(1, Number(pageSize) || 20);
  const safePage = Math.max(1, Number(page) || 1);
  const start = Math.min(safeTotal, (safePage - 1) * safeSize + 1);
  const end = Math.min(safeTotal, start + safeSize - 1);
  return `Showing ${start}–${end} of ${safeTotal} ${noun}`;
}

/**
 * Normalizes legacy "Counsellor" / "Inquiry" wording in UI display labels.
 */
export function normalizeTerminology(text = '') {
  return String(text || '')
    .replace(/\bCounsellors\b/g, 'Counselors')
    .replace(/\bcounsellors\b/g, 'counselors')
    .replace(/\bCounsellor\b/g, 'Counselor')
    .replace(/\bcounsellor\b/g, 'counselor')
    .replace(/\bInquiries\b/g, 'Enquiries')
    .replace(/\binquiries\b/g, 'enquiries')
    .replace(/\bInquiry\b/g, 'Enquiry')
    .replace(/\binquiry\b/g, 'enquiry');
}
