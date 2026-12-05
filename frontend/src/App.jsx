import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Sidebar from './components/Sidebar';
import Topbar from './components/Topbar';
import DashboardPage, { clearDashboardCache } from './pages/DashboardPage';
import NewEnquiryPage from './pages/NewEnquiryPage';
import EnquiriesPage from './pages/EnquiriesPage';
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
import Icon from './components/Icons';
import { useAuth } from './hooks/useAuth';
import { useToast } from './hooks/useToast';
import api from './services/api';
import { COUNSELORS, ORG, WHATSAPP_NUMBER, canonicalCounselorName, normalizeLeadSource, STANDARDIZED_SOURCES } from './utils/helpers';
import { hasMenuAccess } from './utils/permissions';

const VALID_TABS = [
  'dashboard',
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
  const [students, setStudents] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [pendingAdmissionsCount, setPendingAdmissionsCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [feeLoadError, setFeeLoadError] = useState('');
  const [dashboardRefreshKey, setDashboardRefreshKey] = useState(0);

  const [tab, setTabState] = useState(() => {
    try {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (VALID_TABS.includes(hash)) return hash;
    } catch (e) {}
    return 'table';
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
    try {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (!hash) {
        window.location.hash = tab;
      } else if (VALID_TABS.includes(hash) && hash !== tab) {
        setTabState(hash);
      }
    } catch (e) {}
  }, [tab]);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace(/^#\/?/, '').trim();
      if (VALID_TABS.includes(hash)) {
        setTabState(prev => (prev !== hash ? hash : prev));
        try { localStorage.setItem('lbstimn_active_tab', hash); } catch (e) {}
      } else {
        setTab('dashboard');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [setTab]);

  const userRole = user?.role ? String(user.role).toLowerCase() : '';
  const userId = user?.id || user?.sub;

  useEffect(() => {
    if (!user) return;

    const TAB_PERMISSION_MAP = {
      dashboard: null, // Always allowed for logged in portal users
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

  // Modals & Dialogs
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

  const dataLoadedRef = useRef(false);

  // Fetch initial data
  const loadData = useCallback(async (silent = false) => {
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
    if (!silent) setLoading(true);
    setLoadError('');
    setFeeLoadError('');
    try {
      const fetchResult = async (fetcher) => {
        try {
          return { data: await fetcher(), error: null };
        } catch (error) {
          return { data: [], error };
        }
      };
      const [enquiryResult, feeResult, studentResult, enrollmentResult, usersResult, pendingAdmResult] = await Promise.all([
        fetchResult(() => api.getEnquiries()),
        fetchResult(() => api.getFees()),
        fetchResult(() => api.getStudents()),
        fetchResult(() => api.getEnrollments()),
        fetchResult(() => api.getUsers()),
        (userRole === 'admin' || hasMenuAccess(user, 'students') || hasMenuAccess(user, 'enquiries'))
          ? fetchResult(() => api.getOnlineAdmissions('Pending Approval'))
          : Promise.resolve({ data: [], error: null })
      ]);
      const results = [enquiryResult, feeResult, studentResult, enrollmentResult, usersResult];

      if (results.some(result => result.error?.code === 401)) {
        logout();
        return;
      }

      setEnquiries(enquiryResult.data);
      setFees(feeResult.data);
      setFeeLoadError(feeResult.error && feeResult.error.code !== 403 ? feeResult.error.message || "Couldn't load payment records." : '');
      setStudents(studentResult.data);
      setEnrollments(enrollmentResult.data);
      setUsersList(usersResult.data);
      setPendingAdmissionsCount(Array.isArray(pendingAdmResult.data) ? pendingAdmResult.data.length : 0);
      const loadFailures = results
        .map(result => result.error)
        .filter(error => error && error.code !== 403);
      setLoadError(loadFailures.map(error => error.message || "Couldn't load data from the server.").join(" "));
      dataLoadedRef.current = true;
    } catch (err) {
      console.error('Initial data load error:', err);
      if (err.code === 401) {
        logout();
      } else {
        setLoadError(err.message || "Couldn't load data from the server.");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [logout, userRole]);

  const refreshDashboard = useCallback(() => {
    clearDashboardCache();
    setDashboardRefreshKey(value => value + 1);
    return loadData(false);
  }, [loadData]);

  // Load data whenever user signs in
  useEffect(() => {
    if (userId && !dataLoadedRef.current) {
      loadData();
    }
  }, [userId, loadData]);

  // Handle Logout
  const handleLogout = () => {
    dataLoadedRef.current = false;
    clearDashboardCache();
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

      // Update student balance in local state
      if (payload.outstandingBalance !== undefined) {
        setStudents(prev => prev.map(s => {
          if (String(s.id) === String(payload.enquiryId) || String(s.studentId) === String(payload.studentId)) {
            return {
              ...s,
              balance: Number(payload.outstandingBalance),
              totalFees: Number(payload.totalCourseFeesDue || s.totalFees || 0)
            };
          }
          return s;
        }));
        setEnquiries(prev => prev.map(e => {
          if (String(e.id) === String(payload.enquiryId)) {
            return { ...e, balance: Number(payload.outstandingBalance) };
          }
          return e;
        }));
      }

      if (payload.outstandingBalance <= 0) {
        addToast("Fee payment recorded successfully. Balance Settled / Nil.");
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
      return updated;
    } catch (err) {
      addToast(err.message || "Failed to update payment.", true);
      throw err;
    }
  };

  // Delete Fee Payment Handler
  const handleDeletePayment = (id) => {
    setConfirmDialogState({
      isOpen: true,
      title: "Delete this payment?",
      message: "This removes the fee payment record permanently.",
      confirmText: "Delete payment",
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteFee(id);
          setFees(prev => prev.filter(f => String(f.id) !== String(id)));
          addToast("Payment record deleted.");
        } catch (err) {
          addToast(err.message || "Failed to delete payment.", true);
        } finally {
          setConfirmDialogState(prev => ({ ...prev, isOpen: false }));
        }
      }
    });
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

  // Build strictly unique list of counselors dynamically from assignments + users + defaults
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

    // 1. Registered portal users (faculty / staff users from database)
    if (Array.isArray(usersList)) {
      usersList.forEach(u => addName(u.fullName || u.full_name || u.name || u.username));
    }

    // 2. Default faculty names
    COUNSELORS.forEach(addName);

    // 3. Current logged in user
    if (user) {
      addName(user.fullName || user.name || user.username);
    }

    // 4. Any assigned counselor from enquiries
    enquiries.forEach(e => addName(e.assignedTo));

    return result.sort((a, b) => a.localeCompare(b));
  }, [usersList, enquiries, user]);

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
    return <LoginPage onLoginSuccess={(loggedInUser) => setUser(loggedInUser)} />;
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
        onNavClick={() => setMobileNavOpen(false)}
        pendingAdmissionsCount={pendingAdmissionsCount}
      />

      {/* Main Content Area */}
      <div className="main">
        <Topbar
          user={user}
          enquiries={enquiries}
          onOpenEdit={(id) => setEditLeadId(id)}
          onNavigateHome={() => {
            setTab('dashboard');
            setMobileNavOpen(false);
          }}
          collapsed={sidebarCollapsed}
          onToggleSidebar={() => {
            setSidebarCollapsed(!sidebarCollapsed);
            setMobileNavOpen(!mobileNavOpen);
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
            />
          ))}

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
            />
          )}

          {tab === 'student-attendance' && (
            <StudentAttendancePage
              user={user}
              onToast={addToast}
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
              onToast={addToast}
            />
          )}

          {tab === 'blog-manager' && userRole !== 'student' && (
            <BlogManagerPage
              user={user}
              onToast={addToast}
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
            />
          )}

          {tab === 'users' && (
            <UserManagementPage currentUser={user} onUpdateUser={setUser} />
          )}
          </SectionErrorBoundary>
        </div>

        {/* Site Footer */}
        <footer className="site-footer">
          © {new Date().getFullYear()} {ORG.fullName} | {ORG.domain}
        </footer>
      </div>

      {/* Mobile nav backdrop */}
      {mobileNavOpen && (
        <div className="backdrop" onClick={() => setMobileNavOpen(false)} />
      )}

      {/* Floating WhatsApp Action Button */}
      <a
        className="whatsapp-chat"
        href={`https://wa.me/${WHATSAPP_NUMBER}?text=Hello%2C%20I%20would%20like%20to%20know%20more%20about%20your%20courses.`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chat on WhatsApp"
        title="Chat on WhatsApp"
      >
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16.02 3.2A12.7 12.7 0 0 0 5.13 22.44L3.4 28.8l6.52-1.7A12.7 12.7 0 1 0 16.02 3.2Zm0 23.12c-1.87 0-3.7-.5-5.3-1.46l-.38-.23-3.87 1.01 1.03-3.77-.25-.39A10.4 10.4 0 1 1 16.02 26.32Zm5.72-7.79c-.31-.16-1.83-.9-2.12-1-.29-.1-.49-.15-.69.16-.21.31-.8 1-.98 1.2-.18.21-.36.23-.67.08-.31-.16-1.3-.48-2.48-1.53-.92-.82-1.54-1.83-1.72-2.14-.18-.31-.02-.48.13-.63.14-.14.31-.36.47-.54.16-.18.21-.31.31-.52.11-.2.06-.39-.02-.54-.08-.15-.69-1.66-.95-2.28-.25-.6-.5-.52-.69-.53h-.59c-.2 0-.54.08-.82.39-.28.31-1.08 1.05-1.08 2.56s1.1 2.97 1.25 3.17c.15.21 2.17 3.32 5.26 4.65.73.32 1.3.51 1.75.65.74.23 1.41.2 1.94.12.59-.09 1.83-.75 2.09-1.47.26-.72.26-1.33.18-1.46-.08-.13-.28-.21-.59-.36Z"/>
        </svg>
      </a>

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

      {/* Toast Notifications */}
      <ToastContainer toasts={toasts} />
    </div>
  );
}
