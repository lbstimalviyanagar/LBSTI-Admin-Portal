import React, { useState, useMemo, useEffect, useRef } from "react";
import Icon from "./Icons";
import DateRangeFilter from "./DateRangeFilter";
import api from "../services/api";
import { hasMenuAccess } from "../utils/permissions";
import { useTableSort } from "../hooks/useTableSort";
import { useResponsive } from "../hooks/useResponsive";
import { SortableTh } from "./SortableHeader";
import StudentFeeLedgerModal, { FeeCompleteConfirmDialog } from "./StudentFeeLedgerModal";
import StudentMergeModal from "./StudentMergeModal";
import Modal from "./Modal";
import { SOURCES, COURSES, BATCHES, rangeOf, parseDate, validateIndianMobile } from "../utils/helpers";
import { validateOptionalEmail } from "../utils/batchNaming";
import {
  computeStudentKpis,
  resolveStudentEffectiveStatus,
  getStudentOutstandingBalance,
  computeFeePendingKpis
} from "../utils/kpis";
import { PieChart, Pie, Cell, Tooltip as RechartsTooltip, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend } from "recharts";

const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884d8', '#82ca9d', '#ffc658', '#d0ed57', '#a4de6c'];
const STATUS_COLORS = { "Active": "#0088FE", "Completed": "#00C49F", "Dropped": "#FF8042" };

function normalizeEnrollmentStatus(status) {
  const value = String(status ?? "").trim();
  if (!value) return "Active";
  const canonicalStatuses = {
    active: "Active",
    completed: "Completed",
    dropped: "Dropped",
    archived: "Archived"
  };
  return canonicalStatuses[value.toLowerCase()] || value;
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field === "") {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      row.push(field);
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
      field = "";
      if (character === "\r" && text[index + 1] === "\n") index += 1;
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  row.push(field);
  if (row.some(value => value.trim())) rows.push(row);
  return rows;
}

export default function StudentsSection({ students = [], enrollments = [], user, loading, onRefresh, onToast, onRecordPayment, quickAction = null, onConsumeQuickAction = null }) {
  const [tab, setTab] = useState("dashboard");

  useEffect(() => {
    if (quickAction?.type === "student") {
      setTab("new_enrollment");
      if (onConsumeQuickAction) onConsumeQuickAction();
    }
  }, [quickAction, onConsumeQuickAction]);
  const [studentCategoryFilter, setStudentCategoryFilter] = useState("all");
  const [summaryDateRange, setSummaryDateRange] = useState("month");
  const [summaryCustomFrom, setSummaryCustomFrom] = useState("");
  const [summaryCustomTo, setSummaryCustomTo] = useState("");
  const addToast = onToast || (() => {});
  const { width: windowWidth, isMobile } = useResponsive();
  const isAdmin = String(user?.role || "").toLowerCase() === "admin";
  const canManageStudents = isAdmin || hasMenuAccess(user, "students");
  const canMarkFeeComplete = isAdmin || hasMenuAccess(user, "students") || hasMenuAccess(user, "payments");
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const importMenuRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (importMenuRef.current && !importMenuRef.current.contains(e.target)) {
        setImportMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setImportMenuOpen(false);
      }
    };
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  const [courseInsightsMode, setCourseInsightsMode] = useState('auto'); // 'auto' | 'bars' (horizontal rows) | 'columns' (vertical bars)
  const [batchOptions, setBatchOptions] = useState([]);
  const [batchOptionsError, setBatchOptionsError] = useState("");
  const [editingBatchAssignment, setEditingBatchAssignment] = useState(null);
  const [savingBatchAssignment, setSavingBatchAssignment] = useState(false);
  const [facultyOptions, setFacultyOptions] = useState([]);
  const [facultyOptionsError, setFacultyOptionsError] = useState("");
  const [courseCatalog, setCourseCatalog] = useState([]);
  const [editingEnrollmentAssignment, setEditingEnrollmentAssignment] = useState(null);
  const [savingEnrollmentAssignment, setSavingEnrollmentAssignment] = useState(false);
  const [editingEnrollmentBatch, setEditingEnrollmentBatch] = useState(null);
  const [savingEnrollmentBatch, setSavingEnrollmentBatch] = useState(false);

  // Pagination states (load 20 / 30 / 50 rows per page instead of rendering everything at once)
  const [studentPage, setStudentPage] = useState(1);
  const [studentPageSize, setStudentPageSize] = useState(30);
  const [enrollmentPage, setEnrollmentPage] = useState(1);
  const [enrollmentPageSize, setEnrollmentPageSize] = useState(30);
  const [csvImportModal, setCsvImportModal] = useState({
    open: false,
    loading: false,
    committing: false,
    fileName: "",
    rawRows: [],
    preview: null,
    error: ""
  });

  useEffect(() => {
    if (!isAdmin) return undefined;
    let isMounted = true;
    api.getBatches()
      .then(data => {
        if (isMounted) setBatchOptions(data);
      })
      .catch(error => {
        if (isMounted) {
          setBatchOptionsError(error.message || "Couldn't load batches for assignment.");
        }
      });
    return () => { isMounted = false; };
  }, [isAdmin]);

  useEffect(() => {
      if (!isAdmin) return undefined;
      let isMounted = true;
      api.getUsers()
        .then(users => {
          if (isMounted) {
            setFacultyOptions(users.filter(account => {
              if (!account?.isActive) return false;
              const role = String(account.role || "").toLowerCase();
              const isSahil = role === "admin" && String(account.fullName || account.name || account.username || "").toLowerCase().includes("sahil");
              return account.canTeach === true || ["teacher", "faculty"].includes(role) || isSahil;
            }));
          }
        })
        .catch(error => {
          if (isMounted) setFacultyOptionsError(error.message || "Couldn't load faculty for schedule assignments.");
        });
    return () => { isMounted = false; };
  }, [isAdmin]);

  useEffect(() => {
    let isMounted = true;
    api.getCourses()
      .then(list => {
        if (isMounted && Array.isArray(list)) setCourseCatalog(list);
      })
      .catch(() => {});
    return () => { isMounted = false; };
  }, []);

  const [studentFeeStatusFilter, setStudentFeeStatusFilter] = useState("All");
  const [enrollmentFeeStatusFilter, setEnrollmentFeeStatusFilter] = useState("All");
  const [ledgerTarget, setLedgerTarget] = useState(null);
  const [feeConfirmTarget, setFeeConfirmTarget] = useState({ open: false, type: null, record: null, isReopen: false });
  const [savingFeeComplete, setSavingFeeComplete] = useState(false);
  const [feeStatusOverrides, setFeeStatusOverrides] = useState({});
  const [mergeModalState, setMergeModalState] = useState({ open: false, initialStudent: null });

  useEffect(() => {
    setFeeStatusOverrides({});
  }, [students, enrollments]);

  // Search state for Students List tab
  const [studentSearchQuery, setStudentSearchQuery] = useState("");

  // Filter state for Enrollments tab
  const [enrollmentSearchQuery, setEnrollmentSearchQuery] = useState("");
  const [enrollmentCourseFilter, setEnrollmentCourseFilter] = useState("All");
  const [enrollmentFacultyFilter, setEnrollmentFacultyFilter] = useState("All");
  const [enrollmentBatchFilter, setEnrollmentBatchFilter] = useState("All");
  const [enrollmentSourceFilter, setEnrollmentSourceFilter] = useState("All");
  const [enrollmentStatusFilter, setEnrollmentStatusFilter] = useState("All");
  const [enrollmentDateFilter, setEnrollmentDateFilter] = useState("all");
  const [enrollmentCustomFrom, setEnrollmentCustomFrom] = useState("");
  const [enrollmentCustomTo, setEnrollmentCustomTo] = useState("");

  const clearEnrollmentFilters = () => {
    setEnrollmentSearchQuery("");
    setEnrollmentCourseFilter("All");
    setEnrollmentFacultyFilter("All");
    setEnrollmentBatchFilter("All");
    setEnrollmentSourceFilter("All");
    setEnrollmentStatusFilter("All");
    setEnrollmentFeeStatusFilter("All");
    setEnrollmentDateFilter("all");
    setEnrollmentCustomFrom("");
    setEnrollmentCustomTo("");
    setEnrollmentPage(1);
  };

  const refreshBatchOptions = () => {
    if (!isAdmin) return;
    api.getBatches().then(data => setBatchOptions(data)).catch(() => {});
  };

  // State for new enrollment
  const [newStudent, setNewStudent] = useState({
    studentId: "",
    name: "",
    guardianName: "",
    phone: "",
    altPhone: "",
    email: "",
    dob: "",
    gender: "",
    qualification: "",
    address: "",
    admissionRef: "",
    course: "",
    remarks: "",
    enrollmentDate: new Date().toISOString().split('T')[0],
    batchId: "",
    facultyId: "",
    batchTime: "",
    batchStatus: "Upcoming",
    batchStartDate: ""
  });
  const [duplicateError, setDuplicateError] = useState("");

  // State for new enrollment
  const [newEnrollment, setNewEnrollment] = useState({
    enrollmentId: "",
    studentId: "",
    doa: "",
    course: "",
    status: "Active",
    batchId: "",
    facultyId: "",
    batchTime: "",
    batchStatus: "Upcoming",
    batchStartDate: ""
  });

  const [importing, setImporting] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [editingEnrollment, setEditingEnrollment] = useState(null);

  // Duplicate enrollment guard: detect matched existing student and active courses
  const matchedExistingStudent = useMemo(() => {
    const sid = String(newStudent.studentId || "").trim().toLowerCase();
    if (sid && sid !== "autofilled") {
      const byId = students.find(st => String(st.studentId || "").trim().toLowerCase() === sid);
      if (byId) return byId;
    }
    const cleanName = String(newStudent.name || "").trim().toLowerCase();
    const cleanPhone = String(newStudent.phone || "").replace(/\D/g, "");
    const cleanEmail = String(newStudent.email || "").trim().toLowerCase();
    if (!cleanName && !cleanPhone) return null;
    return students.find(st => {
      const stName = String(st.name || "").trim().toLowerCase();
      const stPhone = String(st.phone || "").replace(/\D/g, "");
      const stEmail = String(st.email || "").trim().toLowerCase();
      const nameMatches = cleanName !== "" && stName === cleanName;
      const phoneMatches = cleanPhone !== "" && stPhone !== "" && (cleanPhone === stPhone || cleanPhone.endsWith(stPhone) || stPhone.endsWith(cleanPhone));
      const emailMatches = cleanEmail !== "" && stEmail !== "" && cleanEmail === stEmail;
      return (nameMatches && (phoneMatches || (cleanPhone === "" && stPhone === "") || emailMatches)) || (phoneMatches && cleanName === "");
    }) || null;
  }, [students, newStudent.studentId, newStudent.name, newStudent.phone, newStudent.email]);

  const matchedExistingActiveEnrollments = useMemo(() => {
    if (!matchedExistingStudent?.studentId) return [];
    const targetSid = String(matchedExistingStudent.studentId).trim().toLowerCase();
    return enrollments.filter(en =>
      String(en.studentId || "").trim().toLowerCase() === targetSid &&
      !["dropped", "archived"].includes(String(en.status || "Active").trim().toLowerCase())
    );
  }, [enrollments, matchedExistingStudent]);

  const quickEnrollActiveCourses = useMemo(() => {
    const sid = String(newEnrollment.studentId || "").trim().toLowerCase();
    if (!sid) return [];
    return enrollments.filter(en =>
      String(en.studentId || "").trim().toLowerCase() === sid &&
      !["dropped", "archived"].includes(String(en.status || "Active").trim().toLowerCase())
    );
  }, [enrollments, newEnrollment.studentId]);

  // Fast student lookup map
  const studentMap = useMemo(() => {
    const map = new Map();
    students.forEach(st => {
      if (st.studentId) map.set(String(st.studentId).toLowerCase(), st);
    });
    return map;
  }, [students]);

  const enrollmentDetailsByStudent = useMemo(() => {
    const details = new Map();
    enrollments.forEach(enrollment => {
      const id = String(enrollment.studentId || "").trim().toLowerCase();
      if (!id) return;
      const current = details.get(id) || { courses: new Set(), faculty: new Set(), enrollmentRows: [] };
      if (enrollment.course) current.courses.add(String(enrollment.course).trim());
      const facultyName = enrollment.facultyName || enrollment.faculty ||
        enrollment.instructorName || enrollment.assignedFacultyName || enrollment.assignedFaculty || enrollment.assignedTo;
      if (facultyName) current.faculty.add(String(facultyName).trim());
      current.enrollmentRows.push({
        id: enrollment.id,
        enrollmentId: enrollment.enrollmentId,
        course: enrollment.course,
        assignedFacultyId: enrollment.assignedFacultyId,
        assignedFacultyName: enrollment.assignedFacultyName,
        assignedFacultyCode: enrollment.assignedFacultyCode,
        assignedBatchTime: enrollment.assignedBatchTime,
        batchRecordId: enrollment.batchRecordId,
        batchCode: enrollment.batchCode
      });
      details.set(id, current);
    });
    return details;
  }, [enrollments]);

  const studentKpis = useMemo(() => computeStudentKpis(students, enrollments), [students, enrollments]);
  const enrollmentsByStudentMap = studentKpis.enrollmentsByStudentMap;
  const activeStudentsCount = studentKpis.activeStudents;
  const feePendingKpis = useMemo(
    () => computeFeePendingKpis(students, enrollments, [], feeStatusOverrides),
    [students, enrollments, feeStatusOverrides]
  );

  const allStatusCounts = useMemo(() => {
    const counts = { active: 0, dropped: 0, completed: 0, archived: 0 };
    enrollments.forEach(enrollment => {
      const status = normalizeEnrollmentStatus(enrollment.status).toLowerCase();
      if (status === "active") counts.active += 1;
      else if (status === "dropped") counts.dropped += 1;
      else if (status === "completed") counts.completed += 1;
      else if (status === "archived") counts.archived += 1;
    });
    return counts;
  }, [enrollments]);

  const currentMonthEnrollments = useMemo(() => {
    const curMonthRange = rangeOf("month");
    return enrollments.filter(enrollment => {
      const date = parseDate(enrollment.doa) || parseDate(enrollment.createdAt);
      return date && (!curMonthRange.start || date >= curMonthRange.start) &&
        (!curMonthRange.end || date < curMonthRange.end);
    });
  }, [enrollments]);

  const currentMonthStatusCounts = useMemo(() => {
    const counts = { active: 0, dropped: 0, completed: 0 };
    currentMonthEnrollments.forEach(enrollment => {
      const status = normalizeEnrollmentStatus(enrollment.status).toLowerCase();
      if (status === "active") counts.active += 1;
      else if (status === "dropped") counts.dropped += 1;
      else if (status === "completed") counts.completed += 1;
    });
    return counts;
  }, [currentMonthEnrollments]);

  const summaryEnrollments = useMemo(() => {
    const dateRange = rangeOf(summaryDateRange, summaryCustomFrom, summaryCustomTo);
    if (!dateRange.start && !dateRange.end) return enrollments;

    return enrollments.filter(enrollment => {
      const date = parseDate(enrollment.doa) || parseDate(enrollment.createdAt);
      return date && (!dateRange.start || date >= dateRange.start) &&
        (!dateRange.end || date < dateRange.end);
    });
  }, [enrollments, summaryDateRange, summaryCustomFrom, summaryCustomTo]);

  const enrollmentStatusCounts = useMemo(() => {
    const counts = { active: 0, dropped: 0, completed: 0 };
    summaryEnrollments.forEach(enrollment => {
      const status = normalizeEnrollmentStatus(enrollment.status).toLowerCase();
      if (status === "active") counts.active += 1;
      if (status === "dropped") counts.dropped += 1;
      if (status === "completed") counts.completed += 1;
    });
    return counts;
  }, [summaryEnrollments]);

  const categoryStudentIds = useMemo(() => {
    const ids = { enrolled: new Set(), active: new Set(), dropped: new Set(), completed: new Set(), unassigned_faculty: new Set() };
    students.forEach(s => {
      if (String(s.status || "Active").trim().toLowerCase() === "active" && s.studentId) {
        const sidKey = String(s.studentId).trim().toLowerCase();
        ids.active.add(sidKey);
        const linked = enrollments.filter(en =>
          String(en.studentId || "").trim().toLowerCase() === sidKey &&
          normalizeEnrollmentStatus(en.status).toLowerCase() === "active"
        );
        const hasFaculty = linked.some(en =>
          Boolean(en.assignedFacultyId || String(en.assignedFacultyName || "").trim())
        );
        if (!hasFaculty) ids.unassigned_faculty.add(sidKey);
      }
    });
    summaryEnrollments.forEach(enrollment => {
      const studentId = String(enrollment.studentId || "").trim().toLowerCase();
      if (!studentId) return;
      ids.enrolled.add(studentId);
    });
    currentMonthEnrollments.forEach(enrollment => {
      const studentId = String(enrollment.studentId || "").trim().toLowerCase();
      if (!studentId) return;
      const status = normalizeEnrollmentStatus(enrollment.status).toLowerCase();
      if (status === "dropped") ids.dropped.add(studentId);
      if (status === "completed") ids.completed.add(studentId);
    });
    return ids;
  }, [students, enrollments, summaryEnrollments, currentMonthEnrollments]);

  const getEffectiveStudentFeeState = (st) => {
    const key = `STU::${String(st.studentId || st.id).toLowerCase()}`;
    return feeStatusOverrides[key] || {
      feeCompleted: !!st.feeCompleted,
      feeCompletedAt: st.feeCompletedAt || null,
      feeCompletedBy: st.feeCompletedBy || null,
      feeCompletedNote: st.feeCompletedNote || null
    };
  };

  const getEffectiveEnrollmentFeeState = (en) => {
    const enrKey = `ENR::${String(en.enrollmentId || en.id).toLowerCase()}`;
    const stuKey = `STU::${String(en.studentId || "").toLowerCase()}`;
    return feeStatusOverrides[enrKey] || feeStatusOverrides[stuKey] || {
      feeCompleted: !!en.feeCompleted,
      feeCompletedAt: en.feeCompletedAt || null,
      feeCompletedBy: en.feeCompletedBy || null,
      feeCompletedNote: en.feeCompletedNote || null
    };
  };

  // Filtered students for Students List tab
  const filteredStudents = useMemo(() => {
    const q = studentSearchQuery.toLowerCase().trim();
    return students.filter(st => {
      if (studentCategoryFilter !== "all") {
        const categoryIds = categoryStudentIds[studentCategoryFilter];
        if (!categoryIds?.has(String(st.studentId || "").trim().toLowerCase())) return false;
      }
      if (studentFeeStatusFilter !== "All") {
        const effStatus = resolveStudentEffectiveStatus(st, enrollmentsByStudentMap);
        const bal = getStudentOutstandingBalance(st, enrollmentsByStudentMap, feeStatusOverrides);
        const feeDone = !!getEffectiveStudentFeeState(st).feeCompleted;
        const isFeePending = effStatus === "Active" && bal > 0 && !feeDone;
        if (studentFeeStatusFilter === "Completed" && !feeDone && bal > 0) return false;
        if (studentFeeStatusFilter === "Pending" && !isFeePending) return false;
      }
      if (!q) return true;
      const idMatch = String(st.studentId || "").toLowerCase().includes(q);
      const nameMatch = String(st.name || "").toLowerCase().includes(q);
      const guardianMatch = String(st.guardianName || "").toLowerCase().includes(q);
      const phoneMatch = String(st.phone || "").toLowerCase().includes(q);
      const altPhoneMatch = String(st.altPhone || "").toLowerCase().includes(q);
      const emailMatch = String(st.email || "").toLowerCase().includes(q);
      const qualMatch = String(st.qualification || "").toLowerCase().includes(q);
      const addressMatch = String(st.address || "").toLowerCase().includes(q);
      const refMatch = String(st.admissionRef || "").toLowerCase().includes(q);
      const remarksMatch = String(st.remarks || "").toLowerCase().includes(q);
      return idMatch || nameMatch || guardianMatch || phoneMatch || altPhoneMatch || emailMatch || qualMatch || addressMatch || refMatch || remarksMatch;
    });
  }, [students, studentSearchQuery, studentCategoryFilter, categoryStudentIds, studentFeeStatusFilter, feeStatusOverrides, enrollmentsByStudentMap]);

  // Unique course & faculty options for Enrollments filter
  const enrollmentCourseOptions = useMemo(() => {
    const set = new Set();
    enrollments.forEach(en => {
      if (en.course) set.add(en.course);
    });
    return Array.from(set).sort();
  }, [enrollments]);

  const enrollmentFacultyFilterOptions = useMemo(() => {
    const set = new Set();
    facultyOptions.forEach(f => {
      const name = (f.fullName || f.username || "").trim();
      if (name) set.add(name);
    });
    enrollments.forEach(en => {
      const name = String(en.assignedFacultyName || "").trim();
      if (name) set.add(name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [facultyOptions, enrollments]);

  // Filtered enrollments for Enrollments tab
  const filteredEnrollments = useMemo(() => {
    const q = enrollmentSearchQuery.toLowerCase().trim();
    const dateRange = rangeOf(enrollmentDateFilter, enrollmentCustomFrom, enrollmentCustomTo);

    return enrollments.filter(en => {
      // 1. Course filter
      if (enrollmentCourseFilter !== "All" && String(en.course || "").toLowerCase() !== enrollmentCourseFilter.toLowerCase()) {
        return false;
      }

      // 2. Faculty filter
      if (enrollmentFacultyFilter !== "All") {
        const facName = String(en.assignedFacultyName || "").trim();
        if (enrollmentFacultyFilter === "Unassigned") {
          if (en.assignedFacultyId || facName !== "") return false;
        } else if (facName.toLowerCase() !== enrollmentFacultyFilter.toLowerCase()) {
          return false;
        }
      }

      // 2b. Batch filter (Part B: Not Assigned visibility)
      if (enrollmentBatchFilter === "Unassigned") {
        if (en.batchRecordId || en.batchCode) return false;
      }

      // 3. Status filter
      if (enrollmentStatusFilter !== "All"
        && normalizeEnrollmentStatus(en.status).toLowerCase() !== normalizeEnrollmentStatus(enrollmentStatusFilter).toLowerCase()) {
        return false;
      }

      // 3b. Fee Status filter
      if (enrollmentFeeStatusFilter !== "All") {
        const feeDone = !!getEffectiveEnrollmentFeeState(en).feeCompleted;
        if (enrollmentFeeStatusFilter === "Completed" && !feeDone) return false;
        if (enrollmentFeeStatusFilter === "Pending" && feeDone) return false;
      }

      // 4. Source filter (checks enrollment source, or matched student source/remarks)
      const st = studentMap.get(String(en.studentId || "").toLowerCase());
      if (enrollmentSourceFilter !== "All") {
        const sourceVal = String(en.source || st?.source || st?.remarks || "").toLowerCase();
        if (!sourceVal.includes(enrollmentSourceFilter.toLowerCase())) {
          return false;
        }
      }

      // 5. Date range filter
      if (dateRange.start || dateRange.end) {
        const d = parseDate(en.doa) || parseDate(en.createdAt);
        if (!d) return false;
        if (dateRange.start && d < dateRange.start) return false;
        if (dateRange.end && d >= dateRange.end) return false;
      }

      // 6. Search bar query
      if (q) {
        const stName = String(en.studentName || st?.name || "").toLowerCase();
        const stPhone = String(en.phone || st?.phone || "").toLowerCase();
        const enId = String(en.enrollmentId || "").toLowerCase();
        const stId = String(en.studentId || "").toLowerCase();
        const course = String(en.course || "").toLowerCase();
        const courseCode = String(en.courseCode || "").toLowerCase();
        const fac = String(en.assignedFacultyName || "").toLowerCase();
        const batchCode = String(en.batchCode || "").toLowerCase();
        const combined = `${stName} ${stPhone} ${enId} ${stId} ${course} ${courseCode} ${fac} ${batchCode}`;
        if (!combined.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [
    enrollments,
    enrollmentSearchQuery,
    enrollmentCourseFilter,
    enrollmentFacultyFilter,
    enrollmentSourceFilter,
    enrollmentStatusFilter,
    enrollmentFeeStatusFilter,
    enrollmentDateFilter,
    enrollmentCustomFrom,
    enrollmentCustomTo,
    studentMap,
    feeStatusOverrides
  ]);

  // Sorting state for Students List tab
  const {
    sortKey: studentSortKey,
    sortDirection: studentSortDir,
    handleSort: handleStudentSort,
    sortList: sortStudents
  } = useTableSort({ key: 'studentId', direction: 'asc' });

  const sortedStudents = useMemo(() => {
    return sortStudents(filteredStudents);
  }, [filteredStudents, sortStudents]);

  const studentFilterLabels = {
    all: 'All students',
    enrolled: 'New enrollments (period)',
    active: 'Active students',
    dropped: 'Dropped enrollments',
    completed: 'Completed enrollments',
    unassigned_faculty: 'Unassigned faculty (active)'
  };
  const openStudentCategory = (category) => {
    setStudentCategoryFilter(category);
    setStudentSearchQuery("");
    setStudentPage(1);
    setTab("students");
  };

  const openEnrollmentsFiltered = ({ status = "All", course = "All", faculty = "All", dateFilter = "all" } = {}) => {
    setEnrollmentStatusFilter(status);
    setEnrollmentCourseFilter(course);
    setEnrollmentFacultyFilter(faculty);
    setEnrollmentDateFilter(dateFilter);
    setEnrollmentSearchQuery("");
    setEnrollmentPage(1);
    setTab("enrollments");
  };

  useEffect(() => {
    setStudentPage(1);
  }, [studentSearchQuery, studentCategoryFilter, studentFeeStatusFilter, studentPageSize]);

  useEffect(() => {
    setEnrollmentPage(1);
  }, [enrollmentSearchQuery, enrollmentCourseFilter, enrollmentFacultyFilter, enrollmentSourceFilter, enrollmentStatusFilter, enrollmentFeeStatusFilter, enrollmentDateFilter, enrollmentCustomFrom, enrollmentCustomTo, enrollmentPageSize]);

  // Sorting state for Enrollments tab
  const {
    sortKey: enrSortKey,
    sortDirection: enrSortDir,
    handleSort: handleEnrSort,
    sortList: sortEnrollments
  } = useTableSort({ key: 'doa', direction: 'desc' });

  const enrCustomGetters = useMemo(() => ({
    studentName: (en) => en.studentName || studentMap.get(String(en.studentId || '').toLowerCase())?.name || ''
  }), [studentMap]);

  const sortedEnrollments = useMemo(() => {
    return sortEnrollments(filteredEnrollments, enrCustomGetters);
  }, [filteredEnrollments, sortEnrollments, enrCustomGetters]);

  const handleCreateStudent = async (e) => {
    e.preventDefault();
    setDuplicateError("");

    if (!newStudent.name || !newStudent.name.trim()) {
      return addToast("Student Name is required.", true);
    }
    const phoneCheck = validateIndianMobile(newStudent.phone);
    if (!phoneCheck.ok) {
      return addToast(phoneCheck.error || "Please enter a valid 10-digit Indian mobile number.", true);
    }
    const emailCheck = validateOptionalEmail(newStudent.email);
    if (!emailCheck.valid) {
      return addToast(emailCheck.error || "Please enter a valid email address.", true);
    }
    if (!newStudent.course) {
      return addToast("Course Selection is required.", true);
    }
    const chosenBatchObj = newStudent.batchId
      ? batchOptions.find(b => String(b.id) === String(newStudent.batchId))
      : null;
    if (!newStudent.facultyId && !chosenBatchObj?.instructor_id) {
      return addToast("Faculty assignment is required for active student enrollments.", true);
    }

    const cleanName = newStudent.name.trim().toLowerCase();
    const cleanPhone = String(newStudent.phone || "").replace(/\D/g, "");
    const cleanEmail = String(newStudent.email || "").trim().toLowerCase();
    const courseSel = newStudent.course.trim().toLowerCase();

    // Client-side deduplication check
    const existingMatch = students.find(st => {
      const stName = String(st.name || "").trim().toLowerCase();
      const stPhone = String(st.phone || "").replace(/\D/g, "");
      const stEmail = String(st.email || "").trim().toLowerCase();

      const nameMatches = stName === cleanName;
      const phoneMatches = (cleanPhone !== "" && stPhone !== "" && (cleanPhone === stPhone || cleanPhone.endsWith(stPhone) || stPhone.endsWith(cleanPhone)))
                           || (cleanPhone === "" && stPhone === "");
      const emailMatches = (cleanEmail !== "" && stEmail !== "" && cleanEmail === stEmail)
                           || (cleanEmail === "" && stEmail === "");

      return nameMatches && phoneMatches && emailMatches;
    });

    if (existingMatch) {
      const activeEnrs = enrollments.filter(en =>
        String(en.studentId || "").toLowerCase() === String(existingMatch.studentId || "").toLowerCase() &&
        !["dropped", "archived"].includes(String(en.status || "Active").trim().toLowerCase())
      );
      // Check if student already enrolled in this exact course
      const isDuplicateEnrollment = activeEnrs.some(en =>
        String(en.course || "").trim().toLowerCase() === courseSel
      );
      const selBatchId = newStudent.batchId ? String(newStudent.batchId) : "";
      const isDuplicateBatch = selBatchId !== "" && activeEnrs.some(en =>
        String(en.batchRecordId || "") === selBatchId
      );

      if (isDuplicateEnrollment || isDuplicateBatch) {
        const errMsg = isDuplicateEnrollment
          ? `Duplicate entry blocked: Student '${existingMatch.name}' (${existingMatch.studentId}) is already enrolled in ${newStudent.course}.`
          : `Duplicate batch blocked: Student '${existingMatch.name}' (${existingMatch.studentId}) is already enrolled in the selected batch.`;
        setDuplicateError(errMsg);
        addToast(errMsg, true);
        return;
      }
    }

    try {
      const res = await api.createStudent({
        ...newStudent,
        doa: newStudent.enrollmentDate,
        enrollmentDate: newStudent.enrollmentDate,
        studentId: existingMatch ? existingMatch.studentId : (newStudent.studentId || "Autofilled")
      });
      if (res && res.isExistingStudent) {
        addToast(res.message || `Added new course enrollment for student (${res.studentId || existingMatch.studentId})!`);
      } else {
        addToast("Enrollment created successfully!");
      }
      setNewStudent({
        studentId: "",
        name: "",
        guardianName: "",
        phone: "",
        altPhone: "",
        email: "",
        dob: "",
        gender: "",
        qualification: "",
        address: "",
        admissionRef: "",
        course: "",
        remarks: "",
        enrollmentDate: new Date().toISOString().split('T')[0],
        batchId: "",
        facultyId: "",
        batchTime: "",
        batchStatus: "Upcoming",
        batchStartDate: ""
      });
      setDuplicateError("");
      refreshBatchOptions();
      onRefresh();
    } catch (err) {
      const msg = err.message || "Failed to create enrollment.";
      setDuplicateError(msg);
      addToast(msg, true);
    }
  };

  const handleUpdateStudent = async (e) => {
    e.preventDefault();
    try {
      await api.updateStudent(editingStudent.id, editingStudent);
      addToast("Student updated successfully!");
      setEditingStudent(null);
      onRefresh();
    } catch (err) {
      addToast(err.message || "Failed to update student.", true);
    }
  };

  const handleUpdateBatchAssignment = async (studentId) => {
    if (!editingBatchAssignment || Number(editingBatchAssignment.studentId) !== Number(studentId)) return;
    setSavingBatchAssignment(true);
    try {
      const batchId = editingBatchAssignment.batchId || null;
      await api.updateStudentBatchAssignment(studentId, batchId);
      addToast("Student batch assignment updated.");
      setEditingBatchAssignment(null);
      await onRefresh();
    } catch (err) {
      addToast(err.message || "Failed to update student batch assignment.", true);
    } finally {
      setSavingBatchAssignment(false);
    }
  };

  const handleUpdateEnrollmentBatch = async (enrollmentRecordId) => {
    if (!editingEnrollmentBatch || Number(editingEnrollmentBatch.enrollmentRecordId) !== Number(enrollmentRecordId)) return;
    setSavingEnrollmentBatch(true);
    try {
      const nextBatchId = editingEnrollmentBatch.batchId ? Number(editingEnrollmentBatch.batchId) : null;
      await api.updateEnrollment(enrollmentRecordId, { batchId: nextBatchId });
      addToast("Batch ID updated and synced.");
      setEditingEnrollmentBatch(null);
      refreshBatchOptions();
      await onRefresh();
    } catch (err) {
      addToast(err.message || "Failed to update batch ID.", true);
    } finally {
      setSavingEnrollmentBatch(false);
    }
  };

  const handleUpdateEnrollmentScheduleAssignment = async (enrollmentRecordId) => {
    if (!editingEnrollmentAssignment) return;
    setSavingEnrollmentAssignment(true);
    try {
      await api.updateEnrollmentScheduleAssignment(
        enrollmentRecordId,
        editingEnrollmentAssignment.facultyId,
        editingEnrollmentAssignment.batchTime,
        {
          batchStatus: editingEnrollmentAssignment.batchStatus || "",
          batchStartDate: editingEnrollmentAssignment.batchStartDate || ""
        }
      );
      addToast("Enrollment faculty, timing, and batch synced.");
      setEditingEnrollmentAssignment(null);
      refreshBatchOptions();
      await onRefresh();
    } catch (err) {
      addToast(err.message || "Failed to update enrollment faculty and timing.", true);
    } finally {
      setSavingEnrollmentAssignment(false);
    }
  };

  const handleToggleStudentStatus = async (student) => {
    const currentStatus = String(student.status || "Active").toLowerCase() === "inactive" ? "Inactive" : "Active";
    const nextStatus = currentStatus === "Active" ? "Inactive" : "Active";
    try {
      await api.updateStudent(student.id, { status: nextStatus });
      addToast(`Student ${student.name} ${nextStatus.toLowerCase()}.`);
      onRefresh();
    } catch (err) {
      addToast(err.message || `Failed to ${nextStatus.toLowerCase()} student.`, true);
    }
  };

  const handleConfirmFeeComplete = async (note) => {
    const { type, record, isReopen } = feeConfirmTarget;
    if (!record) return;
    setSavingFeeComplete(true);
    try {
      const payload = type === "enrollment"
        ? {
            enrollmentId: record.enrollmentId || record.id,
            studentId: record.studentId,
            completed: !isReopen,
            note
          }
        : {
            studentId: record.studentId || record.id,
            markAllActive: true,
            completed: !isReopen,
            note
          };
      const res = await api.markFeeComplete(payload);
      const nextState = {
        feeCompleted: !isReopen,
        feeCompletedAt: res?.feeCompletedAt || null,
        feeCompletedBy: res?.feeCompletedBy || null,
        feeCompletedNote: res?.feeCompletedNote || note || null
      };
      setFeeStatusOverrides(prev => {
        const next = { ...prev };
        if (type === "enrollment") {
          next[`ENR::${String(record.enrollmentId || record.id).toLowerCase()}`] = nextState;
        } else {
          next[`STU::${String(record.studentId || record.id).toLowerCase()}`] = nextState;
          enrollments
            .filter(en => String(en.studentId || "").toLowerCase() === String(record.studentId || "").toLowerCase() && normalizeEnrollmentStatus(en.status) === "Active")
            .forEach(en => {
              next[`ENR::${String(en.enrollmentId || en.id).toLowerCase()}`] = nextState;
            });
        }
        return next;
      });
      addToast(res?.message || (isReopen ? "Fee status reopened." : "Fee marked as completed."));
      setFeeConfirmTarget({ open: false, type: null, record: null, isReopen: false });
      if (onRefresh) onRefresh();
    } catch (err) {
      addToast(err?.message || "Failed to update fee completion status.", true);
    } finally {
      setSavingFeeComplete(false);
    }
  };

  const handleCreateEnrollment = async (e) => {
    e.preventDefault();
    if (!newEnrollment.enrollmentId || !newEnrollment.studentId) {
      return addToast("Enrollment ID and Student ID are required.", true);
    }
    const courseSel = String(newEnrollment.course || "").trim().toLowerCase();
    const dupCourse = courseSel && quickEnrollActiveCourses.some(en => String(en.course || "").trim().toLowerCase() === courseSel);
    const dupBatch = newEnrollment.batchId && quickEnrollActiveCourses.some(en => String(en.batchRecordId || "") === String(newEnrollment.batchId));
    if (dupCourse || dupBatch) {
      return addToast(
        dupCourse
          ? `Duplicate blocked: Student ${newEnrollment.studentId} already has an active enrollment in ${newEnrollment.course}.`
          : `Duplicate blocked: Student ${newEnrollment.studentId} is already in that active batch.`,
        true
      );
    }
    const isActEnr = String(newEnrollment.status || "Active").toLowerCase() === "active";
    const missingFac = !newEnrollment.facultyId;
    const missingBatch = !newEnrollment.batchId && !String(newEnrollment.batchTime || "").trim();
    if (isActEnr && (missingFac || missingBatch)) {
      const missingParts = [missingFac ? "faculty" : null, missingBatch ? "batch/timing" : null].filter(Boolean).join(" and ");
      const proceed = window.confirm(`Student will be created without ${missingParts}.\n\nWithout faculty and batch, this student will not appear in any faculty's login window or attendance sheet. Continue anyway?`);
      if (!proceed) return;
    }
    try {
      await api.createEnrollment(newEnrollment);
      addToast("Enrollment created and synced with batches!");
      setNewEnrollment({
        enrollmentId: "", studentId: "", doa: "", course: "", status: "Active",
        batchId: "", facultyId: "", batchTime: "", batchStatus: "Upcoming", batchStartDate: ""
      });
      refreshBatchOptions();
      onRefresh();
    } catch (err) {
      addToast(err.message || "Failed to create enrollment.", true);
    }
  };

  const handleUpdateEnrollment = async (e) => {
    e.preventDefault();
    try {
      await api.updateEnrollment(editingEnrollment.id, editingEnrollment);
      addToast("Enrollment updated successfully!");
      setEditingEnrollment(null);
      onRefresh();
    } catch (err) {
      addToast(err.message || "Failed to update enrollment.", true);
    }
  };

  const handleArchiveEnrollment = async (id) => {
    if (!window.confirm("Archive this enrollment? It will remain available in historical records.")) return;
    try {
      await api.deleteEnrollment(id);
      addToast("Enrollment archived; historical records were preserved.");
      onRefresh();
    } catch (err) {
      addToast(err.message || "Failed to archive enrollment.", true);
    }
  };

  const handleImportCSV = (e, type) => {
    const file = e.target.files[0];
    if (!file) return;
    
    setImporting(true);
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const text = evt.target.result;
        const rows = parseCsvRows(String(text || ""));
        if (rows.length < 2) throw new Error("File empty or missing headers");
        const headers = rows[0].map(h => h.replace(/^\uFEFF/, "").trim().toLowerCase());
        
        const data = rows.slice(1).filter(r => r.some(value => value.trim())).map(r => {
          const obj = {};
          headers.forEach((h, i) => {
            if (h === "student id" || h === "student_id") obj.studentId = r[i]?.trim();
            if (h === "name") obj.name = r[i]?.trim();
            if (h === "guardian name" || h === "guardian_name") obj.guardianName = r[i]?.trim();
            if (h === "phone number" || h === "phone") obj.phone = r[i]?.trim();
            if (h === "email") obj.email = r[i]?.trim();
            if (h === "remarks") obj.remarks = r[i]?.trim();

            if (h === "enrollment id" || h === "enrollment_id") obj.enrollmentId = r[i]?.trim();
            if (h === "doa") obj.doa = r[i]?.trim();
            if (h === "course") obj.course = r[i]?.trim();
            if (h === "status") obj.status = r[i]?.trim();
          });
          return obj;
        });

        const validRows = data.filter(d => (type === "students" ? d.name : d.enrollmentId && d.studentId));
        if (validRows.length === 0) {
          addToast("No valid rows found in CSV. Make sure you have correct headers.", true);
          return;
        }
        if (type === "students") {
          const result = await api.bulkImportStudents(validRows);
          const errors = Array.isArray(result?.errors) ? result.errors : [];
          addToast(
            `${result?.message || `Imported ${validRows.length} students; IDs are generated when missing.`}${errors.length ? ` ${errors.length} row(s) failed.` : ""}`,
            errors.length > 0
          );
        } else {
          const result = await api.bulkImportEnrollments(validRows);
          const errors = Array.isArray(result?.errors) ? result.errors : [];
          addToast(
            result?.message || `Imported ${validRows.length} enrollments.`,
            errors.length > 0
          );
        }
        onRefresh();
      } catch (err) {
        addToast("Error importing CSV: " + err.message, true);
      } finally {
        setImporting(false);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleImportScheduleCSV = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setImporting(true);
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const rows = parseCsvRows(String(event.target.result || ""));
        if (rows.length < 2) throw new Error("File is empty or missing data rows.");
        const headers = rows[0].map(value => value.replace(/^\uFEFF/, "").trim().toLowerCase());
        const enrollmentColumn = headers.indexOf("reg");
        const timeColumn = headers.indexOf("time");
        const facultyColumn = headers.indexOf("faculty");
        if (enrollmentColumn < 0 || timeColumn < 0 || facultyColumn < 0) {
          throw new Error("CSV must include REG, TIME, and FACULTY columns.");
        }

        const assignments = rows.slice(1).map(row => ({
          enrollmentId: String(row[enrollmentColumn] || "").trim(),
          batchTime: String(row[timeColumn] || "").trim(),
          facultyName: String(row[facultyColumn] || "").trim()
        })).filter(row => row.enrollmentId || row.batchTime || row.facultyName);
        if (!assignments.length) throw new Error("No schedule rows were found in the CSV.");

        const result = await api.importEnrollmentScheduleAssignments(assignments);
        addToast(result?.message || `Imported schedule assignments for ${result?.successCount || 0} enrollments.`, (result?.skippedCount || 0) > 0);
        await onRefresh();
      } catch (err) {
        addToast(`Error importing schedule CSV: ${err.message}`, true);
      } finally {
        setImporting(false);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const parseSmartCsvAndPreview = async (csvText, fileName = "CSV") => {
    setCsvImportModal(prev => ({ ...prev, open: true, loading: true, committing: false, fileName, error: "", preview: null }));
    try {
      const rows = parseCsvRows(String(csvText || ""));
      if (rows.length < 2) throw new Error("CSV file is empty or missing data rows.");
      const headers = rows[0].map(v => v.replace(/^\uFEFF/, "").trim().toUpperCase());
      const getIdx = (...names) => names.map(n => headers.indexOf(n)).find(i => i >= 0) ?? -1;

      const regIdx = getIdx("REG", "ENROLLMENT_ID", "REGISTRATION", "REG NO");
      const doaIdx = getIdx("DOA", "DATE");
      const nameIdx = getIdx("NAME", "STUDENT NAME");
      const guardIdx = getIdx("GUARDIAN", "GUARDIAN NAME", "FATHER NAME");
      const courseIdx = getIdx("COURSE", "COURSE NAME");
      const timeIdx = getIdx("TIME", "BATCH TIME", "BATCH TIMING");
      const phoneIdx = getIdx("PHONE", "MOBILE");
      const statusIdx = getIdx("STATUS");
      const facultyIdx = getIdx("FACULTY", "TEACHER", "INSTRUCTOR");

      if (nameIdx < 0 || courseIdx < 0 || timeIdx < 0) {
        throw new Error("CSV must include NAME, COURSE, and TIME columns (and REG/FACULTY/PHONE/GUARDIAN/STATUS).");
      }

      const parsed = rows.slice(1).map(r => ({
        reg: regIdx >= 0 ? String(r[regIdx] || "").trim() : "",
        doa: doaIdx >= 0 ? String(r[doaIdx] || "").trim() : "",
        name: nameIdx >= 0 ? String(r[nameIdx] || "").trim() : "",
        guardian: guardIdx >= 0 ? String(r[guardIdx] || "").trim() : "",
        course: courseIdx >= 0 ? String(r[courseIdx] || "").trim() : "",
        time: timeIdx >= 0 ? String(r[timeIdx] || "").trim() : "",
        phone: phoneIdx >= 0 ? String(r[phoneIdx] || "").trim() : "",
        status: statusIdx >= 0 ? String(r[statusIdx] || "").trim() : "Active",
        faculty: facultyIdx >= 0 ? String(r[facultyIdx] || "").trim() : ""
      })).filter(r => r.reg || r.name || r.course);

      if (!parsed.length) throw new Error("No valid student rows found in CSV.");
      const preview = await api.previewCsvStudentImport(parsed);
      setCsvImportModal(prev => ({ ...prev, loading: false, rawRows: parsed, preview }));
    } catch (err) {
      setCsvImportModal(prev => ({ ...prev, loading: false, error: err.message || "Failed to analyze CSV." }));
    }
  };

  const handleCommitCsvImport = async () => {
    if (!csvImportModal.rawRows.length) return;
    setCsvImportModal(prev => ({ ...prev, committing: true, error: "" }));
    try {
      const res = await api.commitCsvStudentImport(csvImportModal.rawRows);
      addToast(res?.message || "CSV import completed successfully.");
      setCsvImportModal({ open: false, loading: false, committing: false, fileName: "", rawRows: [], preview: null, error: "" });
      await onRefresh();
    } catch (err) {
      setCsvImportModal(prev => ({ ...prev, committing: false, error: err.message || "Failed to commit CSV import." }));
    }
  };

  // Data Aggregations for Charts & Detail Breakdowns
  const courseData = useMemo(() => {
    const courses = {};
    enrollments.forEach(en => {
      if (!en.course) return;
      const stNorm = normalizeEnrollmentStatus(en.status);
      if (stNorm.toLowerCase() === 'archived') return;
      const c = String(en.course).trim();
      const key = c.toLowerCase();
      if (!courses[key]) {
        courses[key] = { name: c, courseCode: en.courseCode || '', Active: 0, Completed: 0, Dropped: 0, Total: 0 };
      }
      if (!courses[key].courseCode && en.courseCode) courses[key].courseCode = en.courseCode;
      if (courses[key][stNorm] !== undefined) {
        courses[key][stNorm]++;
      }
      courses[key].Total++;
    });
    return Object.values(courses).sort((a, b) => b.Total - a.Total);
  }, [enrollments]);

  const teacherData = useMemo(() => {
    const teachers = {};
    enrollments.forEach(en => {
      const stNorm = normalizeEnrollmentStatus(en.status);
      if (stNorm.toLowerCase() === 'archived') return;
      const rawFac = String(en.assignedFacultyName || '').trim();
      const label = rawFac || 'Unassigned';
      const key = label.toLowerCase();
      if (!teachers[key]) {
        teachers[key] = {
          name: label,
          facultyCode: en.assignedFacultyCode || '',
          Active: 0,
          Completed: 0,
          Dropped: 0,
          Total: 0
        };
      }
      if (!teachers[key].facultyCode && en.assignedFacultyCode) {
        teachers[key].facultyCode = en.assignedFacultyCode;
      }
      if (teachers[key][stNorm] !== undefined) {
        teachers[key][stNorm]++;
      }
      teachers[key].Total++;
    });
    return Object.values(teachers).sort((a, b) => b.Active - a.Active || b.Total - a.Total);
  }, [enrollments]);

  const statusData = useMemo(() => ([
    { name: 'Active', value: allStatusCounts.active },
    { name: 'Completed', value: allStatusCounts.completed },
    { name: 'Dropped', value: allStatusCounts.dropped }
  ].filter(item => item.value > 0)), [allStatusCounts]);

  const enrollmentsTrend = useMemo(() => {
    const counts = {};
    summaryEnrollments.forEach(en => {
      const date = parseDate(en.doa) || parseDate(en.createdAt);
      if (!date) return;
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      counts[key] = (counts[key] || 0) + 1;
    });
    return Object.keys(counts).sort().map(k => {
      const [y, m] = k.split('-');
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      return { name: `${months[parseInt(m, 10)-1]} ${y}`, "Enrollments": counts[k] };
    });
  }, [summaryEnrollments]);

  return (
    <section>
      <datalist id="enrollment-batch-times">
        {Array.from(new Set([...BATCHES, ...batchOptions.map(b => b.batch_time).filter(Boolean)])).map(slot => (
          <option key={slot} value={slot} />
        ))}
      </datalist>
      <div className="page-head">
        <div>
          <h2>Enrolled Students</h2>
          <p>Manage students, enrollments, and their details.</p>
        </div>
        <div className="controls">
          <DateRangeFilter
            id="students-summary-range"
            value={summaryDateRange}
            onChange={setSummaryDateRange}
            from={summaryCustomFrom}
            to={summaryCustomTo}
            onFromChange={setSummaryCustomFrom}
            onToChange={setSummaryCustomTo}
          />
          <button
            className="btn primary"
            type="button"
            onClick={() => setTab("new_enrollment")}
          >
            <span className="ic"><Icon name="plus" size={18} /></span>
            New Enrollment
          </button>
        </div>
      </div>

      <div className="tabs fees-tabs" role="tablist">
        <button className="fee-tab" aria-selected={tab === "dashboard"} onClick={() => setTab("dashboard")}>Dashboard</button>
        <button className="fee-tab" aria-selected={tab === "students"} onClick={() => setTab("students")}>Students List</button>
        <button className="fee-tab" aria-selected={tab === "enrollments"} onClick={() => setTab("enrollments")}>Enrollments</button>
      </div>

      {tab === "dashboard" && (
        <div style={{display: "flex", flexDirection: "column", gap: "14px"}}>
          <div className="compact-kpi-strip" role="region" aria-label="Student KPI summary">
            <button
              className="compact-kpi-chip"
              type="button"
              onClick={() => openStudentCategory("all")}
              title="Show all students in Students List"
            >
              <div className="ck-meta">
                <div className="ck-label">Total Students</div>
                <div className="ck-val">{students.length}</div>
                <div className="ck-sub">Student records</div>
              </div>
              <span className="ck-ico"><Icon name="users" size={16} /></span>
            </button>
            <button
              className="compact-kpi-chip"
              type="button"
              onClick={() => openEnrollmentsFiltered({ status: "All", dateFilter: summaryDateRange })}
              title="Show new enrollments in this date range"
            >
              <div className="ck-meta">
                <div className="ck-label">New Enrollments</div>
                <div className="ck-val">{summaryEnrollments.length}</div>
                <div className="ck-sub">Selected period</div>
              </div>
              <span className="ck-ico" style={{ background: '#eff6ff', color: '#1d4ed8' }}><Icon name="plus" size={16} /></span>
            </button>
            <button
              className="compact-kpi-chip"
              type="button"
              onClick={() => openStudentCategory("active")}
              title="Show all active students"
            >
              <div className="ck-meta">
                <div className="ck-label">Active</div>
                <div className="ck-val" style={{ color: '#0f766e' }}>{activeStudentsCount}</div>
                <div className="ck-sub">{allStatusCounts.active} active seats</div>
              </div>
              <span className="ck-ico" style={{ background: '#f0fdfa', color: '#0f766e' }}><Icon name="userCheck" size={16} /></span>
            </button>
            <button
              className="compact-kpi-chip"
              type="button"
              onClick={() => openEnrollmentsFiltered({ status: "Dropped", dateFilter: "month" })}
              title="Show dropped enrollments for current month"
            >
              <div className="ck-meta">
                <div className="ck-label">Dropped (Mo)</div>
                <div className="ck-val" style={{ color: '#c2410c' }}>{currentMonthStatusCounts.dropped}</div>
                <div className="ck-sub">This month</div>
              </div>
              <span className="ck-ico" style={{ background: '#fff7ed', color: '#c2410c' }}><Icon name="userX" size={16} /></span>
            </button>
            <button
              className="compact-kpi-chip"
              type="button"
              onClick={() => openEnrollmentsFiltered({ status: "Completed", dateFilter: "month" })}
              title="Show completed course enrollments for current month"
            >
              <div className="ck-meta">
                <div className="ck-label">Completed (Mo)</div>
                <div className="ck-val" style={{ color: '#15803d' }}>{currentMonthStatusCounts.completed}</div>
                <div className="ck-sub">This month</div>
              </div>
              <span className="ck-ico" style={{ background: '#f0fdf4', color: '#15803d' }}><Icon name="award" size={16} /></span>
            </button>
          </div>
          
          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "20px" }}>
            <div className="card section" style={{ padding: "20px" }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: "15px" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: "16px", color: "#1e293b", fontWeight: 700 }}>Course Insights (Enrollments & Status)</h3>
                  <p style={{ margin: '2px 0 0', color: 'var(--muted)', fontSize: '0.82rem' }}>Student active, completed, and dropped status by course</p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  {(courseInsightsMode === 'columns' || (!isMobile && courseInsightsMode === 'auto')) && (
                    <span className="chart-swipe-hint">
                      <Icon name="arrowRight" size={13} /> Swipe horizontally
                    </span>
                  )}
                  <div className="chart-mode-toggle" role="group" aria-label="Course insights view mode">
                    <button
                      type="button"
                      className={`chart-mode-btn ${(courseInsightsMode === 'bars' || (courseInsightsMode === 'auto' && (isMobile || courseData.length > 7))) ? 'active' : ''}`}
                      onClick={() => setCourseInsightsMode('bars')}
                      title="Horizontal rows (recommended for mobile with long course names)"
                    >
                      Rows
                    </button>
                    <button
                      type="button"
                      className={`chart-mode-btn ${(courseInsightsMode === 'columns' || (courseInsightsMode === 'auto' && !isMobile && courseData.length <= 7)) ? 'active' : ''}`}
                      onClick={() => setCourseInsightsMode('columns')}
                      title="Vertical columns with swipe scroll"
                    >
                      Columns
                    </button>
                  </div>
                </div>
              </div>

              {(courseInsightsMode === 'bars' || (courseInsightsMode === 'auto' && (isMobile || courseData.length > 7))) ? (
                /* Horizontal Stacked Bar Chart (Rows) - Ideal for mobile so long course names are completely horizontal and clear */
                <div style={{ width: '100%', height: Math.max(360, courseData.length * (isMobile ? 36 : 42)), minHeight: 340 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={courseData}
                      margin={{ top: 15, right: isMobile ? 25 : 30, left: isMobile ? 5 : 15, bottom: 15 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: isMobile ? 11 : 12, fill: '#64748b' }} />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={isMobile ? 125 : 175}
                        interval={0}
                        tick={{ fontSize: isMobile ? 10 : 11, fill: '#334155', fontWeight: 500 }}
                        tickFormatter={(val) => val.length > (isMobile ? 18 : 26) ? `${val.substring(0, isMobile ? 16 : 24)}...` : val}
                      />
                      <RechartsTooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#334155',
                          borderRadius: '8px',
                          color: '#ffffff',
                          fontSize: '12px',
                          boxShadow: '0 8px 20px rgba(0,0,0,0.2)'
                        }}
                      />
                      <Legend verticalAlign="top" height={36} wrapperStyle={{ fontSize: isMobile ? '11px' : '12px' }} />
                      <Bar dataKey="Active" stackId="a" fill="#0088FE" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="Completed" stackId="a" fill="#00C49F" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="Dropped" stackId="a" fill="#FF8042" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                /* Vertical Stacked Bar Chart (Columns) with Generous Dynamic Spacing and Smooth Horizontal Swipe */
                <div className="chart-scroll-wrapper">
                  <div style={{ width: `${Math.max(windowWidth - (isMobile ? 40 : 120), courseData.length * (isMobile ? 85 : 95))}px`, height: isMobile ? 360 : 400, minWidth: '100%' }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={courseData}
                        margin={{ top: 20, right: 30, left: isMobile ? -10 : 0, bottom: isMobile ? 80 : 60 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis
                          dataKey="name"
                          angle={-45}
                          textAnchor="end"
                          interval={0}
                          height={isMobile ? 80 : 60}
                          tick={{ fontSize: isMobile ? 10 : 11, fill: '#64748b' }}
                          tickFormatter={(val) => val.length > (isMobile ? 16 : 20) ? `${val.substring(0, isMobile ? 14 : 18)}...` : val}
                        />
                        <YAxis tick={{ fill: '#64748b', fontSize: 11 }} />
                        <RechartsTooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            borderColor: '#334155',
                            borderRadius: '8px',
                            color: '#ffffff',
                            fontSize: '12px',
                            boxShadow: '0 8px 20px rgba(0,0,0,0.2)'
                          }}
                        />
                        <Legend verticalAlign="top" height={36} wrapperStyle={{ fontSize: isMobile ? '11px' : '12px' }} />
                        <Bar dataKey="Active" stackId="a" fill="#0088FE" />
                        <Bar dataKey="Completed" stackId="a" fill="#00C49F" />
                        <Bar dataKey="Dropped" stackId="a" fill="#FF8042" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))", gap: "20px" }}>
            <div className="card section" style={{ padding: "20px" }}>
              <h3 style={{ marginBottom: "4px", fontSize: "16px", color: "#1e293b", fontWeight: 700 }}>Teacher-wise Enrolled Students</h3>
              <p style={{ margin: "0 0 12px", color: "var(--muted)", fontSize: "0.82rem" }}>Active, completed &amp; dropped enrollments assigned per faculty</p>
              <div style={{ width: "100%", height: isMobile ? 280 : 320 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={teacherData.slice(0, 12)} layout="vertical" margin={{ top: 8, right: 20, left: 10, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={isMobile ? 105 : 135}
                      interval={0}
                      tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
                      tickFormatter={(v) => String(v).length > 18 ? `${String(v).slice(0, 16)}...` : v}
                    />
                    <RechartsTooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#ffffff',
                        fontSize: '12px'
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: isMobile ? '11px' : '12px' }} />
                    <Bar dataKey="Active" stackId="t" fill="#2563eb" />
                    <Bar dataKey="Completed" stackId="t" fill="#10b981" />
                    <Bar dataKey="Dropped" stackId="t" fill="#f97316" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card section" style={{ padding: "20px" }}>
              <h3 style={{ marginBottom: "15px", fontSize: "16px", color: "#1e293b", fontWeight: 700 }}>Enrollment Status</h3>
              <div style={{ width: "100%", height: isMobile ? 260 : 300 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={statusData} cx="50%" cy="50%" innerRadius={0} outerRadius={isMobile ? 75 : 95} dataKey="value">
                      {statusData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={STATUS_COLORS[entry.name] || COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <RechartsTooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#ffffff',
                        fontSize: '12px'
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: isMobile ? '11px' : '12px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))", gap: "20px" }}>
            <div className="card section" style={{ padding: "18px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: "15px", color: "#1e293b", fontWeight: 700 }}>Teacher-wise Breakdown</h3>
                  <p style={{ margin: "2px 0 0", fontSize: "0.78rem", color: "var(--muted)" }}>Click a teacher to view their enrollments</p>
                </div>
                <span style={{ fontSize: "0.78rem", color: "var(--muted)", fontWeight: 600 }}>{teacherData.length} total</span>
              </div>
              <div className="table-responsive tbl-scroll" style={{ maxHeight: "280px", overflowY: "auto" }}>
                <table style={{ width: "100%", fontSize: "0.84rem" }}>
                  <thead>
                    <tr>
                      <th>Faculty</th>
                      <th style={{ textAlign: "center" }}>Active</th>
                      <th style={{ textAlign: "center" }}>Completed</th>
                      <th style={{ textAlign: "center" }}>Dropped</th>
                      <th style={{ textAlign: "right" }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {teacherData.map(row => (
                      <tr
                        key={row.name}
                        onClick={() => openEnrollmentsFiltered({ faculty: row.name === 'Unassigned' ? 'Unassigned' : row.name })}
                        style={{ cursor: "pointer" }}
                        title={`View enrollments for ${row.name}`}
                      >
                        <td>
                          <b>{row.name}</b>
                          {row.facultyCode && <small style={{ display: "block", color: "var(--muted)", fontSize: "0.73rem" }}>{row.facultyCode}</small>}
                        </td>
                        <td style={{ textAlign: "center", color: "#2563eb", fontWeight: 700 }}>{row.Active}</td>
                        <td style={{ textAlign: "center", color: "#059669", fontWeight: 700 }}>{row.Completed}</td>
                        <td style={{ textAlign: "center", color: "#dc2626", fontWeight: 600 }}>{row.Dropped}</td>
                        <td style={{ textAlign: "right", fontWeight: 700 }}>{row.Total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card section" style={{ padding: "18px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: "15px", color: "#1e293b", fontWeight: 700 }}>Course-wise Breakdown</h3>
                  <p style={{ margin: "2px 0 0", fontSize: "0.78rem", color: "var(--muted)" }}>Click a course to view enrolled students</p>
                </div>
                <span style={{ fontSize: "0.78rem", color: "var(--muted)", fontWeight: 600 }}>{courseData.length} courses</span>
              </div>
              <div className="table-responsive tbl-scroll" style={{ maxHeight: "280px", overflowY: "auto" }}>
                <table style={{ width: "100%", fontSize: "0.84rem" }}>
                  <thead>
                    <tr>
                      <th>Course</th>
                      <th style={{ textAlign: "center" }}>Active</th>
                      <th style={{ textAlign: "center" }}>Completed</th>
                      <th style={{ textAlign: "center" }}>Dropped</th>
                      <th style={{ textAlign: "right" }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {courseData.map(row => (
                      <tr
                        key={row.name}
                        onClick={() => openEnrollmentsFiltered({ course: row.name })}
                        style={{ cursor: "pointer" }}
                        title={`View enrollments in ${row.name}`}
                      >
                        <td>
                          <b>{row.name}</b>
                          {row.courseCode && <small style={{ display: "block", color: "var(--muted)", fontSize: "0.73rem" }}>{row.courseCode}</small>}
                        </td>
                        <td style={{ textAlign: "center", color: "#2563eb", fontWeight: 700 }}>{row.Active}</td>
                        <td style={{ textAlign: "center", color: "#059669", fontWeight: 700 }}>{row.Completed}</td>
                        <td style={{ textAlign: "center", color: "#dc2626", fontWeight: 600 }}>{row.Dropped}</td>
                        <td style={{ textAlign: "right", fontWeight: 700 }}>{row.Total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="card section" style={{ padding: "20px" }}>
            <h3 style={{ marginBottom: "15px", fontSize: "16px", color: "#1e293b", fontWeight: 700 }}>Enrollments Over Time</h3>
            <div className="chart-scroll-wrapper">
              <div style={{ width: '100%', height: isMobile ? 280 : 350, minWidth: isMobile ? '340px' : '100%' }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={enrollmentsTrend} margin={{ top: 10, right: isMobile ? 15 : 30, left: isMobile ? -15 : 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fill: '#64748b', fontSize: isMobile ? 10 : 11 }} tickLine={false} />
                    <YAxis tick={{ fill: '#64748b', fontSize: isMobile ? 10 : 11 }} tickLine={false} axisLine={false} />
                    <RechartsTooltip
                      cursor={{ fill: '#f1f5f9' }}
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#ffffff',
                        fontSize: '12px'
                      }}
                    />
                    <Bar dataKey="Enrollments" fill="#4f46e5" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {(tab === "new_student" || tab === "new_enrollment") && (
        <form className="card form-card" onSubmit={handleCreateStudent}>
          <div className="form-body">
            <h3>New Enrollment</h3>
            <div style={{
              marginBottom: "14px",
              padding: "12px 14px",
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              borderRadius: "10px",
              display: "grid",
              gap: "10px"
            }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                <label htmlFor="st-existing-picker" style={{ fontWeight: 700, fontSize: "0.84rem", color: "#1e293b", margin: 0 }}>
                  Enrolling an Existing Student? (Optional — loads active courses &amp; guards duplicates)
                </label>
                <select
                  id="st-existing-picker"
                  className="select"
                  style={{ maxWidth: "340px", fontSize: "0.84rem" }}
                  value={matchedExistingStudent?.studentId || ""}
                  onChange={e => {
                    const pickedSid = e.target.value;
                    if (!pickedSid) {
                      setNewStudent(prev => ({
                        ...prev,
                        studentId: "",
                        name: "",
                        guardianName: "",
                        phone: "",
                        altPhone: "",
                        email: "",
                        dob: "",
                        gender: "",
                        qualification: "",
                        address: ""
                      }));
                      setDuplicateError("");
                      return;
                    }
                    const stu = students.find(s => String(s.studentId) === String(pickedSid));
                    if (stu) {
                      setNewStudent(prev => ({
                        ...prev,
                        studentId: stu.studentId || "",
                        name: stu.name || "",
                        guardianName: stu.guardianName || "",
                        phone: stu.phone || "",
                        altPhone: stu.altPhone || "",
                        email: stu.email || "",
                        dob: stu.dob || "",
                        gender: stu.gender || "",
                        qualification: stu.qualification || "",
                        address: stu.address || ""
                      }));
                      setDuplicateError("");
                    }
                  }}
                >
                  <option value="">-- Register as Brand New Student --</option>
                  {students.filter(s => String(s.status || "Active").toLowerCase() === "active").map(s => (
                    <option key={s.studentId || s.id} value={s.studentId}>
                      {s.studentId} — {s.name}{s.phone ? ` (${s.phone})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              {matchedExistingStudent && (
                <div style={{
                  background: "#eff6ff",
                  border: "1px solid #bfdbfe",
                  borderRadius: "8px",
                  padding: "9px 12px",
                  fontSize: "0.82rem",
                  color: "#1e3a8a"
                }}>
                  <div style={{ fontWeight: 700, marginBottom: "5px" }}>
                    Matched Existing Student: {matchedExistingStudent.name} ({matchedExistingStudent.studentId}) — Active Enrolled Courses ({matchedExistingActiveEnrollments.length}):
                  </div>
                  {matchedExistingActiveEnrollments.length === 0 ? (
                    <span style={{ color: "#475569" }}>No active enrollments yet. Safe to enroll in any course.</span>
                  ) : (
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {matchedExistingActiveEnrollments.map(en => (
                        <span
                          key={en.id || en.enrollmentId}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            background: "#ffffff",
                            border: "1px solid #93c5fd",
                            color: "#1d4ed8",
                            borderRadius: "999px",
                            padding: "2px 10px",
                            fontWeight: 700,
                            fontSize: "0.76rem"
                          }}
                        >
                          {en.course}{en.batchCode ? ` · ${en.batchCode}` : ""}{en.assignedBatchTime ? ` (${en.assignedBatchTime})` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            {duplicateError && (
              <div style={{
                marginBottom: "16px",
                padding: "10px 14px",
                background: "#fef2f2",
                border: "1px solid #fecaca",
                borderRadius: "8px",
                color: "#b91c1c",
                fontWeight: 600,
                fontSize: "0.88rem",
                display: "flex",
                alignItems: "center",
                gap: "8px"
              }}>
                <Icon name="alert" size={16} />
                <span>{duplicateError}</span>
              </div>
            )}
            <div className="fgrid">
              <div className="fld">
                <label htmlFor="st-student-id">
                  Student ID <span style={{ fontSize: "0.8rem", color: "var(--muted)", fontWeight: "normal" }}>(Autofilled)</span>
                </label>
                <input
                  id="st-student-id"
                  className="input"
                  value="Autofilled"
                  readOnly
                  disabled
                  placeholder="Autofilled"
                  style={{
                    background: "#f1f5f9",
                    color: "#64748b",
                    cursor: "not-allowed",
                    border: "1px solid #cbd5e1",
                    fontWeight: 600
                  }}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-name">Name <em>*</em></label>
                <input
                  id="st-name"
                  className="input"
                  placeholder="Student Full Name"
                  value={newStudent.name}
                  onChange={e => {
                    setNewStudent({...newStudent, name: e.target.value});
                    if (duplicateError) setDuplicateError("");
                  }}
                  required
                />
              </div>
              <div className="fld">
                <label htmlFor="st-guardian">Guardian Name</label>
                <input
                  id="st-guardian"
                  className="input"
                  placeholder="Parent / Guardian Name"
                  value={newStudent.guardianName}
                  onChange={e => setNewStudent({...newStudent, guardianName: e.target.value})}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-phone">Phone <em>*</em></label>
                <input
                  id="st-phone"
                  className="input"
                  required
                  placeholder="10-digit mobile number"
                  value={newStudent.phone}
                  onChange={e => {
                    setNewStudent({...newStudent, phone: e.target.value});
                    if (duplicateError) setDuplicateError("");
                  }}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-email">Email <span style={{ fontSize: "0.78rem", color: "var(--muted)", fontWeight: "normal" }}>(Optional)</span></label>
                <input
                  id="st-email"
                  className="input"
                  type="email"
                  placeholder="student@example.com"
                  value={newStudent.email}
                  onChange={e => {
                    setNewStudent({...newStudent, email: e.target.value});
                    if (duplicateError) setDuplicateError("");
                  }}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-alt-phone">Alt Phone</label>
                <input
                  id="st-alt-phone"
                  className="input"
                  placeholder="Alternate mobile number"
                  value={newStudent.altPhone}
                  onChange={e => setNewStudent({...newStudent, altPhone: e.target.value})}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-dob">Date of Birth</label>
                <input
                  id="st-dob"
                  type="date"
                  className="input"
                  value={newStudent.dob}
                  onChange={e => setNewStudent({...newStudent, dob: e.target.value})}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-gender">Gender</label>
                <select
                  id="st-gender"
                  className="select"
                  value={newStudent.gender}
                  onChange={e => setNewStudent({...newStudent, gender: e.target.value})}
                >
                  <option value="">Select Gender</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className="fld">
                <label htmlFor="st-qualification">Qualification</label>
                <input
                  id="st-qualification"
                  className="input"
                  placeholder="e.g. 12th Pass, B.Com"
                  value={newStudent.qualification}
                  onChange={e => setNewStudent({...newStudent, qualification: e.target.value})}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-address">Address</label>
                <input
                  id="st-address"
                  className="input"
                  placeholder="Residential address"
                  value={newStudent.address}
                  onChange={e => setNewStudent({...newStudent, address: e.target.value})}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-course">Course Selection <em>*</em></label>
                <select
                  id="st-course"
                  className="select"
                  value={newStudent.course}
                  onChange={e => {
                    setNewStudent({...newStudent, course: e.target.value});
                    if (duplicateError) setDuplicateError("");
                  }}
                  required
                >
                  <option value="">Select a Course...</option>
                  {(courseCatalog.length > 0
                    ? Array.from(new Set(courseCatalog.filter(c => c && (c.is_active === undefined || Number(c.is_active) === 1)).map(c => c.name).filter(Boolean))).sort()
                    : COURSES
                  ).map(c => {
                    const alreadyActive = matchedExistingActiveEnrollments.some(
                      en => String(en.course || "").trim().toLowerCase() === String(c).trim().toLowerCase()
                    );
                    return (
                      <option key={c} value={c} disabled={alreadyActive}>
                        {c}{alreadyActive ? " (Already Enrolled — Blocked)" : ""}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="fld">
                <label htmlFor="st-remarks">Remarks</label>
                <input
                  id="st-remarks"
                  className="input"
                  placeholder="Any additional remarks..."
                  value={newStudent.remarks}
                  onChange={e => setNewStudent({...newStudent, remarks: e.target.value})}
                />
              </div>
              <div className="fld">
                <label htmlFor="st-enrollment-date">Enrollment Date <em>*</em></label>
                <input
                  id="st-enrollment-date"
                  type="date"
                  className="input"
                  value={newStudent.enrollmentDate || ""}
                  onChange={e => setNewStudent({...newStudent, enrollmentDate: e.target.value})}
                  required
                />
              </div>
              <div className="fld">
                <label htmlFor="st-existing-batch">Assign Batch (Optional)</label>
                <select
                  id="st-existing-batch"
                  className="select"
                  value={newStudent.batchId || ""}
                  onChange={e => {
                    const selectedId = e.target.value;
                    const chosen = batchOptions.find(b => String(b.id) === String(selectedId));
                    setNewStudent({
                      ...newStudent,
                      batchId: selectedId,
                      facultyId: chosen?.instructor_id ? String(chosen.instructor_id) : newStudent.facultyId,
                      batchTime: chosen?.batch_time || newStudent.batchTime,
                      batchStatus: chosen?.status || newStudent.batchStatus,
                      batchStartDate: chosen?.date || newStudent.batchStartDate
                    });
                  }}
                >
                  <option value="">Auto-match / create from Faculty &amp; Timing below</option>
                  {batchOptions.filter(b => String(b.status || '').toLowerCase() !== 'completed').map(batch => (
                    <option key={batch.id} value={String(batch.id)}>
                      {[batch.batch_code, batch.course_name || batch.batch_name, batch.batch_time, batch.instructor_name || 'Unassigned', batch.status].filter(Boolean).join(" · ")}
                    </option>
                  ))}
                </select>
              </div>
              <div className="fld">
                <label htmlFor="st-faculty">Faculty / Teacher <em>*</em></label>
                <select
                  id="st-faculty"
                  className="select"
                  value={newStudent.facultyId || ""}
                  onChange={e => setNewStudent({ ...newStudent, facultyId: e.target.value })}
                >
                  <option value="">Select Faculty...</option>
                  {facultyOptions.map(account => (
                    <option key={account.id} value={String(account.id)}>
                      {account.fullName || account.username}
                    </option>
                  ))}
                </select>
              </div>
              <div className="fld">
                <label htmlFor="st-batch-time">Batch Timing</label>
                <input
                  id="st-batch-time"
                  list="enrollment-batch-times"
                  className="input"
                  placeholder="e.g. 12:00 PM - 01:00 PM"
                  value={newStudent.batchTime || ""}
                  onChange={e => setNewStudent({ ...newStudent, batchTime: e.target.value })}
                />
              </div>
              {!newStudent.batchId && (newStudent.facultyId || newStudent.batchTime) && (
                <>
                  <div className="fld">
                    <label htmlFor="st-batch-status">Batch Status (If New Batch)</label>
                    <select
                      id="st-batch-status"
                      className="select"
                      value={newStudent.batchStatus || "Upcoming"}
                      onChange={e => setNewStudent({ ...newStudent, batchStatus: e.target.value })}
                    >
                      <option value="Upcoming">Upcoming (Before Start Date)</option>
                      <option value="Ongoing">Ongoing</option>
                    </select>
                  </div>
                  <div className="fld">
                    <label htmlFor="st-batch-start">Batch Start Date</label>
                    <input
                      id="st-batch-start"
                      type="date"
                      className="input"
                      value={newStudent.batchStartDate || ""}
                      onChange={e => setNewStudent({ ...newStudent, batchStartDate: e.target.value })}
                    />
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn primary">Save Enrollment</button>
          </div>
        </form>
      )}

      {tab === "students" && (
        <div className="card section">
          {/* Card head with comprehensive search bar positioned to the left of the Import CSV button */}
          <div className="card-head" style={{ flexWrap: "wrap", gap: "12px" }}>
            <div>
              <h3>Students Database</h3>
              <p style={{ margin: "2px 0 0", fontSize: "0.84rem", color: "var(--muted)" }}>
                {filteredStudents.length} {filteredStudents.length === 1 ? "student" : "students"} {studentCategoryFilter === "all" ? "in all students" : `matching ${studentFilterLabels[studentCategoryFilter]}`}
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              {studentCategoryFilter !== "all" && (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => setStudentCategoryFilter("all")}
                  title="Clear dashboard card filter"
                >
                  Clear {studentFilterLabels[studentCategoryFilter]} filter
                </button>
              )}
              {/* Comprehensive search bar */}
              <div className="search" style={{ minWidth: "240px", maxWidth: "380px" }}>
                <span className="si"><Icon name="search" size={18} /></span>
                <input
                  className="input"
                  type="search"
                  placeholder="Search name, phone, ID, etc."
                  value={studentSearchQuery}
                  onChange={(e) => setStudentSearchQuery(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <select
                className="select"
                value={studentFeeStatusFilter}
                onChange={(e) => setStudentFeeStatusFilter(e.target.value)}
                aria-label="Filter students by fee status"
                style={{ minWidth: "155px" }}
              >
                <option value="All">All Fee Status</option>
                <option value="Completed">Fee Completed</option>
                <option value="Pending">Fee Pending</option>
              </select>
              <button
                type="button"
                className={`btn sm ${studentCategoryFilter === "unassigned_faculty" ? "primary" : ""}`}
                onClick={() => {
                  setStudentCategoryFilter(prev => prev === "unassigned_faculty" ? "all" : "unassigned_faculty");
                  setStudentPage(1);
                }}
                title="Show active students with no faculty assigned (historical audit)"
              >
                Unassigned Faculty ({categoryStudentIds.unassigned_faculty.size})
              </button>
              {canManageStudents && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (!sortedStudents.length) {
                      addToast("No filtered students to export.", true);
                      return;
                    }
                    const headers = ["Student ID", "Name", "Guardian Name", "Phone", "Alt Phone", "Email", "Status", "Fee Status", "Balance"];
                    const esc = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
                    const csv = [
                      headers.map(esc).join(","),
                      ...sortedStudents.map(st => {
                        const eff = resolveStudentEffectiveStatus(st, enrollmentsByStudentMap);
                        const bal = getStudentOutstandingBalance(st, enrollmentsByStudentMap, feeStatusOverrides);
                        const done = !!getEffectiveStudentFeeState(st).feeCompleted;
                        const feeLbl = done ? "Fee Completed" : (eff === "Active" && bal > 0 ? "Fee Pending" : "No Balance Due");
                        return [st.studentId || "", st.name || "", st.guardianName || "", st.phone || "", st.altPhone || "", st.email || "", eff, feeLbl, bal].map(esc).join(",");
                      })
                    ].join("\r\n");
                    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `students-${new Date().toISOString().slice(0, 10)}.csv`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    URL.revokeObjectURL(url);
                    addToast(`Exported ${sortedStudents.length} filtered student records.`);
                  }}
                  title="Export filtered students to CSV/Excel"
                >
                  <span className="ic"><Icon name="download" size={15} /></span> Export CSV
                </button>
              )}
              {canManageStudents && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setMergeModalState({ open: true, initialStudent: null })}
                  title="Scan for duplicate student profiles (e.g. Father vs Husband guardian or secondary phone) and merge safely"
                >
                  <span className="ic"><Icon name="users" size={15} /></span> Scan Duplicates
                </button>
              )}
              {(canManageStudents || isAdmin) && (
                <div className="import-dropdown-wrap" ref={importMenuRef} style={{ position: "relative" }}>
                  <input type="file" id="import-students" style={{ display: "none" }} accept=".csv" onChange={e => handleImportCSV(e, "students")} />
                  {isAdmin && (
                    <input type="file" id="import-enrollment-schedules" style={{ display: "none" }} accept=".csv" onChange={handleImportScheduleCSV} />
                  )}
                  <button
                    type="button"
                    className="btn primary"
                    disabled={importing}
                    aria-expanded={importMenuOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      setImportMenuOpen(v => !v);
                    }}
                  >
                    <span className="ic"><Icon name="upload" size={15} /></span>
                    <span>Import ▾</span>
                  </button>
                  {importMenuOpen && (
                    <div
                      className="dropdown-menu"
                      style={{
                        position: "absolute",
                        top: "calc(100% + 6px)",
                        right: 0,
                        minWidth: "230px",
                        background: "#fff",
                        border: "1px solid #cbd5e1",
                        borderRadius: "10px",
                        boxShadow: "0 12px 28px rgba(15, 23, 42, 0.14)",
                        padding: "6px",
                        zIndex: 40,
                        display: "grid",
                        gap: "4px"
                      }}
                    >
                      {canManageStudents && (
                        <button
                          type="button"
                          className="btn sm"
                          style={{ justifyContent: "flex-start", border: "none", background: "transparent" }}
                          onClick={() => {
                            setImportMenuOpen(false);
                            document.getElementById("import-students").click();
                          }}
                        >
                          <span className="ic"><Icon name="upload" size={14} /></span>
                          <span>Import Students CSV</span>
                        </button>
                      )}
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            className="btn sm"
                            style={{ justifyContent: "flex-start", border: "none", background: "transparent" }}
                            onClick={() => {
                              setImportMenuOpen(false);
                              document.getElementById("import-enrollment-schedules").click();
                            }}
                          >
                            <span className="ic"><Icon name="clock" size={14} /></span>
                            <span>Import Batch Timings</span>
                          </button>
                          <button
                            type="button"
                            className="btn sm"
                            style={{ justifyContent: "flex-start", border: "none", background: "transparent", color: "#1d4ed8", fontWeight: 700 }}
                            onClick={() => {
                              setImportMenuOpen(false);
                              setCsvImportModal({ open: true, loading: false, committing: false, fileName: "", rawRows: [], preview: null, error: "" });
                            }}
                          >
                            <span className="ic"><Icon name="users" size={14} /></span>
                            <span>Batch &amp; Student CSV Import</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {batchOptionsError && (
            <div className="banner" role="alert" style={{ margin: "12px 0" }}>
              <div>
                <b>Batch assignments unavailable</b>
                <span>{batchOptionsError}</span>
              </div>
            </div>
          )}
          {facultyOptionsError && (
            <div className="banner" role="alert" style={{ margin: "12px 0" }}>
              <div>
                <b>Faculty assignments unavailable</b>
                <span>{facultyOptionsError}</span>
              </div>
            </div>
          )}

          <div className="table-responsive tbl-scroll">
            <table className="mobile-card-stack">
              <thead>
                <tr>
                  <SortableTh colKey="studentId" label="Student ID" sortKey={studentSortKey} sortDirection={studentSortDir} onSort={handleStudentSort} />
                  <SortableTh colKey="name" label="Student Name" sortKey={studentSortKey} sortDirection={studentSortDir} onSort={handleStudentSort} />
                  <SortableTh colKey="guardianName" label="Guardian Name" sortKey={studentSortKey} sortDirection={studentSortDir} onSort={handleStudentSort} />
                  <SortableTh colKey="phone" label="Phone Number" sortKey={studentSortKey} sortDirection={studentSortDir} onSort={handleStudentSort} />
                  <SortableTh colKey="email" label="Email" sortKey={studentSortKey} sortDirection={studentSortDir} onSort={handleStudentSort} />
                  <th scope="col">Remarks</th>
                  <SortableTh colKey="status" label="Status" sortKey={studentSortKey} sortDirection={studentSortDir} onSort={handleStudentSort} />
                  <th scope="col">Fee Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedStudents.length === 0 ? (
                  <tr className="empty-row">
                    <td colSpan="9" style={{ textAlign: "center", padding: "2.5rem 1rem", color: "var(--muted)" }}>
                      {studentSearchQuery || studentFeeStatusFilter !== "All" ? (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px" }}>
                          <span>No students found matching current filters.</span>
                          <button className="btn sm" type="button" onClick={() => { setStudentSearchQuery(""); setStudentFeeStatusFilter("All"); }}>
                            Clear filters
                          </button>
                        </div>
                      ) : (
                        "No students recorded."
                      )}
                    </td>
                  </tr>
                ) : (
                  sortedStudents
                    .slice((studentPage - 1) * studentPageSize, studentPage * studentPageSize)
                    .map(st => {
                      const stFeeState = getEffectiveStudentFeeState(st);
                      const effStudentStatus = resolveStudentEffectiveStatus(st, enrollmentsByStudentMap);
                      const isStudentActive = effStudentStatus === "Active";
                      const stBalance = getStudentOutstandingBalance(st, enrollmentsByStudentMap, feeStatusOverrides);
                      const isStudentFeePending = isStudentActive && stBalance > 0 && !stFeeState.feeCompleted;
                      const statusChipStyle = effStudentStatus === "Active"
                        ? { color: "#15803d", background: "#dcfce7" }
                        : effStudentStatus === "Completed"
                          ? { color: "#1d4ed8", background: "#dbeafe" }
                          : effStudentStatus === "Dropped"
                            ? { color: "#c2410c", background: "#ffedd5" }
                            : { color: "#b91c1c", background: "#fee2e2" };
                      const feeTooltip = stFeeState.feeCompleted
                        ? `Completed${stFeeState.feeCompletedAt ? ` on ${stFeeState.feeCompletedAt}` : ""}${stFeeState.feeCompletedBy ? ` by ${stFeeState.feeCompletedBy}` : ""}${stFeeState.feeCompletedNote ? ` (${stFeeState.feeCompletedNote})` : ""}`
                        : isStudentFeePending
                          ? `Active student with ₹${Math.round(stBalance).toLocaleString("en-IN")} outstanding balance`
                          : effStudentStatus !== "Active"
                            ? `${effStudentStatus} student (excluded from active Fee Pending)`
                            : "No active outstanding balance";
                      return (
                      <tr key={st.id}>
                        {editingStudent?.id === st.id ? (
                          <td colSpan="9" className="mobile-edit-row student-edit-cell">
                            <form className="student-edit-form" onSubmit={handleUpdateStudent}>
                              <div className="student-edit-header">
                                <div style={{ minWidth: 0 }}>
                                  <strong>Edit Student Profile</strong>
                                  <small style={{ display: "block", color: "#64748b", overflowWrap: "anywhere" }}>
                                    {editingStudent.studentId || ""} {editingStudent.name ? `· ${editingStudent.name}` : ""}
                                  </small>
                                </div>
                                <button type="button" className="btn sm icon" aria-label="Close edit form" onClick={() => setEditingStudent(null)}>
                                  <Icon name="x" size={16} />
                                </button>
                              </div>
                              <div className="student-edit-grid">
                                <label className="student-edit-field">
                                  <span>Student ID</span>
                                  <input className="input" value={editingStudent.studentId || ""} disabled title="Student IDs are permanent because attendance and enrollment history reference them." placeholder="Student ID" />
                                </label>
                                <label className="student-edit-field">
                                  <span>Name</span>
                                  <input className="input" value={editingStudent.name || ""} onChange={e => setEditingStudent({ ...editingStudent, name: e.target.value })} placeholder="Name" required />
                                </label>
                                <label className="student-edit-field">
                                  <span>Guardian Name</span>
                                  <input className="input" value={editingStudent.guardianName || ""} onChange={e => setEditingStudent({ ...editingStudent, guardianName: e.target.value })} placeholder="Guardian Name" />
                                </label>
                                <label className="student-edit-field">
                                  <span>Phone</span>
                                  <input className="input" value={editingStudent.phone || ""} onChange={e => setEditingStudent({ ...editingStudent, phone: e.target.value })} placeholder="Phone" />
                                </label>
                                <label className="student-edit-field">
                                  <span>Alt Phone</span>
                                  <input className="input" value={editingStudent.altPhone || ""} onChange={e => setEditingStudent({ ...editingStudent, altPhone: e.target.value })} placeholder="Alt Phone" />
                                </label>
                                <label className="student-edit-field">
                                  <span>Email</span>
                                  <input className="input" value={editingStudent.email || ""} onChange={e => setEditingStudent({ ...editingStudent, email: e.target.value })} placeholder="Email" />
                                </label>
                                <label className="student-edit-field">
                                  <span>DOB</span>
                                  <input className="input" type="date" value={editingStudent.dob || ""} onChange={e => setEditingStudent({ ...editingStudent, dob: e.target.value })} />
                                </label>
                                <label className="student-edit-field">
                                  <span>Gender</span>
                                  <select className="select" value={editingStudent.gender || ""} onChange={e => setEditingStudent({ ...editingStudent, gender: e.target.value })}>
                                    <option value="">Select</option>
                                    <option value="Male">Male</option>
                                    <option value="Female">Female</option>
                                    <option value="Other">Other</option>
                                  </select>
                                </label>
                                <label className="student-edit-field">
                                  <span>Qualification</span>
                                  <input className="input" value={editingStudent.qualification || ""} onChange={e => setEditingStudent({ ...editingStudent, qualification: e.target.value })} placeholder="Qualification" />
                                </label>
                                <label className="student-edit-field">
                                  <span>Admission Ref</span>
                                  <input className="input" value={editingStudent.admissionRef || ""} onChange={e => setEditingStudent({ ...editingStudent, admissionRef: e.target.value })} placeholder="LBSTI-ADM-..." />
                                </label>
                                <label className="student-edit-field student-edit-full">
                                  <span>Address</span>
                                  <textarea className="input" rows={2} style={{ resize: "vertical", minHeight: "58px" }} value={editingStudent.address || ""} onChange={e => setEditingStudent({ ...editingStudent, address: e.target.value })} placeholder="Address" />
                                </label>
                                <label className="student-edit-field student-edit-full">
                                  <span>Remarks</span>
                                  <textarea className="input" rows={2} style={{ resize: "vertical", minHeight: "54px" }} value={editingStudent.remarks || ""} onChange={e => setEditingStudent({ ...editingStudent, remarks: e.target.value })} placeholder="Staff remarks" />
                                </label>
                              </div>
                              <div className="student-edit-actions">
                                <button type="button" className="btn sm" onClick={() => setEditingStudent(null)}>Cancel</button>
                                <button type="submit" className="btn primary sm">Save Student Profile</button>
                              </div>
                            </form>
                          </td>
                        ) : (
                          <>
                            <td data-label="Student ID" style={{ fontWeight: "600", color: "#1e293b" }}>
                              <div>{st.studentId}</div>
                              {st.admissionRef && (
                                <small style={{ display: "block", color: "#475569", fontSize: "0.72rem" }}>{st.admissionRef}</small>
                              )}
                            </td>
                            <td data-label="Student Name" data-card-primary>
                              <button
                                type="button"
                                className="student-ledger-link"
                                onClick={() => setLedgerTarget({ studentId: st.studentId || st.id, initialStudent: st })}
                                style={{
                                  background: "none",
                                  border: "none",
                                  padding: 0,
                                  textAlign: "left",
                                  cursor: "pointer",
                                  fontWeight: 700,
                                  color: "#1d4ed8",
                                  fontSize: "inherit",
                                  fontFamily: "inherit"
                                }}
                                title="View Student Fee Ledger & Profile"
                              >
                                {st.name}
                              </button>
                              {(st.qualification || st.gender || st.dob) && (
                                <small style={{ display: "block", color: "var(--muted)", marginTop: "2px", fontSize: "0.74rem" }}>
                                  {[st.qualification, st.gender, st.dob].filter(Boolean).join(" · ")}
                                </small>
                              )}
                              {st.identityReview && (
                                <small
                                  title={st.identityReviewReason}
                                  style={{ display: "block", color: "#a16207", marginTop: "3px" }}
                                >
                                  Identity review required
                                </small>
                              )}
                            </td>
                            <td data-label="Guardian Name">{st.guardianName || "–"}</td>
                            <td data-label="Phone Number">
                              <div>{st.phone || "–"}</div>
                              {st.altPhone && (
                                <small style={{ display: "block", color: "var(--muted)", fontSize: "0.74rem" }}>
                                  Alt: {st.altPhone}
                                </small>
                              )}
                            </td>
                            <td data-label="Email">
                              <div>{st.email || "–"}</div>
                              {st.address && (
                                <small style={{ display: "block", color: "var(--muted)", fontSize: "0.74rem", maxWidth: "220px", overflowWrap: "anywhere" }}>
                                  {st.address}
                                </small>
                              )}
                            </td>
                            <td data-label="Remarks">{st.remarks || "–"}</td>
                            <td data-label="Status">
                              <span className="pill" style={statusChipStyle}>
                                {effStudentStatus}
                              </span>
                            </td>
                            <td data-label="Fee Status">
                              {stFeeState.feeCompleted ? (
                                <span
                                  className="pill"
                                  title={feeTooltip}
                                  style={{
                                    background: "#dcfce7",
                                    color: "#15803d",
                                    border: "1px solid #86efac",
                                    fontWeight: 700,
                                    whiteSpace: "nowrap"
                                  }}
                                >
                                  ✓ Fee Completed
                                </span>
                              ) : isStudentFeePending ? (
                                <span
                                  className="pill"
                                  title={feeTooltip}
                                  style={{
                                    background: "#fef3c7",
                                    color: "#92400e",
                                    border: "1px solid #fde68a",
                                    fontWeight: 600,
                                    whiteSpace: "nowrap"
                                  }}
                                >
                                  Fee Pending (₹{Math.round(stBalance).toLocaleString("en-IN")})
                                </span>
                              ) : (
                                <span
                                  className="pill"
                                  title={feeTooltip}
                                  style={{
                                    background: "#f1f5f9",
                                    color: "#475569",
                                    border: "1px solid #cbd5e1",
                                    fontWeight: 600,
                                    whiteSpace: "nowrap"
                                  }}
                                >
                                  {isStudentActive ? "No Balance Due" : effStudentStatus}
                                </span>
                              )}
                            </td>
                            <td data-label="Actions" data-card-actions>
                              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                                {canManageStudents && (
                                  <>
                                    <button className="btn sm" onClick={() => setEditingStudent(st)}>Edit</button>
                                    <button
                                      type="button"
                                      className="btn sm"
                                      onClick={() => setMergeModalState({ open: true, initialStudent: st })}
                                      title={`Merge another duplicate student record with ${st.name}`}
                                    >
                                      Merge
                                    </button>
                                  </>
                                )}
                                {canMarkFeeComplete && (isStudentActive || stFeeState.feeCompleted) && (
                                  stFeeState.feeCompleted ? (
                                    <button
                                      type="button"
                                      className="btn sm"
                                      style={{ background: "#fef3c7", color: "#92400e", borderColor: "#f59e0b" }}
                                      onClick={() => setFeeConfirmTarget({ open: true, type: "student", record: st, isReopen: true })}
                                      title="Reopen fee completion status"
                                    >
                                      Reopen Fee
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="btn sm"
                                      style={{ background: "#dcfce7", color: "#15803d", borderColor: "#86efac", fontWeight: 700 }}
                                      onClick={() => setFeeConfirmTarget({ open: true, type: "student", record: st, isReopen: false })}
                                      title="Mark all active course fees completed"
                                    >
                                      ✓ Mark Fee Complete
                                    </button>
                                  )
                                )}
                                {canManageStudents && (
                                  <button
                                    className={`btn sm ${!isStudentActive ? "primary" : ""}`}
                                    type="button"
                                    onClick={() => handleToggleStudentStatus(st)}
                                    aria-label={`${!isStudentActive ? "Activate" : "Deactivate"} ${st.name}`}
                                  >
                                    {!isStudentActive ? "Activate" : "Deactivate"}
                                  </button>
                                )}
                              </div>
                            </td>
                          </>
                        )}
                      </tr>
                      );
                    })
                )}
              </tbody>
            </table>
          </div>
          {sortedStudents.length > 0 && (() => {
            const totalPages = Math.max(1, Math.ceil(sortedStudents.length / studentPageSize));
            const curPage = Math.min(studentPage, totalPages);
            const startIdx = (curPage - 1) * studentPageSize;
            return (
              <div className="pager" style={{ flexWrap: "wrap", gap: "10px", marginTop: "14px" }}>
                <span>
                  Showing {startIdx + 1}–{Math.min(startIdx + studentPageSize, sortedStudents.length)} of {sortedStudents.length} students
                </span>
                <div className="btns">
                  <span className="rows">
                    Rows per page
                    <select
                      className="select"
                      value={studentPageSize}
                      onChange={(e) => { setStudentPageSize(Number(e.target.value)); setStudentPage(1); }}
                      aria-label="Students rows per page"
                    >
                      <option value={20}>20</option>
                      <option value={30}>30</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </span>
                  <button className="btn sm" type="button" disabled={curPage <= 1} onClick={() => setStudentPage(p => Math.max(1, p - 1))}>
                    Previous
                  </button>
                  <span>Page {curPage} of {totalPages}</span>
                  <button className="btn sm" type="button" disabled={curPage >= totalPages} onClick={() => setStudentPage(p => Math.min(totalPages, p + 1))}>
                    Next
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {tab === "enrollments" && (
        <div className="card section">
          <div className="card-head">
            <div>
              <h3>Enrollments</h3>
              <p style={{ margin: "2px 0 0", fontSize: "0.84rem", color: "var(--muted)" }}>
                {filteredEnrollments.length} {filteredEnrollments.length === 1 ? "enrollment" : "enrollments"} found
              </p>
            </div>
            <div>
              <input type="file" id="import-enrollments" style={{display: "none"}} accept=".csv" onChange={e => handleImportCSV(e, "enrollments")} />
              <button className="btn primary" onClick={() => document.getElementById("import-enrollments").click()} disabled={importing}>
                <span className="ic"><Icon name="upload" size={16} /></span> Import CSV
              </button>
            </div>
          </div>

          {/* Part B: Active Enrollments Not Assigned visibility strip */}
          {(() => {
            const activeEnrs = enrollments.filter(e => normalizeEnrollmentStatus(e.status) === "Active");
            const noFacCount = activeEnrs.filter(e => !e.assignedFacultyId && !String(e.assignedFacultyName || "").trim()).length;
            const noBatchCount = activeEnrs.filter(e => !e.batchRecordId && !e.batchCode).length;
            if (noFacCount === 0 && noBatchCount === 0) return null;
            return (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", padding: "10px 16px", background: "#fffbeb", borderBottom: "1px solid #fde68a", fontSize: "0.82rem" }}>
                <b style={{ color: "#92400e" }}>Needs Assignment (Active):</b>
                <button
                  type="button"
                  className={`btn sm ${enrollmentFacultyFilter === "Unassigned" && enrollmentStatusFilter === "Active" ? "primary" : ""}`}
                  style={enrollmentFacultyFilter === "Unassigned" && enrollmentStatusFilter === "Active" ? undefined : { background: "#fff", borderColor: "#f59e0b", color: "#92400e" }}
                  onClick={() => {
                    if (enrollmentFacultyFilter === "Unassigned" && enrollmentStatusFilter === "Active") {
                      setEnrollmentFacultyFilter("All");
                      setEnrollmentStatusFilter("All");
                    } else {
                      setEnrollmentFacultyFilter("Unassigned");
                      setEnrollmentStatusFilter("Active");
                    }
                    setEnrollmentPage(1);
                  }}
                >
                  Faculty Not Assigned: {noFacCount}
                </button>
                <button
                  type="button"
                  className={`btn sm ${enrollmentBatchFilter === "Unassigned" && enrollmentStatusFilter === "Active" ? "primary" : ""}`}
                  style={enrollmentBatchFilter === "Unassigned" && enrollmentStatusFilter === "Active" ? undefined : { background: "#fff", borderColor: "#f59e0b", color: "#92400e" }}
                  onClick={() => {
                    if (enrollmentBatchFilter === "Unassigned" && enrollmentStatusFilter === "Active") {
                      setEnrollmentBatchFilter("All");
                      setEnrollmentStatusFilter("All");
                    } else {
                      setEnrollmentBatchFilter("Unassigned");
                      setEnrollmentStatusFilter("Active");
                    }
                    setEnrollmentPage(1);
                  }}
                >
                  Batch Not Assigned: {noBatchCount}
                </button>
              </div>
            );
          })()}

          {/* Horizontal filtering system matching reference design */}
          <div className="toolbar" style={{ flexWrap: "wrap", gap: "10px", alignItems: "center" }}>
            {/* Search bar ("Search name, phone...") */}
            <div className="search" style={{ minWidth: "220px", flex: "1 1 220px" }}>
              <span className="si"><Icon name="search" size={18} /></span>
              <input
                className="input"
                type="search"
                placeholder="Search name, phone..."
                value={enrollmentSearchQuery}
                onChange={(e) => setEnrollmentSearchQuery(e.target.value)}
                autoComplete="off"
              />
            </div>

            {/* Filter Dropdowns and Actions */}
            <div className="filters-inline" style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
              {/* All courses dropdown */}
              <div className="fl">
                <select
                  className="select"
                  value={enrollmentCourseFilter}
                  onChange={(e) => setEnrollmentCourseFilter(e.target.value)}
                  aria-label="Filter by course"
                >
                  <option value="All">All courses</option>
                  {enrollmentCourseOptions.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>

              {/* All faculty dropdown */}
              <div className="fl">
                <select
                  className="select"
                  value={enrollmentFacultyFilter}
                  onChange={(e) => setEnrollmentFacultyFilter(e.target.value)}
                  aria-label="Filter by faculty"
                >
                  <option value="All">All faculty</option>
                  {enrollmentFacultyFilterOptions.map(f => <option key={f} value={f}>{f}</option>)}
                  <option value="Unassigned">Unassigned</option>
                </select>
              </div>

              {/* All sources dropdown */}
              <div className="fl">
                <select
                  className="select"
                  value={enrollmentSourceFilter}
                  onChange={(e) => setEnrollmentSourceFilter(e.target.value)}
                  aria-label="Filter by source"
                >
                  <option value="All">All sources</option>
                  {SOURCES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>

              {/* All statuses dropdown */}
              <div className="fl">
                <select
                  className="select"
                  value={enrollmentStatusFilter}
                  onChange={(e) => setEnrollmentStatusFilter(e.target.value)}
                  aria-label="Filter by status"
                >
                  <option value="All">All statuses</option>
                  <option value="Active">Active</option>
                  <option value="Completed">Completed</option>
                  <option value="Dropped">Dropped</option>
                  <option value="Archived">Archived</option>
                </select>
              </div>

              {/* Fee status dropdown */}
              <div className="fl">
                <select
                  className="select"
                  value={enrollmentFeeStatusFilter}
                  onChange={(e) => setEnrollmentFeeStatusFilter(e.target.value)}
                  aria-label="Filter enrollments by fee status"
                >
                  <option value="All">All Fee Status</option>
                  <option value="Completed">Fee Completed</option>
                  <option value="Pending">Fee Pending</option>
                </select>
              </div>

              {/* Any date dropdown */}
              <div className="fl">
                <DateRangeFilter
                  id="enrollments-date-range"
                  value={enrollmentDateFilter}
                  onChange={setEnrollmentDateFilter}
                  from={enrollmentCustomFrom}
                  to={enrollmentCustomTo}
                  onFromChange={setEnrollmentCustomFrom}
                  onToChange={setEnrollmentCustomTo}
                />
              </div>

              {/* Clear filters button */}
              <button
                className="btn"
                type="button"
                onClick={clearEnrollmentFilters}
                title="Clear all filters"
              >
                <span className="ic"><Icon name="x" size={15} /></span>
                Clear filters
              </button>
            </div>
          </div>

          <form className="form-card" onSubmit={handleCreateEnrollment} style={{padding: "16px", background: "#f8f9fa", borderBottom: "1px solid #e2e8f0"}}>
            <h4 style={{ margin: "0 0 10px", fontSize: "0.95rem" }}>New Enrollment</h4>
            <div style={{display: "flex", gap: "10px", flexWrap: "wrap"}}>
              <input className="input" style={{flex: "1 1 120px"}} placeholder="Enrollment ID" value={newEnrollment.enrollmentId} onChange={e => setNewEnrollment({...newEnrollment, enrollmentId: e.target.value})} required/>
              <select className="select" style={{flex: "1 1 120px"}} value={newEnrollment.studentId} onChange={e => setNewEnrollment({...newEnrollment, studentId: e.target.value})} required>
                <option value="">Select active student</option>
                {students.filter(student => String(student.status || "Active").toLowerCase() === "active").map(student => (
                  <option key={student.studentId} value={student.studentId}>{student.studentId} — {student.name}</option>
                ))}
              </select>
              <input className="input" style={{flex: "1 1 120px"}} type="date" placeholder="DOA" value={newEnrollment.doa} onChange={e => setNewEnrollment({...newEnrollment, doa: e.target.value})} />
              <input className="input" style={{flex: "1 1 160px"}} placeholder="Course" value={newEnrollment.course} onChange={e => setNewEnrollment({...newEnrollment, course: e.target.value})} />
              <select
                className="select"
                style={{flex: "1 1 160px"}}
                value={newEnrollment.batchId || ""}
                onChange={e => {
                  const sid = e.target.value;
                  const chosen = batchOptions.find(b => String(b.id) === String(sid));
                  setNewEnrollment({
                    ...newEnrollment,
                    batchId: sid,
                    facultyId: chosen?.instructor_id ? String(chosen.instructor_id) : newEnrollment.facultyId,
                    batchTime: chosen?.batch_time || newEnrollment.batchTime,
                    batchStatus: chosen?.status || newEnrollment.batchStatus
                  });
                }}
              >
                <option value="">Existing Batch (Recommended)</option>
                {batchOptions.filter(b => String(b.status || '').toLowerCase() !== 'completed').map(batch => (
                  <option key={batch.id} value={String(batch.id)}>
                    {[batch.batch_code, batch.course_name || batch.batch_name, batch.batch_time, batch.instructor_name].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
              <select className="select" style={{flex: "1 1 140px"}} value={newEnrollment.facultyId || ""} onChange={e => setNewEnrollment({...newEnrollment, facultyId: e.target.value})}>
                <option value="">Faculty (Recommended)</option>
                {facultyOptions.map(account => (
                  <option key={account.id} value={String(account.id)}>{account.fullName || account.username}</option>
                ))}
              </select>
              <input className="input" list="enrollment-batch-times" style={{flex: "1 1 150px"}} placeholder="Batch Timing (e.g. 12:00 PM - 01:00 PM)" value={newEnrollment.batchTime || ""} onChange={e => setNewEnrollment({...newEnrollment, batchTime: e.target.value})} />
              <select className="select" style={{flex: "1 1 120px"}} value={newEnrollment.batchStatus || "Upcoming"} onChange={e => setNewEnrollment({...newEnrollment, batchStatus: e.target.value})}>
                <option value="Upcoming">Batch: Upcoming</option>
                <option value="Ongoing">Batch: Ongoing</option>
              </select>
              <select className="select" style={{flex: "1 1 110px"}} value={newEnrollment.status} onChange={e => setNewEnrollment({...newEnrollment, status: e.target.value})}>
                <option value="Active">Active</option>
                <option value="Completed">Completed</option>
                <option value="Dropped">Dropped</option>
              </select>
              <button type="submit" className="btn primary">Add</button>
            </div>
            {newEnrollment.studentId && quickEnrollActiveCourses.length > 0 && (
              <div style={{ marginTop: "10px", padding: "8px 10px", borderRadius: "8px", background: "#eff6ff", border: "1px solid #bfdbfe", fontSize: "0.8rem", color: "#1e3a8a", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" }}>
                <strong>Active Courses for {newEnrollment.studentId}:</strong>
                {quickEnrollActiveCourses.map(en => (
                  <span key={en.id || en.enrollmentId} style={{ background: "#fff", border: "1px solid #93c5fd", borderRadius: "999px", padding: "1px 8px", fontWeight: 700 }}>
                    {en.course}{en.batchCode ? ` (${en.batchCode})` : ""}
                  </span>
                ))}
              </div>
            )}
          </form>

          <div className="table-responsive tbl-scroll">
            <table className="mobile-card-stack">
              <thead>
                <tr>
                  <SortableTh colKey="enrollmentId" label="Enrollment ID" sortKey={enrSortKey} sortDirection={enrSortDir} onSort={handleEnrSort} />
                  <SortableTh colKey="studentId" label="Student ID & Name" sortKey={enrSortKey} sortDirection={enrSortDir} onSort={handleEnrSort} />
                  <SortableTh colKey="doa" label="DOA" sortKey={enrSortKey} sortDirection={enrSortDir} onSort={handleEnrSort} />
                  <SortableTh colKey="course" label="Course ID & Name" sortKey={enrSortKey} sortDirection={enrSortDir} onSort={handleEnrSort} />
                  <th scope="col">Faculty ID &amp; Name</th>
                  <th scope="col">Batch ID &amp; Timing</th>
                  <SortableTh colKey="status" label="Status" sortKey={enrSortKey} sortDirection={enrSortDir} onSort={handleEnrSort} />
                  <th scope="col">Fee Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedEnrollments.length === 0 ? (
                  <tr className="empty-row">
                    <td colSpan="9" style={{ textAlign: "center", padding: "2.5rem 1rem", color: "var(--muted)" }}>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px" }}>
                        <b>No enrollments found matching criteria</b>
                        <span>Try adjusting your search terms or clearing active filters.</span>
                        <button className="btn sm" type="button" onClick={clearEnrollmentFilters} style={{ marginTop: "6px" }}>
                          Clear filters
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  sortedEnrollments
                    .slice((enrollmentPage - 1) * enrollmentPageSize, enrollmentPage * enrollmentPageSize)
                    .map(en => {
                      const st = studentMap.get(String(en.studentId || "").toLowerCase());
                      const displayName = en.studentName || st?.name || "–";
                      const batchLabel = en.batchCode || (en.batchRecordId ? `#${en.batchRecordId}` : null);
                      const isEditingEnBatch = editingEnrollmentBatch?.enrollmentRecordId === en.id;
                      const isEditingSchedule = editingEnrollmentAssignment?.enrollmentRecordId === en.id;
                      const enFeeState = getEffectiveEnrollmentFeeState(en);
                      const isEnrActive = normalizeEnrollmentStatus(en.status) === "Active";
                      const enFeeTooltip = enFeeState.feeCompleted
                        ? `Completed${enFeeState.feeCompletedAt ? ` on ${enFeeState.feeCompletedAt}` : ""}${enFeeState.feeCompletedBy ? ` by ${enFeeState.feeCompletedBy}` : ""}${enFeeState.feeCompletedNote ? ` (${enFeeState.feeCompletedNote})` : ""}`
                        : "Fee pending / active cycle";
                      return (
                        <tr key={en.id}>
                          {editingEnrollment?.id === en.id ? (
                            <td colSpan="9" className="mobile-edit-row">
                              <form onSubmit={handleUpdateEnrollment} style={{display:"flex", gap: "10px", flexWrap: "wrap"}}>
                                <input className="input" value={editingEnrollment.enrollmentId} disabled title="Enrollment IDs are permanent because payment history may reference them." placeholder="Enrollment ID" />
                                <input className="input" value={editingEnrollment.studentId} disabled title="Student links are permanent to preserve payment and attendance history." placeholder="Student ID" />
                                <input className="input" type="date" value={editingEnrollment.doa || ""} onChange={e=>setEditingEnrollment({...editingEnrollment, doa: e.target.value})} />
                                <input
                                  className="input"
                                  value={editingEnrollment.course || ""}
                                  onChange={e => {
                                    const val = e.target.value;
                                    const matchedCourse = courseCatalog.find(c => String(c.name || '').toLowerCase() === val.trim().toLowerCase());
                                    setEditingEnrollment({ ...editingEnrollment, course: val, courseId: matchedCourse ? matchedCourse.id : editingEnrollment.courseId });
                                  }}
                                  placeholder="Course"
                                />
                                <select
                                  className="select"
                                  value={editingEnrollment.facultyId ?? editingEnrollment.assignedFacultyId ?? ""}
                                  onChange={e => setEditingEnrollment({
                                    ...editingEnrollment,
                                    facultyId: e.target.value,
                                    assignedFacultyId: e.target.value
                                  })}
                                >
                                  <option value="">Select Faculty</option>
                                  {facultyOptions.map(account => (
                                    <option key={account.id} value={String(account.id)}>{account.fullName || account.username}</option>
                                  ))}
                                </select>
                                <select
                                  className="select"
                                  value={editingEnrollment.batchId ?? editingEnrollment.batchRecordId ?? ""}
                                  onChange={e => setEditingEnrollment({
                                    ...editingEnrollment,
                                    batchId: e.target.value,
                                    batchRecordId: e.target.value
                                  })}
                                >
                                  <option value="">No Batch Assigned</option>
                                  {batchOptions.map(batch => (
                                    <option key={batch.id} value={String(batch.id)}>
                                      {[batch.batch_code, batch.topic || batch.batch_name || batch.course_name, batch.batch_time, batch.instructor_name || 'Unassigned', batch.status].filter(Boolean).join(" · ")}
                                    </option>
                                  ))}
                                </select>
                                <select className="select" value={editingEnrollment.status} onChange={e=>setEditingEnrollment({...editingEnrollment, status: e.target.value})}>
                                  <option value="Active">Active</option>
                                  <option value="Completed">Completed</option>
                                  <option value="Dropped">Dropped</option>
                                  <option value="Archived">Archived</option>
                                </select>
                                <button type="submit" className="btn primary sm">Save</button>
                                <button type="button" className="btn sm" onClick={()=>setEditingEnrollment(null)}>Cancel</button>
                              </form>
                            </td>
                          ) : (
                            <>
                              <td data-label="Enrollment ID" style={{ fontWeight: "600", color: "#1e293b" }}>{en.enrollmentId}</td>
                              <td data-label="Student" data-card-primary>
                                <button
                                  type="button"
                                  className="student-ledger-link"
                                  onClick={() => setLedgerTarget({ studentId: en.studentId, initialStudent: st || { studentId: en.studentId, name: displayName } })}
                                  style={{
                                    background: "none",
                                    border: "none",
                                    padding: 0,
                                    textAlign: "left",
                                    cursor: "pointer",
                                    fontWeight: 700,
                                    color: "#1d4ed8",
                                    fontSize: "inherit",
                                    fontFamily: "inherit"
                                  }}
                                  title="View Student Fee Ledger & Profile"
                                >
                                  {displayName}
                                </button>
                                <small style={{ display: "block", color: "var(--muted)", marginTop: "2px" }}>{en.studentId}</small>
                              </td>
                              <td data-label="DOA">{en.doa || "–"}</td>
                              <td data-label="Course">
                                <div>{en.course || "–"}</div>
                                {en.courseCode && (
                                  <span style={{ display: "inline-block", marginTop: "3px", fontSize: "0.73rem", fontWeight: 700, padding: "1px 6px", borderRadius: "4px", background: "#f1f5f9", color: "#334155" }}>
                                    {en.courseCode}
                                  </span>
                                )}
                              </td>
                              <td data-label="Faculty">
                                <div>{en.assignedFacultyName || "Not Assigned"}</div>
                                <small style={{ display: "block", color: "var(--muted)", marginTop: "2px" }}>
                                  {en.assignedFacultyCode || "No Faculty ID"}
                                </small>
                                {isAdmin && !isEditingSchedule && (
                                  <button
                                    type="button"
                                    className="btn sm"
                                    style={{ marginTop: "4px", padding: "2px 7px", fontSize: "0.73rem", minHeight: "24px" }}
                                    onClick={() => setEditingEnrollmentAssignment({
                                      enrollmentRecordId: en.id,
                                      facultyId: String(en.assignedFacultyId || ""),
                                      batchTime: en.assignedBatchTime || "",
                                      batchStatus: "Upcoming",
                                      batchStartDate: ""
                                    })}
                                  >
                                    {en.assignedFacultyId ? "Edit" : "Assign"}
                                  </button>
                                )}
                                {isEditingSchedule && (
                                  <div style={{ display: "grid", gap: "5px", marginTop: "6px", minWidth: "175px" }}>
                                    <select
                                      className="select"
                                      value={editingEnrollmentAssignment.facultyId}
                                      onChange={event => setEditingEnrollmentAssignment({ ...editingEnrollmentAssignment, facultyId: event.target.value })}
                                      disabled={savingEnrollmentAssignment}
                                    >
                                      <option value="">Select faculty</option>
                                      {facultyOptions.map(account => (
                                        <option key={account.id} value={String(account.id)}>{account.fullName || account.username}</option>
                                      ))}
                                    </select>
                                    <input
                                      className="input"
                                      list="enrollment-batch-times"
                                      value={editingEnrollmentAssignment.batchTime}
                                      onChange={event => setEditingEnrollmentAssignment({ ...editingEnrollmentAssignment, batchTime: event.target.value })}
                                      placeholder="e.g. 12:00 PM - 01:00 PM"
                                      disabled={savingEnrollmentAssignment}
                                    />
                                    <select
                                      className="select"
                                      value={editingEnrollmentAssignment.batchStatus || "Upcoming"}
                                      onChange={event => setEditingEnrollmentAssignment({ ...editingEnrollmentAssignment, batchStatus: event.target.value })}
                                      disabled={savingEnrollmentAssignment}
                                    >
                                      <option value="Upcoming">Batch: Upcoming</option>
                                      <option value="Ongoing">Batch: Ongoing</option>
                                    </select>
                                    <div style={{ display: "flex", gap: "5px" }}>
                                      <button type="button" className="btn primary sm" disabled={savingEnrollmentAssignment || !editingEnrollmentAssignment.facultyId || !editingEnrollmentAssignment.batchTime.trim()} onClick={() => handleUpdateEnrollmentScheduleAssignment(en.id)}>
                                        {savingEnrollmentAssignment ? "Saving..." : "Save"}
                                      </button>
                                      <button type="button" className="btn sm" disabled={savingEnrollmentAssignment} onClick={() => setEditingEnrollmentAssignment(null)}>
                                        Cancel
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </td>
                              <td data-label="Batch">
                                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                  <span style={{
                                    display: "inline-block",
                                    fontSize: "0.75rem",
                                    fontWeight: 700,
                                    padding: "2px 7px",
                                    borderRadius: "5px",
                                    background: batchLabel ? "#e0e7ff" : "#f1f5f9",
                                    color: batchLabel ? "#3730a3" : "#64748b"
                                  }}>
                                    {batchLabel || "Not Assigned"}
                                  </span>
                                  {isAdmin && !isEditingEnBatch && (
                                    <button
                                      type="button"
                                      className="btn sm"
                                      style={{ padding: "2px 7px", fontSize: "0.73rem", minHeight: "24px" }}
                                      onClick={() => setEditingEnrollmentBatch({
                                        enrollmentRecordId: en.id,
                                        batchId: en.batchRecordId ? String(en.batchRecordId) : ""
                                      })}
                                    >
                                      {batchLabel ? "Edit" : "Assign"}
                                    </button>
                                  )}
                                </div>
                                <small style={{ display: "block", color: "var(--muted)", marginTop: "3px" }}>
                                  {en.assignedBatchTime || "No timing"}
                                </small>
                                {isEditingEnBatch && (
                                  <div style={{ display: "grid", gap: "5px", marginTop: "6px", minWidth: "180px" }}>
                                    <select
                                      className="select"
                                      value={editingEnrollmentBatch.batchId}
                                      onChange={event => setEditingEnrollmentBatch({ ...editingEnrollmentBatch, batchId: event.target.value })}
                                      disabled={savingEnrollmentBatch}
                                    >
                                      <option value="">No batch assigned</option>
                                      {batchOptions.map(batch => (
                                        <option key={batch.id} value={String(batch.id)}>
                                          {[batch.batch_code, batch.topic || batch.batch_name || batch.course_name, batch.batch_time, batch.instructor_name || 'Unassigned', batch.status].filter(Boolean).join(" · ")}
                                        </option>
                                      ))}
                                    </select>
                                    <div style={{ display: "flex", gap: "5px" }}>
                                      <button type="button" className="btn primary sm" disabled={savingEnrollmentBatch} onClick={() => handleUpdateEnrollmentBatch(en.id)}>
                                        {savingEnrollmentBatch ? "Saving..." : "Save"}
                                      </button>
                                      <button type="button" className="btn sm" disabled={savingEnrollmentBatch} onClick={() => setEditingEnrollmentBatch(null)}>
                                        Cancel
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </td>
                              <td data-label="Status">
                                <span style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  padding: '2px 10px',
                                  borderRadius: '12px',
                                  fontSize: '0.78rem',
                                  fontWeight: '700',
                                  background: en.status === 'Completed' ? '#dcfce7' : en.status === 'Dropped' ? '#fee2e2' : '#dbeafe',
                                  color: en.status === 'Completed' ? '#15803d' : en.status === 'Dropped' ? '#b91c1c' : '#1d4ed8',
                                  border: `1px solid ${en.status === 'Completed' ? '#bbf7d0' : en.status === 'Dropped' ? '#fecaca' : '#bfdbfe'}`
                                }}>
                                  <span style={{
                                    width: '6px',
                                    height: '6px',
                                    borderRadius: '50%',
                                    background: en.status === 'Completed' ? '#16a34a' : en.status === 'Dropped' ? '#dc2626' : '#2563eb'
                                  }} />
                                  {en.status || 'Active'}
                                </span>
                              </td>
                              <td data-label="Fee Status">
                                {enFeeState.feeCompleted ? (
                                  <span
                                    className="pill"
                                    title={enFeeTooltip}
                                    style={{
                                      background: "#dcfce7",
                                      color: "#15803d",
                                      border: "1px solid #86efac",
                                      fontWeight: 700,
                                      whiteSpace: "nowrap"
                                    }}
                                  >
                                    ✓ Fee Completed
                                  </span>
                                ) : (
                                  <span
                                    className="pill"
                                    title={enFeeTooltip}
                                    style={{
                                      background: isEnrActive ? "#fef3c7" : "#f1f5f9",
                                      color: isEnrActive ? "#92400e" : "#475569",
                                      border: `1px solid ${isEnrActive ? "#fde68a" : "#cbd5e1"}`,
                                      fontWeight: 600,
                                      whiteSpace: "nowrap"
                                    }}
                                  >
                                    {isEnrActive ? "Active / Fee Due" : (en.status || "–")}
                                  </span>
                                )}
                              </td>
                              <td data-label="Actions" data-card-actions>
                                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                                  {canManageStudents && (
                                    <button className="btn sm" onClick={() => setEditingEnrollment(en)}>Edit</button>
                                  )}
                                  {canMarkFeeComplete && (isEnrActive || enFeeState.feeCompleted) && (
                                    enFeeState.feeCompleted ? (
                                      <button
                                        type="button"
                                        className="btn sm"
                                        style={{ background: "#fef3c7", color: "#92400e", borderColor: "#f59e0b" }}
                                        onClick={() => setFeeConfirmTarget({ open: true, type: "enrollment", record: { ...en, studentName: displayName }, isReopen: true })}
                                        title="Reopen fee status for this course"
                                      >
                                        Reopen Fee
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="btn sm"
                                        style={{ background: "#dcfce7", color: "#15803d", borderColor: "#86efac", fontWeight: 700 }}
                                        onClick={() => setFeeConfirmTarget({ open: true, type: "enrollment", record: { ...en, studentName: displayName }, isReopen: false })}
                                        title="Mark this course fee as completed"
                                      >
                                        ✓ Mark Fee Complete
                                      </button>
                                    )
                                  )}
                                  {canManageStudents && (
                                    <button className="btn sm" onClick={() => handleArchiveEnrollment(en.id)} disabled={String(en.status).toLowerCase() === "archived"}>Archive</button>
                                  )}
                                </div>
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })
                )}
              </tbody>
            </table>
          </div>
          {sortedEnrollments.length > 0 && (() => {
            const totalPages = Math.max(1, Math.ceil(sortedEnrollments.length / enrollmentPageSize));
            const curPage = Math.min(enrollmentPage, totalPages);
            const startIdx = (curPage - 1) * enrollmentPageSize;
            return (
              <div className="pager" style={{ flexWrap: "wrap", gap: "10px", marginTop: "14px" }}>
                <span>
                  Showing {startIdx + 1}–{Math.min(startIdx + enrollmentPageSize, sortedEnrollments.length)} of {sortedEnrollments.length} enrollments
                </span>
                <div className="btns">
                  <span className="rows">
                    Rows per page
                    <select
                      className="select"
                      value={enrollmentPageSize}
                      onChange={(e) => { setEnrollmentPageSize(Number(e.target.value)); setEnrollmentPage(1); }}
                      aria-label="Enrollments rows per page"
                    >
                      <option value={20}>20</option>
                      <option value={30}>30</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </span>
                  <button className="btn sm" type="button" disabled={curPage <= 1} onClick={() => setEnrollmentPage(p => Math.max(1, p - 1))}>
                    Previous
                  </button>
                  <span>Page {curPage} of {totalPages}</span>
                  <button className="btn sm" type="button" disabled={curPage >= totalPages} onClick={() => setEnrollmentPage(p => Math.min(totalPages, p + 1))}>
                    Next
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Smart CSV & Batch Import Validation Modal */}
      <Modal
        isOpen={csvImportModal.open}
        onClose={() => { if (!csvImportModal.committing) setCsvImportModal(prev => ({ ...prev, open: false })); }}
        disableClose={csvImportModal.committing}
        maxWidth="820px"
        zIndex={10000}
      >
        <div className="modal-head" style={{ padding: "16px 20px", borderBottom: "1px solid var(--line)" }}>
          <div>
            <h3 style={{ margin: 0 }}>Batch &amp; Student CSV Import (Zero Duplication)</h3>
            <p style={{ margin: "4px 0 0", fontSize: "0.82rem", color: "var(--muted)" }}>
              Matches existing students by REG (primary) &amp; Phone+Name (secondary), assigns permanent BATCH-XXX IDs, and validates before saving.
            </p>
          </div>
          <button className="btn close-btn" type="button" disabled={csvImportModal.committing} onClick={() => setCsvImportModal(prev => ({ ...prev, open: false }))}>×</button>
        </div>

        <div className="modal-body" style={{ padding: "16px 20px", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "14px" }}>
              <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
                <input
                  type="file"
                  id="smart-csv-file-input"
                  accept=".csv"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const reader = new FileReader();
                    reader.onload = ev => parseSmartCsvAndPreview(ev.target.result, f.name);
                    reader.readAsText(f);
                    e.target.value = "";
                  }}
                />
                <button type="button" className="btn" onClick={() => document.getElementById("smart-csv-file-input").click()} disabled={csvImportModal.loading || csvImportModal.committing}>
                  <span className="ic"><Icon name="upload" size={15} /></span> Upload CSV File
                </button>
                {csvImportModal.fileName && (
                  <span style={{ fontSize: "0.84rem", color: "var(--muted)" }}>File: <b>{csvImportModal.fileName}</b></span>
                )}
              </div>

              {csvImportModal.loading && (
                <div style={{ padding: "2rem", textAlign: "center", color: "var(--muted)" }}>Analyzing CSV against existing database records...</div>
              )}

              {csvImportModal.error && (
                <div className="banner" role="alert">{csvImportModal.error}</div>
              )}

              {csvImportModal.preview && (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }}>
                    {[
                      { label: "Total CSV Rows", value: csvImportModal.preview.summary.totalRows, bg: "#f8fafc", color: "#0f172a" },
                      { label: "Existing Students Matched", value: csvImportModal.preview.summary.existingStudentsMatched, bg: "#eff6ff", color: "#1d4ed8" },
                      { label: "New Students to Create", value: csvImportModal.preview.summary.newStudentsToCreate, bg: "#f0fdf4", color: "#15803d" },
                      { label: "Duplicates Skipped", value: csvImportModal.preview.summary.duplicateRowsInCsv, bg: "#fffbeb", color: "#b45309" },
                      { label: "Conflicts / Uncertain", value: csvImportModal.preview.summary.conflictingRows, bg: "#fef2f2", color: "#b91c1c" },
                      { label: "Existing Batches Reused", value: csvImportModal.preview.summary.existingBatchesReused, bg: "#f5f3ff", color: "#6d28d9" },
                      { label: "New Batches (BATCH-XXX)", value: csvImportModal.preview.summary.newBatchesToCreate, bg: "#ecfeff", color: "#0e7490" }
                    ].map(stat => (
                      <div key={stat.label} style={{ padding: "10px 12px", borderRadius: "8px", background: stat.bg, border: "1px solid #e2e8f0" }}>
                        <div style={{ fontSize: "0.75rem", color: "#64748b" }}>{stat.label}</div>
                        <div style={{ fontSize: "1.3rem", fontWeight: 700, color: stat.color }}>{stat.value}</div>
                      </div>
                    ))}
                  </div>

                  <div>
                    <h4 style={{ margin: "0 0 8px", fontSize: "0.92rem" }}>
                      Student Match Preview ({csvImportModal.preview.rows?.length || 0} rows)
                    </h4>
                    <div style={{ maxHeight: "320px", overflow: "auto", border: "1px solid var(--line)", borderRadius: "8px" }}>
                      <table className="table" style={{ width: "100%", minWidth: "720px", fontSize: "0.8rem" }}>
                        <thead>
                          <tr>
                            <th>REG</th>
                            <th>Student</th>
                            <th>Course</th>
                            <th>Timing</th>
                            <th>Faculty</th>
                            <th>Match / Result</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(csvImportModal.preview.rows || []).map((row, index) => {
                            const isConflict = row.action === "conflict";
                            const isDuplicate = row.action === "duplicate_csv";
                            const isNewStudent = row.action === "new_student";
                            const result = isConflict
                              ? "Conflict — skipped"
                              : isDuplicate
                                ? "Duplicate CSV row — skipped"
                                : isNewStudent
                                  ? "New student + enrollment"
                                  : row.action === "existing_student_new_enrollment"
                                    ? row.matchMethod === "CSV+NAME+PHONE"
                                      ? "Same CSV identity + new enrollment"
                                      : "Matched student + new enrollment"
                                    : "Matched existing enrollment";
                            const match = row.matchMethod || (isNewStudent ? "No existing student" : "No match data");
                            return (
                              <tr key={`${row.rowNumber || index}-${row.reg || ""}`}>
                                <td>{row.reg || "Not provided"}</td>
                                <td>{row.name || "Not provided"}</td>
                                <td>{row.course || "Not provided"}</td>
                                <td>{row.time || "Not provided"}</td>
                                <td>{row.faculty || "Not assigned"}</td>
                                <td style={{ color: isConflict ? "#b91c1c" : isDuplicate ? "#92400e" : "#334155" }}>
                                  <b>{result}</b>
                                  <small style={{ display: "block", marginTop: "3px", color: "var(--muted)" }}>
                                    {row.reason || match}
                                  </small>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {csvImportModal.preview.conflicts?.length > 0 && (
                    <div style={{ background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", padding: "12px" }}>
                      <b style={{ color: "#b91c1c", fontSize: "0.86rem" }}>Conflicting / Uncertain Rows (Will Be Skipped Safely):</b>
                      <ul style={{ margin: "6px 0 0", paddingLeft: "18px", fontSize: "0.82rem", color: "#7f1d1d" }}>
                        {csvImportModal.preview.conflicts.slice(0, 15).map((c, idx) => (
                          <li key={idx}>Row {c.rowNumber} ({c.reg || "No REG"} · {c.name}): {c.reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {csvImportModal.preview.batchesPreview?.length > 0 && (
                    <div>
                      <h4 style={{ margin: "0 0 8px", fontSize: "0.92rem" }}>Batches Summary ({csvImportModal.preview.batchesPreview.length} Distinct Batches)</h4>
                      <div style={{ maxHeight: "240px", overflowY: "auto", border: "1px solid var(--line)", borderRadius: "8px" }}>
                        <table className="table" style={{ width: "100%", fontSize: "0.82rem" }}>
                          <thead>
                            <tr>
                              <th>Batch ID</th>
                              <th>Course</th>
                              <th>Timing</th>
                              <th>Faculty</th>
                              <th>Students</th>
                              <th>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {csvImportModal.preview.batchesPreview.map((b, i) => (
                              <tr key={i}>
                                <td><b>{b.batchCode}</b></td>
                                <td>{b.courseName}</td>
                                <td>{b.batchTime}</td>
                                <td>{b.facultyName}</td>
                                <td>{b.studentCount}</td>
                                <td>
                                  <span className="pill" style={{ background: b.isNew ? "#dcfce7" : "#eff6ff", color: b.isNew ? "#15803d" : "#1d4ed8" }}>
                                    {b.isNew ? "New Batch" : "Reuse Existing"}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="modal-footer" style={{ padding: "12px 20px", borderTop: "1px solid var(--line)", display: "flex", justifyContent: "flex-end", gap: "10px" }}>
              <button type="button" className="btn" disabled={csvImportModal.committing} onClick={() => setCsvImportModal(prev => ({ ...prev, open: false }))}>Cancel</button>
              <button
                type="button"
                className="btn primary"
                disabled={!csvImportModal.preview || csvImportModal.loading || csvImportModal.committing}
                onClick={handleCommitCsvImport}
              >
                {csvImportModal.committing ? "Importing Safely..." : "Confirm & Save Import"}
              </button>
            </div>
      </Modal>

      <FeeCompleteConfirmDialog
        isOpen={feeConfirmTarget.open}
        isReopen={feeConfirmTarget.isReopen}
        studentName={feeConfirmTarget.record?.studentName || feeConfirmTarget.record?.name || ""}
        studentId={feeConfirmTarget.record?.studentId || ""}
        courseName={feeConfirmTarget.type === "enrollment" ? (feeConfirmTarget.record?.course || "") : ""}
        enrollmentId={feeConfirmTarget.type === "enrollment" ? (feeConfirmTarget.record?.enrollmentId || "") : ""}
        busy={savingFeeComplete}
        onConfirm={handleConfirmFeeComplete}
        onCancel={() => !savingFeeComplete && setFeeConfirmTarget({ open: false, type: null, record: null, isReopen: false })}
      />

      <StudentFeeLedgerModal
        studentId={ledgerTarget?.studentId}
        initialStudent={ledgerTarget?.initialStudent}
        canMarkFeeComplete={canMarkFeeComplete}
        canVoidReceipt={isAdmin}
        onClose={() => setLedgerTarget(null)}
        onRecordPayment={onRecordPayment ? (payload) => {
          setLedgerTarget(null);
          onRecordPayment(payload);
        } : undefined}
        onFeeStatusChanged={() => {
          if (onRefresh) return onRefresh();
        }}
        onToast={addToast}
      />

      <StudentMergeModal
        isOpen={mergeModalState.open}
        initialStudent={mergeModalState.initialStudent}
        students={students}
        enrollments={enrollments}
        onClose={() => setMergeModalState({ open: false, initialStudent: null })}
        onMerged={() => {
          if (onRefresh) return onRefresh();
        }}
        onToast={addToast}
      />
    </section>
  );
}
