import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Sidebar from './components/Sidebar';
import Topbar from './components/Topbar';
import MobileBottomNav from './components/MobileBottomNav';
import DashboardPage, { clearDashboardCache } from './pages/DashboardPage';
import NewEnquiryPage from './pages/NewEnquiryPage';
import EnquiriesPage from './pages/EnquiriesPage';
import MyDayPage from './pages/MyDayPage';
import PaymentsPage from './pages/PaymentsPage';
import ExpensesPage from './pages/ExpensesPage';
import StudentsPage from './pages/StudentsPage';
import LoginPage from './pages/LoginPage';
import UserManagementPage from './pages/UserManagementPage';
import AttendancePage from './pages/AttendancePage';
import CourseContentPage from './pages/CourseContentPage';
import StudentAttendancePage from './pages/StudentAttendancePage';
import SocialPlannerPage from './pages/SocialPlannerPage';
import BlogManagerPage from './pages/BlogManagerPage';
import CalendarPage from './pages/CalendarPage';
import StudentPortalPage from './pages/StudentPortalPage';
import TasksPage from './pages/TasksPage';
import BatchesPage from './pages/BatchesPage';
import OnlineAdmissionsPage from './pages/OnlineAdmissionsPage';
import EditLeadModal from './components/EditLeadModal';
import ConfirmDialog from './components/ConfirmDialog';
import SectionErrorBoundary from './components/SectionErrorBoundary';
import DailyReminder from './components/DailyReminder';
import DateRangeFilter from './components/DateRangeFilter';
import ToastContainer from './components/ToastContainer';
import GlobalQuickSearch from './components/GlobalQuickSearch';
import StudentFeeLedgerModal from './components/StudentFeeLedgerModal';
import Icon from './components/Icons';
import { computeEnquiryKpis } from './utils/kpis';
import { useAuth } from './hooks/useAuth';
import { useToast } from './hooks/useToast';
import api from './services/api';
import { getCachedRef, setCachedRef, clearCachedRef } from './utils/refCache';
import {
  COUNSELORS,
  ORG,
  canonicalCounselorName,
  normalizeLeadSource,
  STANDARDIZED_SOURCES,
  parseDate,
  dayDiff,
  sod,
  isPendingFU,
  STATUSES
} from './utils/helpers';
import { hasMenuAccess, getDefaultTabForUser } from './utils/permissions';

const VALID_TABS = [
  'dashboard',
  'my-day',
  'new',
  'table',
  'online-admissions',
  'payments',
  'expenses',
  'students',
  'student-attendance',
  'attendance',
  'calendar',
  'course-content',
  'social-planner',
  'blog-manager',
  'tasks',
  'batches',
  'users'
];

export default function App() {
  const { user, setUser, loading: authLoading, error: authError, retryAuth, logout } = useAuth();
  const { toasts, addToast } = useToast();

  const [enquiries, setEnquiries] = useState([]);
  const [fees, setFees] = useState([]);
  const [students, setStudents] = useState(() => getCachedRef('students')?.data || []);
  const [enrollments, setEnrollments] = useState(() => getCachedRef('enrollments')?.data || []);
  const [usersList, setUsersList] = useState([]);
  const [pendingAdmissionsList, setPendingAdmissionsList] = useState([]);
  const [pendingAdmissionsCount, setPendingAdmissionsCount] = useState(0);
  const [dueTodayFeesCount, setDueTodayFeesCount] = useState(0);
  const [dueFeeAlerts, setDueFeeAlerts] = useState([]);
  const [unmarkedBatchesCount, setUnmarkedBatchesCount] = useState(0);
  const [dueTasksCount, setDueTasksCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [feeLoadError, setFeeLoadError] = useState('');
  const [dashboardRefreshKey, setDashboardRefreshKey] = useState(0);
  const [paymentPrefill, setPaymentPrefill] = useState(null);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [quickLedgerTarget, setQuickLedgerTarget] = useState(null);
  const [quickAction, setQuickAction] = useState(null);

  // Modals & Dialogs (declared before keyboard/effect hooks to avoid TDZ errors)
  const [editLeadId, setEditLeadId] = useState(null);
  const [confirmDialogState, setConfirmDialogState] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Confirm',
    danger: false,
    success: false,
    onConfirm: () => {}
  });

  const initialExplicitHashRef = useRef((() => {
    try {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      return VALID_TABS.includes(hash) ? hash : '';
    } catch (e) {
      return '';
    }
  })());
  const roleLandedUserRef = useRef(null);

  const [tab, setTabState] = useState(() => {
    if (initialExplicitHashRef.current) return initialExplicitHashRef.current;
    return 'dashboard';
  });

  const setTab = useCallback((newTab) => {
    const nextTab = VALID_TABS.includes(newTab) ? newTab : 'dashboard';
    if (nextTab !== newTab) {
      console.warn(`Unknown dashboard section "${newTab}". Returning to Dashboard.`);
    }
    setTabState(prev => (prev !== nextTab ? nextTab : prev));
    try {
      localStorage.setItem('lbstimn_active_tab', nextTab);
      if (window.location.hash !== `#${nextTab}`) {
        window.location.hash = nextTab;
      }
    } catch (e) {}
  }, []);

  useEffect(() => {
    if (!user) return;
    try {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (!hash) {
        window.location.hash = tab;
      } else if (VALID_TABS.includes(hash) && hash !== tab) {
        setTabState(hash);
      }
    } catch (e) {}
  }, [tab, user]);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (VALID_TABS.includes(hash)) {
        setTabState(prev => (prev !== hash ? hash : prev));
        try { localStorage.setItem('lbstimn_active_tab', hash); } catch (e) {}
      } else {
        setTab(getDefaultTabForUser(user));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [setTab, user]);

  const userRole = user?.role ? String(user.role).toLowerCase() : '';
  const userId = user?.id || user?.sub;

  // Smart role landing when no explicit #hash route was requested
  useEffect(() => {
    if (!user || !userId) {
      roleLandedUserRef.current = null;
      return;
    }
    if (roleLandedUserRef.current === userId) return;
    roleLandedUserRef.current = userId;
    if (!initialExplicitHashRef.current) {
      setTab(getDefaultTabForUser(user));
    }
  }, [user, userId, setTab]);

  // Global Ctrl+K / Cmd+K quick search + Esc modal handler
  useEffect(() => {
    if (!user) return undefined;
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
        e.preventDefault();
        setQuickSearchOpen((v) => !v);
      } else if (e.key === 'Escape') {
        if (quickSearchOpen) {
          setQuickSearchOpen(false);
        } else if (confirmDialogState.isOpen) {
          setConfirmDialogState(prev => ({ ...prev, isOpen: false }));
        } else if (editLeadId) {
          setEditLeadId(null);
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [user, quickSearchOpen, confirmDialogState.isOpen, editLeadId]);

  useEffect(() => {
    if (!user) return;

    const TAB_PERMISSION_MAP = {
      dashboard: null, // Always allowed for logged in portal users
      'my-day': 'enquiries',
      new: 'enquiries',
      table: 'enquiries',
      'online-admissions': ['students', 'enquiries'],
      payments: 'payments',
      expenses: 'admin',
      students: 'students',
      'student-attendance': 'student_attendance',
      attendance: 'attendance',
      calendar: null,
      'course-content': 'course_content',
      'social-planner': 'social_planner',
      'blog-manager': null,
      tasks: 'tasks',
      batches: 'batches',
      users: 'admin'
    };

    const checkPerm = (perm) => {
      if (perm === null) return true;
      if (perm === 'admin') return userRole === 'admin';
      if (Array.isArray(perm)) return perm.some(p => hasMenuAccess(user, p));
      return hasMenuAccess(user, perm);
    };

    const requiredPermission = TAB_PERMISSION_MAP[tab];
    const isAllowed = userRole === 'student'
      ? tab === 'dashboard'
      : (tab === 'calendar' || tab === 'blog-manager')
        ? true
        : checkPerm(requiredPermission);

    if (!isAllowed) {
      const fallbackTabs = ['dashboard', 'attendance', 'student-attendance', 'batches', 'tasks', 'payments', 'students'];
      const nextAllowedTab = userRole === 'student' ? 'dashboard' : fallbackTabs.find(t => checkPerm(TAB_PERMISSION_MAP[t])) || 'dashboard';

      if (nextAllowedTab !== tab) {
        setTab(nextAllowedTab);
      }
    }
  }, [userRole, userId, tab, setTab]);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Dashboard time range filter
  const [dashRangeKind, setDashRangeKind] = useState('month');
  const [dashFrom, setDashFrom] = useState('');
  const [dashTo, setDashTo] = useState('');

  // Table filter & pagination state
  const [filterParams, setFilterParams] = useState({
    q: '',
    course: 'All',
    source: 'All',
    counselor: 'All',
    status: 'All',
    dashboardCategory: 'all',
    dateKind: 'all',
    from: '',
    to: '',
    sort: { key: 'createdAt', dir: 'desc' },
    page: 1,
    size: 10
  });

  const dataLoadedRef = useRef(false);
  const loadedDomainsRef = useRef(new Set());
  const inflightDomainsRef = useRef(new Map());

  const getDomainsForTab = useCallback((targetTab) => {
    const t = String(targetTab || 'dashboard');
    if (t === 'dashboard') return ['enquiries', 'fees', 'students', 'users', 'admissions', 'tasks', 'feeDues'];
    if (t === 'new' || t === 'table') return ['enquiries', 'admissions', 'feeDues'];
    if (t === 'online-admissions') return ['admissions'];
    if (t === 'payments') return ['fees', 'students', 'enquiries', 'feeDues'];
    if (t === 'students') return ['students', 'feeDues'];
    if (t === 'batches') return ['students', 'enquiries', 'users'];
    if (t === 'expenses') return ['fees'];
    if (t === 'tasks') return ['users', 'students', 'tasks'];
    if (t === 'attendance' || t === 'users') return ['users'];
    // blog-manager, social-planner, course-content, calendar, student-attendance manage their own endpoints
    return ['admissions', 'feeDues'];
  }, []);

  // Lazy domain loader (supports per-tab on-demand fetching and full Refresh)
  const loadData = useCallback(async (silent = false, options = {}) => {
    const {
      domains = null,
      force = domains === null
    } = options;

    if (userRole === 'student') {
      dataLoadedRef.current = true;
      setEnquiries([]);
      setFees([]);
      setStudents([]);
      setEnrollments([]);
      setUsersList([]);
      setLoadError('');
      setFeeLoadError('');
      return;
    }

    const allDomains = ['enquiries', 'fees', 'students', 'users', 'admissions', 'tasks', 'feeDues'];
    const targetDomains = Array.isArray(domains) && domains.length ? domains : allDomains;
    const pendingDomains = targetDomains.filter((d) => force || !loadedDomainsRef.current.has(d));

    if (pendingDomains.length === 0) {
      dataLoadedRef.current = true;
      return;
    }

    const cachedStudents = getCachedRef('students');
    const cachedEnrollments = getCachedRef('enrollments');
    if (cachedStudents?.data?.length) setStudents(prev => (prev.length ? prev : cachedStudents.data));
    if (cachedEnrollments?.data?.length) setEnrollments(prev => (prev.length ? prev : cachedEnrollments.data));

    const hasCachedRef = !!(cachedStudents?.data?.length || cachedEnrollments?.data?.length);
    if (!silent && !(hasCachedRef && pendingDomains.length === 1 && pendingDomains[0] === 'students')) {
      setLoading(true);
    }
    setLoadError('');
    setFeeLoadError('');

    try {
      const fetchResult = async (key, fetcher) => {
        if (!force && inflightDomainsRef.current.has(key)) {
          return inflightDomainsRef.current.get(key);
        }
        const promise = (async () => {
          try {
            const data = await fetcher();
            loadedDomainsRef.current.add(key);
            return { data, error: null };
          } catch (error) {
            return { data: key === 'feeDues' ? null : [], error };
          } finally {
            inflightDomainsRef.current.delete(key);
          }
        })();
        inflightDomainsRef.current.set(key, promise);
        return promise;
      };

      const want = (name) => pendingDomains.includes(name);
      const isAdminUser = userRole === 'admin';
      const canEnquiries = isAdminUser || hasMenuAccess(user, 'enquiries');
      const canPayments = isAdminUser || hasMenuAccess(user, 'payments');
      const canStudents = isAdminUser || hasMenuAccess(user, 'students') || hasMenuAccess(user, 'payments') || hasMenuAccess(user, 'student_attendance') || hasMenuAccess(user, 'batches');
      const canAdm = isAdminUser || hasMenuAccess(user, 'students') || hasMenuAccess(user, 'enquiries');
      const canTasks = isAdminUser || hasMenuAccess(user, 'tasks');
      const canAtt = isAdminUser || hasMenuAccess(user, 'student_attendance');

      const [enquiryResult, feeResult, studentResult, enrollmentResult, usersResult, pendingAdmResult, tasksResult, feeDueResult, unmarkedAttResult] = await Promise.all([
        (want('enquiries') && canEnquiries) ? fetchResult('enquiries', () => api.getEnquiries()) : Promise.resolve(null),
        (want('fees') && canPayments) ? fetchResult('fees', () => api.getFees()) : Promise.resolve(null),
        (want('students') && canStudents) ? fetchResult('students', () => api.getStudents()) : Promise.resolve(null),
        (want('students') && canStudents) ? fetchResult('enrollments', () => api.getEnrollments()) : Promise.resolve(null),
        (want('users') && isAdminUser) ? fetchResult('users', () => api.getUsers()) : Promise.resolve(null),
        (want('admissions') && canAdm) ? fetchResult('admissions', () => api.getOnlineAdmissions('Pending Approval')) : Promise.resolve(null),
        (want('tasks') && canTasks) ? fetchResult('tasks', () => api.getTasks()) : Promise.resolve(null),
        (want('feeDues') && canPayments) ? fetchResult('feeDues', () => api.getDailyDueFeeReminders()) : Promise.resolve(null),
        (canAtt && isAdminUser && typeof api.getUnmarkedBatches === 'function') ? fetchResult('unmarkedBatches', () => api.getUnmarkedBatches()) : Promise.resolve(null)
      ]);

      const coreResults = [enquiryResult, feeResult, studentResult, enrollmentResult, usersResult].filter(Boolean);
      if (coreResults.some(result => result.error?.code === 401)) {
        logout();
        return;
      }

      if (enquiryResult && !enquiryResult.error) setEnquiries(enquiryResult.data);
      if (feeResult) {
        if (!feeResult.error) {
          setFees(feeResult.data);
          setFeeLoadError('');
        } else if (feeResult.error.code !== 403) {
          setFeeLoadError(feeResult.error.message || "Couldn't load payment records.");
        }
      }
      if (studentResult && !studentResult.error) {
        setStudents(studentResult.data);
        if (Array.isArray(studentResult.data) && studentResult.data.length > 0) setCachedRef('students', studentResult.data);
      }
      if (enrollmentResult && !enrollmentResult.error) {
        setEnrollments(enrollmentResult.data);
        if (Array.isArray(enrollmentResult.data) && enrollmentResult.data.length > 0) setCachedRef('enrollments', enrollmentResult.data);
      }
      if (usersResult && !usersResult.error) setUsersList(usersResult.data);
      if (pendingAdmResult && !pendingAdmResult.error) {
        const admList = Array.isArray(pendingAdmResult.data) ? pendingAdmResult.data : [];
        setPendingAdmissionsList(admList);
        setPendingAdmissionsCount(admList.length);
      }
      if (feeDueResult && !feeDueResult.error) {
        const dueTodayList = Array.isArray(feeDueResult?.data?.dueToday) ? feeDueResult.data.dueToday : [];
        const overdueList = Array.isArray(feeDueResult?.data?.overdue) ? feeDueResult.data.overdue : [];
        const instAlertList = Array.isArray(feeDueResult?.data?.installmentAlerts) ? feeDueResult.data.installmentAlerts : [];
        const combinedDueAlerts = [...instAlertList, ...dueTodayList, ...overdueList].filter((item, idx, arr) => {
          if (!item) return false;
          const k = `${item.sourceType || 'enr'}-${item.installmentId || item.enrollmentId || item.studentId}-${item.dueDate || ''}`;
          return arr.findIndex(x => `${x?.sourceType || 'enr'}-${x?.installmentId || x?.enrollmentId || x?.studentId}-${x?.dueDate || ''}` === k) === idx;
        });
        setDueFeeAlerts(combinedDueAlerts);
        setDueTodayFeesCount(Number(feeDueResult?.data?.summary?.dueTodayCount || 0));
      }
      if (unmarkedAttResult && !unmarkedAttResult.error && unmarkedAttResult.data) {
        setUnmarkedBatchesCount(Number(unmarkedAttResult.data.unmarkedBatchCount || 0));
      }
      if (tasksResult && !tasksResult.error) {
        const tasksList = Array.isArray(tasksResult.data) ? tasksResult.data : [];
        const todayEnd = new Date();
        todayEnd.setHours(23, 59, 59, 999);
        const dueCount = tasksList.filter((t) => {
          if (!t || typeof t !== 'object') return false;
          const st = String(t.status || '').trim().toLowerCase();
          if (st === 'completed' || st === 'submitted' || st === 'cancelled') return false;
          const rawDeadline = t.submissionDeadline || t.submission_deadline || t.deadline || t.dueDate;
          if (!rawDeadline) return false;
          const d = new Date(String(rawDeadline).includes('T') ? rawDeadline : String(rawDeadline).replace(' ', 'T'));
          if (Number.isNaN(d.getTime())) return false;
          return d.getTime() <= todayEnd.getTime();
        }).length;
        setDueTasksCount(dueCount);
      }

      const loadFailures = coreResults
        .map(result => result.error)
        .filter(error => error && error.code !== 403);
      if (loadFailures.length > 0) {
        const uniqueMsgs = Array.from(new Set(loadFailures.map(error => String(error.message || "Couldn't load data from the server.").trim()).filter(Boolean)));
        setLoadError(uniqueMsgs.join(" "));
      }
      dataLoadedRef.current = true;
    } catch (err) {
      console.error('Lazy data load error:', err);
      if (err.code === 401) {
        logout();
      } else {
        setLoadError(err.message || "Couldn't load data from the server.");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [logout, userRole, user]);

  const refreshDashboard = useCallback(() => {
    clearDashboardCache();
    clearCachedRef();
    loadedDomainsRef.current.clear();
    setDashboardRefreshKey(value => value + 1);
    return loadData(false, { force: true });
  }, [loadData]);

  // Lazy-load only the active tab's data domains on login & tab switch
  useEffect(() => {
    if (!userId) return;
    const needed = getDomainsForTab(tab);
    loadData(!dataLoadedRef.current ? false : true, { domains: needed, force: false });
  }, [userId, tab, getDomainsForTab, loadData]);

  // Warm search index if GlobalQuickSearch opens
  useEffect(() => {
    if (!userId || !quickSearchOpen) return;
    loadData(true, { domains: ['enquiries', 'students', 'fees'], force: false });
  }, [userId, quickSearchOpen, loadData]);

  // Background idle warmup for bell alerts and sidebar counters (skip already loaded / in-flight domains)
  useEffect(() => {
    if (!userId || userRole === 'student') return undefined;
    const timer = setTimeout(() => {
      const candidates = ['admissions', 'feeDues', 'tasks', 'enquiries'].filter(
        d => !loadedDomainsRef.current.has(d) && !inflightDomainsRef.current.has(d)
      );
      if (candidates.length > 0) {
        loadData(true, { domains: candidates, force: false });
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [userId, userRole, loadData]);

  // Handle Logout
  const handleLogout = () => {
    dataLoadedRef.current = false;
    loadedDomainsRef.current.clear();
    inflightDomainsRef.current.clear();
    roleLandedUserRef.current = null;
    clearDashboardCache();
    clearCachedRef();
    logout();
    setEnquiries([]);
    setFees([]);
    setStudents([]);
    setEnrollments([]);
    addToast("Logged out successfully");
  };

  // Create Enquiry Handler
  const handleCreateEnquiry = async (data) => {
    try {
      const created = await api.createEnquiry(data);
      if (created) {
        setEnquiries(prev => [created, ...prev]);
      } else {
        await loadData(true);
      }
      addToast("Lead added successfully.");
      setTab('table');
    } catch (err) {
      addToast(err.message || "Failed to create lead.", true);
      throw err;
    }
  };

  // Update Enquiry Handler
  const handleUpdateEnquiry = async (id, patch) => {
    try {
      const updated = await api.updateEnquiry(id, patch);
      setEnquiries(prev => prev.map(e => (String(e.id) === String(id) ? { ...e, ...patch, ...updated } : e)));
      addToast("Lead updated successfully.");
      setEditLeadId(null);
    } catch (err) {
      addToast(err.message || "Failed to update lead.", true);
      throw err;
    }
  };

  // Delete Enquiry Handler
  const handleDeleteEnquiry = (id) => {
    const lead = enquiries.find(e => String(e.id) === String(id));
    setConfirmDialogState({
      isOpen: true,
      title: "Delete this lead?",
      message: `This permanently removes ${lead?.name || 'this lead'} and all associated notes and fees.`,
      confirmText: "Delete lead",
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteEnquiry(id);
          setEnquiries(prev => prev.filter(e => String(e.id) !== String(id)));
          setFees(prev => prev.filter(f => String(f.enquiryId) !== String(id)));
          setEditLeadId(null);
          addToast("Lead deleted successfully.");
        } catch (err) {
          addToast(err.message || "Failed to delete lead.", true);
        } finally {
          setConfirmDialogState(prev => ({ ...prev, isOpen: false }));
        }
      }
    });
  };

  // Confirm Admission Handler
  const handleConfirmAdmission = (id) => {
    const lead = enquiries.find(e => String(e.id) === String(id));
    if (!lead || lead.status === "Confirmed") return;

    setConfirmDialogState({
      isOpen: true,
      title: "Confirm admission?",
      message: `${lead.name || 'This student'} will be marked as Confirmed. Use this only after the admission is confirmed.`,
      confirmText: "Confirm admission",
      success: true,
      onConfirm: async () => {
        try {
          const res = await api.confirmEnquiry(id);
          setEnquiries(prev => prev.map(e => (String(e.id) === String(id) ? { ...e, ...(res || {}), status: "Confirmed" } : e)));
          addToast(`Admission confirmed for ${lead.name || 'student'}`);
        } catch (err) {
          addToast(err.message || "Failed to confirm admission.", true);
        } finally {
          setConfirmDialogState(prev => ({ ...prev, isOpen: false }));
        }
      }
    });
  };

  // Save Fee Payment Handler
  const handleSavePayment = async (payload) => {
    try {
      const created = await api.createFee(payload);
      if (created) {
        setFees(prev => [created, ...prev]);
      } else {
        const freshFees = await api.getFees();
        setFees(freshFees || []);
      }

      // Update student balance & auto-sync fee completion status in local state
      if (payload.outstandingBalance !== undefined) {
        const nextBal = Number(payload.outstandingBalance);
        const totalDueNum = Number(payload.totalCourseFeesDue || 0);
        const paidNum = Number(payload.amount || 0);
        const autoDone = nextBal <= 0 && (totalDueNum > 0 || paidNum > 0);

        setStudents(prev => prev.map(s => {
          if (String(s.id) === String(payload.enquiryId) || String(s.studentId) === String(payload.studentId)) {
            return {
              ...s,
              balance: nextBal,
              totalFees: Number(payload.totalCourseFeesDue || s.totalFees || 0),
              feeCompleted: autoDone ? true : s.feeCompleted
            };
          }
          return s;
        }));
        if (payload.studentId && autoDone) {
          setEnrollments(prev => prev.map(en => {
            if (String(en.studentId || '').toLowerCase() === String(payload.studentId || '').toLowerCase() &&
                (!payload.course || String(en.course || '').toLowerCase() === String(payload.course || '').toLowerCase() || payload.isBulkPayment)) {
              return { ...en, balance: 0, feeCompleted: true };
            }
            return en;
          }));
        }
        setEnquiries(prev => prev.map(e => {
          if (String(e.id) === String(payload.enquiryId)) {
            return { ...e, balance: nextBal };
          }
          return e;
        }));
      }

      // Silently refresh students, enrollments & due fee alerts to reflect backend auto-sync
      loadData(true);

      if (payload.outstandingBalance <= 0) {
        addToast("Fee payment recorded successfully. Balance Settled / Fee Completed ✓");
      } else {
        addToast(`Fee payment recorded. Outstanding balance: ₹${Number(payload.outstandingBalance).toLocaleString("en-IN")}`);
      }
    } catch (err) {
      addToast(err.message || "Failed to record payment.", true);
      throw err;
    }
  };

  // Update Fee Payment Handler
  const handleUpdatePayment = async (id, payload) => {
    try {
      const updated = await api.updateFee(id, payload);
      if (updated) {
        setFees(prev => prev.map(f => String(f.id) === String(id) ? updated : f));
      } else {
        const freshFees = await api.getFees();
        setFees(freshFees || []);
      }
      addToast("Fee payment updated successfully.");
      loadData(true);
      return updated;
    } catch (err) {
      addToast(err.message || "Failed to update payment.", true);
      throw err;
    }
  };

  // Void Fee Receipt Handler (Admin only — soft-cancels & recalculates balance; never hard-deletes)
  const handleDeletePayment = async (id, reason = '') => {
    try {
      const res = await api.voidFee(id, reason);
      if (res?.fee) {
        setFees(prev => prev.map(f => String(f.id) === String(id) ? res.fee : f));
      } else {
        setFees(prev => prev.map(f => String(f.id) === String(id) ? { ...f, status: 'Cancelled', isDeleted: true, cancelledReason: reason } : f));
      }
      clearDashboardCache();
      addToast(res?.message || "Receipt voided and moved to Audit View.");
      await loadData(true);
      return res;
    } catch (err) {
      addToast(err.message || "Failed to void receipt.", true);
      throw err;
    }
  };

  // Drill into table from charts
  const handleDrillIntoTable = (patch) => {
    setFilterParams(prev => ({
      ...prev,
      q: '',
      course: 'All',
      source: 'All',
      counselor: 'All',
      status: 'All',
      dashboardCategory: 'all',
      dateKind: dashRangeKind,
      from: dashFrom,
      to: dashTo,
      page: 1,
      ...patch
    }));
    setTab('table');
    if (patch.dashboardCategory && patch.dashboardCategory !== 'all') {
      addToast(`Filtered by ${patch.dashboardCategory}`);
    } else if (Object.keys(patch).length > 0) {
      addToast(`Filtered by ${Object.values(patch)[0]}`);
    }
  };

  // Block H: Session auto-logout after 45 minutes of inactivity
  useEffect(() => {
    if (!user) return undefined;
    const TIMEOUT_MS = 45 * 60 * 1000;
    let timer = null;
    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        addToast('You were signed out after 45 minutes of inactivity.', true);
        logout();
      }, TIMEOUT_MS);
    };
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();
    return () => {
      if (timer) clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [user, logout, addToast]);

  // Build strictly unique list of ACTIVE counselor/admin assignees (excludes inactive users like Palak Malhotra)
  const counselorList = useMemo(() => {
    const seen = new Set();
    const result = [];

    const addName = (raw) => {
      const canonical = canonicalCounselorName(raw);
      if (canonical && !seen.has(canonical.toLowerCase())) {
        seen.add(canonical.toLowerCase());
        result.push(canonical);
      }
    };

    // 1. Active portal users eligible for lead assignment (Admin + Counselor roles only)
    if (Array.isArray(usersList) && usersList.length > 0) {
      usersList.forEach(u => {
        if (u?.isActive === false) return;
        const role = String(u?.role || '').toLowerCase();
        const roles = Array.isArray(u?.roles) ? u.roles.map(r => String(r).toLowerCase()) : [];
        const canCounsel = ['admin', 'counselor', 'receptionist'].includes(role)
          || roles.some(r => ['admin', 'counselor'].includes(r));
        if (canCounsel) {
          addName(u.fullName || u.full_name || u.name || u.username);
        }
      });
    } else {
      COUNSELORS.forEach(addName);
    }

    // 2. Always include current active Admin/Counselor user
    if (user && user.isActive !== false) {
      const role = String(user.role || '').toLowerCase();
      if (['admin', 'counselor', 'receptionist'].includes(role)) {
        addName(user.fullName || user.name || user.username);
      }
    }

    return result.sort((a, b) => a.localeCompare(b));
  }, [usersList, user]);

  const enquiryBadgeStats = useMemo(() => (
    computeEnquiryKpis(enquiries, {
      user,
      scoped: true,
      statusList: STATUSES
    })
  ), [enquiries, user]);
  const overdueEnquiriesCount = enquiryBadgeStats.badgeCount;

  const activeLeadToEdit = editLeadId ? enquiries.find(e => String(e.id) === String(editLeadId)) : null;

  if (authLoading) {
    return (
      <div className="boot-splash">
        <div className="spinner" />
        <p>Loading Admin Portal…</p>
      </div>
    );
  }

  if (authError) {
    return (
      <div className="boot-splash err">
        <p role="alert">{authError}</p>
        <button className="btn primary" type="button" onClick={retryAuth}>
          Retry connection
        </button>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onLoginSuccess={(loggedInUser) => {
          initialExplicitHashRef.current = '';
          roleLandedUserRef.current = loggedInUser?.id || loggedInUser?.sub || null;
          setUser(loggedInUser);
          setTab(getDefaultTabForUser(loggedInUser));
        }}
      />
    );
  }

  return (
    <div id="app" className={`${sidebarCollapsed ? 'collapsed' : ''} ${mobileNavOpen ? 'nav-open' : ''}`}>
      {/* Sidebar */}
      <Sidebar
        user={user}
        tab={tab}
        setTab={setTab}
        onLogout={handleLogout}
        collapsed={sidebarCollapsed}
        setCollapsed={setSidebarCollapsed}
        mobileNavOpen={mobileNavOpen}
        onNavClick={() => setMobileNavOpen(false)}
        pendingAdmissionsCount={pendingAdmissionsCount}
        overdueEnquiriesCount={overdueEnquiriesCount}
        overdueFollowUpsBreakdown={{
          overdue: enquiryBadgeStats.overdueFollowUps,
          dueToday: enquiryBadgeStats.dueTodayFollowUps
        }}
        dueTasksCount={dueTasksCount}
      />

      {/* Main Content Area */}
      <div className="main">
        <Topbar
          user={user}
          tab={tab}
          enquiries={enquiries}
          pendingAdmissions={pendingAdmissionsList}
          dueTodayFeesCount={dueTodayFeesCount}
          dueFeeAlerts={dueFeeAlerts}
          unmarkedBatchesCount={unmarkedBatchesCount}
          onOpenEdit={(id) => setEditLeadId(id)}
          onOpenQuickSearch={() => setQuickSearchOpen(true)}
          onQuickAction={(actionType) => {
            const tabMap = {
              student: 'students',
              batch: 'batches',
              payment: 'payments',
              blog: 'blog-manager'
            };
            const targetTab = tabMap[actionType] || 'dashboard';
            setTab(targetTab);
            setMobileNavOpen(false);
            setQuickAction({ type: actionType, ts: Date.now() });
          }}
          onUpdateUser={(nextOrUpdater) => {
            setUser((prev) => {
              const updated = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
              if (updated && updated.id) {
                setUsersList(list => list.map(u => String(u.id) === String(updated.id) ? { ...u, ...updated } : u));
              }
              return updated;
            });
          }}
          onToast={addToast}
          onNavigateHome={() => {
            setTab('dashboard');
            setMobileNavOpen(false);
          }}
          onNavigateTab={(nextTab) => {
            setTab(nextTab);
            setMobileNavOpen(false);
          }}
          collapsed={sidebarCollapsed}
          onToggleSidebar={() => {
            if (window.innerWidth <= 900) {
              setMobileNavOpen(prev => !prev);
            } else {
              setSidebarCollapsed(prev => !prev);
            }
          }}
        />

        <div className="content">
          {/* Header & Controls for Enquiries section */}
          {/* Header & Controls for Dashboard */}
          {tab === 'dashboard' && userRole !== 'student' && (
            <div className="page-head" style={{ flexWrap: 'wrap', gap: '14px', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, color: 'var(--navy-900)' }}>
                  Admin Master Dashboard
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: '0.88rem', color: 'var(--muted)' }}>
                  Institute-wide metrics, operational overview, and recent activity across all modules.
                </p>
              </div>

              <div className="controls" style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  className="btn"
                  type="button"
                  onClick={refreshDashboard}
                  title="Refresh Dashboard Data"
                >
                  <span className={'ic ' + (loading ? 'spin' : '')}><Icon name="refresh" size={16} /></span>
                  Refresh
                </button>
              </div>
            </div>
          )}

          {/* Header & Controls for Enquiries section */}
          {(tab === 'new' || tab === 'table') && (
            <div className="page-head">
              <div>
                <h2>Enquiries Management</h2>
                <p>Track and manage student leads and view analytics.</p>
              </div>

              <div className="controls">
                {tab === 'table' && (
                  <DateRangeFilter
                    id="enquiries-range"
                    value={dashRangeKind}
                    onChange={setDashRangeKind}
                    from={dashFrom}
                    to={dashTo}
                    onFromChange={setDashFrom}
                    onToChange={setDashTo}
                  />
                )}
                {tab === 'table' && (
                  <button
                    className="btn primary"
                    type="button"
                    onClick={() => setTab('new')}
                  >
                    <span className="ic"><Icon name="plus" size={18} /></span>
                    New Enquiry
                  </button>
                )}
                <button
                  className="btn"
                  type="button"
                  onClick={() => loadData(false)}
                >
                  <span className={'ic ' + (loading ? 'spin' : '')}><Icon name="refresh" size={18} /></span>
                  Refresh
                </button>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {loadError && userRole !== 'student' && (tab === 'dashboard' || tab === 'new' || tab === 'table') && (
            <div className="banner" role="alert">
              <div>
                <b>Couldn't load data from server</b>
                <span>{loadError}</span>
              </div>
              <button className="btn" type="button" onClick={() => loadData(false)}>
                Try again
              </button>
            </div>
          )}

          {/* Page Routing */}
          <SectionErrorBoundary
            key={tab}
            onRetry={refreshDashboard}
          >
          <div key={tab} className="lbsti-page-enter">
          {tab === 'dashboard' && (userRole === 'student' ? (
            <StudentPortalPage />
          ) : (
            <DashboardPage
              user={user}
              enquiries={enquiries}
              fees={fees}
              students={students}
              enrollments={enrollments}
              users={usersList}
              loading={loading}
              feeLoadError={feeLoadError}
              dashRangeKind={dashRangeKind}
              dashFrom={dashFrom}
              dashTo={dashTo}
              refreshKey={dashboardRefreshKey}
              onNavigate={(destTab) => setTab(destTab)}
              onOpenEdit={(id) => setEditLeadId(id)}
              onConfirmAdmission={handleConfirmAdmission}
              onDrillIntoTable={handleDrillIntoTable}
              onGoToNewLead={() => setTab('new')}
              onRefresh={refreshDashboard}
              onToast={addToast}
              onRecordPayment={(payload) => {
                setPaymentPrefill(payload);
                setTab('payments');
              }}
            />
          ))}

          {tab === 'my-day' && (
            <MyDayPage
              user={user}
              enquiries={enquiries}
              loading={loading}
              onOpenEdit={(id) => setEditLeadId(id)}
              onRefresh={refreshDashboard}
              onToast={addToast}
            />
          )}

          {tab === 'new' && (
            <NewEnquiryPage
              counselorList={counselorList}
              onSubmit={handleCreateEnquiry}
              onCancel={() => setTab('table')}
            />
          )}

          {tab === 'table' && (
            <EnquiriesPage
              enquiries={enquiries}
              loading={loading}
              counselorList={counselorList}
              filterParams={filterParams}
              setFilterParams={setFilterParams}
              onOpenEdit={(id) => setEditLeadId(id)}
              onConfirmAdmission={handleConfirmAdmission}
              onRefresh={() => loadData(false)}
              onGoToNewLead={() => setTab('new')}
              onToast={addToast}
              dashRangeKind={dashRangeKind}
              dashFrom={dashFrom}
              dashTo={dashTo}
              onDrillIntoTable={handleDrillIntoTable}
              onToast={addToast}
            />
          )}

          {tab === 'online-admissions' && (
            <OnlineAdmissionsPage
              user={user}
              onToast={addToast}
              onPendingCountChange={setPendingAdmissionsCount}
              onApproved={() => loadData(true)}
            />
          )}

          {tab === 'payments' && (
            <PaymentsPage
              user={user}
              fees={fees}
              feeLoadError={feeLoadError}
              enquiries={enquiries}
              students={students}
              enrollments={enrollments}
              loading={loading}
              onSavePayment={handleSavePayment}
              onUpdatePayment={handleUpdatePayment}
              onDeletePayment={handleDeletePayment}
              onRefresh={() => loadData(false)}
              onToast={addToast}
              paymentPrefill={paymentPrefill}
              onClearPaymentPrefill={() => setPaymentPrefill(null)}
              quickAction={quickAction}
              onConsumeQuickAction={() => setQuickAction(null)}
            />
          )}

          {tab === 'expenses' && (
            <ExpensesPage
              user={user}
              fees={fees}
              onToast={addToast}
            />
          )}

          {tab === 'students' && (
            <StudentsPage
              students={students}
              enrollments={enrollments}
              user={user}
              loading={loading}
              onRefresh={loadData}
              onToast={addToast}
              onRecordPayment={(payload) => {
                setPaymentPrefill(payload);
                setTab('payments');
              }}
              quickAction={quickAction}
              onConsumeQuickAction={() => setQuickAction(null)}
            />
          )}

          {tab === 'student-attendance' && (
            <StudentAttendancePage
              user={user}
              onToast={addToast}
              onAttendanceSaved={() => {
                setDashboardRefreshKey((k) => k + 1);
                if (String(user?.role || '').toLowerCase() === 'admin' && typeof api.getUnmarkedBatches === 'function') {
                  api.getUnmarkedBatches().then((res) => {
                    if (res) setUnmarkedBatchesCount(Number(res.unmarkedBatchCount || 0));
                  }).catch(() => {});
                }
              }}
            />
          )}

          {tab === 'attendance' && (
            <AttendancePage
              user={user}
              users={usersList}
              onToast={addToast}
            />
          )}

          {tab === 'calendar' && userRole !== 'student' && (
            <CalendarPage
              user={user}
              enquiries={enquiries}
              dueFeeAlerts={dueFeeAlerts}
              onNavigateTab={(dest) => { setTab(dest); setMobileNavOpen(false); }}
              onToast={addToast}
            />
          )}

          {tab === 'course-content' && (
            <CourseContentPage
              user={user}
              onToast={addToast}
            />
          )}

          {tab === 'social-planner' && (
            <SocialPlannerPage
              user={user}
              users={usersList}
              onToast={addToast}
            />
          )}

          {tab === 'blog-manager' && userRole !== 'student' && (
            <BlogManagerPage
              user={user}
              onToast={addToast}
              quickAction={quickAction}
              onConsumeQuickAction={() => setQuickAction(null)}
            />
          )}

          {tab === 'tasks' && (
            <TasksPage
              user={user}
              users={usersList}
              students={students}
              onToast={addToast}
            />
          )}

          {tab === 'batches' && (
            <BatchesPage
              user={user}
              users={usersList}
              enrollments={enrollments}
              enquiries={enquiries}
              onToast={addToast}
              quickAction={quickAction}
              onConsumeQuickAction={() => setQuickAction(null)}
            />
          )}

          {tab === 'users' && (
            <UserManagementPage
              currentUser={user}
              onUpdateUser={(updated) => {
                setUser(updated);
                if (updated?.id) {
                  setUsersList(list => list.map(u => String(u.id) === String(updated.id) ? { ...u, ...updated } : u));
                }
              }}
            />
          )}
          </div>
          </SectionErrorBoundary>
        </div>

        {/* Site Footer */}
        <footer className="site-footer">
          © {new Date().getFullYear()} {ORG.fullName} | {ORG.domain}
        </footer>
      </div>

      {/* Mobile 5-Tab Sticky Bottom Bar */}
      <MobileBottomNav
        user={user}
        tab={tab}
        setTab={setTab}
        mobileNavOpen={mobileNavOpen}
        onToggleMore={() => setMobileNavOpen(prev => !prev)}
        onCloseMore={() => setMobileNavOpen(false)}
        overdueEnquiriesCount={overdueEnquiriesCount}
        pendingAdmissionsCount={pendingAdmissionsCount}
        dueTasksCount={dueTasksCount}
      />

      {/* Mobile nav backdrop */}
      {mobileNavOpen && (
        <div className="backdrop" onClick={() => setMobileNavOpen(false)} />
      )}

      {/* Daily Follow-up Reminder */}
      <DailyReminder enquiries={enquiries} loading={loading} />

      {/* Edit Lead Modal */}
      {activeLeadToEdit && (
        <EditLeadModal
          lead={activeLeadToEdit}
          isOpen={!!activeLeadToEdit}
          counselorList={counselorList}
          currentUser={user}
          onClose={() => setEditLeadId(null)}
          onSave={handleUpdateEnquiry}
          onDelete={handleDeleteEnquiry}
          onConfirmAdmission={handleConfirmAdmission}
          onRemarkAdded={(leadId, remark) => {
            if (!remark?.text) return;
            setEnquiries(prev => prev.map(e => (
              String(e.id) === String(leadId)
                ? { ...e, latestRemark: remark.text }
                : e
            )));
          }}
          onToast={addToast}
        />
      )}

      {/* Reusable Confirm Dialog */}
      <ConfirmDialog
        isOpen={confirmDialogState.isOpen}
        title={confirmDialogState.title}
        message={confirmDialogState.message}
        confirmText={confirmDialogState.confirmText}
        danger={confirmDialogState.danger}
        success={confirmDialogState.success}
        onConfirm={confirmDialogState.onConfirm}
        onCancel={() => setConfirmDialogState(prev => ({ ...prev, isOpen: false }))}
      />

      <GlobalQuickSearch
        isOpen={quickSearchOpen}
        onClose={() => setQuickSearchOpen(false)}
        user={user}
        students={students}
        enquiries={enquiries}
        onOpenStudentLedger={(st) => setQuickLedgerTarget({ studentId: st.studentId || st.id, initialStudent: st })}
        onOpenEditEnquiry={(id) => setEditLeadId(id)}
        onNavigateTab={(destTab) => {
          setTab(destTab);
          setMobileNavOpen(false);
        }}
      />

      <StudentFeeLedgerModal
        studentId={quickLedgerTarget?.studentId}
        initialStudent={quickLedgerTarget?.initialStudent}
        canMarkFeeComplete={userRole === 'admin' || hasMenuAccess(user, 'payments') || hasMenuAccess(user, 'students')}
        onClose={() => setQuickLedgerTarget(null)}
        onRecordPayment={(userRole === 'admin' || hasMenuAccess(user, 'payments')) ? (payload) => {
          setQuickLedgerTarget(null);
          setPaymentPrefill(payload);
          setTab('payments');
        } : undefined}
        onFeeStatusChanged={() => loadData(true)}
        onToast={addToast}
      />

      {/* AI Operations Assistant deferred until after Phases 1–7 completion (files preserved on disk) */}

      {/* Toast Notifications */}
      <ToastContainer toasts={toasts} />
    </div>
  );
}
