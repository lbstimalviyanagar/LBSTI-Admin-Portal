import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import Icon from './Icons';
import DateRangeFilter from './DateRangeFilter';
import DonutChart from './Charts/DonutChart';
import LineChart from './Charts/LineChart';
import {
  FEE_ITEMS,
  feeBreakdownTotals,
  numberToIndianWords,
  fmtDate,
  isoDay,
  parseDate,
  sod,
  addDays,
  dayDiff,
  fmtShort,
  rangeOf,
  MON,
  ORG,
  getTelUrl,
  getWhatsAppUrl,
  buildFeeReceiptWhatsAppMessage
} from '../utils/helpers';
import api from '../services/api';
import DailyFeeDuePanel from './DailyFeeDuePanel';
import StudentFeeLedgerModal from './StudentFeeLedgerModal';
import ManualSlipPaymentForm, { printManualSlipReceipt } from './ManualSlipPaymentForm';
import VoidReceiptModal from './VoidReceiptModal';
import Modal from './Modal';
import { hasMenuAccess } from '../utils/permissions';
import { computeFeePendingKpis, isFeeCancelled } from '../utils/kpis';
import { useTableSort } from '../hooks/useTableSort';
import { SortableTh } from './SortableHeader';

// Debounce helper
function useDebounce(value, delay) {
  const [debouncedValue, setDebouncedValue] = useState(value);
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(handler);
  }, [value, delay]);
  return debouncedValue;
}

const escapeReceiptHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[char]));

// Helper to extract isolated individual course entries from student and enrollments
const extractStudentCourses = (student, allEnrollments = []) => {
  if (!student) return [];
  const map = new Map();

  // 1. Direct enrolledCourses array (from search-students backend)
  if (Array.isArray(student.enrolledCourses) && student.enrolledCourses.length > 0) {
    student.enrolledCourses.forEach((enr, idx) => {
      const courseName = (typeof enr === 'string' ? enr : enr.course || '').trim();
      if (courseName && !map.has(courseName)) {
        map.set(courseName, {
          id: enr.id || enr.enrollmentId || `ec-${idx}`,
          enrollmentId: enr.enrollmentId || '',
          course: courseName,
          status: enr.status || 'Active',
          doa: enr.doa || null
        });
      }
    });
  }

  // 2. Cross-reference allEnrollments prop if student has studentId
  if (allEnrollments && allEnrollments.length > 0 && student.studentId) {
    const sId = String(student.studentId).trim();
    allEnrollments
      .filter(enr => String(enr.studentId || '').trim() === sId)
      .forEach((enr, idx) => {
        const courseName = (enr.course || '').trim();
        if (courseName && !map.has(courseName)) {
          map.set(courseName, {
            id: enr.id || enr.enrollmentId || `enr-${idx}`,
            enrollmentId: enr.enrollmentId || '',
            course: courseName,
            status: enr.status || 'Active',
            doa: enr.doa || null
          });
        }
      });
  }

  // 3. If student has courseDetails string e.g. "ADCA (12 Months) (Active), UI/UX Design (8 Months) (Active)"
  if (student.courseDetails && typeof student.courseDetails === 'string') {
    student.courseDetails.split(',').forEach((cd, idx) => {
      const trimmed = cd.trim();
      const clean = trimmed.replace(/\s*\((Active|Completed|Dropped|New|Inactive)\)\s*$/i, '').trim();
      const statusMatch = trimmed.match(/\((Active|Completed|Dropped|New|Inactive)\)/i);
      const status = statusMatch ? statusMatch[1] : 'Active';
      if (clean && !map.has(clean)) {
        map.set(clean, {
          id: `cd-${idx}-${clean}`,
          enrollmentId: `ENR-${student.studentId || student.id}-${idx + 1}`,
          course: clean,
          status,
          doa: null
        });
      }
    });
  }

  // 4. Split student.courses if available (e.g., "ADCA (12 Months), UI/UX Design (8 Months)")
  if (student.courses && typeof student.courses === 'string') {
    student.courses.split(',').forEach((c, idx) => {
      const courseName = c.trim();
      if (courseName && !map.has(courseName)) {
        map.set(courseName, {
          id: `c-${idx}-${courseName}`,
          enrollmentId: `ENR-${student.studentId || student.id}-${idx + 1}`,
          course: courseName,
          status: 'Active',
          doa: null
        });
      }
    });
  }

  // 5. Fallback for single course property
  if (student.course && typeof student.course === 'string') {
    const courseName = student.course.trim();
    if (courseName && !map.has(courseName)) {
      map.set(courseName, {
        id: `c-single-${courseName}`,
        enrollmentId: `ENR-${student.studentId || student.id}-1`,
        course: courseName,
        status: 'Active',
        doa: null
      });
    }
  }

  return Array.from(map.values());
};

// Course targeted fee lookup helper for ledger invoice configuration
export const getCourseTargetFee = (courseName) => {
  if (!courseName) return 10000;
  const c = String(courseName).toLowerCase();
  
  if (c.includes('full stack') || c.includes('ui/ux') || c.includes('mern') || c.includes('data science') || c.includes('ai & machine')) {
    return 14000;
  }
  if (c.includes('adca') || c.includes('dit') || c.includes('dabc') || c.includes('dea') || c.includes('dmm') || c.includes('dwd') || c.includes('dacs')) {
    return 15000;
  }
  if (c.includes('ctt')) return 22000;
  if (c.includes('nptc')) return 28000;
  if (c.includes('english speaking')) return 7500;
  if (c.includes('advance excel') || c.includes('vba')) return 3500;
  if (c.includes('tally prime') || c.includes('tally 9')) return 4000;
  if (c.includes('gst')) return 4500;
  if (c.includes('cco') || c.includes('beautician')) return 4500;
  if (c.includes('word') || c.includes('c language') || c.includes('c++') || c.includes('sql') || c.includes('photoshop')) return 2500;
  
  const m = c.match(/(\d+)\s*(month|months|days)/i);
  if (m) {
    const num = parseInt(m[1], 10);
    const unit = m[2].toLowerCase();
    if (unit.includes('day')) return 3000;
    if (num >= 24) return 28000;
    if (num >= 18) return 22000;
    if (num >= 12) return 15000;
    if (num >= 8) return 12000;
    if (num >= 6) return 9000;
    if (num >= 4) return 7500;
    if (num >= 3) return 5000;
    if (num >= 2) return 3500;
    if (num >= 1) return 2000;
  }
  return 10000;
};

// Helper to accurately calculate active courses count for any student record
export const getActiveCoursesCount = (student, allEnrollments = []) => {
  if (!student) return 0;
  if (Array.isArray(student.enrolledCourses) && student.enrolledCourses.length > 0) {
    const active = student.enrolledCourses.filter(c => !c.status || c.status.toLowerCase() === 'active');
    if (active.length > 0) return active.length;
    return student.enrolledCourses.length;
  }
  if (student.studentId && Array.isArray(allEnrollments) && allEnrollments.length > 0) {
    const sid = String(student.studentId).trim();
    const matches = allEnrollments.filter(e => String(e.studentId || '').trim() === sid);
    if (matches.length > 0) {
      const active = matches.filter(e => !e.status || e.status.toLowerCase() === 'active');
      return active.length || matches.length;
    }
  }
  if (student.enrollmentCount && Number(student.enrollmentCount) > 0) {
    return Number(student.enrollmentCount);
  }
  if (student.courseDetails && typeof student.courseDetails === 'string') {
    const parts = student.courseDetails.split(',').filter(Boolean);
    const active = parts.filter(p => !p.toLowerCase().includes('dropped') && !p.toLowerCase().includes('inactive'));
    return active.length || parts.length;
  }
  if (student.courses && typeof student.courses === 'string') {
    return student.courses.split(',').filter(Boolean).length;
  }
  if (student.course && typeof student.course === 'string') {
    return 1;
  }
  return 1;
};

// Global matcher across: Student Name, Student ID, and Phone Number
export const matchStudentCriteria = (s, term) => {
  if (!s || !term) return false;
  const q = term.toLowerCase().trim();
  if (!q) return false;
  const digits = q.replace(/\D/g, '');

  // 1. Student Name
  const nameMatch = s.name && s.name.toLowerCase().includes(q);

  // 2. Student ID (e.g. S1144, 1144, S1001, etc.)
  const idMatch = (s.studentId && s.studentId.toLowerCase().includes(q)) ||
                  (s.id && String(s.id).includes(q)) ||
                  (`s${s.id}`.toLowerCase().includes(q));

  // 3. Phone Number
  const phoneStr = String(s.phone || '');
  const phoneDigits = phoneStr.replace(/\D/g, '');
  const phoneMatch = phoneStr.toLowerCase().includes(q) ||
                     (digits.length >= 2 && phoneDigits.includes(digits));

  return !!(nameMatch || idMatch || phoneMatch);
};

export default function PaymentsSection({
  user = null,
  fees = [],
  feeLoadError = '',
  enquiries = [],
  students = [],
  enrollments = [],
  loading = false,
  onSavePayment,
  onUpdatePayment,
  onDeletePayment,
  onRefresh,
  onToast,
  paymentPrefill = null,
  onClearPaymentPrefill = null,
  quickAction = null,
  onConsumeQuickAction = null
}) {
  const [feeTab, setFeeTab] = useState('dashboard');

  useEffect(() => {
    if (quickAction?.type === 'payment') {
      setFeeTab('payment');
      if (onConsumeQuickAction) onConsumeQuickAction();
    }
  }, [quickAction, onConsumeQuickAction]);
  const [ledgerTarget, setLedgerTarget] = useState(null);
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidBusy, setVoidBusy] = useState(false);
  const [localSlipPrefill, setLocalSlipPrefill] = useState(null);
  const isAdminUser = Boolean(user && String(user.role || '').toLowerCase() === 'admin');
  const canManagePayments = isAdminUser || hasMenuAccess(user, 'payments');
  const canMarkFeeComplete = isAdminUser || hasMenuAccess(user, 'payments') || hasMenuAccess(user, 'students');
  
  // Date Range Filter state (preset options: all, today, yesterday, week, month, lastmonth, custom)
  const [dateRangeKind, setDateRangeKind] = useState('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [paymentTableRequest, setPaymentTableRequest] = useState(0);

  // Outstanding Dues Modal state (powered by canonical /fees/daily-due-reminders)
  const [showDuesModal, setShowDuesModal] = useState(false);
  const [duesSearch, setDuesSearch] = useState('');
  const [duesTab, setDuesTab] = useState('dueNow'); // 'dueNow' | 'upcoming' | 'scheduleNotSet'
  const [canonicalDues, setCanonicalDues] = useState(null);

  // Interactive WhatsApp Generator Modal state
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [waMessageType, setWaMessageType] = useState('pending_fee'); // 'pending_fee' | 'assignment' | 'receipt' | 'custom'
  const [waRecipientName, setWaRecipientName] = useState('');
  const [waRecipientPhone, setWaRecipientPhone] = useState('');
  const [waRegisteredPhone, setWaRegisteredPhone] = useState('');
  const [waStudentAltPhone, setWaStudentAltPhone] = useState('');
  const [waRecipientEmail, setWaRecipientEmail] = useState('');
  const [waStudentId, setWaStudentId] = useState('');
  const [waCourseName, setWaCourseName] = useState('');
  const [waPendingBalance, setWaPendingBalance] = useState('');
  const [waAssignmentTopic, setWaAssignmentTopic] = useState('Coursework Assignment / Practical Lab Project');
  const [waReceiptNumber, setWaReceiptNumber] = useState('');
  const [waPaidAmount, setWaPaidAmount] = useState('');
  const [waPaymentMode, setWaPaymentMode] = useState('');
  const [waPaymentDate, setWaPaymentDate] = useState('');
  const [waTransactionId, setWaTransactionId] = useState('');
  const [waCustomMessage, setWaCustomMessage] = useState('');
  const [waTargetFee, setWaTargetFee] = useState(null);

  // Payment History real-time search state
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [historyStudentFilter, setHistoryStudentFilter] = useState('');

  const activeRange = useMemo(() => {
    return rangeOf(dateRangeKind, customFrom, customTo);
  }, [dateRangeKind, customFrom, customTo]);

  const hasDateFilter = dateRangeKind !== 'all';

  const rangeLabel = useMemo(() => {
    if (dateRangeKind === 'week') return 'This Week';
    if (dateRangeKind === 'month') return 'This Month';
    if (dateRangeKind === 'lastmonth') return 'Last Month';
    if (dateRangeKind === 'today') return 'Today';
    if (dateRangeKind === 'yesterday') return 'Yesterday';
    if (dateRangeKind === 'custom') {
      return `${customFrom ? fmtDate(customFrom) : 'Start'} – ${customTo ? fmtDate(customTo) : 'End'}`;
    }
    return 'All Time';
  }, [dateRangeKind, customFrom, customTo]);

  const handleClearDateFilter = () => {
    setDateRangeKind('all');
    setCustomFrom('');
    setCustomTo('');
  };

  useEffect(() => {
    if (!paymentTableRequest || feeTab !== 'dashboard') return;
    document.getElementById('payments-recent-transactions')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });
  }, [paymentTableRequest, feeTab]);

  const showPaymentTransactions = (range = 'current') => {
    if (range === 'month') {
      setDateRangeKind('month');
      setCustomFrom('');
      setCustomTo('');
    }

    setHistorySearchQuery('');
    setFeeTab('dashboard');
    setPaymentTableRequest(request => request + 1);
  };

  const handleRefresh = async () => {
    if (onRefresh) {
      setRefreshing(true);
      try {
        await onRefresh();
      } finally {
        setRefreshing(false);
      }
    }
  };

  // Smart search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const dropdownRef = useRef(null);

  // Isolated course selection state for single-select dropdown & bulk mode
  const [studentCourseOptions, setStudentCourseOptions] = useState([]);
  const [selectedCourse, setSelectedCourse] = useState('');
  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState('');
  const [courseFeeDues, setCourseFeeDues] = useState({});

  const [batch, setBatch] = useState('');
  const [feeMonth, setFeeMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [relation, setRelation] = useState('');
  const [paymentDate, setPaymentDate] = useState(isoDay(new Date()));
  const [notes, setNotes] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [othersDescription, setOthersDescription] = useState('');
  const [editingPayment, setEditingPayment] = useState(null);
  const [selectedReceiptPaymentId, setSelectedReceiptPaymentId] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  // Particulars breakdown — includes cash, cheque, and online
  const [breakdown, setBreakdown] = useState(
    Object.fromEntries(FEE_ITEMS.map(([key]) => [key, { cash: 0, cheque: 0, online: 0 }]))
  );

  const handleBreakdownChange = (key, mode, val) => {
    const num = Math.max(0, parseFloat(val) || 0);
    setBreakdown(prev => ({
      ...prev,
      [key]: {
        ...prev[key],
        [mode]: num
      }
    }));
  };

  const totals = feeBreakdownTotals(breakdown);
  const totalAmount = (totals.cash + totals.cheque + totals.online).toFixed(2);
  // Course fees due is maintained from the selected student's enrolled courses.
  const [totalCourseFeesDue, setTotalCourseFeesDue] = useState('');
  const [netPaymentReceived, setNetPaymentReceived] = useState('');
  const [outstandingBalance, setOutstandingBalance] = useState('');
  const [scheduleNextInstallment, setScheduleNextInstallment] = useState(false);
  const [nextInstAmount, setNextInstAmount] = useState('');
  const [nextInstDate, setNextInstDate] = useState('');

  const isBulkPayment = selectedCourse === 'ALL_COURSES' || selectedCourse === 'All Enrolled Courses (Bulk Payment)';

  // ── Smart Student Search: Live Trigger & Global Matching ──
  const searchAbortRef = useRef(null);

  const handleSearchChange = useCallback((value) => {
    setSearchQuery(value);

    // If a student was previously chosen, reset selection on typing to allow searching for another student
    if (selectedStudent) {
      setSelectedStudent(null);
      setStudentCourseOptions([]);
      setSelectedCourse('');
      setSelectedEnrollmentId('');
      setBatch('');
    }

    const trimmed = value.trim();
    if (trimmed.length < 1) {
      setSearchResults([]);
      setShowDropdown(false);
      setSearching(false);
      return;
    }

    // 1. Instant local matching across loaded students and enquiries
    const resultMap = new Map();
    const addCandidate = (cand) => {
      const k = cand.studentId || `id-${cand.id}`;
      if (k && !resultMap.has(k)) {
        resultMap.set(k, cand);
      }
    };

    (students || []).forEach(s => {
      if (matchStudentCriteria(s, trimmed)) addCandidate(s);
    });

    (enquiries || []).forEach(e => {
      if (matchStudentCriteria(e, trimmed)) {
        addCandidate({
          ...e,
          studentId: e.studentId || `S${e.id}`,
          courses: e.course || e.courses || '',
          enrollmentCount: 1
        });
      }
    });

    const instantList = Array.from(resultMap.values());
    setSearchResults(instantList);
    setShowDropdown(true);

    // 2. Real-time query to backend database (/search-students)
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearching(true);
    api.searchStudents(trimmed)
      .then((dbResults) => {
        if (controller.signal.aborted) return;
        if (Array.isArray(dbResults) && dbResults.length > 0) {
          setSearchResults(prev => {
            const combinedMap = new Map();
            // Database records have latest enrolledCourses & balance
            dbResults.forEach(item => {
              const key = item.studentId || `id-${item.id}`;
              combinedMap.set(key, item);
            });
            prev.forEach(item => {
              const key = item.studentId || `id-${item.id}`;
              if (!combinedMap.has(key)) combinedMap.set(key, item);
            });
            return Array.from(combinedMap.values());
          });
          setShowDropdown(true);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        // Silent catch for network cancel / offline
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      });
  }, [students, enquiries, selectedStudent]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const handleSelectStudent = useCallback((student) => {
    setSelectedStudent(student);
    setSearchQuery(student.name);
    setShowDropdown(false);
    setSearchResults([]);
    setSearching(false);
    // Auto-fill guardian name
    setRelation(student.guardianName || '');

    // Dynamically populate isolated individual course options
    const isolatedOptions = extractStudentCourses(student, enrollments);
    setStudentCourseOptions(isolatedOptions);

    // Initialize course fee dues for each course
    const dues = {};
    isolatedOptions.forEach(opt => {
      const defaultFee = (opt.feeDue && opt.feeDue > 0) ? opt.feeDue : ((opt.balance && opt.balance > 0) ? opt.balance : getCourseTargetFee(opt.course));
      dues[opt.course] = defaultFee;
    });
    setCourseFeeDues(dues);
    setTotalCourseFeesDue(String(
      isolatedOptions.reduce((sum, opt) => sum + (Number(dues[opt.course]) || 0), 0)
    ));

    if (isolatedOptions.length === 1) {
      // Exactly one course enrolled: auto-select it
      setSelectedCourse(isolatedOptions[0].course);
      setSelectedEnrollmentId(isolatedOptions[0].enrollmentId || '');
      setBatch(isolatedOptions[0].course);
    } else if (isolatedOptions.length > 1) {
      // Multiple courses enrolled (e.g., Sahil Choudhary with ADCA and UI/UX Design):
      // Default to "All Enrolled Courses (Bulk Payment)" to programmatically enable calculation rows for all active courses
      setSelectedCourse('ALL_COURSES');
      setSelectedEnrollmentId('BULK');
      setBatch('All Enrolled Courses (Bulk Payment)');
    } else {
      setSelectedCourse('');
      setSelectedEnrollmentId('');
      setBatch('');
    }
  }, [enrollments]);

  const handleCourseChange = (e) => {
    const chosen = e.target.value;
    setSelectedCourse(chosen);
    if (chosen === 'ALL_COURSES' || chosen === 'All Enrolled Courses (Bulk Payment)') {
      setBatch('All Enrolled Courses (Bulk Payment)');
      setSelectedEnrollmentId('BULK');
      setTotalCourseFeesDue(String(
        studentCourseOptions.reduce((sum, opt) => sum + (Number(courseFeeDues[opt.course]) || 0), 0)
      ));
    } else {
      setBatch(chosen);
      const found = studentCourseOptions.find(opt => opt.course === chosen);
      setSelectedEnrollmentId(found?.enrollmentId || '');
      setTotalCourseFeesDue(String(Number(courseFeeDues[chosen]) || getCourseTargetFee(chosen)));
    }
  };

  const handleClearForm = () => {
    setSelectedStudent(null);
    setSearchQuery('');
    setSearchResults([]);
    setShowDropdown(false);
    setSearching(false);
    setStudentCourseOptions([]);
    setSelectedCourse('');
    setSelectedEnrollmentId('');
    setCourseFeeDues({});
    setBatch('');
    setFeeMonth(isoDay(new Date()).slice(0, 7));
    setRelation('');
    setPaymentDate(isoDay(new Date()));
    setNotes('');
    setTransactionId('');
    setOthersDescription('');
    setEditingPayment(null);
    setBreakdown(Object.fromEntries(FEE_ITEMS.map(([key]) => [key, { cash: 0, cheque: 0, online: 0 }])));
    setTotalCourseFeesDue('');
    setNetPaymentReceived('');
    setOutstandingBalance('');
    setScheduleNextInstallment(false);
    setNextInstAmount('');
    setNextInstDate('');
  };

  const handleCollectStudentDue = (dueItem) => {
    setShowDuesModal(false);
    const matched = (students || []).find(s =>
      (dueItem.studentId && s.studentId === dueItem.studentId) ||
      (dueItem.phone && dueItem.phone !== '–' && s.phone === dueItem.phone) ||
      (dueItem.name && s.name && s.name.toLowerCase() === dueItem.name.toLowerCase())
    ) || (enquiries || []).find(e =>
      (dueItem.phone && dueItem.phone !== '–' && e.phone === dueItem.phone) ||
      (dueItem.name && e.name && e.name.toLowerCase() === dueItem.name.toLowerCase())
    );

    if (matched) {
      setLocalSlipPrefill({ student: matched, course: dueItem.course || '', enrollmentId: dueItem.enrollmentId || '' });
    } else {
      setLocalSlipPrefill({
        student: {
          id: dueItem.id,
          studentId: dueItem.studentId,
          name: dueItem.name,
          phone: dueItem.phone,
          course: dueItem.course,
          balance: dueItem.balance
        },
        course: dueItem.course || '',
        enrollmentId: dueItem.enrollmentId || ''
      });
    }
    setFeeTab('payment');
  };

  const handleOpenRecordPaymentFromLedger = useCallback((payload) => {
    const targetStu = payload?.student || payload;
    if (!targetStu) return;
    const matched = (students || []).find(s =>
      (targetStu.studentId && String(s.studentId) === String(targetStu.studentId)) ||
      (targetStu.id && String(s.id) === String(targetStu.id))
    );
    const baseStudent = matched || targetStu;
    const enrichedStudent = Array.isArray(payload?.enrollments) && payload.enrollments.length > 0 && !baseStudent.enrolledCourses
      ? { ...baseStudent, enrolledCourses: payload.enrollments }
      : baseStudent;
    setLedgerTarget(null);
    setShowDuesModal(false);
    setLocalSlipPrefill({
      student: enrichedStudent,
      course: payload?.course || targetStu?.course || '',
      enrollmentId: payload?.enrollmentId || ''
    });
    setFeeTab('payment');
  }, [students]);

  useEffect(() => {
    if (!paymentPrefill) return;
    handleOpenRecordPaymentFromLedger(paymentPrefill);
    if (onClearPaymentPrefill) onClearPaymentPrefill();
  }, [paymentPrefill, handleOpenRecordPaymentFromLedger, onClearPaymentPrefill]);

  const resolveStudentForFee = useCallback((fee) => {
    if (!fee) return {};
    const stuList = students || [];
    const enrList = enrollments || [];

    // 1. Strict match by studentId
    const feeSid = String(fee.studentId || '').trim().toLowerCase();
    if (feeSid) {
      const bySid = stuList.find(s => String(s.studentId || '').trim().toLowerCase() === feeSid);
      if (bySid) return bySid;
    }

    // 2. Match via enrollmentId -> enrollment's studentId
    const feeEnrId = String(fee.enrollmentId || '').trim().toLowerCase();
    if (feeEnrId && feeEnrId !== 'bulk') {
      const enr = enrList.find(e => String(e.enrollmentId || '').trim().toLowerCase() === feeEnrId);
      if (enr?.studentId) {
        const enrSid = String(enr.studentId).trim().toLowerCase();
        const byEnrSid = stuList.find(s => String(s.studentId || '').trim().toLowerCase() === enrSid);
        if (byEnrSid) return byEnrSid;
      }
    }

    // 3. Fallback to exact phone ONLY if BOTH studentId and enrollmentId are absent
    if (!feeSid && (!feeEnrId || feeEnrId === 'bulk')) {
      const feePhoneDigits = String(fee.studentPhone || '').replace(/\D/g, '').slice(-10);
      if (feePhoneDigits.length === 10) {
        const byPhone = stuList.find(s => String(s.phone || '').replace(/\D/g, '').slice(-10) === feePhoneDigits);
        if (byPhone) return byPhone;
      }
    }

    return {};
  }, [students, enrollments]);

  const handleStartEditPayment = (fee) => {
    setEditingPayment(fee);
    setFeeTab('payment');

    const resolvedStudent = resolveStudentForFee(fee);
    const matchedStudent = resolvedStudent?.id
      ? resolvedStudent
      : (!fee.studentId ? (enquiries || []).find(e => fee.enquiryId && String(e.id) === String(fee.enquiryId)) : null);

    if (matchedStudent) {
      setSelectedStudent(matchedStudent);
      setSearchQuery(matchedStudent.name || fee.studentName || '');
      const courses = extractStudentCourses(matchedStudent, enrollments);
      setStudentCourseOptions(courses);
    } else {
      setSelectedStudent({
        id: fee.enquiryId || fee.id,
        name: fee.studentName || 'Student',
        studentId: fee.studentId || ''
      });
      setSearchQuery(fee.studentName || '');
    }

    const details = fee.receiptDetails || {};
    setSelectedCourse(fee.course || details.course || '');
    if (fee.enrollmentId) setSelectedEnrollmentId(fee.enrollmentId);

    setPaymentDate(fee.paymentDate ? isoDay(parseDate(fee.paymentDate)) : isoDay(new Date()));
    setFeeMonth(fee.billingMonth || details.month || isoDay(new Date()).slice(0, 7));
    setRelation(details.relation || '');
    setNotes(fee.notes || '');
    setTransactionId(fee.transactionId || fee.receiptDetails?.transactionId || '');

    const items = details.items && typeof details.items === 'object' ? details.items : {
      others: {
        cash: String(fee.mode || '').toLowerCase().includes('cash') ? Number(fee.amount || 0) : 0,
        cheque: String(fee.mode || '').toLowerCase().includes('cheque') ? Number(fee.amount || 0) : 0,
        online: (String(fee.mode || '').toLowerCase().includes('upi') || String(fee.mode || '').toLowerCase().includes('online')) ? Number(fee.amount || 0) : 0
      }
    };
    const initialBreakdown = Object.fromEntries(
      FEE_ITEMS.map(([k]) => [
        k,
        {
          cash: Number((items[k] || {}).cash) || 0,
          cheque: Number((items[k] || {}).cheque) || 0,
          online: Number((items[k] || {}).online) || 0
        }
      ])
    );
    setBreakdown(initialBreakdown);

    const desc = fee.othersDescription || details.othersDescription || '';
    setOthersDescription(desc);

    setTotalCourseFeesDue(
      fee.totalDue != null ? String(fee.totalDue) : (details.totalCourseFeesDue != null ? String(details.totalCourseFeesDue) : '')
    );
    setNetPaymentReceived(fee.amount != null ? String(fee.amount) : '');
    setOutstandingBalance(
      fee.balance != null ? String(fee.balance) : (details.outstandingBalance != null ? String(details.outstandingBalance) : '')
    );

    if (onToast) {
      onToast(`Editing payment record #${fee.id} for ${fee.studentName || 'Student'}`);
    }
  };

  const handleSubmitPayment = async (e) => {
    e.preventDefault();
    if (!selectedStudent) {
      onToast("Search and pick a student first.", true);
      return;
    }
    if (!selectedCourse || !selectedCourse.trim()) {
      onToast("Please select a course or Bulk Payment option.", true);
      return;
    }

    const enteredNet = netPaymentReceived !== '' ? parseFloat(netPaymentReceived) : NaN;
    const breakdownTotal = parseFloat(totalAmount) || 0;
    const finalAmount = !isNaN(enteredNet) && enteredNet > 0 ? enteredNet : (breakdownTotal > 0 ? breakdownTotal : 0);

    if (finalAmount <= 0) {
      onToast("Please enter the payment amount in Net Payment Received or in the fee breakdown table.", true);
      return;
    }

    setSavingPayment(true);
    const modes = [];
    if (totals.cash) modes.push("Cash");
    if (totals.cheque) modes.push("Cheque");
    if (totals.online) modes.push("UPI/Online");
    const mode = modes.join(" + ") || "Cash";

    const isBulk = selectedCourse === 'ALL_COURSES' || selectedCourse === 'All Enrolled Courses (Bulk Payment)';
    const finalCourseName = isBulk ? "All Enrolled Courses (Bulk Payment)" : selectedCourse.trim();

    const parsedDue = totalCourseFeesDue !== '' ? (parseFloat(totalCourseFeesDue) || 0) : 0;
    const parsedOutstanding = outstandingBalance !== '' ? (parseFloat(outstandingBalance) || 0) : 0;

    const payload = {
      enquiryId: Number(selectedStudent.id),
      studentId: selectedStudent.studentId,
      course: finalCourseName,
      isBulkPayment: isBulk,
      selectedCourses: isBulk ? studentCourseOptions.map(c => c.course) : [selectedCourse.trim()],
      enrollmentId: isBulk ? studentCourseOptions.map(c => c.enrollmentId).filter(Boolean).join(',') : (selectedEnrollmentId || undefined),
      courseId: isBulk ? "BULK" : (selectedEnrollmentId || undefined),
      billingMonth: feeMonth,
      amount: finalAmount,
      totalCourseFeesDue: parsedDue,
      outstandingBalance: parsedOutstanding,
      balance: parsedOutstanding,
      paymentDate: paymentDate || isoDay(new Date()),
      mode,
      transactionId: transactionId.trim(),
      notes: notes.trim(),
      othersDescription: othersDescription.trim(),
      receiptDetails: {
        batch: isBulk ? "All Enrolled Courses (Bulk)" : selectedCourse.trim(),
        course: finalCourseName,
        isBulkPayment: isBulk,
        courses: isBulk ? studentCourseOptions.map(c => c.course) : [selectedCourse.trim()],
        totalCourseFeesDue: parsedDue,
        netPaymentReceived: finalAmount,
        outstandingBalance: parsedOutstanding,
        transactionId: transactionId.trim(),
        isSettled: outstandingBalance !== '' && parsedOutstanding === 0,
        enrollmentId: isBulk ? "BULK" : (selectedEnrollmentId || undefined),
        month: feeMonth,
        relation: relation.trim(),
        othersDescription: othersDescription.trim(),
        items: breakdown
      }
    };

    try {
      if (editingPayment && editingPayment.id) {
        if (onUpdatePayment) {
          await onUpdatePayment(editingPayment.id, payload);
        } else {
          await api.updateFee(editingPayment.id, payload);
          onToast("Payment record updated successfully.");
        }
      } else {
        await onSavePayment(payload);
        if (scheduleNextInstallment && parsedOutstanding > 0 && selectedStudent?.studentId && nextInstDate && Number(nextInstAmount) > 0) {
          try {
            await api.saveInstallments({
              studentId: selectedStudent.studentId,
              enrollmentId: isBulk ? '' : (selectedEnrollmentId || ''),
              course: finalCourseName,
              installmentNo: 1,
              dueAmount: Number(nextInstAmount),
              dueDate: nextInstDate,
              notes: notes.trim() || 'Scheduled during fee collection'
            });
            onToast && onToast(`Next installment due ${nextInstDate} scheduled in Notification alerts.`);
          } catch (instErr) {
            onToast && onToast(instErr?.message || 'Payment saved, but installment schedule could not be saved.', true);
          }
        }
      }
      handleClearForm();
      setFeeTab('dashboard');
    } catch (err) {
      onToast(err.message || "Unable to save fee payment.", true);
    } finally {
      setSavingPayment(false);
    }
  };

  const allFeesArray = useMemo(() => (Array.isArray(fees) ? fees : []), [fees]);
  // Issue 1: Voided/cancelled receipts MUST never count in totals, KPIs, charts, or active history
  const baseFeesList = useMemo(() => allFeesArray.filter((f) => !isFeeCancelled(f)), [allFeesArray]);
  const voidedFeesList = useMemo(() => allFeesArray.filter((f) => isFeeCancelled(f)), [allFeesArray]);

  const handleConfirmVoid = async (reason) => {
    if (!voidTarget || voidBusy) return;
    setVoidBusy(true);
    try {
      if (onDeletePayment) {
        await onDeletePayment(voidTarget.id, reason);
      } else {
        await api.voidFee(voidTarget.id, reason);
        onToast && onToast('Receipt voided and moved to Audit View.');
        if (onRefresh) await onRefresh();
      }
      setVoidTarget(null);
    } catch (err) {
      // App.jsx handleDeletePayment already displays the error toast when provided
      if (!onDeletePayment) {
        onToast && onToast(err?.message || 'Something went wrong while voiding this receipt. Please retry.', true);
      }
    } finally {
      setVoidBusy(false);
    }
  };

  // Filtered payments by global Date Range
  const filteredFees = useMemo(() => {
    if (!hasDateFilter || (!activeRange.start && !activeRange.end)) return baseFeesList;

    return baseFeesList.filter((f) => {
      const pDate = parseDate(f.paymentDate);
      if (!pDate) return false;
      if (activeRange.start && pDate < activeRange.start) return false;
      if (activeRange.end && pDate >= activeRange.end) return false;
      return true;
    });
  }, [baseFeesList, hasDateFilter, activeRange]);

  const historyFees = filteredFees;

  // Auto-initialize selectedReceiptPaymentId to first available record if unset
  useEffect(() => {
    if (!selectedReceiptPaymentId && historyFees.length > 0) {
      setSelectedReceiptPaymentId(String(historyFees[0].id));
    }
  }, [historyFees, selectedReceiptPaymentId]);

  // Issue Printable Receipt
  const handleIssueReceipt = async (targetPaymentId, directFee) => {
    // If targetPaymentId is a React SyntheticEvent or not a primitive, fallback to selectedReceiptPaymentId
    const isPrimitive = typeof targetPaymentId === 'string' || typeof targetPaymentId === 'number';
    const feeId = (isPrimitive && targetPaymentId)
      ? String(targetPaymentId)
      : (selectedReceiptPaymentId || (fees.length > 0 ? String(fees[0].id) : (historyFees.length > 0 ? String(historyFees[0].id) : null)));

    if (!feeId && !directFee) {
      onToast("Select a recorded payment first.", true);
      return;
    }

    const fee = (directFee && typeof directFee === 'object' && directFee.id)
      ? directFee
      : fees.find(f => String(f.id) === String(feeId)) ||
        historyFees.find(f => String(f.id) === String(feeId));

    if (!fee) {
      onToast("Selected payment could not be found.", true);
      return;
    }

    const receiptWin = window.open("", "_blank", "width=820,height=750");
    if (!receiptWin) {
      onToast("Allow pop-ups to print the receipt.", true);
      return;
    }

    let receiptNumber;
    let issued;
    try {
      issued = await api.issueReceipt(fee.id);
      if (!issued || !issued.receiptNumber) throw new Error('The server did not return a receipt number.');
      receiptNumber = issued.receiptNumber;
    } catch (err) {
      receiptWin.close();
      onToast(err?.message || 'Receipt could not be issued. Please try again.', true);
      return;
    }

    const hasManualBreakdown = (Array.isArray(fee.categoryBreakdown) && fee.categoryBreakdown.length > 0)
      || (Array.isArray(fee.receiptDetails?.categoryLines) && fee.receiptDetails.categoryLines.length > 0);
    if (hasManualBreakdown) {
      receiptWin.close();
      const matchedStuForSlip = resolveStudentForFee(fee);
      printManualSlipReceipt(
        fee,
        receiptNumber,
        {
          name: fee.studentName || matchedStuForSlip?.name || 'Student',
          studentId: issued?.studentId || fee.studentId || matchedStuForSlip?.studentId || '–',
          course: fee.course || fee.receiptDetails?.course || matchedStuForSlip?.course || '–',
          phone: issued?.studentPhone || matchedStuForSlip?.phone || fee.studentPhone || '–'
        },
        fee.receivedBy || user?.name || 'Admin'
      );
      return;
    }

    const matchedStudent = resolveStudentForFee(fee);
    const matchedEnquiry = (!matchedStudent?.id && !fee.studentId && fee.enquiryId)
      ? ((enquiries || []).find(e => String(e.id) === String(fee.enquiryId)) || {})
      : {};
    const record = matchedStudent?.id ? matchedStudent : matchedEnquiry;
    const details = fee.receiptDetails || {};
    const receiptStudentName = fee.studentName || record.name || "Student";
    const receiptStudentId = issued?.studentId || fee.studentId || details.studentId || record.studentId || "–";
    const receiptPhone = issued?.studentPhone || matchedStudent?.phone || fee.studentPhone || matchedEnquiry?.phone || "–";
    const receiptCourse = fee.course || details.course || details.batch || record.course || "–";
    const receiptBatch = details.batch || fee.course || record.batch || "–";
    const receiptTransactionId = fee.transactionId || details.transactionId || "–";
    const isOnline = String(fee.mode || '').toLowerCase().includes('upi') || String(fee.mode || '').toLowerCase().includes('online') || String(fee.mode || '').toLowerCase().includes('bank');
    const items = details.items && typeof details.items === 'object' ? details.items : {
      others: {
        cash: !isOnline ? Number(fee.amount || 0) : 0,
        online: isOnline ? Number(fee.amount || 0) : 0
      }
    };

    const feeTotals = feeBreakdownTotals(Object.assign(
      Object.fromEntries(FEE_ITEMS.map(([key]) => [key, { cash: 0, online: 0 }])),
      items
    ));
    const total = Number(fee.amount || 0);
    const monthValue = details.month || (fee.paymentDate ? String(fee.paymentDate).slice(0, 7) : "");
    const monthLabel = monthValue ? new Date(`${monthValue}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" }) : "–";
    const amountWords = numberToIndianWords(total);
    const othersDesc = fee.othersDescription || details.othersDescription || '';
    const rowsHtml = FEE_ITEMS.map(([key, label], index) => {
      const item = items[key] || {};
      const cash = Number(item.cash) || 0;
      const bankOnline = (Number(item.online) || 0) + (Number(item.cheque) || 0);
      const itemTotal = cash + bankOnline;
      const displayLabel = (key === 'others' && othersDesc)
        ? `${label} (${othersDesc})`
        : label;
      return `
        <tr>
          <td>${index + 1}.</td>
          <th scope="row">${escapeReceiptHtml(displayLabel)}</th>
          <td>${cash ? `₹${cash.toLocaleString("en-IN")}` : ''}</td>
          <td>${bankOnline ? `₹${bankOnline.toLocaleString("en-IN")}` : ''}</td>
          <td>${itemTotal ? `₹${itemTotal.toLocaleString("en-IN")}` : ''}</td>
        </tr>
      `;
    }).join("");

    const displayModes = [];
    if (feeTotals.cash) displayModes.push("Cash");
    if (feeTotals.online || feeTotals.cheque) displayModes.push("UPI/Bank");
    const displayMode = displayModes.join(" and ") || "Cash";

    receiptWin.document.write(`
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Receipt - ${escapeReceiptHtml(receiptNumber)}</title>
        <style>
          *{box-sizing:border-box}
          body{font:14px Arial,sans-serif;color:#273044;margin:24px auto;max-width:760px;padding:24px}
          header{text-align:center;border-bottom:2px solid #c95f58;padding-bottom:14px;margin-bottom:16px}
          h1{font-size:22px;color:#a84e49;margin:0 0 5px}
          header p{margin:0;color:#596275}
          .topline,.studentline{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:8px 0;border-bottom:1px solid #cbd0d8}
          .topline div:last-child{text-align:right}
          .studentline{grid-template-columns:1fr 1fr}
          .studentline div{padding:4px 0}
          .receipt-title{text-align:center;font-weight:700;margin:16px 0 8px;font-size:16px;color:#173a80}
          table{width:100%;border-collapse:collapse;margin:12px 0}
          th,td{border:1px solid #aeb6c2;padding:8px 9px;text-align:left}
          thead th{color:#b2544e;background:#fff7f5}
          tbody td:first-child{width:38px}
          tbody td:nth-child(n+3),tfoot td{text-align:right}
          .total-row th,.total-row td{font-weight:700}
          .words{padding:8px 0;border-bottom:1px dotted #8b929e;margin-top:10px}
          .note{font-size:12px;margin-top:22px;color:#6b7280}
          .signatures{display:flex;justify-content:space-between;margin-top:44px}
          .signatures span{min-width:150px;border-top:1px solid #717987;text-align:center;padding-top:6px}
          .receipt-meta{font-size:12px;color:#5f6877;margin-top:12px}
          button{margin-top:24px;padding:10px 18px;border:0;background:#173a80;color:#fff;border-radius:6px;cursor:pointer;font-weight:bold}
          @media print{body{margin:0 auto;padding:12px}button{display:none}}
        </style>
      </head>
      <body>
        <header>
          <h1>${escapeReceiptHtml(ORG.fullName)}</h1>
          <p>${escapeReceiptHtml(ORG.domain || "")}</p>
        </header>
        <div class="topline">
          <div><b>Receipt No.:</b> ${escapeReceiptHtml(receiptNumber)}</div>
          <div><b>Payment Date:</b> ${escapeReceiptHtml(fmtDate(fee.paymentDate))}</div>
        </div>
        <div class="studentline">
          <div><b>Student:</b> ${escapeReceiptHtml(receiptStudentName)}</div>
          <div><b>Student ID:</b> ${escapeReceiptHtml(receiptStudentId)}</div>
          <div><b>Course:</b> ${escapeReceiptHtml(receiptCourse)}</div>
          <div><b>Batch:</b> ${escapeReceiptHtml(receiptBatch)}</div>
          <div><b>To Month:</b> ${escapeReceiptHtml(monthLabel)}</div>
          <div><b>Phone:</b> ${escapeReceiptHtml(receiptPhone)}</div>
          <div style="grid-column:1/-1"><b>Parent / Guardian:</b> ${escapeReceiptHtml(details.relation || "–")}</div>
        </div>
        <div class="receipt-title">OFFICIAL FEE RECEIPT</div>
        <table>
          <thead>
            <tr>
              <th>S.No.</th>
              <th>Particulars</th>
              <th>Cash</th>
              <th>UPI / Bank</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
          <tfoot>
            <tr>
              <th colspan="2">TOTAL</th>
              <td>₹${feeTotals.cash.toLocaleString("en-IN")}</td>
              <td>₹${(feeTotals.online + feeTotals.cheque).toLocaleString("en-IN")}</td>
              <td class="total-row">₹${total.toLocaleString("en-IN")}</td>
            </tr>
          </tfoot>
        </table>
        <div class="words"><b>Amount in words:</b> ${escapeReceiptHtml(amountWords)}</div>
        <div class="receipt-meta">
          <b>Payment amount:</b> ₹${total.toLocaleString("en-IN")}<br>
          <b>Payment mode:</b> ${escapeReceiptHtml(fee.mode || displayMode)}<br>
          ${receiptTransactionId && receiptTransactionId !== '–' ? `<b>UTR / Transaction ID:</b> ${escapeReceiptHtml(receiptTransactionId)}<br>` : ''}
          ${fee.notes ? `<b>Remarks:</b> ${escapeReceiptHtml(fee.notes)}` : ''}
        </div>
        <p class="note"><b>Note:</b> Fee once deposited will not be refundable in any condition.</p>
        <div class="signatures">
          <span>Student / Payer</span>
          <span>Authorized Signature</span>
        </div>
        <button onclick="window.print()">Print / Save as PDF</button>
      </body>
      </html>
    `);
    receiptWin.document.close();
  };

  // Format message text for the interactive WhatsApp modal
  const buildWhatsAppText = useCallback((type, params) => {
    const sName = params.name || 'Student';
    const cName = params.course || 'Professional Course';
    const orgName = ORG.fullName || 'LBSTI (Lal Bahadur Shastri Training Institute)';
    const orgPhone = ORG.phone || '9990352721';

    if (type === 'pending_fee') {
      const balanceNum = parseFloat(params.balance) || 0;
      const formattedBalance = balanceNum.toLocaleString('en-IN');
      return `Dear *${sName}*,\n\n` +
        `Greetings from *${orgName}*.\n\n` +
        `This is a gentle reminder regarding your enrolled course: *${cName}*.\n` +
        `Your current outstanding fee balance is: *₹${formattedBalance}*.\n\n` +
        `Kindly arrange to clear the pending fees at your earliest convenience to maintain continuous batch attendance and certification processing.\n\n` +
        `If you have already made the payment, please share the transaction receipt with us so we can update your ledger.\n\n` +
        `For UPI / Bank details or any queries, feel free to contact us.\n\n` +
        `Warm regards,\n` +
        `*Accounts Office - ${orgName}*\n` +
        `📞 ${orgPhone} | 🌐 lbstimn.com`;
    }

    if (type === 'assignment') {
      const topic = params.assignmentTopic || 'Coursework Assignment / Practical Lab';
      return `Dear *${sName}*,\n\n` +
        `Greetings from *${orgName}*.\n\n` +
        `This is a reminder regarding your course: *${cName}*.\n` +
        `Our academic records show that your assignment submission (*${topic}*) is currently pending.\n\n` +
        `Please complete and submit your work to your instructor at the earliest. Timely assignment completion is required for practical evaluation and your course certification.\n\n` +
        `If you need any guidance or lab practice time, please coordinate with your faculty during your batch hours.\n\n` +
        `Best regards,\n` +
        `*Academic & Faculty Team*\n` +
        `*${orgName}*\n` +
        `📞 ${orgPhone}`;
    }

    if (type === 'receipt') {
      return buildFeeReceiptWhatsAppMessage({
        studentName: sName,
        studentId: params.studentId || '',
        course: cName,
        paidAmount: params.amount || 0,
        remainingBalance: params.balance ?? 0,
        receiptRef: params.receiptNumber || 'REC-PAID',
        paymentMode: params.mode || 'Cash',
        paymentDate: params.date || fmtDate(new Date())
      });
    }

    return `Hello *${sName}*,\n\nGreetings from *${orgName}* regarding your course *${cName}*.`;
  }, []);

  // Open the receipt-sharing modal for a payment row
  const handleOpenWhatsAppModal = async (fee) => {
    let issued;
    try {
      issued = await api.issueReceipt(fee.id);
      if (!issued || !issued.receiptNumber) throw new Error('The server did not return a receipt number.');
    } catch (err) {
      onToast(err?.message || 'Receipt could not be issued. Please try again.', true);
      return;
    }

    const student = resolveStudentForFee(fee);
    const fallbackEnquiry = (!student?.id && !fee.studentId && fee.enquiryId)
      ? ((enquiries || []).find(e => String(e.id) === String(fee.enquiryId)) || {})
      : {};

    const studentName = fee.studentName || student.name || fallbackEnquiry.name || 'Student';
    const phone = issued?.studentPhone || student.phone || fee.studentPhone || fallbackEnquiry.phone || '';
    const altPhone = issued?.studentAltPhone || student.altPhone || fee.studentAltPhone || '';
    const email = student.email || fee.studentEmail || fallbackEnquiry.email || '';
    const studentId = issued?.studentId || fee.studentId || student.studentId || '';
    const course = fee.course || student.course || student.courses || 'Professional Course';

    let pendingAmt = 0;
    if (fee.balance != null && Number(fee.balance) >= 0) {
      pendingAmt = Number(fee.balance);
    } else if (fee.outstandingBalance != null && Number(fee.outstandingBalance) >= 0) {
      pendingAmt = Number(fee.outstandingBalance);
    } else if (fee.receiptDetails && fee.receiptDetails.outstandingBalance != null) {
      pendingAmt = Number(fee.receiptDetails.outstandingBalance);
    } else if (student.balance != null && Number(student.balance) >= 0) {
      pendingAmt = Number(student.balance);
    }

    const dateFormatted = fee.paymentDate ? fmtDate(fee.paymentDate) : fmtDate(new Date());
    const transaction = fee.transactionId || fee.receiptDetails?.transactionId || issued.transactionId || '';

    setWaTargetFee(fee);
    setWaRecipientName(studentName);
    setWaRecipientPhone(phone);
    setWaRegisteredPhone(phone);
    setWaStudentAltPhone(altPhone);
    setWaRecipientEmail(email);
    setWaStudentId(studentId);
    setWaCourseName(course);
    setWaPendingBalance(pendingAmt > 0 ? String(pendingAmt) : '0');
    setWaAssignmentTopic('Module Practical / Assignment Submission');
    setWaReceiptNumber(issued.receiptNumber);
    setWaPaidAmount(String(fee.amount || '0'));
    setWaPaymentMode(fee.mode || 'Cash');
    setWaPaymentDate(dateFormatted);
    setWaTransactionId(transaction);

    const defaultType = 'receipt';
    setWaMessageType(defaultType);

    const initialText = buildWhatsAppText(defaultType, {
      name: studentName,
      course,
      balance: pendingAmt > 0 ? String(pendingAmt) : '0',
      assignmentTopic: 'Module Practical / Assignment Submission',
      receiptNumber: issued.receiptNumber,
      amount: String(fee.amount || '0'),
      date: dateFormatted,
      mode: fee.mode || 'Cash',
      studentId,
      transactionId: transaction
    });
    setWaCustomMessage(initialText);
    setShowWhatsAppModal(true);
  };

  // Direct 1-click Receipt WhatsApp dispatch from Recent Transactions & Payment History
  const handleSendDirectWhatsAppReceipt = (tx) => {
    const fee = tx?.fee || tx || {};
    const matchedStudent = resolveStudentForFee(fee);
    const targetPhone = matchedStudent.phone || tx?.studentPhone || fee.studentPhone || '';
    const remBal = fee.balance != null
      ? Number(fee.balance)
      : (fee.receiptDetails?.outstandingBalance != null
        ? Number(fee.receiptDetails.outstandingBalance)
        : Number(matchedStudent.balance ?? 0));
    const receiptNo = tx.receiptNo || fee.receiptNumber || `LBSTI-${new Date(fee.paymentDate || Date.now()).getFullYear()}-${String(fee.id).padStart(6, '0')}`;
    const receiptMessage = buildFeeReceiptWhatsAppMessage({
      studentName: tx.studentName || fee.studentName || matchedStudent.name || 'Student',
      studentId: tx.studentId || fee.studentId || matchedStudent.studentId || '',
      course: tx.course || fee.course || matchedStudent.course || 'Course',
      paidAmount: tx.amount ?? fee.amount ?? 0,
      remainingBalance: remBal,
      receiptRef: receiptNo,
      paymentMode: tx.mode || fee.mode || 'Cash',
      paymentDate: tx.date || (fee.paymentDate ? fmtDate(fee.paymentDate) : '')
    });

    const waUrl = getWhatsAppUrl(targetPhone, receiptMessage);
    if (!waUrl) {
      onToast && onToast(`No valid registered phone found for ${tx.studentName || fee.studentName}. Opening message dialog so you can select/enter a number.`, true);
      handleOpenWhatsAppModal(fee);
      return;
    }

    // Ensure receipt number is persisted if not yet issued on server
    if (!fee.receiptNumber && (tx.id || fee.id)) {
      api.issueReceipt(tx.id || fee.id).catch(() => {});
    }
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  // Open Interactive WhatsApp Choice Modal from Outstanding Dues Table
  const handleOpenWhatsAppModalFromDues = (item) => {
    setWaTargetFee(null);
    setWaRecipientName(item.name || 'Student');
    const cleanPhone = item.phone && item.phone !== '–' ? item.phone : '';
    setWaRecipientPhone(cleanPhone);
    setWaRegisteredPhone(cleanPhone);
    setWaStudentAltPhone(item.altPhone || '');
    setWaRecipientEmail('');
    setWaStudentId(item.studentId || '');
    setWaCourseName(item.course || 'Professional Course');
    setWaPendingBalance(String(item.balance || '0'));
    setWaAssignmentTopic('Module Practical / Assignment Submission');
    setWaReceiptNumber('DUE-REMINDER');
    setWaPaidAmount('0');
    setWaPaymentMode('Cash');
    setWaPaymentDate(fmtDate(new Date()));
    setWaTransactionId('');

    setWaMessageType('pending_fee');
    const initialText = buildWhatsAppText('pending_fee', {
      name: item.name,
      course: item.course,
      balance: String(item.balance || '0'),
      assignmentTopic: 'Module Practical / Assignment Submission',
      receiptNumber: 'DUE-REMINDER',
      amount: '0',
      date: fmtDate(new Date()),
      mode: 'Cash'
    });
    setWaCustomMessage(initialText);
    setShowWhatsAppModal(true);
  };

  const handleExportFeesCSV = () => {
    const exportList = historySearchQuery.trim() || historyStudentFilter ? displayedHistoryFees : filteredFees;
    if (!exportList.length) {
      onToast("Nothing to export for this search / date range", true);
      return;
    }
    const itemColumns = FEE_ITEMS.flatMap(([key, label]) => [
      [key, `${label} Cash`],
      [key, `${label} UPI/Bank`]
    ]);
    const headers = [
      "Receipt No.", "Student", "Student ID", "Transaction ID", "Course", "Batch", "Fee month", "Relation",
      ...itemColumns.map(([, label]) => label),
      "Others Description",
      "Total", "Mode", "Date", "Received by", "Notes"
    ];
    const escapeCsv = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;

    const csvContent = [
      headers.map(escapeCsv).join(","),
      ...exportList.map((f) => {
        const resolvedStu = resolveStudentForFee(f);
        const enquiry = resolvedStu?.id ? resolvedStu : ((!f.studentId && f.enquiryId) ? ((enquiries || []).find(e => String(e.id) === String(f.enquiryId)) || {}) : {});
        const details = f.receiptDetails || {};
        const items = details.items || {
          others: {
            cash: String(f.mode || '').toLowerCase() === 'cash' ? Number(f.amount || 0) : 0,
            online: String(f.mode || '').toLowerCase() !== 'cash' ? Number(f.amount || 0) : 0
          }
        };
        const breakdownValues = itemColumns.map(([key, modeLabel]) => {
          const isCash = modeLabel.toLowerCase().endsWith("cash");
          const item = items[key] || {};
          return isCash ? (Number(item.cash) || 0) : ((Number(item.online) || 0) + (Number(item.cheque) || 0));
        });

        const receiptNo = f.receiptNumber || `LBSTI-${new Date(f.paymentDate || Date.now()).getFullYear()}-${String(f.id).padStart(6, '0')}`;

        return [
          receiptNo,
          f.studentName || enquiry.name || "Unknown",
          f.studentId || enquiry.studentId || "",
          f.transactionId || "",
          enquiry.course || f.course || "",
          details.batch || enquiry.batch || "",
          details.month || "",
          details.relation || "",
          ...breakdownValues,
          f.othersDescription || details.othersDescription || "",
          f.amount,
          f.mode,
          f.paymentDate ? isoDay(parseDate(f.paymentDate)) : "",
          f.receivedBy || "Admin",
          f.notes || ""
        ].map(escapeCsv).join(",");
      })
    ].join("\r\n");

    const blob = new Blob(["\ufeff" + csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `fee-payments-${isoDay(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    onToast(`Exported ${filteredFees.length} fee payment records`);
  };

  // Dashboard calculations from filtered fees
  const feesCount = filteredFees.length;
  const totalCollected = filteredFees.reduce((sum, f) => sum + (Number(f.amount) || 0), 0);
  const thisMonth = new Date().getMonth();
  const thisYear = new Date().getFullYear();
  const monthFees = filteredFees.filter(f => {
    const d = parseDate(f.paymentDate);
    return d && d.getMonth() === thisMonth && d.getFullYear() === thisYear;
  });
  const monthFeesCount = monthFees.length;
  const monthTotal = monthFees.reduce((sum, f) => sum + (Number(f.amount) || 0), 0);
  const avgPayment = filteredFees.length ? Math.round(totalCollected / filteredFees.length) : 0;

  // Block D: Single canonical Fee Dues source across Dashboard, DailyFeeDuePanel, and Payments
  // Due Now = ONLY unpaid installments or category balances with due_date <= today (IST).
  // Future amounts stay in Upcoming; unscheduled balances stay in Schedule not set.
  const feePendingKpis = useMemo(
    () => computeFeePendingKpis(students, enrollments, enquiries),
    [students, enrollments, enquiries]
  );

  const mapCanonicalRow = useCallback((row) => ({
    id: row.studentRecordId || row.installmentId || row.categoryBalanceId || row.studentId,
    studentId: row.studentId || '',
    enrollmentId: row.enrollmentId || '',
    name: row.studentName || 'Student',
    phone: row.phone || '–',
    course: row.course || 'General Course',
    slotLabel: row.slotLabel || '',
    dueDate: row.dueDate || null,
    status: row.urgency || 'due',
    balance: Number(row.amountDue ?? row.balance ?? 0)
  }), []);

  const dueNowCanonicalList = useMemo(() => {
    if (!canonicalDues) return feePendingKpis.activePendingList;
    return [
      ...(Array.isArray(canonicalDues.overdue) ? canonicalDues.overdue : []),
      ...(Array.isArray(canonicalDues.dueToday) ? canonicalDues.dueToday : [])
    ].map(mapCanonicalRow);
  }, [canonicalDues, feePendingKpis.activePendingList, mapCanonicalRow]);

  const upcomingCanonicalList = useMemo(() => {
    if (!canonicalDues) return [];
    return [
      ...(Array.isArray(canonicalDues.dueSoon) ? canonicalDues.dueSoon : []),
      ...(Array.isArray(canonicalDues.upcoming) ? canonicalDues.upcoming : [])
    ].map(mapCanonicalRow);
  }, [canonicalDues, mapCanonicalRow]);

  const scheduleNotSetCanonicalList = useMemo(() => {
    if (!canonicalDues) return [];
    return (Array.isArray(canonicalDues.scheduleNotSet) ? canonicalDues.scheduleNotSet : []).map(mapCanonicalRow);
  }, [canonicalDues, mapCanonicalRow]);

  const pendingDuesList = duesTab === 'upcoming'
    ? upcomingCanonicalList
    : duesTab === 'scheduleNotSet'
      ? scheduleNotSetCanonicalList
      : dueNowCanonicalList;
  const totalOutstandingDues = canonicalDues
    ? Number(canonicalDues.summary?.totalDueAmount || 0)
    : feePendingKpis.activePendingTotal;
  const pendingStudentsCount = canonicalDues
    ? Number(canonicalDues.summary?.dueStudentCount || 0)
    : feePendingKpis.activePendingCount;
  const scheduleNotSetCount = canonicalDues ? Number(canonicalDues.summary?.scheduleNotSetCount || 0) : 0;
  const scheduleNotSetTotal = canonicalDues ? Number(canonicalDues.summary?.scheduleNotSetTotal || 0) : 0;
  const upcomingDuesTotal = upcomingCanonicalList.reduce((sum, x) => sum + Number(x.balance || 0), 0);
  const excludedDuesCount = canonicalDues
    ? Number(canonicalDues.summary?.nonActiveCount || 0)
    : (feePendingKpis.nonActiveCount + feePendingKpis.enquiryOnlyCount);
  const excludedDuesTotal = canonicalDues
    ? Number(canonicalDues.summary?.nonActiveTotal || 0)
    : (feePendingKpis.nonActiveTotal + feePendingKpis.enquiryOnlyTotal);

  const filteredPendingDues = useMemo(() => {
    if (!duesSearch.trim()) return pendingDuesList;
    const q = duesSearch.trim().toLowerCase();
    return pendingDuesList.filter(item =>
      item.name.toLowerCase().includes(q) ||
      item.phone.toLowerCase().includes(q) ||
      item.course.toLowerCase().includes(q) ||
      (item.studentId && item.studentId.toLowerCase().includes(q)) ||
      (item.slotLabel && item.slotLabel.toLowerCase().includes(q))
    );
  }, [pendingDuesList, duesSearch]);

  // Payment Modes Distribution calculation from filtered fees
  const paymentModesData = useMemo(() => {
    let upi = 0;
    let cash = 0;
    let bank = 0;

    filteredFees.forEach(f => {
      const mode = String(f.mode || '').toLowerCase();
      const amt = Number(f.amount || 0);
      if (mode.includes('upi') || mode.includes('online')) {
        upi += amt;
      } else if (mode.includes('bank') || mode.includes('card') || mode.includes('transfer')) {
        bank += amt;
      } else {
        cash += amt;
      }
    });

    const items = [];
    if (upi > 0) items.push({ name: 'UPI', v: Math.round(upi), color: '#2563eb' });
    if (cash > 0) items.push({ name: 'Cash', v: Math.round(cash), color: '#059669' });
    if (bank > 0) items.push({ name: 'Bank Transfer', v: Math.round(bank), color: '#d97706' });

    return items;
  }, [filteredFees, hasDateFilter]);

  // Fee collections trend data (adapts to date filter or defaults to last 6 calendar months)
  const { monthlyTrendData, trendMeta } = useMemo(() => {
    const list = filteredFees;

    if (hasDateFilter && activeRange.start && activeRange.end) {
      const start = sod(activeRange.start);
      const lastIncluded = addDays(sod(activeRange.end), -1);
      const spanDays = Math.max(1, dayDiff(start, lastIncluded) + 1);

      if (spanDays <= 35) {
        // Day-by-day points for date range
        const days = [];
        for (let i = 0; i < spanDays; i++) {
          const curDate = addDays(start, i);
          const iso = isoDay(curDate);
          const label = `${curDate.getDate()} ${MON[curDate.getMonth()]}`;
          const full = `${curDate.getDate()} ${MON[curDate.getMonth()]} ${curDate.getFullYear()}`;
          days.push({ key: iso, label, full, v: 0, count: 0 });
        }

        list.forEach((f) => {
          const pDate = parseDate(f.paymentDate);
          if (!pDate) return;
          const iso = isoDay(pDate);
          const match = days.find((d) => d.key === iso);
          if (match) {
            match.v += Number(f.amount || 0);
            match.count += 1;
          }
        });

        return {
          monthlyTrendData: days,
          trendMeta: {
            title: `Collection Trend (${rangeLabel})`,
            sub: `Daily collections for ${rangeLabel}`,
            total: days.reduce((acc, d) => acc + d.v, 0),
            periodLabel: `${spanDays}-Day Total`
          }
        };
      }
    }

    // Default view: last 6 calendar months
    const now = new Date();
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const year = d.getFullYear();
      const monthNum = d.getMonth();
      const key = `${year}-${String(monthNum + 1).padStart(2, '0')}`;
      const shortName = d.toLocaleDateString('en-IN', { month: 'short' });
      const fullName = d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
      months.push({ key, year, monthNum, label: shortName, full: fullName, v: 0, count: 0 });
    }

    list.forEach((f) => {
      const fDate = parseDate(f.paymentDate);
      if (!fDate) return;
      const fKey = `${fDate.getFullYear()}-${String(fDate.getMonth() + 1).padStart(2, '0')}`;
      const targetMonth = months.find((m) => m.key === fKey);
      if (targetMonth) {
        targetMonth.v += Number(f.amount || 0);
        targetMonth.count += 1;
      }
    });

    return {
      monthlyTrendData: months,
      trendMeta: {
        title: hasDateFilter ? `Monthly Collection Trend (${rangeLabel})` : 'Monthly Collection Trend',
        sub: hasDateFilter ? `Fee collections recorded for ${rangeLabel}` : 'Fee collections trend over the past 6 months',
        total: months.reduce((acc, m) => acc + m.v, 0),
        periodLabel: hasDateFilter ? `${rangeLabel} Total` : '6-Month Total'
      }
    };
  }, [filteredFees, hasDateFilter, activeRange, rangeLabel]);

  // Recent Transactions calculation from filtered fees
  const recentTransactions = useMemo(() => {
    return filteredFees.map((f) => {
      const student = resolveStudentForFee(f);
      const fallbackEnquiry = (!student?.id && !f.studentId && f.enquiryId)
        ? ((enquiries || []).find(e => String(e.id) === String(f.enquiryId)) || {})
        : {};
      const receiptNo = f.receiptNumber || `LBSTI-${new Date(f.paymentDate || Date.now()).getFullYear()}-${String(f.id).padStart(6, '0')}`;
      const studentName = f.studentName || student.name || fallbackEnquiry.name || "Enrolled Student";
      const course = f.course || f.receiptDetails?.course || f.receiptDetails?.batch || student.course || "–";
      const dateStr = f.paymentDate ? fmtDate(f.paymentDate) : fmtDate(new Date());
      const amount = Number(f.amount || 0);
      const mode = f.mode || "Cash";
      const status = f.status || "Completed";

      return {
        id: f.id,
        receiptNo,
        studentId: f.studentId || student.studentId || '',
        enquiryId: f.enquiryId || null,
        studentName,
        studentPhone: f.studentPhone || student.phone || fallbackEnquiry.phone || '',
        studentAltPhone: f.studentAltPhone || student.altPhone || '',
        date: dateStr,
        course,
        amount,
        mode,
        status,
        othersDescription: f.othersDescription || f.receiptDetails?.othersDescription || '',
        fee: f
      };
    });
  }, [filteredFees, resolveStudentForFee, enquiries]);

  // Sorting state for Recent Transactions
  const {
    sortKey: recentSortKey,
    sortDirection: recentSortDir,
    handleSort: handleRecentSort,
    sortList: sortRecentTx
  } = useTableSort({ key: 'date', direction: 'desc' });

  const sortedRecentTx = useMemo(() => {
    return sortRecentTx(recentTransactions);
  }, [recentTransactions, sortRecentTx]);

  // Sorting state for Payment History
  const {
    sortKey: historySortKey,
    sortDirection: historySortDir,
    handleSort: handleHistorySort,
    sortList: sortHistoryFees
  } = useTableSort({ key: 'paymentDate', direction: 'desc' });

  const sortedHistoryFees = useMemo(() => {
    return sortHistoryFees(historyFees);
  }, [historyFees, sortHistoryFees]);

  const findFeeStudent = useCallback((fee) => {
    const stu = resolveStudentForFee(fee);
    if (stu && stu.id) return stu;
    if (!fee?.studentId && fee?.enquiryId) {
      return (enquiries || []).find(e => String(e.id) === String(fee.enquiryId)) || {};
    }
    return {};
  }, [resolveStudentForFee, enquiries]);

  const getFeeStudentKey = useCallback((fee) => {
    const linkedStudent = findFeeStudent(fee);
    return String(fee.studentId || linkedStudent.studentId || (fee.enquiryId ? `enquiry:${fee.enquiryId}` : `payment:${fee.id}`));
  }, [findFeeStudent]);

  const historyStudentOptions = useMemo(() => {
    const options = new Map();
    historyFees.forEach((fee) => {
      const student = findFeeStudent(fee);
      const id = getFeeStudentKey(fee);
      const name = fee.studentName || student.name || 'Student';
      const studentRef = fee.studentId || student.studentId || (fee.enquiryId ? `Record ${fee.enquiryId}` : '');
      options.set(id, { id, label: studentRef ? `${name} (${studentRef})` : name });
    });
    return Array.from(options.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [historyFees, findFeeStudent, getFeeStudentKey]);

  // Filter Payment History by student identity and search terms.
  const displayedHistoryFees = useMemo(() => {
    if (!historySearchQuery.trim() && !historyStudentFilter) return sortedHistoryFees;
    const q = historySearchQuery.trim().toLowerCase();
    return sortedHistoryFees.filter((f) => {
      if (historyStudentFilter && getFeeStudentKey(f) !== historyStudentFilter) return false;
      if (!q) return true;
      const student = String(f.studentName || '').toLowerCase();
      const linkedStudent = findFeeStudent(f);
      const studentId = String(f.studentId || linkedStudent.studentId || '').toLowerCase();
      const course = String(f.course || '').toLowerCase();
      const receivedBy = String(f.receivedBy || '').toLowerCase();
      const transactionId = String(f.transactionId || '').toLowerCase();
      return student.includes(q) || studentId.includes(q) || course.includes(q) || receivedBy.includes(q) || transactionId.includes(q);
    });
  }, [sortedHistoryFees, historySearchQuery, historyStudentFilter, getFeeStudentKey, findFeeStudent]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h2>Payments</h2>
          <p>Manage fee payments, breakdown particulars, and collection analytics.</p>
        </div>

        {feeTab === 'dashboard' && (
          <div className="controls">
            <DateRangeFilter
              id="payments-range"
              value={dateRangeKind}
              onChange={setDateRangeKind}
              from={customFrom}
              to={customTo}
              onFromChange={setCustomFrom}
              onToChange={setCustomTo}
            />

            <button
              className="btn primary"
              type="button"
              onClick={() => setFeeTab('payment')}
            >
              <span className="ic"><Icon name="plus" size={18} /></span>
              Record Payment
            </button>

            <button
              className="btn"
              type="button"
              onClick={handleRefresh}
              title="Refresh payments data"
            >
              <span className={`ic ${refreshing || loading ? 'spin' : ''}`}><Icon name="refresh" size={18} /></span>
              Refresh
            </button>
          </div>
        )}
      </div>

      {feeLoadError && (
        <div className="banner" role="alert">
          <div>
            <b>Couldn't load payment records</b>
            <span>{feeLoadError}</span>
          </div>
          <button className="btn" type="button" onClick={handleRefresh}>
            Try again
          </button>
        </div>
      )}

      {/* Sub Tabs Container */}
      {feeTab === 'dashboard' && (
        <div style={{ marginBottom: '16px' }}>
          <DailyFeeDuePanel
            onToast={onToast}
            compact={false}
            onRecordPayment={handleOpenRecordPaymentFromLedger}
            onRefresh={handleRefresh}
            onDataLoaded={setCanonicalDues}
            students={students}
            enrollments={enrollments}
          />
        </div>
      )}

      <div className="tabs fees-tabs" role="tablist" style={{ marginBottom: '20px' }}>
        <button
          className="fee-tab"
          type="button"
          role="tab"
          aria-selected={feeTab === 'dashboard'}
          onClick={() => setFeeTab('dashboard')}
        >
          Dashboard
        </button>
        <button
          className="fee-tab"
          type="button"
          role="tab"
          aria-selected={feeTab === 'payment'}
          onClick={() => setFeeTab('payment')}
        >
          Record Payment
        </button>
        <button
          className="fee-tab"
          type="button"
          role="tab"
          aria-selected={feeTab === 'history'}
          onClick={() => setFeeTab('history')}
        >
          Payment History ({historyFees.length})
        </button>
        {isAdminUser && (
          <button
            className="fee-tab"
            type="button"
            role="tab"
            aria-selected={feeTab === 'voided'}
            onClick={() => setFeeTab('voided')}
            style={voidedFeesList.length > 0 ? { color: '#991b1b' } : undefined}
          >
            Voided Receipts ({voidedFeesList.length})
          </button>
        )}
      </div>

      {/* Voided Receipts Audit View (Admin Only — excluded from all KPIs & totals) */}
      {feeTab === 'voided' && isAdminUser && (
        <section className="card" style={{ padding: '18px' }}>
          <div style={{ marginBottom: '12px' }}>
            <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#991b1b' }}>Voided Receipts — Audit View ({voidedFeesList.length})</h3>
            <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: '0.84rem' }}>
              Cancelled receipts are preserved permanently for audit and excluded from student balances, fee dues, monthly collection, and dashboard KPIs. Receipt numbers are never reused.
            </p>
          </div>
          <div className="table-responsive tbl-scroll">
            <table className="table mobile-card-stack" style={{ width: '100%', fontSize: '0.85rem' }}>
              <thead>
                <tr>
                  <th className="col-nowrap">Receipt No</th>
                  <th>Student</th>
                  <th>Course</th>
                  <th style={{ textAlign: 'right' }}>Amount (₹)</th>
                  <th className="col-nowrap">Original Date</th>
                  <th>Voided By</th>
                  <th className="col-nowrap">Voided At</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {voidedFeesList.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '24px', color: 'var(--muted)' }}>
                      No voided receipts recorded.
                    </td>
                  </tr>
                ) : voidedFeesList.map((vf) => (
                  <tr key={vf.id} style={{ background: '#fff5f5' }}>
                    <td data-label="Receipt No" style={{ fontFamily: 'monospace', fontWeight: 700, color: '#991b1b' }}>
                      {vf.receiptNumber || `FEE-${vf.id}`}
                      <div><span className="pill" style={{ background: '#fee2e2', color: '#991b1b', fontSize: '0.68rem', marginTop: '2px' }}>CANCELLED</span></div>
                    </td>
                    <td data-label="Student">
                      <div style={{ fontWeight: 700 }}>{vf.studentName || 'Student'}</div>
                      <small style={{ color: '#64748b' }}>{vf.studentId || '–'}</small>
                    </td>
                    <td data-label="Course">{vf.course || '–'}</td>
                    <td data-label="Amount" style={{ textAlign: 'right', fontWeight: 700, textDecoration: 'line-through', color: '#991b1b' }}>
                      ₹{Number(vf.amount || 0).toLocaleString('en-IN')}
                    </td>
                    <td data-label="Original Date" style={{ whiteSpace: 'nowrap' }}>{fmtDate(vf.paymentDate)}</td>
                    <td data-label="Voided By">{vf.cancelledBy || 'Admin'}</td>
                    <td data-label="Voided At" style={{ whiteSpace: 'nowrap' }}>{vf.cancelledAt ? String(vf.cancelledAt).slice(0, 16).replace('T', ' ') : '–'}</td>
                    <td data-label="Reason" style={{ color: '#7f1d1d' }}>{vf.cancelledReason || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 1. Dashboard Tab */}
      {feeTab === 'dashboard' && (
        <section>
          {/* Compact 1-Row KPI Strip */}
          <div className="compact-kpi-strip" role="region" aria-label="Payments summary">
            {loading ? (
              Array(4).fill(0).map((_, i) => (
                <div key={i} className="compact-kpi-chip skel" style={{ height: '72px' }} />
              ))
            ) : (
              <>
                <button
                  className="compact-kpi-chip"
                  type="button"
                  onClick={() => showPaymentTransactions()}
                  title="Show transactions included in this total"
                >
                  <div className="ck-meta">
                    <div className="ck-label">{hasDateFilter ? 'Total in Period' : 'Total Collected'}</div>
                    <div className="ck-val">₹{totalCollected.toLocaleString('en-IN')}</div>
                    <div className="ck-sub">{feesCount} {feesCount === 1 ? 'record' : 'records'}</div>
                  </div>
                  <span className="ck-ico"><Icon name="award" size={16} /></span>
                </button>

                <button
                  className="compact-kpi-chip"
                  type="button"
                  onClick={() => showPaymentTransactions(hasDateFilter ? 'current' : 'month')}
                  title="Show transactions for this collection period"
                >
                  <div className="ck-meta">
                    <div className="ck-label">{hasDateFilter ? rangeLabel : 'This Month'}</div>
                    <div className="ck-val" style={{ color: '#1d4ed8' }}>
                      {hasDateFilter ? `${feesCount} txns` : `₹${monthTotal.toLocaleString('en-IN')}`}
                    </div>
                    <div className="ck-sub">
                      {hasDateFilter ? rangeLabel : `${monthFeesCount} ${monthFeesCount === 1 ? 'payment' : 'payments'}`}
                    </div>
                  </div>
                  <span className="ck-ico" style={{ background: '#eff6ff', color: '#1d4ed8' }}><Icon name="clock" size={16} /></span>
                </button>

                <button
                  className="compact-kpi-chip"
                  type="button"
                  onClick={() => showPaymentTransactions()}
                  title="Show transactions included in this average"
                >
                  <div className="ck-meta">
                    <div className="ck-label">Avg Payment</div>
                    <div className="ck-val">₹{avgPayment.toLocaleString('en-IN')}</div>
                    <div className="ck-sub">{hasDateFilter ? rangeLabel : 'Per transaction'}</div>
                  </div>
                  <span className="ck-ico"><Icon name="users" size={16} /></span>
                </button>

                <button
                  type="button"
                  className="compact-kpi-chip"
                  onClick={() => setShowDuesModal(true)}
                  title="Click to view students with pending balances"
                  style={{ borderColor: '#fecaca', background: '#fef2f2' }}
                >
                  <div className="ck-meta">
                    <div className="ck-label" style={{ color: '#991b1b' }}>Fee Due Now (Active)</div>
                    <div className="ck-val" style={{ color: '#b91c1c' }}>₹{Math.round(totalOutstandingDues).toLocaleString('en-IN')}</div>
                    <div className="ck-sub" style={{ color: '#dc2626', fontWeight: 700 }}>
                      {pendingStudentsCount} active due now · View →
                      {scheduleNotSetCount > 0 ? ` · Sched. not set: ${scheduleNotSetCount}` : ''}
                      {excludedDuesCount > 0 ? ` (+${excludedDuesCount} non-active ₹${Math.round(excludedDuesTotal).toLocaleString('en-IN')})` : ''}
                    </div>
                  </div>
                  <span className="ck-ico" style={{ background: '#fee2e2', color: '#dc2626' }}><Icon name="alert" size={16} /></span>
                </button>
              </>
            )}
          </div>

          {/* 1. Full-Width Recent Transactions Table Card at the Very Top */}
          <div id="payments-recent-transactions" className="card section w-full" style={{ width: '100%', marginTop: '22px', marginBottom: '22px' }}>
            <div className="card-head">
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>Recent Transactions</h3>
                <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: '0.86rem' }}>
                  {hasDateFilter
                    ? `Showing ${sortedRecentTx.length} payments recorded for ${rangeLabel}`
                    : "Latest fee collections and receipt records."}
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {hasDateFilter && (
                  <button
                    className="btn sm"
                    type="button"
                    onClick={handleClearDateFilter}
                    style={{ color: '#b91c1c', borderColor: '#fca5a5' }}
                    title="Clear date filter"
                  >
                    Clear Filter ✕
                  </button>
                )}
                <button
                  className="btn sm"
                  type="button"
                  onClick={() => {
                    setHistorySearchQuery('');
                    setFeeTab('history');
                  }}
                  title="View all payment transactions"
                >
                  View all <Icon name="chevR" size={14} />
                </button>
              </div>
            </div>

            <div className="table-responsive tbl-scroll">
              <table className="mobile-card-stack" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <SortableTh colKey="receiptNo" label="Receipt No." sortKey={recentSortKey} sortDirection={recentSortDir} onSort={handleRecentSort} />
                    <SortableTh colKey="studentName" label="Student Name" sortKey={recentSortKey} sortDirection={recentSortDir} onSort={handleRecentSort} />
                    <SortableTh colKey="date" label="Date" sortKey={recentSortKey} sortDirection={recentSortDir} onSort={handleRecentSort} />
                    <SortableTh colKey="course" label="Course" sortKey={recentSortKey} sortDirection={recentSortDir} onSort={handleRecentSort} />
                    <SortableTh colKey="amount" label="Amount Paid" sortKey={recentSortKey} sortDirection={recentSortDir} onSort={handleRecentSort} />
                    <SortableTh colKey="mode" label="Payment Mode" sortKey={recentSortKey} sortDirection={recentSortDir} onSort={handleRecentSort} />
                    <SortableTh colKey="status" label="Status" sortKey={recentSortKey} sortDirection={recentSortDir} onSort={handleRecentSort} />
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRecentTx.length === 0 ? (
                    <tr className="empty-row">
                      <td colSpan="8" style={{ textAlign: 'center', padding: '36px 20px' }}>
                        <div className="empty" style={{ margin: 0 }}>
                          <div className="ei"><Icon name="fee" size={24} /></div>
                          <b>
                            {feeLoadError
                              ? 'Payment records could not be loaded'
                              : `No transactions found ${hasDateFilter ? `for ${rangeLabel.toLowerCase()}` : 'yet'}`}
                          </b>
                          <span>
                            {feeLoadError
                              ? 'Retry loading payments to view recent transactions.'
                              : (hasDateFilter ? 'Try selecting a different date range.' : 'New fee payments will appear here.')}
                          </span>
                          {hasDateFilter && (
                            <div style={{ marginTop: '12px' }}>
                              <button
                                type="button"
                                className="btn primary sm"
                                onClick={handleClearDateFilter}
                              >
                                Clear Date Filter
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    sortedRecentTx.map((tx) => (
                    <tr key={tx.id}>
                      <td data-label="Receipt No.">
                        <span style={{ fontFamily: 'monospace', fontWeight: 600, color: 'var(--navy-700)', fontSize: '0.82rem' }}>
                          {tx.receiptNo}
                        </span>
                      </td>
                      <td data-label="Student Name" data-card-primary>
                        {(tx.studentId || tx.enquiryId) ? (
                          <button
                            type="button"
                            className="student-ledger-link"
                            onClick={() => setLedgerTarget({
                              studentId: tx.studentId || tx.enquiryId,
                              initialStudent: { studentId: tx.studentId, name: tx.studentName, phone: tx.studentPhone, course: tx.course }
                            })}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              textAlign: 'left',
                              cursor: 'pointer',
                              fontWeight: 700,
                              color: '#1d4ed8',
                              fontSize: 'inherit',
                              fontFamily: 'inherit'
                            }}
                            title="View Student Fee Ledger & Profile"
                          >
                            {tx.studentName}
                          </button>
                        ) : (
                          <div style={{ fontWeight: 700, color: '#0f172a' }}>{tx.studentName}</div>
                        )}
                        {tx.studentPhone && <small style={{ display: 'block', color: 'var(--muted)', fontSize: '0.78rem' }}>{tx.studentPhone}</small>}
                      </td>
                      <td data-label="Date">{tx.date}</td>
                      <td data-label="Course">
                        <div>{tx.course}</div>
                        {tx.othersDescription ? (
                          <small style={{ display: 'block', color: 'var(--muted)', fontSize: '0.78rem' }}>
                            For: {tx.othersDescription}
                          </small>
                        ) : null}
                      </td>
                      <td data-label="Amount Paid">
                        <strong style={{ color: '#0f172a' }}>₹{Number(tx.amount || 0).toLocaleString('en-IN')}</strong>
                      </td>
                      <td data-label="Payment Mode">
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '3px 9px',
                          borderRadius: '6px',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          background: '#f1f5f9',
                          color: '#334155',
                          border: '1px solid #e2e8f0'
                        }}>
                          {tx.mode}
                        </span>
                      </td>
                      <td data-label="Status">
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '3px 10px',
                          borderRadius: '12px',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          background: tx.status === 'Completed' ? '#dcfce7' : '#fef9c3',
                          color: tx.status === 'Completed' ? '#15803d' : '#854d0e',
                          border: `1px solid ${tx.status === 'Completed' ? '#bbf7d0' : '#fef08a'}`
                        }}>
                          <span style={{
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            background: tx.status === 'Completed' ? '#16a34a' : '#ca8a04'
                          }} />
                          {tx.status}
                        </span>
                      </td>
                      <td data-label="Actions" data-card-actions>
                        <div className="acts">
                          {getTelUrl(tx.studentPhone) ? (
                            <a
                              className="btn sm icon"
                              href={getTelUrl(tx.studentPhone)}
                              title={`Call ${tx.studentName} (${tx.studentPhone})`}
                              aria-label={`Call ${tx.studentName}`}
                              style={{ textDecoration: 'none' }}
                            >
                              <Icon name="phone" size={15} />
                            </a>
                          ) : (
                            <button className="btn sm icon" type="button" disabled title="No valid registered phone number">
                              <Icon name="phone" size={15} />
                            </button>
                          )}
                          {getWhatsAppUrl(tx.studentPhone) ? (
                            <button
                              className="btn sm icon"
                              type="button"
                              onClick={() => handleSendDirectWhatsAppReceipt(tx)}
                              title={`Send Receipt ${tx.receiptNo} to ${tx.studentName} on WhatsApp (${tx.studentPhone})`}
                              aria-label={`Send WhatsApp receipt to ${tx.studentName}`}
                              style={{ color: '#16a34a' }}
                            >
                              <Icon name="whatsapp" size={16} />
                            </button>
                          ) : (
                            <button className="btn sm icon" type="button" disabled title="No valid registered phone number">
                              <Icon name="whatsapp" size={16} />
                            </button>
                          )}
                          <button
                            className="btn sm"
                            type="button"
                            title={`Edit payment record ${tx.id}`}
                            onClick={() => handleStartEditPayment(tx.fee)}
                          >
                            <Icon name="edit" size={14} /> Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  )))
                }
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. Responsive Bottom Container: Line Graph and Donut Chart Side-by-Side (Stacked on Mobile) */}
          <div className="payments-charts-row" style={{ display: 'flex', gap: '20px', width: '100%', marginTop: '0', marginBottom: '0' }}>
            {/* Monthly Collection Trend Line Graph Card */}
            <div className="chart-col-line" style={{ flex: '1.4', minWidth: 0 }}>
              <div className="card section" style={{ margin: 0, padding: '24px', height: '100%', display: 'flex', flexDirection: 'column' }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px',
                  marginBottom: '18px'
                }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: '#0f172a' }}>
                      {trendMeta.title}
                    </h3>
                    <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: '0.86rem' }}>
                      {trendMeta.sub}
                    </p>
                  </div>

                  <div style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    background: '#eff6ff',
                    color: '#1d4ed8',
                    padding: '6px 14px',
                    borderRadius: '8px',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    border: '1px solid #bfdbfe'
                  }}>
                    <Icon name="chart" size={15} />
                    <span>
                      {trendMeta.periodLabel}: ₹{trendMeta.total.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>

                <div style={{ flex: 1, minHeight: 0 }}>
                  <LineChart
                    points={monthlyTrendData}
                    aria="Fee collections trend"
                    valuePrefix="₹"
                    unit="collected"
                    emptyTitle="No collection records in this period"
                    emptyMsg="Adjust your start/end dates to view collections."
                    formatTooltip={(p) => (
                      <div>
                        <div style={{ fontWeight: 700, color: '#fff', fontSize: '0.86rem' }}>{p.full}</div>
                        <div style={{ marginTop: '2px', color: '#93c5fd', fontWeight: 600 }}>
                          ₹{Number(p.v || 0).toLocaleString('en-IN')}
                        </div>
                        {p.count > 0 && (
                          <div style={{ fontSize: '0.74rem', color: '#cbd5e1', marginTop: '1px' }}>
                            {p.count} {p.count === 1 ? 'payment recorded' : 'payments recorded'}
                          </div>
                        )}
                      </div>
                    )}
                  />
                </div>
              </div>
            </div>

            {/* Payment Modes Distribution Donut Card */}
            <div className="chart-col-donut" style={{ flex: '1', minWidth: 0 }}>
              <div className="card section" style={{ margin: 0, padding: '24px', height: '100%', display: 'flex', flexDirection: 'column' }}>
                <div style={{ marginBottom: '18px' }}>
                  <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>Payment Modes Distribution</h3>
                  <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: '0.86rem' }}>
                    Collections breakdown by payment channel
                  </p>
                </div>

                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <DonutChart
                    items={paymentModesData}
                    aria="Payment Modes Distribution"
                    centerLabel="collected"
                  />
                </div>

                <div style={{
                  marginTop: '20px',
                  paddingTop: '16px',
                  borderTop: '1px solid var(--line)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(90px, 100%), 1fr))',
                  gap: '10px',
                  textAlign: 'center'
                }}>
                  {paymentModesData.map((item) => (
                    <div key={item.name} style={{ background: 'var(--card-2)', padding: '10px 8px', borderRadius: '8px', border: '1px solid var(--line)' }}>
                      <div style={{ fontSize: '0.76rem', color: 'var(--muted)', fontWeight: 600 }}>{item.name}</div>
                      <div style={{ fontSize: '0.96rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                        ₹{item.v.toLocaleString('en-IN')}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: item.color, fontWeight: 700, marginTop: '2px' }}>
                        {totalCollected > 0 ? Math.round((item.v / totalCollected) * 100) : 0}%
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Record Payment form (Block C: Manual Slip System) */}
      {feeTab === 'payment' && (
        <section>
          <ManualSlipPaymentForm
            user={user}
            students={students}
            enrollments={enrollments}
            prefill={localSlipPrefill}
            onClearPrefill={() => setLocalSlipPrefill(null)}
            onSaved={async () => {
              if (onRefresh) await onRefresh();
            }}
            onToast={onToast}
          />
        </section>
      )}

      {/* 3. Payment History Tab */}
      {feeTab === 'history' && (
        <section>
          <div className="card section">
            <div className="card-head">
              <div>
                <h3>Payment history</h3>
                <p>Each payment stays linked to its student record, newest first.</p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {/* Real-time search input for Payment History */}
                <div className="search" style={{ margin: 0, minWidth: '220px', maxWidth: '320px' }}>
                  <span className="si"><Icon name="search" size={16} /></span>
                  <input
                    className="input"
                    type="search"
                    placeholder="Search student, ID, course, transaction..."
                    value={historySearchQuery}
                    onChange={(e) => setHistorySearchQuery(e.target.value)}
                    style={{ height: '36px', fontSize: '0.84rem' }}
                    autoComplete="off"
                  />
                </div>

                <select
                  className="input"
                  aria-label="Filter payment history by student"
                  value={historyStudentFilter}
                  onChange={(e) => setHistoryStudentFilter(e.target.value)}
                  style={{ height: '36px', minWidth: '210px', maxWidth: '300px', fontSize: '0.84rem' }}
                >
                  <option value="">All students</option>
                  {historyStudentOptions.map((student) => (
                    <option key={student.id} value={student.id}>{student.label}</option>
                  ))}
                </select>

                <button
                  className="btn"
                  type="button"
                  aria-label="Export CSV"
                  title="Export CSV"
                  onClick={handleExportFeesCSV}
                >
                  <span className="ic"><Icon name="download" size={18} /></span>
                </button>
              </div>
            </div>

            <div className="table-responsive tbl-scroll">
              <table className="mobile-card-stack">
                <thead>
                  <tr>
                    <SortableTh colKey="studentName" label="Student" sortKey={historySortKey} sortDirection={historySortDir} onSort={handleHistorySort} />
                    <SortableTh colKey="amount" label="Amount" sortKey={historySortKey} sortDirection={historySortDir} onSort={handleHistorySort} />
                    <SortableTh colKey="mode" label="Mode" sortKey={historySortKey} sortDirection={historySortDir} onSort={handleHistorySort} />
                    <SortableTh colKey="paymentDate" label="Date" sortKey={historySortKey} sortDirection={historySortDir} onSort={handleHistorySort} />
                    <SortableTh colKey="receivedBy" label="Received by" sortKey={historySortKey} sortDirection={historySortDir} onSort={handleHistorySort} />
                    <SortableTh colKey="notes" label="Notes" sortKey={historySortKey} sortDirection={historySortDir} onSort={handleHistorySort} />
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr className="empty-row">
                      <td colSpan="7">
                        <div className="skel" style={{ height: '160px' }} />
                      </td>
                    </tr>
                  ) : displayedHistoryFees.length === 0 ? (
                    <tr className="empty-row">
                      <td colSpan="7">
                        <div className="empty">
                          <div className="ei"><Icon name="fee" size={24} /></div>
                          <b>
                            {historySearchQuery.trim() || historyStudentFilter
                              ? `No payments found${historySearchQuery.trim() ? ` matching "${historySearchQuery}"` : ' for this student/filter'}`
                              : feeLoadError
                                ? 'Payment records could not be loaded'
                              : 'No payments recorded yet'}
                          </b>
                          <span>
                            {historySearchQuery.trim() || historyStudentFilter
                              ? 'Try a different student name or ID, course, transaction, or receiver.'
                              : feeLoadError
                                ? 'Retry loading payments to view the transaction history.'
                              : 'Record your first fee payment using the Record Payment button above.'}
                          </span>
                          <div style={{ marginTop: '12px', display: 'flex', gap: '8px', justifyContent: 'center' }}>
                            {(historySearchQuery.trim() || historyStudentFilter) && (
                              <button
                                type="button"
                                className="btn sm"
                                onClick={() => {
                                  setHistorySearchQuery('');
                                  setHistoryStudentFilter('');
                                }}
                              >
                                Clear Filters
                              </button>
                            )}
                            {hasDateFilter && (
                              <button
                                type="button"
                                className="btn primary sm"
                                onClick={handleClearDateFilter}
                              >
                                Clear Date Filter
                              </button>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    displayedHistoryFees.map((f) => {
                      const linkedStudent = findFeeStudent(f);
                      const studentId = f.studentId || linkedStudent.studentId || '';
                      const ledgerLookupId = studentId || linkedStudent.id || f.enquiryId || '';
                      return (
                      <tr key={f.id}>
                        <td data-label="Student" data-card-primary>
                          {ledgerLookupId ? (
                            <button
                              type="button"
                              className="student-ledger-link"
                              onClick={() => setLedgerTarget({
                                studentId: ledgerLookupId,
                                initialStudent: {
                                  studentId: studentId || String(ledgerLookupId),
                                  name: f.studentName || linkedStudent.name || 'Student',
                                  phone: f.studentPhone || linkedStudent.phone || '',
                                  course: f.course || ''
                                }
                              })}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                textAlign: 'left',
                                cursor: 'pointer',
                                fontWeight: 700,
                                color: '#1d4ed8',
                                fontSize: 'inherit',
                                fontFamily: 'inherit'
                              }}
                              title="View Student Fee Ledger & Profile"
                            >
                              {f.studentName || 'Student'}
                            </button>
                          ) : (
                            <b>{f.studentName || 'Student'}</b>
                          )}
                          {studentId ? <small style={{ display: 'block', color: 'var(--muted)', fontSize: '0.8rem' }}>ID: {studentId}</small> : null}
                          {f.course ? <small style={{ display: 'block', color: 'var(--muted)', fontSize: '0.8rem' }}>{f.course}</small> : null}
                          {f.transactionId ? <small style={{ display: 'block', color: 'var(--muted)', fontSize: '0.75rem' }}>Txn: {f.transactionId}</small> : null}
                        </td>
                        <td data-label="Amount"><strong>₹{Number(f.amount || 0).toLocaleString("en-IN")}</strong></td>
                        <td data-label="Mode">
                          <span className={`pill ${String(f.mode || '').toLowerCase().includes('upi') ? 's-new' : String(f.mode || '').toLowerCase().includes('cash') ? 's-teacher' : 's-counselor'}`} style={{ fontSize: '0.75rem', padding: '2px 8px' }}>
                            {f.mode}
                          </span>
                        </td>
                        <td data-label="Date">{fmtDate(f.paymentDate)}</td>
                        <td data-label="Received by">{f.receivedBy || "–"}</td>
                        <td data-label="Notes">
                          {f.othersDescription || f.receiptDetails?.othersDescription ? (
                            <div style={{ marginBottom: f.notes ? '4px' : 0 }}>
                              <span className="pill s-confirmed" style={{ fontSize: '0.75rem', padding: '1px 7px', display: 'inline-block' }}>
                                For: {f.othersDescription || f.receiptDetails?.othersDescription}
                              </span>
                            </div>
                          ) : null}
                          <span>{f.notes || (!f.othersDescription && !f.receiptDetails?.othersDescription ? "–" : "")}</span>
                        </td>
                        <td className="payment-actions-cell" data-label="Action" data-card-actions>
                          <div className="payment-actions-group">
                            {canManagePayments && (
                              <>
                                <button
                                  className="btn sm"
                                  type="button"
                                  title="Edit payment"
                                  onClick={() => handleStartEditPayment(f)}
                                >
                                  <span className="ic"><Icon name="edit" size={14} /></span>
                                  <span>Edit</span>
                                </button>
                                {isAdminUser && (
                                  <button
                                    className="btn sm danger"
                                    type="button"
                                    title="Void payment receipt (Admin only)"
                                    onClick={() => setVoidTarget(f)}
                                  >
                                    <span className="ic"><Icon name="x" size={14} /></span>
                                    <span>Void receipt</span>
                                  </button>
                                )}
                              </>
                            )}
                            <button
                              className="btn sm"
                              type="button"
                              title="Issue and print receipt"
                              onClick={() => handleIssueReceipt(f.id, f)}
                            >
                              <span className="ic"><Icon name="download" size={14} /></span>
                              <span>Issue Receipt</span>
                            </button>
                            <button
                              className="btn sm"
                              type="button"
                              style={{ background: '#dcfce7', color: '#15803d', borderColor: '#86efac' }}
                              title={f.studentPhone ? `Send Fee Receipt on WhatsApp (${f.studentPhone})` : "Send Fee Receipt / Reminder"}
                              onClick={() => handleSendDirectWhatsAppReceipt({
                                id: f.id,
                                studentId: f.studentId || linkedStudent.studentId || '',
                                studentName: f.studentName || linkedStudent.name || 'Student',
                                studentPhone: f.studentPhone || linkedStudent.phone || '',
                                course: f.course || linkedStudent.course || '',
                                amount: f.amount,
                                mode: f.mode,
                                date: fmtDate(f.paymentDate),
                                receiptNo: f.receiptNumber || `LBSTI-${new Date(f.paymentDate || Date.now()).getFullYear()}-${String(f.id).padStart(6, '0')}`,
                                fee: f
                              })}
                            >
                              <span className="ic"><Icon name="whatsapp" size={14} /></span>
                              <span>Send Receipt</span>
                            </button>
                            <button
                              className="btn sm btn-whatsapp-send"
                              type="button"
                              title={f.studentPhone ? `Custom WhatsApp / Email options (${f.studentPhone})` : "Prepare receipt or fee reminder"}
                              aria-label="Open WhatsApp receipt & reminder options"
                              onClick={() => handleOpenWhatsAppModal(f)}
                            >
                              <span className="ic-pair">
                                <Icon name="send" size={14} />
                                <Icon name="whatsapp" size={15} />
                              </span>
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Outstanding Dues Breakdown Modal */}
      <Modal
        isOpen={Boolean(showDuesModal)}
        onClose={() => setShowDuesModal(false)}
        maxWidth="840px"
        zIndex={9999}
        ariaLabelledBy="dues-modal-title"
      >
            <header
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '18px 24px',
                borderBottom: '1px solid var(--line)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <span
                  style={{
                    background: '#fef2f2',
                    color: '#dc2626',
                    width: '40px',
                    height: '40px',
                    borderRadius: '10px',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0
                  }}
                >
                  <Icon name="alert" size={20} />
                </span>
                <div>
                  <h3 id="dues-modal-title" style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#1e293b' }}>
                    Outstanding Dues Breakdown
                  </h3>
                  <small style={{ color: 'var(--muted)', fontSize: '0.84rem' }}>
                    Due Now: {dueNowCanonicalList.length} item(s) (₹{Math.round(totalOutstandingDues).toLocaleString('en-IN')})
                    {upcomingCanonicalList.length > 0 ? ` · Upcoming: ${upcomingCanonicalList.length} (₹${Math.round(upcomingDuesTotal).toLocaleString('en-IN')})` : ''}
                    {scheduleNotSetCount > 0 ? ` · Schedule not set: ${scheduleNotSetCount} (₹${Math.round(scheduleNotSetTotal).toLocaleString('en-IN')})` : ''}
                  </small>
                </div>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setShowDuesModal(false)}
                title="Close modal"
                aria-label="Close"
              >
                <Icon name="x" size={18} />
              </button>
            </header>

            {/* Tabs + Quick search input */}
            <div style={{ padding: '12px 24px', borderBottom: '1px solid var(--line)', background: 'var(--surface, #f8fafc)', display: 'grid', gap: '10px' }}>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button type="button" className={`btn sm ${duesTab === 'dueNow' ? 'danger' : ''}`} onClick={() => setDuesTab('dueNow')}>
                  Due Now ({dueNowCanonicalList.length})
                </button>
                <button type="button" className={`btn sm ${duesTab === 'upcoming' ? 'primary' : ''}`} onClick={() => setDuesTab('upcoming')}>
                  Upcoming ({upcomingCanonicalList.length})
                </button>
                <button type="button" className={`btn sm ${duesTab === 'scheduleNotSet' ? 'primary' : ''}`} onClick={() => setDuesTab('scheduleNotSet')}>
                  Schedule not set ({scheduleNotSetCount})
                </button>
              </div>
              <div className="search" style={{ margin: 0, width: '100%' }}>
                <span className="si"><Icon name="search" size={16} /></span>
                <input
                  className="input"
                  type="search"
                  placeholder="Search by student name, phone number, or course..."
                  value={duesSearch}
                  onChange={(e) => setDuesSearch(e.target.value)}
                  style={{ width: '100%', height: '36px', fontSize: '0.86rem' }}
                />
              </div>
            </div>

            {/* Table */}
            <div style={{ overflowY: 'auto', flex: 1, minHeight: '180px' }}>
              <div className="table-responsive tbl-scroll">
                <table className="mobile-card-stack" style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '1px solid var(--line)' }}>
                      <th style={{ padding: '12px 18px', textAlign: 'left', fontSize: '0.8rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                        Student Name
                      </th>
                      <th style={{ padding: '12px 18px', textAlign: 'left', fontSize: '0.8rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                        Phone Number
                      </th>
                      <th style={{ padding: '12px 18px', textAlign: 'left', fontSize: '0.8rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                        Course
                      </th>
                      <th style={{ padding: '12px 18px', textAlign: 'right', fontSize: '0.8rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                        Pending Amount
                      </th>
                      <th style={{ padding: '12px 18px', textAlign: 'center', fontSize: '0.8rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPendingDues.length === 0 ? (
                      <tr className="empty-row">
                        <td colSpan="5" style={{ textAlign: 'center', padding: '36px 20px', color: 'var(--muted)' }}>
                          No students found matching "{duesSearch}"
                        </td>
                      </tr>
                    ) : (
                      filteredPendingDues.map((item, idx) => (
                        <tr key={`${item.studentId || item.id}-${item.slotLabel || ''}-${item.dueDate || idx}`} style={{ borderBottom: '1px solid var(--line)' }}>
                          <td data-label="Student Name" data-card-primary style={{ padding: '12px 18px' }}>
                            {(item.studentId || item.id) ? (
                              <button
                                type="button"
                                className="student-ledger-link"
                                onClick={() => {
                                  setShowDuesModal(false);
                                  setLedgerTarget({
                                    studentId: item.studentId || item.id,
                                    initialStudent: { studentId: item.studentId, name: item.name, phone: item.phone, course: item.course, balance: item.balance }
                                  });
                                }}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  padding: 0,
                                  textAlign: 'left',
                                  cursor: 'pointer',
                                  fontWeight: 700,
                                  color: '#1d4ed8',
                                  fontSize: '0.92rem',
                                  fontFamily: 'inherit'
                                }}
                                title="View Student Fee Ledger & Profile"
                              >
                                {item.name}
                              </button>
                            ) : (
                              <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.92rem' }}>
                                {item.name}
                              </div>
                            )}
                            <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px' }}>
                              ID: {item.studentId}
                              {item.slotLabel ? ` · ${item.slotLabel}` : ''}
                              {item.dueDate ? ` · Due ${fmtDate(item.dueDate)}` : ''}
                            </div>
                          </td>
                          <td data-label="Phone Number" style={{ padding: '12px 18px', whiteSpace: 'normal' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <span style={{ fontSize: '0.88rem', color: '#334155', fontWeight: 600 }}>{item.phone}</span>
                              {item.phone && item.phone !== '–' && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenWhatsAppModalFromDues(item)}
                                  title="Send WhatsApp Reminder"
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: '26px',
                                    height: '26px',
                                    borderRadius: '50%',
                                    background: '#25D366',
                                    color: '#fff',
                                    fontSize: '12px',
                                    border: 'none',
                                    cursor: 'pointer'
                                  }}
                                >
                                  <Icon name="whatsapp" size={14} />
                                </button>
                              )}
                            </div>
                          </td>
                          <td data-label="Course" style={{ padding: '12px 18px' }}>
                            <span
                              style={{
                                background: '#f1f5f9',
                                color: '#334155',
                                padding: '3px 8px',
                                borderRadius: '6px',
                                fontSize: '0.82rem',
                                fontWeight: 600,
                                display: 'inline-block'
                              }}
                            >
                              {item.course}
                            </span>
                          </td>
                          <td data-label="Pending Amount" style={{ padding: '12px 18px', textAlign: 'right' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                background: '#fef2f2',
                                color: '#b91c1c',
                                border: '1px solid #fecaca',
                                padding: '4px 10px',
                                borderRadius: '8px',
                                fontWeight: 800,
                                fontSize: '0.92rem'
                              }}
                            >
                              ₹{Number(item.balance || 0).toLocaleString('en-IN')}
                            </span>
                          </td>
                          <td data-label="Action" data-card-actions style={{ padding: '12px 18px', textAlign: 'center' }}>
                            <button
                              type="button"
                              className="btn sm primary"
                              onClick={() => handleCollectStudentDue(item)}
                              title="Record payment for this student"
                              style={{ whiteSpace: 'nowrap', fontSize: '0.78rem', padding: '6px 12px' }}
                            >
                              Collect Fee
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Footer */}
            <footer
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '14px 24px',
                borderTop: '1px solid var(--line)',
                background: '#fff'
              }}
            >
              <div style={{ fontSize: '0.86rem', color: '#475569' }}>
                Total Pending Dues: <b style={{ color: '#b91c1c', fontSize: '1rem', marginLeft: '4px' }}>₹{totalOutstandingDues.toLocaleString('en-IN')}</b>
                <span style={{ color: '#94a3b8', marginLeft: '8px' }}>({pendingDuesList.length} students)</span>
              </div>
              <button
                className="btn"
                type="button"
                onClick={() => setShowDuesModal(false)}
              >
                Close
              </button>
            </footer>
      </Modal>

      {/* ── Interactive WhatsApp Message Modal ── */}
      <Modal
        isOpen={Boolean(showWhatsAppModal)}
        onClose={() => setShowWhatsAppModal(false)}
        maxWidth="520px"
        zIndex={10005}
        ariaLabel="Payment Message"
      >
            {/* Header */}
            <header style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '18px 22px 12px', borderBottom: '1px solid #e2e8f0', flexShrink: 0
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{
                  background: '#25d366', borderRadius: '50%',
                  width: '36px', height: '36px', display: 'flex',
                  alignItems: 'center', justifyContent: 'center'
                }}>
                  <Icon name="whatsapp" size={20} style={{ color: '#fff' }} />
                </span>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '1rem', color: '#1e293b' }}>
                    Payment Message
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                    Edit the message, then send by WhatsApp or email
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowWhatsAppModal(false)}
                style={{
                  border: 'none', background: 'none', cursor: 'pointer',
                  fontSize: '1.4rem', color: '#94a3b8', lineHeight: 1, padding: '4px'
                }}
                aria-label="Close"
              >×</button>
            </header>

            {/* Body */}
            <div className="modal-body" style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>

              {/* Verified recipient banner */}
              <div style={{
                padding: '10px 12px',
                borderRadius: '8px',
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                fontSize: '0.82rem',
                color: '#1e3a8a',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px'
              }}>
                <div>
                  Sending to: <strong>{waRecipientName || 'Student'}</strong>
                  {waStudentId ? <> (<strong>{waStudentId}</strong>)</> : null}
                  {' '}• Registered: <strong>{waRegisteredPhone || 'Not registered'}</strong>
                </div>
                {waStudentAltPhone && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {waRecipientPhone !== waStudentAltPhone ? (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => setWaRecipientPhone(waStudentAltPhone)}
                        style={{ background: '#dcfce7', color: '#15803d', borderColor: '#86efac', fontSize: '0.76rem', fontWeight: 700, padding: '2px 8px', minHeight: '26px' }}
                      >
                        Use Alt: {waStudentAltPhone}
                      </button>
                    ) : waRegisteredPhone ? (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => setWaRecipientPhone(waRegisteredPhone)}
                        style={{ background: '#fff', color: '#1d4ed8', borderColor: '#93c5fd', fontSize: '0.76rem', fontWeight: 700, padding: '2px 8px', minHeight: '26px' }}
                      >
                        Use Registered: {waRegisteredPhone}
                      </button>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Recipient phone */}
              <div>
                <label style={{ fontWeight: 600, fontSize: '0.82rem', color: '#475569', display: 'block', marginBottom: '5px' }}>
                  Recipient Phone Number
                </label>
                <input
                  type="tel"
                  className="input"
                  value={waRecipientPhone}
                  onChange={(e) => setWaRecipientPhone(e.target.value)}
                  placeholder="e.g. 9876543210"
                  style={{ width: '100%' }}
                />
                {!waRecipientPhone.replace(/\D/g, '') && !waRecipientEmail.trim() && (
                  <div style={{ color: '#ef4444', fontSize: '0.76rem', marginTop: '3px' }}>
                    ⚠ No phone or email — enter at least one to send.
                  </div>
                )}
              </div>

              <div>
                <label style={{ fontWeight: 600, fontSize: '0.82rem', color: '#475569', display: 'block', marginBottom: '5px' }}>
                  Recipient Email (optional)
                </label>
                <input
                  type="email"
                  className="input"
                  value={waRecipientEmail}
                  onChange={(e) => setWaRecipientEmail(e.target.value)}
                  placeholder="student@example.com"
                  style={{ width: '100%' }}
                />
              </div>

              {/* Message type selector */}
              <div>
                <label style={{ fontWeight: 600, fontSize: '0.82rem', color: '#475569', display: 'block', marginBottom: '8px' }}>
                  Message Type
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {[
                    ...(waTargetFee ? [{ value: 'receipt', label: '🧾 Payment Receipt' }] : []),
                    { value: 'pending_fee', label: '💸 Pending Fees Reminder' },
                    { value: 'assignment', label: '📋 Pending Assignment Reminder' },
                  ].map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => {
                        setWaMessageType(value);
                        const newText = buildWhatsAppText(value, {
                          name: waRecipientName,
                          course: waCourseName,
                          balance: waPendingBalance,
                          assignmentTopic: waAssignmentTopic,
                          receiptNumber: waReceiptNumber,
                          amount: waPaidAmount,
                          date: waPaymentDate,
                          mode: waPaymentMode,
                          studentId: waStudentId,
                          transactionId: waTransactionId
                        });
                        setWaCustomMessage(newText);
                      }}
                      style={{
                        padding: '8px 14px',
                        borderRadius: '8px',
                        border: waMessageType === value ? '2px solid #25d366' : '1.5px solid #cbd5e1',
                        background: waMessageType === value ? '#f0fdf4' : '#f8fafc',
                        color: waMessageType === value ? '#15803d' : '#334155',
                        fontWeight: waMessageType === value ? 700 : 500,
                        cursor: 'pointer',
                        fontSize: '0.83rem',
                        transition: 'all 0.15s'
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Assignment topic (only for assignment type) */}
              {waMessageType === 'assignment' && (
                <div>
                  <label style={{ fontWeight: 600, fontSize: '0.82rem', color: '#475569', display: 'block', marginBottom: '5px' }}>
                    Assignment / Subject Detail
                  </label>
                  <input
                    type="text"
                    className="input"
                    value={waAssignmentTopic}
                    onChange={(e) => {
                      setWaAssignmentTopic(e.target.value);
                      setWaCustomMessage(buildWhatsAppText('assignment', {
                        name: waRecipientName,
                        course: waCourseName,
                        balance: waPendingBalance,
                        assignmentTopic: e.target.value,
                        receiptNumber: waReceiptNumber,
                        amount: waPaidAmount,
                        date: waPaymentDate,
                        mode: waPaymentMode,
                        studentId: waStudentId,
                        transactionId: waTransactionId
                      }));
                    }}
                    placeholder="e.g. Module 3 Practical / MS Excel Project"
                    style={{ width: '100%' }}
                  />
                </div>
              )}

              {/* Pending amount (only for pending fee) */}
              {waMessageType === 'pending_fee' && (
                <div>
                  <label style={{ fontWeight: 600, fontSize: '0.82rem', color: '#475569', display: 'block', marginBottom: '5px' }}>
                    Pending Amount (₹)
                  </label>
                  <input
                    type="number"
                    className="input"
                    value={waPendingBalance}
                    onChange={(e) => {
                      setWaPendingBalance(e.target.value);
                      setWaCustomMessage(buildWhatsAppText('pending_fee', {
                        name: waRecipientName,
                        course: waCourseName,
                        balance: e.target.value,
                        assignmentTopic: waAssignmentTopic,
                        receiptNumber: waReceiptNumber,
                        amount: waPaidAmount,
                        date: waPaymentDate,
                        mode: waPaymentMode,
                        studentId: waStudentId,
                        transactionId: waTransactionId
                      }));
                    }}
                    placeholder="0"
                    min="0"
                    style={{ width: '100%' }}
                  />
                </div>
              )}

              {/* Message preview / edit */}
              <div>
                <label style={{ fontWeight: 600, fontSize: '0.82rem', color: '#475569', display: 'block', marginBottom: '5px' }}>
                  Message Preview (editable)
                </label>
                <textarea
                  className="input"
                  rows={8}
                  value={waCustomMessage}
                  onChange={(e) => setWaCustomMessage(e.target.value)}
                  style={{ width: '100%', resize: 'vertical', fontFamily: 'inherit', fontSize: '0.83rem', lineHeight: 1.55 }}
                />
              </div>

              {/* Action buttons */}
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (navigator.clipboard) {
                      navigator.clipboard.writeText(waCustomMessage)
                        .then(() => onToast && onToast('Message copied to clipboard!'))
                        .catch(() => onToast && onToast('Copy failed — please copy manually.', true));
                    }
                  }}
                  style={{ flex: 1, minWidth: '120px' }}
                >
                  📋 Copy Text
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!waRecipientEmail.trim()}
                  onClick={() => {
                    if (!waRecipientEmail.trim()) return;
                    const subjectText = waMessageType === 'receipt'
                      ? `Payment receipt ${waReceiptNumber}`
                      : 'LBSTI payment update';
                    const subject = encodeURIComponent(subjectText);
                    const body = encodeURIComponent(waCustomMessage);
                    window.location.href = `mailto:${encodeURIComponent(waRecipientEmail.trim())}?subject=${subject}&body=${body}`;
                  }}
                  style={{ flex: 1, minWidth: '120px' }}
                >
                  Open Email
                </button>
                <button
                  type="button"
                  disabled={!waRecipientPhone.replace(/\D/g, '')}
                  onClick={() => {
                    const digits = waRecipientPhone.replace(/\D/g, '');
                    if (!digits) {
                      onToast && onToast('Please enter a valid phone number.', true);
                      return;
                    }
                    // Normalize: ensure 91 country code for Indian 10-digit numbers
                    let normalized = digits;
                    if (normalized.length === 10) {
                      normalized = '91' + normalized;
                    } else if (normalized.length === 11 && normalized.startsWith('0')) {
                      normalized = '91' + normalized.slice(1);
                    } else if (normalized.length > 10 && !normalized.startsWith('91') && normalized.startsWith('0')) {
                      normalized = normalized.replace(/^0+/, '');
                      if (normalized.length === 10) normalized = '91' + normalized;
                    }
                    const url = 'https://wa.me/' + normalized + '?text=' + encodeURIComponent(waCustomMessage);
                    window.open(url, '_blank', 'noopener,noreferrer');
                  }}
                  style={{
                    flex: 2, minWidth: '160px',
                    background: waRecipientPhone.replace(/\D/g, '') ? '#25d366' : '#94a3b8',
                    color: '#fff', border: 'none', borderRadius: '8px',
                    padding: '10px 18px', cursor: waRecipientPhone.replace(/\D/g, '') ? 'pointer' : 'not-allowed',
                    fontWeight: 700, fontSize: '0.9rem', display: 'flex', alignItems: 'center',
                    justifyContent: 'center', gap: '6px'
                  }}
                >
                  <Icon name="whatsapp" size={18} />
                  Open WhatsApp
                </button>
              </div>

              {/* Student info footer */}
              <div style={{
                background: '#f8fafc', borderRadius: '8px', padding: '10px 14px',
                fontSize: '0.78rem', color: '#475569', display: 'flex', flexDirection: 'column', gap: '3px'
              }}>
                <div><b>Student:</b> {waRecipientName || '–'}</div>
                {waStudentId && <div><b>Student ID:</b> {waStudentId}</div>}
                <div><b>Course:</b> {waCourseName || '–'}</div>
                {waPendingBalance && Number(waPendingBalance) > 0 && (
                  <div><b>Pending Balance:</b> ₹{Number(waPendingBalance).toLocaleString('en-IN')}</div>
                )}
              </div>
            </div>
      </Modal>

      <StudentFeeLedgerModal
        studentId={ledgerTarget?.studentId}
        initialStudent={ledgerTarget?.initialStudent}
        canMarkFeeComplete={canMarkFeeComplete}
        canVoidReceipt={isAdminUser}
        onClose={() => setLedgerTarget(null)}
        onRecordPayment={handleOpenRecordPaymentFromLedger}
        onFeeStatusChanged={handleRefresh}
        onToast={onToast}
      />

      <VoidReceiptModal
        isOpen={Boolean(voidTarget)}
        payment={voidTarget}
        busy={voidBusy}
        onConfirm={handleConfirmVoid}
        onCancel={() => { if (!voidBusy) setVoidTarget(null); }}
      />

    </section>
  );
}
