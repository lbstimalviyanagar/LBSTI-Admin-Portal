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
  isPendingFU,
  fmtDay,
  fmtShort,
  parseDate
} from '../utils/helpers';
import { hasMenuAccess } from '../utils/permissions';

let dashboardCache = null;
let dashboardCacheTime = 0;
const CACHE_TTL_MS = 60000;

const NON_ACTIONABLE_ENQ = new Set([
  'verification',
  'admission confirmed',
  'confirmed',
  'lost / closed',
  'dropped',
  'closed'
]);

const CHART_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4'];

function normalizeDashboardRecords(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

export function clearDashboardCache() {
  dashboardCache = null;
  dashboardCacheTime = 0;
}

export default function DashboardPage({
  user,
  enquiries = [],
  fees = [],
  students = [],
  enrollments = [],
  users = [],
  loading = false,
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
  const [extraData, setExtraData] = useState({
    expenses: [],
    attendance: [],
    studentAttendance: [],
    batches: [],
    tasks: [],
    courses: [],
    calendarEvents: []
  });
  const [extraLoading, setExtraLoading] = useState(true);
  const [extraLoadError, setExtraLoadError] = useState('');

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

  useEffect(() => {
    let isMounted = true;
    if (dashboardCache && (Date.now() - dashboardCacheTime < CACHE_TTL_MS)) {
      setExtraData(dashboardCache);
      setExtraLoading(false);
      return;
    }

    const fetchExtras = async () => {
      if (isStudent) {
        if (isMounted) setExtraLoading(false);
        return;
      }
      setExtraLoading(true);
      setExtraLoadError('');
      try {
        const results = await Promise.allSettled([
          canSeeExpenses ? api.getExpenses() : Promise.resolve([]),
          hasMenuAccess(user, 'attendance') ? api.getAttendance({ date: todayStr }) : Promise.resolve([]),
          canSeeStudentAttendance ? api.getStudentAttendance({ date: todayStr }) : Promise.resolve([]),
          canSeeBatches ? api.getBatches() : Promise.resolve([]),
          canSeeTasks ? api.getTasks() : Promise.resolve([]),
          api.getCourses(),
          api.getCalendarEvents({ upcoming: true, limit: 6 })
        ]);

        const nextData = {
          expenses: results[0].status === 'fulfilled' ? normalizeDashboardRecords(results[0].value) : [],
          attendance: results[1].status === 'fulfilled' ? normalizeDashboardRecords(results[1].value) : [],
          studentAttendance: results[2].status === 'fulfilled' ? normalizeDashboardRecords(results[2].value) : [],
          batches: results[3].status === 'fulfilled' ? normalizeDashboardRecords(results[3].value) : [],
          tasks: results[4].status === 'fulfilled' ? normalizeDashboardRecords(results[4].value) : [],
          courses: results[5].status === 'fulfilled' ? normalizeDashboardRecords(results[5].value) : [],
          calendarEvents: results[6].status === 'fulfilled' ? normalizeDashboardRecords(results[6].value) : []
        };

        if (isMounted) {
          dashboardCache = nextData;
          dashboardCacheTime = Date.now();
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
  }, [isAdmin, isStudent, canSeeExpenses, canSeeStudentAttendance, canSeeBatches, canSeeTasks, refreshKey, todayStr]);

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
      const d = parseDate(f.paymentDate || f.payment_date || f.createdAt || f.created_at);
      if (!d) return localRange === 'all';
      return (!activeRange.start || d >= activeRange.start) && (!activeRange.end || d < activeRange.end);
    });
  }, [fees, activeRange, courseFilter, localRange]);

  const filteredExpenses = useMemo(() => {
    return extraData.expenses.filter(ex => {
      const d = parseDate(ex.expense_date || ex.date || ex.created_at);
      if (!d) return localRange === 'all';
      return (!activeRange.start || d >= activeRange.start) && (!activeRange.end || d < activeRange.end);
    });
  }, [extraData.expenses, activeRange, localRange]);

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

  // Core KPIs
  const metrics = useMemo(() => {
    const totalCollected = filteredFees.reduce((s, f) => s + (Number(f.amount) || 0), 0);
    const totalExpenses = filteredExpenses.reduce((s, ex) => s + (Number(ex.amount) || 0), 0);
    const netSurplus = totalCollected - totalExpenses;

    const totalEnq = filteredEnquiries.length;
    const confirmedEnq = filteredEnquiries.filter(e => {
      const st = String(e.status || '').trim().toLowerCase();
      return st === 'confirmed' || st === 'admission confirmed';
    }).length;
    const conversionRate = totalEnq > 0 ? Math.round((confirmedEnq / totalEnq) * 100) : 0;

    const priorityFollowUps = enquiries.filter(e =>
      isPendingFU(e) && !NON_ACTIONABLE_ENQ.has(String(e.status || '').trim().toLowerCase())
    ).length;

    const activeEnr = filteredEnrollments.filter(e => String(e.status || 'Active').trim().toLowerCase() === 'active').length;
    const completedEnr = filteredEnrollments.filter(e => String(e.status || '').trim().toLowerCase() === 'completed').length;
    const droppedEnr = filteredEnrollments.filter(e => String(e.status || '').trim().toLowerCase() === 'dropped').length;
    const activeStu = students.filter(s => String(s.status || 'Active').trim().toLowerCase() === 'active').length;

    const todayStuAtt = extraData.studentAttendance.filter(a => String(a.date || '').slice(0, 10) === todayStr);
    const stuPresentToday = todayStuAtt.filter(a => a.status === 'Present').length;
    const stuAbsentToday = todayStuAtt.filter(a => a.status === 'Absent').length;

    const todayStaffAtt = extraData.attendance.filter(a => String(a.date || '').slice(0, 10) === todayStr);
    const staffPresentToday = todayStaffAtt.filter(a => a.status === 'Present' || a.clock_in).length;

    const pendingTasks = extraData.tasks.filter(t => String(t.status || '').toLowerCase() !== 'completed').length;

    return {
      totalCollected,
      totalExpenses,
      netSurplus,
      totalEnq,
      confirmedEnq,
      conversionRate,
      priorityFollowUps,
      activeEnr,
      completedEnr,
      droppedEnr,
      activeStu,
      stuPresentToday,
      stuAbsentToday,
      staffPresentToday,
      pendingTasks
    };
  }, [filteredFees, filteredExpenses, filteredEnquiries, enquiries, filteredEnrollments, students, extraData, todayStr]);

  // Top Courses Chart (Active Enrollments)
  const topCoursesData = useMemo(() => {
    const map = {};
    filteredEnrollments
      .filter(e => String(e.status || 'Active').trim().toLowerCase() === 'active')
      .forEach(e => {
        const c = String(e.course || 'Other').replace(/\s*\([^)]*\)/, '').trim();
        map[c] = (map[c] || 0) + 1;
      });
    return Object.entries(map)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [filteredEnrollments]);

  // Monthly Revenue vs Expenses Chart (Admin only)
  const financeChartData = useMemo(() => {
    if (!isAdmin) return [];
    const byMonth = {};
    fees.forEach(f => {
      const m = String(f.paymentDate || f.payment_date || '').slice(0, 7);
      if (!m) return;
      if (!byMonth[m]) byMonth[m] = { month: m, fees: 0, expenses: 0 };
      byMonth[m].fees += Number(f.amount || 0);
    });
    extraData.expenses.forEach(ex => {
      const m = String(ex.expense_date || ex.date || '').slice(0, 7);
      if (!m) return;
      if (!byMonth[m]) byMonth[m] = { month: m, fees: 0, expenses: 0 };
      byMonth[m].expenses += Number(ex.amount || 0);
    });
    return Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month)).slice(-6);
  }, [isAdmin, fees, extraData.expenses]);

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

      {/* 2. ACTIONABLE LIVE ALERTS (5-DAY ABSENCE & DAILY FEE DUE) */}
      {canSeeStudentAttendance && <AbsentAlertsPanel onToast={onToast} minDays={5} />}
      {canSeePayments && <DailyFeeDuePanel onToast={onToast} compact={true} onRecordPayment={onRecordPayment} onRefresh={onRefresh} />}

      {/* 3. ROLE-BASED KPI CARDS */}
      <div className="dash-kpi-grid-v2">
        {canSeePayments && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('payments')} style={{ borderTop: '3px solid #10b981', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Fee Collected</div>
            <div className="dash-kpi-value" style={{ color: '#047857' }}>₹{Math.round(metrics.totalCollected).toLocaleString('en-IN')}</div>
            <div className="dash-kpi-sub">{filteredFees.length} payment receipt(s) in range</div>
          </div>
        )}

        {isAdmin && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('expenses')} style={{ borderTop: '3px solid #ef4444', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Expenses &amp; Net Surplus</div>
            <div className="dash-kpi-value" style={{ color: metrics.netSurplus >= 0 ? '#0f172a' : '#b91c1c' }}>
              ₹{Math.round(metrics.netSurplus).toLocaleString('en-IN')}
            </div>
            <div className="dash-kpi-sub">Expenses: ₹{Math.round(metrics.totalExpenses).toLocaleString('en-IN')}</div>
          </div>
        )}

        {canSeeEnquiries && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('table')} style={{ borderTop: '3px solid #2563eb', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Admissions Funnel</div>
            <div className="dash-kpi-value" style={{ color: '#1d4ed8' }}>{metrics.totalEnq} <span style={{ fontSize: '0.9rem', fontWeight: 600, color: '#047857' }}>({metrics.conversionRate}% conv)</span></div>
            <div className="dash-kpi-sub">{metrics.confirmedEnq} confirmed &bull; {metrics.priorityFollowUps} pending follow-ups</div>
          </div>
        )}

        {(canSeeStudents || isTeacher) && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate(isTeacher ? 'student-attendance' : 'students')} style={{ borderTop: '3px solid #8b5cf6', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Active Students &amp; Enrollments</div>
            <div className="dash-kpi-value" style={{ color: '#6d28d9' }}>{metrics.activeStu} <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#64748b' }}>({metrics.activeEnr} active courses)</span></div>
            <div className="dash-kpi-sub">{metrics.completedEnr} completed &bull; {metrics.droppedEnr} dropped</div>
          </div>
        )}

        {canSeeStudentAttendance && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('student-attendance')} style={{ borderTop: '3px solid #f59e0b', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Today&apos;s Student Attendance</div>
            <div className="dash-kpi-value" style={{ color: '#b45309' }}>{metrics.stuPresentToday} Present</div>
            <div className="dash-kpi-sub">{metrics.stuAbsentToday} Absent today &bull; Tap to mark batch</div>
          </div>
        )}

        {isAdmin && (
          <div className="card dash-kpi-card" onClick={() => onNavigate && onNavigate('attendance')} style={{ borderTop: '3px solid #06b6d4', cursor: 'pointer' }}>
            <div className="dash-kpi-label">Staff Present Today</div>
            <div className="dash-kpi-value" style={{ color: '#0e7490' }}>{metrics.staffPresentToday} / {users.length || 8}</div>
            <div className="dash-kpi-sub">{metrics.pendingTasks} open staff tasks</div>
          </div>
        )}
      </div>

      {/* 4. VISUAL INSIGHTS (ADMIN: FINANCE + COURSES | COUNSELOR/TEACHER: COURSES + BATCHES) */}
      <div className="dash-charts-grid-v2">
        {isAdmin && financeChartData.length > 0 && (
          <div className="card" style={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>6-Month Fee Collection vs Expenses</b>
              <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Admin Only</span>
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
              <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>Active Students by Top Courses</b>
              <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Active Enrollments</span>
            </div>
            <div style={{ width: '100%', height: '240px' }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topCoursesData} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis dataKey="name" type="category" width={90} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Active Students" fill="#2563eb" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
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

      {/* 5. ACTIVE BATCHES & UPCOMING EVENTS ROW */}
      <div className="dash-charts-grid-v2">
        {canSeeBatches && (
          <div className="card" style={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>
                {isTeacher ? 'My Active Batches' : `Active Institute Batches (${visibleBatches.length})`}
              </b>
              <button type="button" className="btn sm" onClick={() => onNavigate && onNavigate('batches')}>View All</button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '250px', overflowY: 'auto' }}>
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
