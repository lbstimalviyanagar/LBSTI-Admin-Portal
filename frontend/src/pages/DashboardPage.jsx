import React, { useState, useEffect, useMemo } from 'react';
import Icon from '../components/Icons';
import EnquiryDashboard from '../components/EnquiryDashboard';
import DailyFeeDuePanel from '../components/DailyFeeDuePanel';
import AbsentAlertsPanel from '../components/AbsentAlertsPanel';
import api from '../services/api';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell
} from 'recharts';
import {
  rangeOf,
  inRange,
  parseDate,
  isoDay,
  normalizeLeadSource,
  STATUSES
} from '../utils/helpers';
import {
  computeEnquiryKpis,
  computeStudentKpis,
  computeFeePendingKpis,
  computeMonthlyFinanceKpis,
  computeAttendanceKpis,
  computeAbsentAlertState,
  computeFacultyUtilization,
  computeCounselorConversionReport,
  getFeeTransactionDate,
  getExpenseTransactionDateStr,
  isExpensePaidActual,
  getTodayIsoIST
} from '../utils/kpis';
import { hasMenuAccess } from '../utils/permissions';
import { getCachedRef, setCachedRef, clearCachedRef } from '../utils/refCache';

const CACHE_TTL_MS = 60000;

const CHART_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4'];

function normalizeDashboardRecords(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

export function clearDashboardCache() {
  clearCachedRef('dashboard_extras');
}

export default function DashboardPage({
  user,
  enquiries = [],
  fees = [],
  students = [],
  enrollments = [],
  users = [],
  loading = false,
  feeLoadError = '',
  dashRangeKind = 'month',
  dashFrom = '',
  dashTo = '',
  refreshKey = 0,
  onNavigate,
  onOpenEdit,
  onConfirmAdmission,
  onDrillIntoTable,
  onGoToNewLead,
  onRefresh,
  onToast,
  onRecordPayment
}) {
  const [extraData, setExtraData] = useState(() => getCachedRef('dashboard_extras', CACHE_TTL_MS)?.data || {
    expenses: [],
    attendance: [],
    studentAttendance: [],
    batches: [],
    tasks: [],
    courses: [],
    calendarEvents: [],
    pendingAdmissions: [],
    dueSummary: null,
    absentAlerts: []
  });
  const [extraLoading, setExtraLoading] = useState(true);
  const [extraLoadError, setExtraLoadError] = useState('');
  const [summaryData, setSummaryData] = useState(null);
  const [summaryError, setSummaryError] = useState('');
  const [summaryLoading, setSummaryLoading] = useState(true);

  // Local instant, lag-free dashboard filters
  const [localRange, setLocalRange] = useState(dashRangeKind || 'month');
  const [localFrom, setLocalFrom] = useState(dashFrom || '');
  const [localTo, setLocalTo] = useState(dashTo || '');
  const [courseFilter, setCourseFilter] = useState('All');
  const [showEnquiryDeepDive, setShowEnquiryDeepDive] = useState(false);

  useEffect(() => {
    setLocalRange(dashRangeKind || 'month');
    setLocalFrom(dashFrom || '');
    setLocalTo(dashTo || '');
  }, [dashRangeKind, dashFrom, dashTo]);

  const userRole = String(user?.role || '').toLowerCase().trim();
  const isAdmin = userRole === 'admin';
  const isTeacher = userRole === 'teacher' || userRole === 'faculty';
  const isCounselor = !isAdmin && !isTeacher && userRole !== 'student';
  const isStudent = userRole === 'student';

  const canSeePayments = isAdmin || hasMenuAccess(user, 'payments');
  const canSeeEnquiries = isAdmin || hasMenuAccess(user, 'enquiries');
  const canSeeStudents = isAdmin || hasMenuAccess(user, 'students');
  const canSeeStudentAttendance = isAdmin || hasMenuAccess(user, 'student_attendance');
  const canSeeBatches = isAdmin || hasMenuAccess(user, 'batches');
  const canSeeTasks = isAdmin || hasMenuAccess(user, 'tasks');
  const canSeeExpenses = isAdmin;

  const todayStr = useMemo(() => {
    const now = new Date();
    const ist = new Date(now.getTime() + (5.5 * 60 * 60 * 1000));
    return ist.toISOString().slice(0, 10);
  }, []);

  // Phase 1 fast load: single SQL-aggregated KPI summary endpoint (renders cards before heavy lists)
  const loadSummary = async (nocache = false) => {
    if (isStudent) {
      setSummaryLoading(false);
      return;
    }
    setSummaryLoading(true);
    setSummaryError('');
    try {
      const res = await api.getDashboardSummary({
        month: todayStr.slice(0, 7),
        course: courseFilter,
        nocache
      });
      if (res && res.ok) setSummaryData(res);
    } catch (err) {
      setSummaryError(err?.message || 'Unable to load dashboard KPI summary.');
    } finally {
      setSummaryLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    if (isStudent) {
      setSummaryLoading(false);
      return undefined;
    }
    setSummaryLoading(true);
    setSummaryError('');
    api.getDashboardSummary({
      month: todayStr.slice(0, 7),
      course: courseFilter,
      nocache: refreshKey > 0
    })
      .then((res) => {
        if (!cancelled && res && res.ok) setSummaryData(res);
      })
      .catch((err) => {
        if (!cancelled) setSummaryError(err?.message || 'Unable to load dashboard KPI summary.');
      })
      .finally(() => {
        if (!cancelled) setSummaryLoading(false);
      });
    return () => { cancelled = true; };
  }, [isStudent, todayStr, courseFilter, refreshKey]);

  useEffect(() => {
    let isMounted = true;
    const cached = getCachedRef('dashboard_extras', CACHE_TTL_MS);
    if (cached && cached.isFresh && refreshKey === 0) {
      setExtraData(cached.data);
      setExtraLoading(false);
      return;
    }

    const fetchExtras = async () => {
      if (isStudent) {
        if (isMounted) setExtraLoading(false);
        return;
      }
      if (!cached?.data) setExtraLoading(true);
      setExtraLoadError('');
      try {
        // Deduplicated: tasks, admissions, due-reminders, and absent-alerts are owned by App.jsx / child panels
        const results = await Promise.allSettled([
          canSeeExpenses ? api.getExpenses() : Promise.resolve([]),
          hasMenuAccess(user, 'attendance') ? api.getAttendance({ date: todayStr }) : Promise.resolve([]),
          canSeeStudentAttendance ? api.getStudentAttendance({ date: todayStr }) : Promise.resolve([]),
          canSeeBatches ? api.getBatches() : Promise.resolve([]),
          api.getCourses(),
          api.getCalendarEvents({ upcoming: true, limit: 6 })
        ]);

        const prev = cached?.data || extraData;
        const nextData = {
          expenses: results[0].status === 'fulfilled' ? normalizeDashboardRecords(results[0].value) : (prev.expenses || []),
          attendance: results[1].status === 'fulfilled' ? normalizeDashboardRecords(results[1].value) : (prev.attendance || []),
          studentAttendance: results[2].status === 'fulfilled' ? normalizeDashboardRecords(results[2].value) : (prev.studentAttendance || []),
          batches: results[3].status === 'fulfilled' ? normalizeDashboardRecords(results[3].value) : (prev.batches || []),
          tasks: prev.tasks || [],
          courses: results[4].status === 'fulfilled' ? normalizeDashboardRecords(results[4].value) : (prev.courses || []),
          calendarEvents: results[5].status === 'fulfilled' ? normalizeDashboardRecords(results[5].value) : (prev.calendarEvents || []),
          pendingAdmissions: prev.pendingAdmissions || [],
          dueSummary: prev.dueSummary || null,
          absentAlerts: prev.absentAlerts || []
        };

        if (isMounted) {
          setCachedRef('dashboard_extras', nextData);
          if (nextData.courses.length) setCachedRef('courses', nextData.courses);
          if (nextData.batches.length) setCachedRef('batches', nextData.batches);
          setExtraData(nextData);
        }
      } catch (err) {
        if (isMounted) setExtraLoadError(err.message || 'Unable to load dashboard metrics.');
      } finally {
        if (isMounted) setExtraLoading(false);
      }
    };

    fetchExtras();
    return () => { isMounted = false; };
  }, [isAdmin, isStudent, canSeeExpenses, canSeeStudentAttendance, canSeeBatches, refreshKey, todayStr, user]);

  const activeRange = useMemo(() => rangeOf(localRange, localFrom, localTo), [localRange, localFrom, localTo]);

  // Distinct courses for instant dashboard filter
  const courseOptions = useMemo(() => {
    const set = new Set();
    enrollments.forEach(e => { if (e.course) set.add(String(e.course).trim()); });
    enquiries.forEach(e => { if (e.course) set.add(String(e.course).trim()); });
    return ['All', ...Array.from(set).sort()];
  }, [enrollments, enquiries]);

  const matchesCourse = (val) => {
    if (courseFilter === 'All') return true;
    return String(val || '').trim().toLowerCase() === courseFilter.toLowerCase();
  };

  // Filtered datasets (instant useMemo — zero lag)
  const filteredEnquiries = useMemo(() => {
    return enquiries.filter(e => inRange(e, activeRange) && matchesCourse(e.course));
  }, [enquiries, activeRange, courseFilter]);

  const filteredFees = useMemo(() => {
    return fees.filter(f => {
      if (!matchesCourse(f.course) && courseFilter !== 'All') return false;
      const d = getFeeTransactionDate(f);
      if (!d) return localRange === 'all';
      return (!activeRange.start || d >= activeRange.start) && (!activeRange.end || d < activeRange.end);
    });
  }, [fees, activeRange, courseFilter, localRange]);

  const filteredExpenses = useMemo(() => {
    return extraData.expenses.filter(ex => {
      if (!isExpensePaidActual(ex, todayStr)) return false;
      const dateStr = getExpenseTransactionDateStr(ex);
      const d = dateStr ? parseDate(dateStr) : null;
      if (!d) return localRange === 'all';
      return (!activeRange.start || d >= activeRange.start) && (!activeRange.end || d < activeRange.end);
    });
  }, [extraData.expenses, activeRange, localRange, todayStr]);

  const filteredUpcomingExpenses = useMemo(() => {
    return extraData.expenses.filter(ex => {
      if (isExpensePaidActual(ex, todayStr)) return false;
      const dateStr = getExpenseTransactionDateStr(ex);
      const d = dateStr ? parseDate(dateStr) : null;
      if (!d) return localRange === 'all';
      return (!activeRange.start || d >= activeRange.start) && (!activeRange.end || d < activeRange.end);
    });
  }, [extraData.expenses, activeRange, localRange, todayStr]);

  const filteredEnrollments = useMemo(() => {
    return enrollments.filter(e => matchesCourse(e.course));
  }, [enrollments, courseFilter]);

  // Role-filtered batches (teachers see their own batches first)
  const myNameLower = String(user?.name || user?.fullName || user?.username || '').trim().toLowerCase();
  const visibleBatches = useMemo(() => {
    const active = extraData.batches.filter(b => b.status === 'Ongoing' || b.status === 'Upcoming');
    if (isTeacher && myNameLower) {
      return active.filter(b =>
        String(b.instructor_id || '') === String(user?.id || user?.sub || '') ||
        String(b.instructor_name || '').toLowerCase().includes(myNameLower)
      );
    }
    return active;
  }, [extraData.batches, isTeacher, myNameLower, user]);

  // Core KPIs + Business Insights — powered strictly by shared utils/kpis.js
  const metrics = useMemo(() => {
    const curYm = todayStr.slice(0, 7);
    const totalCollected = filteredFees.reduce((s, f) => s + (Number(f.amount) || 0), 0);
    const totalExpenses = filteredExpenses.reduce((s, ex) => s + (Number(ex.amount) || 0), 0);
    const totalUpcomingExpenses = filteredUpcomingExpenses.reduce((s, ex) => s + (Number(ex.amount) || 0), 0);
    const netSurplus = totalCollected - totalExpenses;

    const finKpis = computeMonthlyFinanceKpis(fees, extraData.expenses, { todayStr, monthKey: curYm });
    const filteredEnqKpis = computeEnquiryKpis(filteredEnquiries, { statusList: STATUSES });
    const allEnqKpis = computeEnquiryKpis(enquiries, { statusList: STATUSES });
    const stuKpis = computeStudentKpis(students, enrollments);
    const filteredStuKpis = computeStudentKpis(students, filteredEnrollments);
    const feePendingKpis = computeFeePendingKpis(students, enrollments, enquiries);

    const newAdmissionsMonth = enrollments.filter(e => String(e.doa || e.createdAt || '').slice(0, 7) === curYm).length;

    const todayStuAtt = extraData.studentAttendance.filter(a => String(a.date || '').slice(0, 10) === todayStr);
    const stuPresentToday = todayStuAtt.filter(a => a.status === 'Present').length;
    const stuAbsentToday = todayStuAtt.filter(a => a.status === 'Absent').length;
    const stuLeaveToday = todayStuAtt.filter(a => a.status === 'Leave').length;
    const attendanceKpis = computeAttendanceKpis({
      totalEnrolled: stuKpis.activeStudents,
      present: stuPresentToday,
      absent: stuAbsentToday,
      leave: stuLeaveToday
    });
    const absentAlertState = computeAbsentAlertState(extraData.absentAlerts, attendanceKpis);

    const todayStaffAtt = extraData.attendance.filter(a => String(a.date || '').slice(0, 10) === todayStr);
    const staffPresentToday = todayStaffAtt.filter(a => a.status === 'Present' || a.clock_in).length;

    const pendingTasksList = extraData.tasks.filter(t => String(t.status || '').toLowerCase() !== 'completed');
    const pendingTasks = pendingTasksList.length;

    const feeDueTodayCount = Number(extraData.dueSummary?.dueTodayCount || 0);
    const feeOverdueCount = Number(extraData.dueSummary?.overdueCount || 0);
    const pendingOnlineAdmissionsCount = (extraData.pendingAdmissions || []).length;

    const activeEnrList = enrollments.filter(e => String(e.status || 'Active').trim().toLowerCase() === 'active');
    const unassignedFacultyActiveEnr = activeEnrList.filter(e => !e.assignedFacultyId && !String(e.assignedFacultyName || '').trim()).length;
    const unassignedBatchActiveEnr = activeEnrList.filter(e => !e.batchRecordId && !e.batchCode).length;

    return {
      totalCollected,
      totalExpenses,
      totalUpcomingExpenses,
      netSurplus,
      thisMonthFeesTotal: finKpis.monthIncome,
      thisMonthFeesCount: finKpis.monthIncomeCount,
      prevMonthFeesTotal: finKpis.prevMonthIncome,
      momDeltaPct: finKpis.momDeltaPct,
      thisMonthExpensesTotal: finKpis.monthActualExpenses,
      thisMonthUpcomingExpensesTotal: finKpis.monthUpcomingPendingExpenses,
      thisMonthUpcomingExpensesCount: finKpis.monthUpcomingPendingCount,
      monthNetCashflow: finKpis.monthNetCashflow,
      totalEnq: filteredEnqKpis.total,
      confirmedEnq: filteredEnqKpis.confirmed,
      activePipelineEnq: allEnqKpis.activePipeline,
      unassignedActiveCount: allEnqKpis.unassignedActiveCount,
      conversionRate: filteredEnqKpis.conversionRate,
      priorityFollowUps: allEnqKpis.badgeCount,
      overdueFollowUpsCount: allEnqKpis.overdueFollowUps,
      followUpsTodayCount: allEnqKpis.dueTodayFollowUps,
      todaysFollowUpsList: allEnqKpis.dueTodayList,
      activeEnr: courseFilter === 'All' ? stuKpis.activeSeats : filteredStuKpis.activeSeats,
      completedEnr: courseFilter === 'All' ? stuKpis.completedSeats : filteredStuKpis.completedSeats,
      droppedEnr: courseFilter === 'All' ? stuKpis.droppedSeats : filteredStuKpis.droppedSeats,
      activeStu: stuKpis.activeStudents,
      feePendingCount: feePendingKpis.activePendingCount,
      feePendingTotal: feePendingKpis.activePendingTotal,
      newAdmissionsMonth,
      stuPresentToday,
      stuAbsentToday,
      stuLeaveToday,
      attendanceKpis,
      absentAlertState,
      staffPresentToday,
      pendingTasks,
      pendingTasksList,
      feeDueTodayCount,
      feeOverdueCount,
      outstandingFeeDueCount: feeDueTodayCount + feeOverdueCount,
      pendingOnlineAdmissionsCount,
      unassignedFacultyActiveEnr,
      unassignedBatchActiveEnr,
      absent5DayCount: absentAlertState.count
    };
  }, [filteredFees, filteredExpenses, filteredUpcomingExpenses, filteredEnquiries, enquiries, filteredEnrollments, enrollments, fees, students, extraData, todayStr, courseFilter]);

  // Course Demand & Status Breakdown
  const topCoursesData = useMemo(() => {
    const map = {};
    filteredEnrollments.forEach(e => {
      const c = String(e.course || 'Other').replace(/\s*\([^)]*\)/, '').trim();
      if (!map[c]) map[c] = { name: c, Active: 0, Completed: 0, Dropped: 0, count: 0 };
      const st = String(e.status || 'Active').trim().toLowerCase();
      if (st === 'completed') map[c].Completed += 1;
      else if (st === 'dropped') map[c].Dropped += 1;
      else {
        map[c].Active += 1;
        map[c].count += 1;
      }
    });
    return Object.values(map)
      .sort((a, b) => (b.Active + b.Completed + b.Dropped) - (a.Active + a.Completed + a.Dropped))
      .slice(0, 8);
  }, [filteredEnrollments]);

  // Lead Source & Conversion Breakdown
  const leadSourceConversionData = useMemo(() => {
    if (!canSeeEnquiries) return [];
    const map = {};
    filteredEnquiries.forEach(e => {
      const src = normalizeLeadSource(e.source) || 'Others';
      if (!map[src]) map[src] = { source: src, leads: 0, confirmed: 0 };
      map[src].leads += 1;
      const st = String(e.status || '').trim().toLowerCase();
      if (st === 'confirmed' || st === 'admission confirmed') {
        map[src].confirmed += 1;
      }
    });
    return Object.values(map)
      .map(row => ({
        ...row,
        convPct: row.leads > 0 ? Math.round((row.confirmed / row.leads) * 100) : 0
      }))
      .sort((a, b) => b.leads - a.leads);
  }, [canSeeEnquiries, filteredEnquiries]);

  // Counselor-wise Conversion Report (Phase 3 — shared KPI definitions)
  const counselorConversionData = useMemo(() => {
    if (!canSeeEnquiries) return [];
    return computeCounselorConversionReport(filteredEnquiries);
  }, [canSeeEnquiries, filteredEnquiries]);

  // Faculty & Batch Utilization Summary (deduplicated, shared with BatchesPage)
  const facultyUtilizationData = useMemo(() => {
    return computeFacultyUtilization(visibleBatches, users);
  }, [visibleBatches, users]);

  // Monthly Revenue vs Expenses Chart (Admin only — Paid actuals by transaction date)
  const financeChartData = useMemo(() => {
    if (!isAdmin) return [];
    const byMonth = {};
    fees.forEach(f => {
      const d = getFeeTransactionDate(f);
      if (!d) return;
      const m = isoDay(d).slice(0, 7);
      if (!byMonth[m]) byMonth[m] = { month: m, fees: 0, expenses: 0 };
      byMonth[m].fees += Number(f.amount || 0);
    });
    extraData.expenses.forEach(ex => {
      if (!isExpensePaidActual(ex, todayStr)) return;
      const m = getExpenseTransactionDateStr(ex).slice(0, 7);
      if (!m) return;
      if (!byMonth[m]) byMonth[m] = { month: m, fees: 0, expenses: 0 };
      byMonth[m].expenses += Number(ex.amount || 0);
    });
    return Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month)).slice(-6);
  }, [isAdmin, fees, extraData.expenses, todayStr]);

  // Payment Mode Breakdown (Admin & Counselor with payment access)
  const paymentModeData = useMemo(() => {
    if (!canSeePayments) return [];
    const modes = {};
    filteredFees.forEach(f => {
      const m = String(f.mode || 'Cash').trim();
      modes[m] = (modes[m] || 0) + Number(f.amount || 0);
    });
    return Object.entries(modes).map(([name, value]) => ({ name, value: Math.round(value) }));
  }, [canSeePayments, filteredFees]);

  const roleBadge = isAdmin ? 'Admin Control Center' : isTeacher ? 'Faculty Workspace' : 'Counselor Operations';
  const userName = user?.name || user?.fullName || user?.username || 'Team Member';

  return (
    <div className="dashboard-master-container" style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      {extraLoadError && (
        <div className="banner" role="alert">
          <div>
            <b>Some dashboard data could not load</b>
            <span>{extraLoadError}</span>
          </div>
          <button className="btn sm" type="button" onClick={onRefresh}>Retry</button>
        </div>
      )}

      {/* 1. COMPACT HERO + INSTANT LAG-FREE FILTER BAR */}
      <div
        className="dashboard-hero-v2"
        style={{
          background: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)',
          color: '#fff',
          borderRadius: '14px',
          padding: '20px 22px',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '14px'
        }}
      >
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.14)', padding: '3px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700, marginBottom: '6px' }}>
            <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#4ade80' }} />
            {roleBadge}
          </div>
          <h2 style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, color: '#fff' }}>
            Welcome back, {userName}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: 'rgba(255,255,255,0.8)' }}>
            {isAdmin
              ? 'Full institute overview: revenue, expenses, admissions, active students, and attendance.'
              : isTeacher
                ? 'Your daily teaching batches, active student attendance, and absence alerts.'
                : 'Daily admissions pipeline, priority follow-ups, active enrollments, and fee collections.'}
          </p>
        </div>

        {/* Instant Filter Controls */}
        <div className="dashboard-filter-bar" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
          <select
            className="select"
            value={localRange}
            onChange={(e) => setLocalRange(e.target.value)}
            style={{ background: '#fff', color: '#0f172a', height: '36px', fontSize: '0.84rem', minWidth: '130px' }}
          >
            <option value="today">Today</option>
            <option value="week">This Week</option>
            <option value="month">This Month</option>
            <option value="lastmonth">Last Month</option>
            <option value="all">All Time</option>
            <option value="custom">Custom Range</option>
          </select>

          {localRange === 'custom' && (
            <>
              <input type="date" className="input" value={localFrom} onChange={e => setLocalFrom(e.target.value)} style={{ background: '#fff', color: '#0f172a', height: '36px', width: '135px' }} />
              <input type="date" className="input" value={localTo} onChange={e => setLocalTo(e.target.value)} style={{ background: '#fff', color: '#0f172a', height: '36px', width: '135px' }} />
            </>
          )}

          <select
            className="select"
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            style={{ background: '#fff', color: '#0f172a', height: '36px', fontSize: '0.84rem', maxWidth: '180px' }}
          >
            {courseOptions.map(c => (
              <option key={c} value={c}>{c === 'All' ? 'All Courses' : c}</option>
            ))}
          </select>

          <button
            type="button"
            className="btn sm"
            onClick={() => { clearDashboardCache(); if (onRefresh) onRefresh(); }}
            style={{ background: 'rgba(255,255,255,0.16)', color: '#fff', border: '1px solid rgba(255,255,255,0.3)', height: '36px' }}
          >
            Refresh
          </button>
        </div>
      </div>

      {/* 2. ACTIONABLE LIVE ALERTS (UNASSIGNED LEADS, 5-DAY ABSENCE & DAILY FEE DUE) */}
      {canSeeEnquiries && metrics.unassignedActiveCount > 0 && (
        <div
          className="card"
          role="alert"
          style={{
            padding: '12px 16px',
            borderLeft: '4px solid #f59e0b',
            background: '#fffbeb',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ color: '#92400e', fontSize: '0.9rem' }}>
            <b>⚠️ {metrics.unassignedActiveCount} Unassigned Active Lead{metrics.unassignedActiveCount === 1 ? '' : 's'}</b> — assign a counselor so follow-ups are not missed.
          </div>
          <button
            type="button"
            className="btn sm"
            onClick={() => onDrillIntoTable ? onDrillIntoTable({ dashboardCategory: 'unassigned' }) : (onNavigate && onNavigate('table'))}
          >
            View Unassigned →
          </button>
        </div>
      )}
      {canSeeStudents && !isTeacher && (metrics.unassignedFacultyActiveEnr > 0 || metrics.unassignedBatchActiveEnr > 0) && (
        <div
          className="card"
          role="alert"
          style={{
            padding: '12px 16px',
            borderLeft: '4px solid #d97706',
            background: '#fffbeb',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ color: '#92400e', fontSize: '0.9rem' }}>
            <b>⚠️ Active Enrollments Not Assigned:</b> {metrics.unassignedFacultyActiveEnr} without Faculty &bull; {metrics.unassignedBatchActiveEnr} without Batch — assign them so students appear in faculty logins &amp; attendance.
          </div>
          <button
            type="button"
            className="btn sm"
            onClick={() => onNavigate && onNavigate('students')}
          >
            Review Enrollments →
          </button>
        </div>
      )}
      {canSeeStudentAttendance && <AbsentAlertsPanel onToast={onToast} minDays={5} />}
      {canSeePayments && <DailyFeeDuePanel onToast={onToast} compact={true} onRecordPayment={onRecordPayment} onRefresh={onRefresh} students={students} enrollments={enrollments} />}

      {/* 3. EXECUTIVE KPI ROW (CLICKABLE CARDS) */}
      <div className="dash-kpi-grid-v2">
        {(canSeeStudents || isTeacher) && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate(isTeacher ? 'student-attendance' : 'students')} style={{ borderTop: '3px solid #8b5cf6', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Active Students &amp; Seats</div>
            <div className="dash-kpi-value" style={{ color: '#6d28d9' }}>
              {metrics.activeStu}{' '}
              <span style={{ fontSize: '0.86rem', fontWeight: 600, color: '#64748b' }}>
                ({metrics.activeEnr} active courses)
              </span>
            </div>
            <div className="dash-kpi-sub">
              +{metrics.newAdmissionsMonth} this month &bull; {summaryData?.students?.feePendingCount ?? metrics.feePendingCount} fee due now &bull; {metrics.completedEnr} completed &bull; {metrics.droppedEnr} dropped
            </div>
          </div>
        )}

        {canSeePayments && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('payments')} style={{ borderTop: '3px solid #10b981', cursor: 'pointer' }}>
            <div className="dash-kpi-label">{localRange === 'month' ? 'Monthly Fee Collection (This Month)' : 'Fee Collection (Selected Period)'}</div>
            {localRange === 'month' && summaryData?.finance ? (
              <>
                <div className="dash-kpi-value" style={{ color: '#047857' }}>
                  ₹{Math.round(summaryData.finance.monthIncome).toLocaleString('en-IN')}
                  <span style={{
                    marginLeft: '8px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderRadius: '999px',
                    background: summaryData.finance.momDeltaPct >= 0 ? '#dcfce7' : '#fee2e2',
                    color: summaryData.finance.momDeltaPct >= 0 ? '#15803d' : '#b91c1c'
                  }}>
                    {summaryData.finance.momDeltaPct >= 0 ? `+${summaryData.finance.momDeltaPct}%` : `${summaryData.finance.momDeltaPct}%`} vs prev mo
                  </span>
                </div>
                <div className="dash-kpi-sub">
                  {summaryData.finance.monthIncomeCount} receipt(s) &bull; {summaryData.students?.feePendingCount ?? metrics.feePendingCount} due now (₹{Math.round(summaryData.students?.feePendingTotal ?? metrics.feePendingTotal).toLocaleString('en-IN')})
                  {Number(summaryData.students?.scheduleNotSetCount || 0) > 0 ? ` · ${summaryData.students.scheduleNotSetCount} sched. not set` : ''}
                </div>
              </>
            ) : (feeLoadError && fees.length === 0) ? (
              <>
                <div className="dash-kpi-value" style={{ color: '#b91c1c', fontSize: '1rem' }}>Unable to load</div>
                <div className="dash-kpi-sub" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>Fee data timed out.</span>
                  <button type="button" className="btn sm" onClick={(e) => { e.stopPropagation(); loadSummary(true); if (onRefresh) onRefresh(); }}>Retry</button>
                </div>
              </>
            ) : (loading && fees.length === 0 && summaryLoading) ? (
              <>
                <div className="skel" style={{ height: '28px', width: '60%', marginTop: '6px' }} />
                <div className="skel" style={{ height: '14px', width: '80%', marginTop: '8px' }} />
              </>
            ) : (
              <>
                <div className="dash-kpi-value" style={{ color: '#047857' }}>
                  ₹{Math.round(localRange === 'month' ? metrics.thisMonthFeesTotal : metrics.totalCollected).toLocaleString('en-IN')}
                  <span style={{
                    marginLeft: '8px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderRadius: '999px',
                    background: metrics.momDeltaPct >= 0 ? '#dcfce7' : '#fee2e2',
                    color: metrics.momDeltaPct >= 0 ? '#15803d' : '#b91c1c'
                  }}>
                    {metrics.momDeltaPct >= 0 ? `+${metrics.momDeltaPct}%` : `${metrics.momDeltaPct}%`} vs prev mo
                  </span>
                </div>
                <div className="dash-kpi-sub">
                  {localRange === 'month' ? metrics.thisMonthFeesCount : filteredFees.length} receipt(s) &bull; {summaryData?.students?.feePendingCount ?? metrics.feePendingCount} due now (₹{Math.round(summaryData?.students?.feePendingTotal ?? metrics.feePendingTotal).toLocaleString('en-IN')})
                  {Number(summaryData?.students?.scheduleNotSetCount || 0) > 0 ? ` · ${summaryData.students.scheduleNotSetCount} sched. not set` : ''}
                </div>
              </>
            )}
          </div>
        )}

        {isAdmin && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('expenses')} style={{ borderTop: '3px solid #ef4444', cursor: 'pointer' }}>
            <div className="dash-kpi-label">{localRange === 'month' ? 'Net Cashflow (This Month Actuals)' : 'Net Cashflow (Selected Period Actuals)'}</div>
            {localRange === 'month' && summaryData?.finance ? (
              <>
                <div className="dash-kpi-value" style={{ color: summaryData.finance.monthNetCashflow >= 0 ? '#0f172a' : '#b91c1c' }}>
                  ₹{Math.round(summaryData.finance.monthNetCashflow).toLocaleString('en-IN')}
                </div>
                <div className="dash-kpi-sub">
                  Income ₹{Math.round(summaryData.finance.monthIncome).toLocaleString('en-IN')} &minus; Paid ₹{Math.round(summaryData.finance.monthActualExpenses).toLocaleString('en-IN')}
                  {summaryData.finance.monthUpcomingPendingExpenses > 0 && (
                    <> &bull; Upcoming/Pending ₹{Math.round(summaryData.finance.monthUpcomingPendingExpenses).toLocaleString('en-IN')}</>
                  )}
                </div>
              </>
            ) : (feeLoadError && fees.length === 0) ? (
              <>
                <div className="dash-kpi-value" style={{ color: '#b91c1c', fontSize: '1rem' }}>Unable to load</div>
                <div className="dash-kpi-sub" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>Needs fee data to calculate cashflow.</span>
                  <button type="button" className="btn sm" onClick={(e) => { e.stopPropagation(); loadSummary(true); if (onRefresh) onRefresh(); }}>Retry</button>
                </div>
              </>
            ) : ((loading && fees.length === 0 && summaryLoading) || (extraLoading && extraData.expenses.length === 0)) ? (
              <>
                <div className="skel" style={{ height: '28px', width: '55%', marginTop: '6px' }} />
                <div className="skel" style={{ height: '14px', width: '80%', marginTop: '8px' }} />
              </>
            ) : (
              <>
                <div className="dash-kpi-value" style={{ color: (localRange === 'month' ? metrics.monthNetCashflow : metrics.netSurplus) >= 0 ? '#0f172a' : '#b91c1c' }}>
                  ₹{Math.round(localRange === 'month' ? metrics.monthNetCashflow : metrics.netSurplus).toLocaleString('en-IN')}
                </div>
                <div className="dash-kpi-sub">
                  Income ₹{Math.round(localRange === 'month' ? metrics.thisMonthFeesTotal : metrics.totalCollected).toLocaleString('en-IN')} &minus; Paid ₹{Math.round(localRange === 'month' ? metrics.thisMonthExpensesTotal : metrics.totalExpenses).toLocaleString('en-IN')}
                  {(localRange === 'month' ? metrics.thisMonthUpcomingExpensesTotal : metrics.totalUpcomingExpenses) > 0 && (
                    <> &bull; Upcoming/Pending ₹{Math.round(localRange === 'month' ? metrics.thisMonthUpcomingExpensesTotal : metrics.totalUpcomingExpenses).toLocaleString('en-IN')}</>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {canSeeEnquiries && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('table')} style={{ borderTop: '3px solid #2563eb', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Enquiry Conversion Funnel</div>
            <div className="dash-kpi-value" style={{ color: '#1d4ed8' }}>
              {metrics.totalEnq}{' '}
              <span style={{ fontSize: '0.9rem', fontWeight: 700, color: '#047857' }}>({metrics.conversionRate}% conv)</span>
            </div>
            <div className="dash-kpi-sub">
              {metrics.activePipelineEnq} active pipeline &bull; {metrics.overdueFollowUpsCount} overdue follow-ups
            </div>
          </div>
        )}

        {(isAdmin || hasMenuAccess(user, 'students') || hasMenuAccess(user, 'enquiries') || canSeeStudentAttendance) && (
          <div
            className="card dash-kpi-card"
            onClick={() => onNavigate && onNavigate(metrics.pendingOnlineAdmissionsCount > 0 ? 'online-admissions' : 'student-attendance')}
            style={{ borderTop: '3px solid #f59e0b', cursor: 'pointer' }}
          >
            <div className="dash-kpi-label">Admissions &amp; 5-Day Absent Alerts</div>
            <div className="dash-kpi-value" style={{ color: '#b45309', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'baseline' }}>
              <span>{metrics.pendingOnlineAdmissionsCount} Online</span>
              <span style={{ fontSize: '0.92rem', color: metrics.absentAlertState.markingIncomplete ? '#64748b' : (metrics.absent5DayCount > 0 ? '#b91c1c' : '#64748b') }}>
                &bull; {metrics.absentAlertState.displayValue === 'Not marked' ? 'Att. not marked' : `${metrics.absent5DayCount} Absent 5d+`}
              </span>
            </div>
            <div className="dash-kpi-sub">
              {metrics.attendanceKpis.hasMarks
                ? `${metrics.attendanceKpis.label} (${metrics.stuPresentToday}P / ${metrics.attendanceKpis.unmarked} unmarked)`
                : `Not marked today (${metrics.attendanceKpis.totalEnrolled} active enrolled)`}
            </div>
          </div>
        )}

        {isAdmin && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('attendance')} style={{ borderTop: '3px solid #06b6d4', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Staff Present Today</div>
            <div className="dash-kpi-value" style={{ color: '#0e7490' }}>
              {extraLoading ? '—' : `${metrics.staffPresentToday} / ${users.filter(u => u.isActive !== false).length || users.length || 0}`}
            </div>
            <div className="dash-kpi-sub">{extraLoading ? 'Loading tasks...' : `${metrics.pendingTasks} open staff tasks`}</div>
          </div>
        )}
      </div>

      {/* 4. ACTIONABLE CHARTS & INSIGHTS GRID */}
      <div className="dash-charts-grid-v2">
        {isAdmin && financeChartData.length > 0 && (
          <div className="card" style={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>6-Month Fee Collection vs Expenses</b>
              <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Financial Health</span>
            </div>
            <div style={{ width: '100%', height: '240px' }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={financeChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => `₹${Number(v).toLocaleString('en-IN')}`} />
                  <Bar dataKey="fees" name="Fees Collected" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expenses" name="Expenses" fill="#ef4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {topCoursesData.length > 0 && (
          <div className="card" style={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>Course Demand &amp; Status Breakdown</b>
              <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Active / Completed / Dropped</span>
            </div>
            <div style={{ width: '100%', height: '240px' }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topCoursesData} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis dataKey="name" type="category" width={92} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="Active" stackId="a" fill="#2563eb" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="Completed" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="Dropped" stackId="a" fill="#f97316" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {canSeeEnquiries && leadSourceConversionData.length > 0 && (
          <div className="card" style={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>Lead Source &amp; Conversion</b>
              <button type="button" className="btn sm" onClick={() => onNavigate && onNavigate('table')}>View Leads</button>
            </div>
            <div className="table-responsive tbl-scroll" style={{ maxHeight: '240px', overflowY: 'auto' }}>
              <table className="table" style={{ width: '100%', fontSize: '0.82rem', margin: 0 }}>
                <thead>
                  <tr>
                    <th>Channel</th>
                    <th style={{ textAlign: 'right' }}>Leads</th>
                    <th style={{ textAlign: 'right' }}>Confirmed</th>
                    <th style={{ textAlign: 'right' }}>Conv %</th>
                  </tr>
                </thead>
                <tbody>
                  {leadSourceConversionData.map(row => (
                    <tr key={row.source}>
                      <td style={{ fontWeight: 700 }}>{row.source}</td>
                      <td style={{ textAlign: 'right' }}>{row.leads}</td>
                      <td style={{ textAlign: 'right', color: '#047857', fontWeight: 700 }}>{row.confirmed}</td>
                      <td style={{ textAlign: 'right' }}>
                        <span className="pill" style={{ background: row.convPct >= 25 ? '#dcfce7' : '#f1f5f9', color: row.convPct >= 25 ? '#15803d' : '#475569' }}>
                          {row.convPct}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {canSeePayments && paymentModeData.length > 0 && !isAdmin && (
          <div className="card" style={{ padding: '16px 18px' }}>
            <b style={{ fontSize: '0.96rem', color: '#0f172a', display: 'block', marginBottom: '10px' }}>Payment Mode Split</b>
            <div style={{ width: '100%', height: '240px' }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={paymentModeData} dataKey="value" nameKey="name" outerRadius={80} label>
                    {paymentModeData.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                  </Pie>
                  <Tooltip formatter={(v) => `₹${Number(v).toLocaleString('en-IN')}`} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {/* 4a. COUNSELOR-WISE CONVERSION REPORT (Phase 3) */}
      {canSeeEnquiries && counselorConversionData.length > 0 && (
        <div className="card" style={{ padding: '16px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
            <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>Counselor-wise Conversion Report</b>
            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Leads, Demos/Visits, Admissions &amp; Overdue</span>
          </div>
          <div className="table-responsive" style={{ maxHeight: '260px', overflowY: 'auto' }}>
            <table style={{ width: '100%', fontSize: '0.84rem' }}>
              <thead>
                <tr>
                  <th>Counselor</th>
                  <th style={{ textAlign: 'right' }}>Leads</th>
                  <th style={{ textAlign: 'right' }}>Demos / Visits</th>
                  <th style={{ textAlign: 'right' }}>Admissions</th>
                  <th style={{ textAlign: 'right' }}>Overdue</th>
                  <th style={{ textAlign: 'right' }}>Conv %</th>
                </tr>
              </thead>
              <tbody>
                {counselorConversionData.map(row => (
                  <tr key={row.counselor}>
                    <td style={{ fontWeight: 700 }}>{row.counselor}</td>
                    <td style={{ textAlign: 'right' }}>{row.leads}</td>
                    <td style={{ textAlign: 'right' }}>{row.demos}</td>
                    <td style={{ textAlign: 'right', color: '#047857', fontWeight: 700 }}>{row.admissions}</td>
                    <td style={{ textAlign: 'right', color: row.overdue > 0 ? '#b91c1c' : '#64748b', fontWeight: row.overdue > 0 ? 700 : 400 }}>{row.overdue}</td>
                    <td style={{ textAlign: 'right' }}>
                      <span className="pill" style={{ background: row.convPct >= 25 ? '#dcfce7' : '#f1f5f9', color: row.convPct >= 25 ? '#15803d' : '#475569' }}>
                        {row.convPct}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4b. TODAY'S ACTION CENTER */}
      <div className="card" style={{ padding: '16px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
          <b style={{ fontSize: '0.98rem', color: '#0f172a' }}>Today&apos;s Action Center</b>
          <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Urgent daily items across Finance, Admissions, Attendance &amp; Tasks</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
          {canSeePayments && (
            <div
              onClick={() => onNavigate && onNavigate('payments')}
              style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #bbf7d0', background: '#f0fdf4', cursor: 'pointer' }}
            >
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#166534', textTransform: 'uppercase' }}>Fee Due Today</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#15803d', marginTop: '4px' }}>{metrics.feeDueTodayCount}</div>
              <div style={{ fontSize: '0.77rem', color: '#166534', marginTop: '2px' }}>{metrics.feeOverdueCount} overdue reminders pending</div>
            </div>
          )}
          {canSeeEnquiries && (
            <div
              onClick={() => onNavigate && onNavigate('table')}
              style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #fde68a', background: '#fffbeb', cursor: 'pointer' }}
            >
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#92400e', textTransform: 'uppercase' }}>Today&apos;s Follow-ups</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#b45309', marginTop: '4px' }}>{metrics.followUpsTodayCount}</div>
              <div style={{ fontSize: '0.77rem', color: '#92400e', marginTop: '2px' }}>{metrics.overdueFollowUpsCount} overdue in pipeline</div>
            </div>
          )}
          {canSeeStudentAttendance && (
            <div
              onClick={() => onNavigate && onNavigate('student-attendance')}
              style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #fecaca', background: '#fef2f2', cursor: 'pointer' }}
            >
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#991b1b', textTransform: 'uppercase' }}>5-Day Absent Students</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: metrics.absentAlertState.markingIncomplete && metrics.absent5DayCount === 0 ? '#475569' : '#b91c1c', marginTop: '4px' }}>
                {metrics.absentAlertState.displayValue}
              </div>
              <div style={{ fontSize: '0.77rem', color: metrics.absentAlertState.markingIncomplete && metrics.absent5DayCount === 0 ? '#64748b' : '#991b1b', marginTop: '2px' }}>
                {metrics.absentAlertState.subLabel}
              </div>
            </div>
          )}
          {canSeeTasks && (
            <div
              onClick={() => onNavigate && onNavigate('tasks')}
              style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #bfdbfe', background: '#eff6ff', cursor: 'pointer' }}
            >
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#1e40af', textTransform: 'uppercase' }}>Pending Tasks</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1d4ed8', marginTop: '4px' }}>{metrics.pendingTasks}</div>
              <div style={{ fontSize: '0.77rem', color: '#1e40af', marginTop: '2px' }}>Tap to review assigned staff tasks</div>
            </div>
          )}
        </div>
      </div>

      {/* 5. FACULTY & BATCH UTILIZATION + UPCOMING EVENTS ROW */}
      <div className="dash-charts-grid-v2">
        {canSeeBatches && (
          <div className="card" style={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>
                {isTeacher ? 'My Active Batches' : `Faculty & Active/Upcoming Batches (${visibleBatches.length} of ${extraData.batches.length} total)`}
              </b>
              <button type="button" className="btn sm" onClick={() => onNavigate && onNavigate('batches')}>View All</button>
            </div>
            {facultyUtilizationData.length > 0 && !isTeacher && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
                {facultyUtilizationData.map(f => (
                  <span key={f.name} className="pill" style={{ background: '#f1f5f9', color: '#1e293b', border: '1px solid #cbd5e1', fontSize: '0.75rem' }}>
                    <strong>{f.name}:</strong>&nbsp;{f.activeStudents} active ({f.totalActiveSeats} seats · {f.batches} batch{f.batches === 1 ? '' : 'es'})
                  </span>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '220px', overflowY: 'auto' }}>
              {visibleBatches.length === 0 ? (
                <div style={{ color: '#64748b', fontSize: '0.85rem' }}>No active batches found.</div>
              ) : visibleBatches.slice(0, 8).map(b => (
                <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', gap: '8px', flexWrap: 'wrap' }}>
                  <div>
                    <b style={{ fontSize: '0.86rem', color: '#0f172a' }}>{b.course_name || b.batch_name}</b>
                    <div style={{ fontSize: '0.76rem', color: '#64748b' }}>
                      {b.batch_time} &bull; {b.instructor_name || 'Unassigned'}
                    </div>
                  </div>
                  <span style={{ background: '#e0f2fe', color: '#0369a1', fontWeight: 700, fontSize: '0.75rem', padding: '2px 8px', borderRadius: '999px' }}>
                    {b.student_count || 0} Active
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="card" style={{ padding: '16px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
            <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>Quick Actions &amp; Upcoming Events</b>
            <button type="button" className="btn sm" onClick={() => onNavigate && onNavigate('calendar')}>Calendar</button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
            {canSeeStudentAttendance && (
              <button type="button" className="btn sm primary" onClick={() => onNavigate && onNavigate('student-attendance')}>
                Mark Student Attendance
              </button>
            )}
            {canSeePayments && (
              <button type="button" className="btn sm" onClick={() => onNavigate && onNavigate('payments')}>
                Collect Fee
              </button>
            )}
            {canSeeEnquiries && onGoToNewLead && (
              <button type="button" className="btn sm" onClick={onGoToNewLead}>
                + New Enquiry
              </button>
            )}
            {canSeeTasks && (
              <button type="button" className="btn sm" onClick={() => onNavigate && onNavigate('tasks')}>
                Tasks ({metrics.pendingTasks})
              </button>
            )}
          </div>
          {extraData.calendarEvents.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {extraData.calendarEvents.slice(0, 4).map(ev => (
                <div key={ev.id} style={{ fontSize: '0.82rem', padding: '6px 10px', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                  <b>{ev.title}</b> <span style={{ color: '#64748b' }}>— {ev.event_date}</span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: '0.83rem', color: '#64748b' }}>No upcoming calendar events scheduled.</div>
          )}
        </div>
      </div>

      {/* 6. EXPANDABLE ADMISSIONS / ENQUIRY DEEP-DIVE (ADMIN & COUNSELOR ONLY) */}
      {canSeeEnquiries && (
        <div className="card" style={{ padding: '14px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>Enquiry &amp; Lead Source Analytics</b>
              <div style={{ fontSize: '0.78rem', color: '#64748b' }}>Detailed breakdown by lead source, status pipeline, and counselor performance</div>
            </div>
            <button type="button" className="btn sm primary" onClick={() => setShowEnquiryDeepDive(v => !v)}>
              {showEnquiryDeepDive ? 'Hide Analytics' : 'Open Enquiry Analytics'}
            </button>
          </div>
          {showEnquiryDeepDive && (
            <div style={{ marginTop: '14px' }}>
              <EnquiryDashboard
                enquiries={enquiries}
                loading={loading}
                dashRangeKind={localRange}
                dashFrom={localFrom}
                dashTo={localTo}
                showTrendRangeFilters={true}
                showRecentLeads={true}
                onOpenEdit={onOpenEdit}
                onConfirmAdmission={onConfirmAdmission}
                onDrillIntoTable={onDrillIntoTable}
                onGoToNewLead={onGoToNewLead}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
