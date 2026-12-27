/**
 * LBSTIMN Admin Portal — Single Shared KPI Definitions Module (Phase 1)
 *
 * Every Dashboard widget, Sidebar badge, reminder card, and module screen MUST
 * import its metric computations from this module so numbers never diverge.
 *
 * Confirmed Business Definitions (19 Dec 2026):
 * --------------------------------------------------------------------------
 * - active lead:
 *     An enquiry whose normalized status is NOT "Admission Confirmed" and NOT
 *     "Lost / Closed". Includes "New Enquiry", "Pending Approval",
 *     "In Discussion", "Campus Visit Booked", "Verification", and
 *     "Deferred / Follow-up".
 *
 * - pending follow-up:
 *     An active lead that requires a counselor follow-up call (excludes
 *     "Verification" because verification leads await parent/admin confirmation)
 *     AND has a valid follow-up date (year >= 2020; rejects null / 1899 dates).
 *
 * - overdue follow-up:
 *     A pending follow-up whose calendar date (IST / local midnight) is strictly
 *     before today. No arbitrary 14-day cap — Sidebar, Dashboard, Enquiries,
 *     and DailyReminder all use this exact count.
 *
 * - due today:
 *     A pending follow-up whose calendar date equals today.
 *     Sidebar Enquiries badge = overdue follow-ups + due today.
 *
 * - active student:
 *     A student whose real status resolves to "Active" (excluding "Completed",
 *     "Dropped", and "Inactive"). If a student's own status field is blank or
 *     "Active" but all linked enrollments are Completed or Dropped (0 Active
 *     seats), the student's effective status resolves to Completed / Dropped.
 *
 * - active seat:
 *     An enrollment row whose normalized status is "Active" (a single active
 *     student enrolled in 2 active courses holds 2 active seats).
 *
 * - fee pending:
 *     Confirmed temporary definition (19 Dec 2026; centralized here so it can
 *     change in one place when historical data is loaded): an ACTIVE student
 *     (excluding Completed and Dropped) whose outstanding balance > 0 and who
 *     is not manually marked Fee Completed.
 *
 * - outstanding dues:
 *     Reconciled with Fee Pending. Non-active student balances and enquiry-only
 *     balances are returned separately so screens can explain any difference
 *     explicitly instead of mixing incompatible populations.
 *
 * - monthly income:
 *     Sum of fee payment transactions whose transaction date (paymentDate)
 *     falls inside the selected calendar month (YYYY-MM).
 *
 * - monthly expense:
 *     Actuals only — sum of expenses with paymentStatus === "Paid" whose
 *     expenseDate falls inside the selected calendar month AND is <= today.
 *     Pending or future-dated expenses are excluded from actuals and returned
 *     separately as "Upcoming / Pending".
 *
 * - attendance percentage:
 *     present / totalEnrolled * 100 (NOT present / totalMarked). Unmarked
 *     students are always surfaced as their own count. When totalMarked === 0,
 *     percentage is null and display label is "Not marked" (never 100% or 0%).
 *
 * - faculty utilization:
 *     Distinct active students per teacher (deduplicated across that teacher's
 *     Ongoing/Upcoming batches), matching BatchesPage logic. Total active batch
 *     seats and batch count are returned alongside for transparency.
 */

import {
  normalizeStatus,
  parseDate,
  sod,
  dayDiff,
  isoDay,
  rangeOf
} from './helpers';

export const NON_ACTIVE_LEAD_STATUSES = new Set([
  'Admission Confirmed',
  'Lost / Closed'
]);

export const NON_FOLLOWUP_LEAD_STATUSES = new Set([
  'Admission Confirmed',
  'Lost / Closed',
  'Verification'
]);

export function getTodayIsoIST() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const map = {};
    parts.forEach((p) => { map[p.type] = p.value; });
    if (map.year && map.month && map.day) {
      return `${map.year}-${map.month}-${map.day}`;
    }
  } catch {
    // Fallback to local calendar date
  }
  return isoDay(new Date());
}

/**
 * Valid follow-up date guard — rejects null, blank, invalid, and 1899 epoch-zero dates.
 */
export function isValidFollowUpDate(value) {
  const d = parseDate(value);
  if (!d) return false;
  return d.getFullYear() >= 2020;
}

export function isActiveLead(enquiry) {
  if (!enquiry || typeof enquiry !== 'object') return false;
  return !NON_ACTIVE_LEAD_STATUSES.has(normalizeStatus(enquiry.status));
}

export function isActionableFollowUpStatus(enquiry) {
  if (!enquiry || typeof enquiry !== 'object') return false;
  return !NON_FOLLOWUP_LEAD_STATUSES.has(normalizeStatus(enquiry.status));
}

export function isPendingFollowUp(enquiry) {
  return isActionableFollowUpStatus(enquiry) && isValidFollowUpDate(enquiry.followUpDate);
}

/**
 * Returns 'overdue' | 'due_today' | 'upcoming' | 'none'
 */
export function getFollowUpBucket(enquiry, refDate = new Date()) {
  if (!isPendingFollowUp(enquiry)) return 'none';
  const d = parseDate(enquiry.followUpDate);
  if (!d || d.getFullYear() < 2020) return 'none';
  const diff = dayDiff(sod(refDate), sod(d));
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'due_today';
  return 'upcoming';
}

export function isOverdueFollowUp(enquiry, refDate = new Date()) {
  return getFollowUpBucket(enquiry, refDate) === 'overdue';
}

export function isDueTodayFollowUp(enquiry, refDate = new Date()) {
  return getFollowUpBucket(enquiry, refDate) === 'due_today';
}

export function scopeEnquiriesForUser(enquiries = [], user = null) {
  const list = Array.isArray(enquiries) ? enquiries.filter(Boolean) : [];
  if (!user) return list;
  const role = String(user.role || '').toLowerCase().trim();
  if (role === 'admin') return list;
  const uName = String(user.name || user.fullName || user.username || '').trim().toLowerCase();
  if (!uName) return list;
  return list.filter((e) => {
    const assigned = String(e.assignedTo || '').trim().toLowerCase();
    return !assigned || assigned === uName || assigned.includes(uName);
  });
}

export function computeEnquiryKpis(enquiries = [], options = {}) {
  const { refDate = new Date(), user = null, scoped = false, statusList = [] } = options;
  const baseList = scoped ? scopeEnquiriesForUser(enquiries, user) : (Array.isArray(enquiries) ? enquiries.filter(Boolean) : []);
  const todayStart = sod(refDate);

  const statusCounts = {};
  if (Array.isArray(statusList)) {
    statusList.forEach((st) => { statusCounts[st] = 0; });
  }

  let activePipeline = 0;
  let confirmed = 0;
  let lost = 0;
  let verification = 0;
  let pendingApproval = 0;
  let inDiscussion = 0;
  let noFollowUpActive = 0;
  let unassignedActiveCount = 0;
  const overdueList = [];
  const dueTodayList = [];
  const upcomingList = [];
  const pendingFollowUpList = [];

  baseList.forEach((e) => {
    const ns = normalizeStatus(e.status);
    statusCounts[ns] = (statusCounts[ns] || 0) + 1;

    if (ns === 'Admission Confirmed') confirmed += 1;
    else if (ns === 'Lost / Closed') lost += 1;
    else {
      activePipeline += 1;
      if (!String(e.assignedTo || '').trim()) unassignedActiveCount += 1;
    }

    if (ns === 'Verification') verification += 1;
    if (ns === 'Pending Approval') pendingApproval += 1;
    if (ns === 'In Discussion' || ns === 'Campus Visit Booked') inDiscussion += 1;

    if (isActionableFollowUpStatus(e)) {
      if (!isValidFollowUpDate(e.followUpDate)) {
        noFollowUpActive += 1;
      } else {
        const d = parseDate(e.followUpDate);
        const diff = dayDiff(todayStart, sod(d));
        pendingFollowUpList.push(e);
        if (diff < 0) overdueList.push(e);
        else if (diff === 0) dueTodayList.push(e);
        else upcomingList.push(e);
      }
    }
  });

  const total = baseList.length;
  const statusSum = Object.values(statusCounts).reduce((sum, n) => sum + n, 0);
  const overdueFollowUps = overdueList.length;
  const dueTodayFollowUps = dueTodayList.length;
  const upcomingFollowUps = upcomingList.length;
  const pendingFollowUps = pendingFollowUpList.length;
  const conversionRate = total > 0 ? Math.round((confirmed / total) * 100) : 0;

  return {
    total,
    activePipeline,
    confirmed,
    lost,
    verification,
    pendingApproval,
    inDiscussion,
    noFollowUpActive,
    unassignedActiveCount,
    pendingFollowUps,
    overdueFollowUps,
    dueTodayFollowUps,
    upcomingFollowUps,
    pendingFollowUpList,
    overdueList,
    dueTodayList,
    upcomingList,
    badgeCount: overdueFollowUps + dueTodayFollowUps,
    conversionRate,
    statusCounts,
    statusSum
  };
}

// =========================================================================
// STUDENTS, ENROLLMENTS & FEE PENDING
// =========================================================================

export function normalizeEnrollmentStatusValue(status) {
  const s = String(status || 'Active').trim().toLowerCase();
  if (!s || s === 'active' || s === 'ongoing' || s === 'enrolled' || s === 'running') return 'Active';
  if (s === 'completed' || s === 'complete' || s === 'passed' || s === 'certified') return 'Completed';
  if (s === 'dropped' || s === 'drop' || s === 'discontinued' || s === 'cancelled' || s === 'canceled') return 'Dropped';
  if (s === 'inactive' || s === 'paused' || s === 'on hold' || s === 'hold') return 'Inactive';
  return String(status).trim();
}

export function buildEnrollmentsByStudentMap(enrollments = []) {
  const map = new Map();
  (Array.isArray(enrollments) ? enrollments : []).forEach((en) => {
    if (!en || typeof en !== 'object') return;
    const key = String(en.studentId || '').trim().toLowerCase();
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(en);
  });
  return map;
}

/**
 * Resolves a student's REAL status (Active / Completed / Dropped / Inactive)
 * instead of defaulting every non-"inactive" row to "Active".
 */
export function resolveStudentEffectiveStatus(student, enrollmentsByStudentMap = null) {
  if (!student || typeof student !== 'object') return 'Inactive';
  const rawStatus = String(student.status || '').trim().toLowerCase();
  if (rawStatus === 'completed' || rawStatus === 'complete') return 'Completed';
  if (rawStatus === 'dropped' || rawStatus === 'drop' || rawStatus === 'discontinued') return 'Dropped';
  if (rawStatus === 'inactive' || rawStatus === 'paused' || rawStatus === 'on hold') return 'Inactive';

  const sid = String(student.studentId || '').trim().toLowerCase();
  const linked = (enrollmentsByStudentMap && sid) ? (enrollmentsByStudentMap.get(sid) || []) : [];
  if (linked.length > 0) {
    const statuses = linked.map((en) => normalizeEnrollmentStatusValue(en.status));
    if (statuses.includes('Active')) return 'Active';
    if (statuses.includes('Completed')) return 'Completed';
    if (statuses.includes('Dropped')) return 'Dropped';
    if (statuses.includes('Inactive')) return 'Inactive';
  }

  return rawStatus ? normalizeEnrollmentStatusValue(student.status) : 'Active';
}

export function isActiveStudentRecord(student, enrollmentsByStudentMap = null) {
  return resolveStudentEffectiveStatus(student, enrollmentsByStudentMap) === 'Active';
}

export function computeStudentKpis(students = [], enrollments = []) {
  const safeStudents = Array.isArray(students) ? students.filter(Boolean) : [];
  const safeEnrollments = Array.isArray(enrollments) ? enrollments.filter(Boolean) : [];
  const byStu = buildEnrollmentsByStudentMap(safeEnrollments);

  let activeStudents = 0;
  let completedStudents = 0;
  let droppedStudents = 0;
  let inactiveStudents = 0;

  safeStudents.forEach((st) => {
    const eff = resolveStudentEffectiveStatus(st, byStu);
    if (eff === 'Active') activeStudents += 1;
    else if (eff === 'Completed') completedStudents += 1;
    else if (eff === 'Dropped') droppedStudents += 1;
    else inactiveStudents += 1;
  });

  let activeSeats = 0;
  let completedSeats = 0;
  let droppedSeats = 0;
  let inactiveSeats = 0;

  safeEnrollments.forEach((en) => {
    const st = normalizeEnrollmentStatusValue(en.status);
    if (st === 'Active') activeSeats += 1;
    else if (st === 'Completed') completedSeats += 1;
    else if (st === 'Dropped') droppedSeats += 1;
    else inactiveSeats += 1;
  });

  return {
    totalStudents: safeStudents.length,
    activeStudents,
    completedStudents,
    droppedStudents,
    inactiveStudents,
    totalEnrollments: safeEnrollments.length,
    activeSeats,
    completedSeats,
    droppedSeats,
    inactiveSeats,
    enrollmentsByStudentMap: byStu
  };
}

/**
 * Computes a student's outstanding fee balance from the student record and
 * linked active enrollments without altering any stored amount.
 */
export function getStudentOutstandingBalance(student, enrollmentsByStudentMap = null, feeStatusOverrides = null) {
  if (!student || typeof student !== 'object') return 0;
  const sidKey = String(student.studentId || student.id || '').trim().toLowerCase();
  const override = feeStatusOverrides ? feeStatusOverrides[`STU::${sidKey}`] : null;
  const feeCompleted = override ? !!override.feeCompleted : !!student.feeCompleted;
  if (feeCompleted) return 0;

  const stuBal = Number(student.balance);
  if (Number.isFinite(stuBal) && stuBal > 0) return stuBal;

  const linked = (enrollmentsByStudentMap && sidKey) ? (enrollmentsByStudentMap.get(sidKey) || []) : [];
  let activeEnrBal = 0;
  linked.forEach((en) => {
    if (normalizeEnrollmentStatusValue(en.status) !== 'Active') return;
    const enrKey = `ENR::${String(en.enrollmentId || en.id || '').trim().toLowerCase()}`;
    const enrDone = feeStatusOverrides?.[enrKey] ? !!feeStatusOverrides[enrKey].feeCompleted : !!en.feeCompleted;
    if (enrDone) return;
    const b = Number(en.balance ?? en.feeDue ?? 0);
    if (Number.isFinite(b) && b > 0) activeEnrBal += b;
  });
  return activeEnrBal;
}

/**
 * Confirmed temporary Fee Pending definition:
 * ACTIVE student (excluding Completed/Dropped/Inactive) with outstandingBalance > 0.
 *
 * Also returns excluded non-active student balances and enquiry-only balances
 * so Payments can reconcile with Students explicitly.
 */
export function computeFeePendingKpis(students = [], enrollments = [], enquiries = [], feeStatusOverrides = null) {
  const safeStudents = Array.isArray(students) ? students.filter(Boolean) : [];
  const safeEnrollments = Array.isArray(enrollments) ? enrollments.filter(Boolean) : [];
  const safeEnquiries = Array.isArray(enquiries) ? enquiries.filter(Boolean) : [];
  const byStu = buildEnrollmentsByStudentMap(safeEnrollments);

  const activePendingList = [];
  const nonActiveDuesList = [];
  const seenKeys = new Set();
  const seenPhones = new Set();
  const seenNames = new Set();

  const resolveCourseForStudent = (s) => {
    if (Array.isArray(s.enrolledCourses) && s.enrolledCourses.length > 0) {
      const first = s.enrolledCourses[0];
      return typeof first === 'string' ? first : (first?.course || '');
    }
    const sid = String(s.studentId || '').trim().toLowerCase();
    const linked = byStu.get(sid) || [];
    const activeEnr = linked.find((en) => normalizeEnrollmentStatusValue(en.status) === 'Active') || linked[0];
    if (activeEnr?.course) return activeEnr.course;
    const enq = safeEnquiries.find((e) => (s.phone && e.phone === s.phone) || (s.name && e.name && e.name.toLowerCase() === s.name.toLowerCase()));
    return enq?.course || 'General Course';
  };

  safeStudents.forEach((s) => {
    const effStatus = resolveStudentEffectiveStatus(s, byStu);
    const key = String(s.studentId || `stud-${s.id}`).trim();
    const keyLower = key.toLowerCase();
    if (s.phone) seenPhones.add(String(s.phone).replace(/\D/g, '').slice(-10));
    if (s.name) seenNames.add(String(s.name).trim().toLowerCase());

    const bal = getStudentOutstandingBalance(s, byStu, feeStatusOverrides);
    if (bal <= 0) return;

    seenKeys.add(keyLower);
    const item = {
      id: s.id,
      studentId: s.studentId || `STU-${s.id}`,
      name: s.name || 'Student',
      phone: s.phone || '–',
      course: resolveCourseForStudent(s),
      status: effStatus,
      bucket: effStatus === 'Active' ? 'active' : 'non_active',
      balance: bal
    };

    if (effStatus === 'Active') activePendingList.push(item);
    else nonActiveDuesList.push(item);
  });

  // Catch any orphaned enrollment rows with balance > 0 whose studentId is not in students[]
  safeEnrollments.forEach((en) => {
    const enrKey = `ENR::${String(en.enrollmentId || en.id || '').trim().toLowerCase()}`;
    const enrDone = feeStatusOverrides?.[enrKey] ? !!feeStatusOverrides[enrKey].feeCompleted : !!en.feeCompleted;
    if (enrDone) return;
    const bal = Number(en.balance ?? en.feeDue ?? 0);
    if (!Number.isFinite(bal) || bal <= 0) return;
    const stuKey = String(en.studentId || `enr-${en.id}`).trim();
    if (seenKeys.has(stuKey.toLowerCase())) return;
    seenKeys.add(stuKey.toLowerCase());
    const enrStatus = normalizeEnrollmentStatusValue(en.status);
    const student = safeStudents.find((s) => String(s.studentId || '').trim().toLowerCase() === stuKey.toLowerCase());
    const effStatus = student ? resolveStudentEffectiveStatus(student, byStu) : enrStatus;
    const item = {
      id: en.id,
      studentId: en.studentId || `ENR-${en.id}`,
      name: en.studentName || student?.name || 'Enrolled Student',
      phone: student?.phone || '–',
      course: en.course || 'General Course',
      status: effStatus,
      bucket: effStatus === 'Active' ? 'active' : 'non_active',
      balance: bal
    };
    if (effStatus === 'Active') activePendingList.push(item);
    else nonActiveDuesList.push(item);
  });

  // Enquiry-only balances (not matched to any student)
  const enquiryOnlyList = [];
  safeEnquiries.forEach((e) => {
    const bal = Number(e.balance);
    if (!Number.isFinite(bal) || bal <= 0) return;
    const ns = normalizeStatus(e.status);
    if (ns === 'Lost / Closed') return;
    const phone10 = e.phone ? String(e.phone).replace(/\D/g, '').slice(-10) : '';
    const nameL = e.name ? String(e.name).trim().toLowerCase() : '';
    if ((phone10 && seenPhones.has(phone10)) || (nameL && seenNames.has(nameL))) return;
    enquiryOnlyList.push({
      id: e.id,
      studentId: `ENQ-${e.id}`,
      name: e.name || 'Enquiry Lead',
      phone: e.phone || '–',
      course: e.course || 'General Course',
      status: ns,
      bucket: 'enquiry_only',
      balance: bal
    });
  });

  activePendingList.sort((a, b) => b.balance - a.balance);
  nonActiveDuesList.sort((a, b) => b.balance - a.balance);
  enquiryOnlyList.sort((a, b) => b.balance - a.balance);

  const activePendingTotal = activePendingList.reduce((sum, x) => sum + x.balance, 0);
  const nonActiveTotal = nonActiveDuesList.reduce((sum, x) => sum + x.balance, 0);
  const enquiryOnlyTotal = enquiryOnlyList.reduce((sum, x) => sum + x.balance, 0);

  return {
    activePendingList,
    activePendingCount: activePendingList.length,
    activePendingTotal,
    nonActiveDuesList,
    nonActiveCount: nonActiveDuesList.length,
    nonActiveTotal,
    enquiryOnlyList,
    enquiryOnlyCount: enquiryOnlyList.length,
    enquiryOnlyTotal,
    allDuesCount: activePendingList.length + nonActiveDuesList.length + enquiryOnlyList.length,
    allDuesTotal: activePendingTotal + nonActiveTotal + enquiryOnlyTotal
  };
}

// =========================================================================
// FINANCE: MONTHLY INCOME & ACTUAL EXPENSES VS UPCOMING / PENDING
// =========================================================================

export function getFeeTransactionDate(fee) {
  if (!fee || typeof fee !== 'object') return null;
  const raw = fee.paymentDate || fee.payment_date || '';
  return raw ? parseDate(raw) : null;
}

export function getExpenseTransactionDateStr(expense) {
  if (!expense || typeof expense !== 'object') return '';
  const raw = expense.expenseDate || expense.expense_date || expense.date || '';
  return raw ? String(raw).trim().slice(0, 10) : '';
}

export function isExpensePaidActual(expense, todayStr = getTodayIsoIST()) {
  if (!expense || typeof expense !== 'object') return false;
  const status = String(expense.paymentStatus || expense.payment_status || '').trim().toLowerCase();
  if (status !== 'paid') return false;
  const dateStr = getExpenseTransactionDateStr(expense);
  return !!dateStr && dateStr <= todayStr;
}

export function isExpenseUpcomingOrPending(expense, todayStr = getTodayIsoIST()) {
  if (!expense || typeof expense !== 'object') return false;
  const status = String(expense.paymentStatus || expense.payment_status || '').trim().toLowerCase();
  const dateStr = getExpenseTransactionDateStr(expense);
  return status === 'pending' || (!!dateStr && dateStr > todayStr);
}

export function isFeeCancelled(fee) {
  if (!fee || typeof fee !== 'object') return false;
  const st = String(fee.status || '').trim().toLowerCase();
  return st === 'cancelled' || Number(fee.is_deleted || 0) === 1 || fee.isDeleted === true;
}

export function isExpenseDeleted(ex) {
  if (!ex || typeof ex !== 'object') return false;
  return Number(ex.is_deleted || 0) === 1 || ex.isDeleted === true;
}

export function computeMonthlyFinanceKpis(fees = [], expenses = [], options = {}) {
  const todayStr = options.todayStr || getTodayIsoIST();
  const monthKey = options.monthKey || todayStr.slice(0, 7);
  const safeFees = Array.isArray(fees) ? fees.filter(Boolean) : [];
  const safeExpenses = Array.isArray(expenses) ? expenses.filter((ex) => ex && !isExpenseDeleted(ex)) : [];

  const curMonthRange = rangeOf('month');
  const prevMonthRange = rangeOf('lastmonth');

  let monthIncome = 0;
  let monthIncomeCount = 0;
  let monthCancelledCount = 0;
  let monthCancelledAmount = 0;
  let prevMonthIncome = 0;

  safeFees.forEach((f) => {
    const d = getFeeTransactionDate(f);
    if (!d) return;
    const amt = Number(f.amount || 0);
    const fKey = isoDay(d).slice(0, 7);
    if (isFeeCancelled(f)) {
      if (fKey === monthKey) {
        monthCancelledCount += 1;
        monthCancelledAmount += amt;
      }
      return;
    }
    if (fKey === monthKey) {
      monthIncome += amt;
      monthIncomeCount += 1;
    } else if (prevMonthRange.start && prevMonthRange.end && d >= prevMonthRange.start && d < prevMonthRange.end) {
      prevMonthIncome += amt;
    }
  });

  // Fallback if caller requested current month and prevMonthRange matches
  const momDeltaPct = prevMonthIncome > 0
    ? Math.round(((monthIncome - prevMonthIncome) / prevMonthIncome) * 100)
    : (monthIncome > 0 ? 100 : 0);

  let monthActualExpenses = 0;
  let monthActualExpenseCount = 0;
  let monthPendingOnlyExpenses = 0;
  let monthPendingOnlyCount = 0;
  let monthFutureDatedExpenses = 0;
  let monthFutureDatedCount = 0;
  let monthUpcomingPendingExpenses = 0;
  let monthUpcomingPendingCount = 0;
  let allActualExpenses = 0;
  let allUpcomingPendingExpenses = 0;
  let allUpcomingPendingCount = 0;
  let allRecordedExpenses = 0;
  let todayActualExpenses = 0;

  safeExpenses.forEach((ex) => {
    const amt = Number(ex.amount || 0);
    const dateStr = getExpenseTransactionDateStr(ex);
    const statusLower = String(ex.paymentStatus || ex.payment_status || '').trim().toLowerCase();
    const actual = isExpensePaidActual(ex, todayStr);
    const upcomingOrPending = isExpenseUpcomingOrPending(ex, todayStr);

    allRecordedExpenses += amt;
    if (actual) {
      allActualExpenses += amt;
      if (dateStr === todayStr) todayActualExpenses += amt;
    }
    if (upcomingOrPending) {
      allUpcomingPendingExpenses += amt;
      allUpcomingPendingCount += 1;
    }

    if (dateStr && dateStr.startsWith(monthKey)) {
      if (actual) {
        monthActualExpenses += amt;
        monthActualExpenseCount += 1;
      } else if (upcomingOrPending) {
        monthUpcomingPendingExpenses += amt;
        monthUpcomingPendingCount += 1;
        if (dateStr > todayStr) {
          monthFutureDatedExpenses += amt;
          monthFutureDatedCount += 1;
        } else if (statusLower === 'pending') {
          monthPendingOnlyExpenses += amt;
          monthPendingOnlyCount += 1;
        }
      }
    }
  });

  return {
    todayStr,
    monthKey,
    curMonthRange,
    monthIncome,
    monthIncomeCount,
    prevMonthIncome,
    momDeltaPct,
    monthActualExpenses,
    monthActualExpenseCount,
    monthPendingOnlyExpenses,
    monthPendingOnlyCount,
    monthFutureDatedExpenses,
    monthFutureDatedCount,
    monthUpcomingPendingExpenses,
    monthUpcomingPendingCount,
    monthNetCashflow: monthIncome - monthActualExpenses,
    todayActualExpenses,
    allActualExpenses,
    allUpcomingPendingExpenses,
    allUpcomingPendingCount,
    allRecordedExpenses
  };
}

// =========================================================================
// ATTENDANCE & 5-DAY ABSENT MARKING COMPLETENESS
// =========================================================================

/**
 * Computes attendance percentage against TOTAL ENROLLED (not totalMarked).
 * If nothing is marked, attendancePct is null and label is "Not marked".
 */
export function computeAttendanceKpis({ totalEnrolled = 0, present = 0, absent = 0, leave = 0 } = {}) {
  const safeTotal = Math.max(0, Number(totalEnrolled) || 0);
  const p = Math.max(0, Number(present) || 0);
  const a = Math.max(0, Number(absent) || 0);
  const l = Math.max(0, Number(leave) || 0);
  const totalMarked = p + a + l;
  const unmarked = Math.max(0, safeTotal - totalMarked);
  const hasMarks = totalMarked > 0;
  const attendancePct = (safeTotal > 0 && hasMarks) ? Math.round((p / safeTotal) * 100) : null;
  const markedRatePct = (safeTotal > 0) ? Math.round((totalMarked / safeTotal) * 100) : 0;

  return {
    totalEnrolled: safeTotal,
    present: p,
    absent: a,
    leave: l,
    unmarked,
    totalMarked,
    hasMarks,
    attendancePct,
    markedRatePct,
    label: hasMarks ? `${attendancePct}%` : 'Not marked'
  };
}

/**
 * Prevents false "0 absent students" when daily attendance is unmarked or sparse.
 */
export function computeAbsentAlertState(absentAlerts = [], attendanceKpis = null) {
  const list = Array.isArray(absentAlerts) ? absentAlerts : [];
  const count = list.length;
  const markingIncomplete = !attendanceKpis
    || !attendanceKpis.hasMarks
    || (attendanceKpis.totalEnrolled > 0 && attendanceKpis.markedRatePct < 50);

  if (count === 0 && markingIncomplete) {
    return {
      count: 0,
      markingIncomplete: true,
      displayValue: 'Not marked',
      subLabel: attendanceKpis?.hasMarks
        ? `Only ${attendanceKpis.totalMarked}/${attendanceKpis.totalEnrolled} marked today`
        : 'Attendance not marked today'
    };
  }

  return {
    count,
    markingIncomplete,
    displayValue: String(count),
    subLabel: markingIncomplete && attendanceKpis
      ? `Based on ${attendanceKpis.totalMarked}/${attendanceKpis.totalEnrolled} marked today`
      : 'Needs attendance follow-up call'
  };
}

// =========================================================================
// BATCHES & FACULTY UTILIZATION (DEDUPLICATED, SHARED WITH BatchesPage)
// =========================================================================

export function getBatchRosterTokensShared(batch) {
  const raw = String(batch?.students || batch?.student_list || '').trim();
  if (!raw) return [];
  const seen = new Set();
  const out = [];
  raw.split(/[\r\n,]+/).forEach((part) => {
    const clean = part.replace(/\s+/g, ' ').trim();
    const norm = clean.toLowerCase();
    if (clean && !seen.has(norm)) {
      seen.add(norm);
      out.push(clean);
    }
  });
  return out;
}

export function getBatchSeatCountShared(batch) {
  if (batch?.active_student_count != null && Number.isFinite(Number(batch.active_student_count))) {
    return Math.max(0, Math.trunc(Number(batch.active_student_count)));
  }
  const roster = getBatchRosterTokensShared(batch);
  if (roster.length > 0) return roster.length;
  const count = Number(batch?.student_count ?? batch?.studentCount);
  return Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
}

/**
 * Shared Faculty Utilization calculation across Dashboard and BatchesPage.
 * Deduplicates students across batches belonging to the same teacher so
 * students attending 2 batches with the same teacher are counted once.
 */
export function computeFacultyUtilization(batches = [], users = []) {
  const teacherRows = new Map();
  const safeBatches = Array.isArray(batches) ? batches.filter(Boolean) : [];
  const safeUsers = Array.isArray(users) ? users.filter(Boolean) : [];

  safeBatches.forEach((batch, index) => {
    const instructorId = Number(batch.instructor_id);
    const hasId = Number.isFinite(instructorId) && instructorId > 0;
    const assignedUser = hasId ? safeUsers.find((person) => Number(person.id) === instructorId) : null;
    const rawName = String(
      batch.instructor_name ||
      assignedUser?.fullName ||
      assignedUser?.full_name ||
      assignedUser?.username ||
      (hasId ? `Teacher ${instructorId}` : 'Unassigned')
    ).trim() || 'Unassigned';

    const teacherKey = hasId ? `id:${instructorId}` : `name:${rawName.toLowerCase()}`;
    if (!teacherRows.has(teacherKey)) {
      teacherRows.set(teacherKey, {
        id: hasId ? instructorId : null,
        teacher: rawName,
        name: rawName,
        batchesSet: new Set(),
        studentsSet: new Set(),
        coursesSet: new Set(),
        topicsSet: new Set(),
        totalActiveSeats: 0,
        batchesWithoutRoster: 0
      });
    }

    const row = teacherRows.get(teacherKey);
    row.batchesSet.add(String(batch.id ?? index));
    const seatCount = getBatchSeatCountShared(batch);
    row.totalActiveSeats += seatCount;

    const roster = getBatchRosterTokensShared(batch);
    if (roster.length === 0) {
      if (seatCount > 0) row.batchesWithoutRoster += 1;
    } else {
      roster.forEach((student) => row.studentsSet.add(student.toLocaleLowerCase()));
    }

    const course = String(batch.course_name || '').trim();
    const topic = String(batch.topic || '').trim();
    if (course) row.coursesSet.add(course);
    if (topic) row.topicsSet.add(topic);
  });

  return Array.from(teacherRows.values())
    .map((row) => ({
      id: row.id,
      teacher: row.teacher,
      name: row.name,
      batches: row.batchesSet.size,
      students: row.studentsSet.size,
      activeStudents: row.studentsSet.size,
      totalActiveSeats: row.totalActiveSeats,
      batchesWithoutRoster: row.batchesWithoutRoster,
      courses: Array.from(row.coursesSet).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })),
      topics: Array.from(row.topicsSet).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    }))
    .sort((a, b) => b.activeStudents - a.activeStudents || a.teacher.localeCompare(b.teacher, undefined, { sensitivity: 'base' }));
}

// =========================================================================
// COUNSELOR-WISE CONVERSION REPORT (Phase 3)
// =========================================================================

export function computeCounselorConversionReport(enquiries = []) {
  const map = new Map();
  (Array.isArray(enquiries) ? enquiries : []).forEach((e) => {
    if (!e || typeof e !== 'object') return;
    const raw = String(e.assignedTo || '').trim();
    const counselor = raw || 'Unassigned';
    const key = counselor.toLowerCase();
    if (!map.has(key)) {
      map.set(key, { counselor, leads: 0, demos: 0, admissions: 0, overdue: 0 });
    }
    const row = map.get(key);
    row.leads += 1;
    const ns = normalizeStatus(e.status);
    if (ns === 'In Discussion' || ns === 'Campus Visit Booked' || /demo|visit/i.test(String(e.latestRemark || ''))) {
      row.demos += 1;
    }
    if (ns === 'Admission Confirmed') {
      row.admissions += 1;
    }
    if (isOverdueFollowUp(e)) {
      row.overdue += 1;
    }
  });

  return Array.from(map.values())
    .map((row) => ({
      ...row,
      convPct: row.leads > 0 ? Math.round((row.admissions / row.leads) * 100) : 0
    }))
    .sort((a, b) => b.leads - a.leads || b.admissions - a.admissions);
}

// =========================================================================
// ACTIVE STUDENT DUES BUCKETS (Phase 4 — 100% mutually exclusive coverage)
// =========================================================================

/**
 * Guarantees every ACTIVE student appears in EXACTLY ONE bucket:
 *   overdue + dueToday + dueIn7Days + upcoming + noDueDateSet + settled === totalActiveStudents
 */
export function computeActiveStudentDuesBuckets(students = [], enrollments = [], dueData = null, refDate = new Date()) {
  const stuKpis = computeStudentKpis(students, enrollments);
  const byStu = stuKpis.enrollmentsByStudentMap;
  const activeStudents = (Array.isArray(students) ? students : []).filter(
    (s) => s && resolveStudentEffectiveStatus(s, byStu) === 'Active'
  );

  // Build earliest priority bucket map from FeeController due reminders payload
  const rank = { overdue: 1, dueToday: 2, dueIn7Days: 3, upcoming: 4 };
  const reminderBucketByStuId = new Map();
  const assignBucket = (items, bucketName) => {
    (Array.isArray(items) ? items : []).forEach((item) => {
      const sid = String(item?.studentId || '').trim().toLowerCase();
      if (!sid) return;
      const existing = reminderBucketByStuId.get(sid);
      if (!existing || rank[bucketName] < rank[existing]) {
        reminderBucketByStuId.set(sid, bucketName);
      }
    });
  };
  assignBucket(dueData?.overdue, 'overdue');
  assignBucket(dueData?.dueToday, 'dueToday');
  assignBucket(dueData?.dueSoon, 'dueIn7Days');
  assignBucket(dueData?.upcoming, 'upcoming');

  const scheduleNotSetIds = new Set(
    (Array.isArray(dueData?.scheduleNotSet) ? dueData.scheduleNotSet : [])
      .map((item) => String(item?.studentId || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const counts = {
    overdue: 0,
    dueToday: 0,
    dueIn7Days: 0,
    upcoming: 0,
    noDueDateSet: 0,
    settled: 0
  };
  const todayStart = sod(refDate);

  activeStudents.forEach((st) => {
    const sid = String(st.studentId || '').trim().toLowerCase();
    // Block C: check canonical reminder buckets FIRST so unpaid non-Course-Fee
    // category balances (ID Card, Exam Fee, etc.) are never misclassified as settled
    const rBucket = sid ? reminderBucketByStuId.get(sid) : null;
    if (rBucket) {
      counts[rBucket] += 1;
      return;
    }
    if (sid && scheduleNotSetIds.has(sid)) {
      counts.noDueDateSet += 1;
      return;
    }
    const bal = getStudentOutstandingBalance(st, byStu, null);
    if (bal <= 0 || st.feeCompleted) {
      counts.settled += 1;
      return;
    }
    const dueDate = parseDate(st.nextDueDate || st.dueDate);
    if (dueDate && dueDate.getFullYear() >= 2020) {
      const diff = dayDiff(todayStart, sod(dueDate));
      if (diff < 0) counts.overdue += 1;
      else if (diff === 0) counts.dueToday += 1;
      else if (diff <= 7) counts.dueIn7Days += 1;
      else counts.upcoming += 1;
    } else {
      counts.noDueDateSet += 1;
    }
  });

  const bucketSum = counts.overdue + counts.dueToday + counts.dueIn7Days + counts.upcoming + counts.noDueDateSet + counts.settled;
  return {
    totalActiveStudents: activeStudents.length,
    bucketSum,
    reconciled: bucketSum === activeStudents.length,
    ...counts
  };
}
