import React, { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../services/api';
import Icon from '../components/Icons';
import { BATCHES, fmtDay, initials, parseDate, getTelUrl, getWhatsAppUrl } from '../utils/helpers';
import { computeAttendanceKpis } from '../utils/kpis';
import { formatMarkedTimestamp } from '../utils/batchNaming';
import AbsentAlertsPanel from '../components/AbsentAlertsPanel';

// Helper to get today's date in IST (YYYY-MM-DD)
const getTodayIST = () => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch (e) {
    return new Date().toISOString().split('T')[0];
  }
};

const normalizeAttendanceValue = (value) => String(value || '').trim().toLowerCase();
const getAttendanceRowKey = (studentId, batchId, batchTime) => batchId
  ? `${studentId}::batch:${batchId}`
  : `${studentId}::time:${normalizeAttendanceValue(batchTime)}`;

export default function StudentAttendancePage({ user, onToast, onAttendanceSaved = null }) {
  const [activeTab, setActiveTab] = useState('record'); // 'record' | 'history' | 'summary'

  // Global student data
  const [students, setStudents] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [batches, setBatches] = useState([]);
  const [facultyList, setFacultyList] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters for recording
  const roleStr = String(user?.role || '').toLowerCase();
  const isAdminRole = roleStr === 'admin';
  const isTeacherRole = ['teacher', 'faculty'].includes(roleStr);
  const currentUserId = user?.id != null ? String(user.id) : '';
  const defaultFaculty = isTeacherRole ? String(user?.name || user?.fullName || user?.username || 'All').trim() : 'All';
  const [facultyFilter, setFacultyFilter] = useState(defaultFaculty || 'All');
  const [attendanceDate, setAttendanceDate] = useState(getTodayIST);
  const [selectedBatchId, setSelectedBatchId] = useState('All');
  const [batchFilter, setBatchFilter] = useState('All');
  const [courseFilter, setCourseFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [unmarkedData, setUnmarkedData] = useState(null);
  const [unmarkedOpen, setUnmarkedOpen] = useState(true);
  const [absentTodayOpen, setAbsentTodayOpen] = useState(true);
  const [lastSavedMeta, setLastSavedMeta] = useState(null);

  // Daily attendance state: map studentId -> { status: 'Present'|'Absent'|'Leave', remarks: '' }
  const [attendanceMap, setAttendanceMap] = useState({});
  const [savingAttendance, setSavingAttendance] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [loadingDayRecords, setLoadingDayRecords] = useState(false);

  // History tab state
  const [selectedStudentForHistory, setSelectedStudentForHistory] = useState(null);
  const [studentHistory, setStudentHistory] = useState([]);
  const [studentHistoryStats, setStudentHistoryStats] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Summary tab state
  const [summaryMonth, setSummaryMonth] = useState(() => getTodayIST().slice(0, 7)); // YYYY-MM
  const [summaryCourse, setSummaryCourse] = useState('All');
  const [summaryBatchTime, setSummaryBatchTime] = useState('All');
  const [summaryFaculty, setSummaryFaculty] = useState(defaultFaculty || 'All');
  const [summaryStats, setSummaryStats] = useState(null);
  const [summaryData, setSummaryData] = useState([]);
  const [summaryLoading, setSummaryLoading] = useState(false);

  // Fetch initial student & enrollment data
  const loadInitialData = useCallback(async () => {
    setLoading(true);
    try {
      try {
        const roster = await api.getStudentAttendanceRoster();
        setStudents(Array.isArray(roster?.students) ? roster.students : []);
        setEnrollments(Array.isArray(roster?.enrollments) ? roster.enrollments : []);
        setBatches(Array.isArray(roster?.batches) ? roster.batches : []);
        setFacultyList(Array.isArray(roster?.faculty) ? roster.faculty : []);
      } catch (rosterError) {
        console.error('Unable to load attendance roster:', rosterError);
        const [stuRes, enrRes] = await Promise.all([api.getStudents(), api.getEnrollments()]);
        setStudents(Array.isArray(stuRes) ? stuRes : (stuRes?.data || []));
        setEnrollments(Array.isArray(enrRes) ? enrRes : (enrRes?.data || []));
        setBatches([]);
        if (onToast) onToast('Batch roster unavailable; showing the original student and course list.', true);
      }
    } catch (err) {
      console.error(err);
      if (onToast) onToast(err.message || 'Failed to load students data.', true);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // Load existing attendance for selected date
  const loadDateAttendance = useCallback(async (date) => {
    if (!date) return;
    setLoadingDayRecords(true);
    try {
      const records = await api.getStudentAttendance({ date });
      const list = Array.isArray(records) ? records : (records?.data || []);
      const newMap = {};
      list.forEach(r => {
        const storedStudentId = String(r.student_id || '');
        const student = students.find(item =>
          String(item.student_id || item.studentId || '') === storedStudentId ||
          String(item.id) === storedStudentId
        );
        const studentId = String(student?.student_id || student?.studentId || storedStudentId);
        const key = getAttendanceRowKey(studentId, r.batch_id, r.batch_time);
        newMap[key] = {
          status: r.status,
          remarks: r.remarks || '',
          id: r.id,
          studentId,
          batchId: r.batch_id,
          batchTime: r.batch_time || '',
          course: r.course || r.course_name || '',
          batchName: r.batch_name || '',
          markedBy: r.marked_by || r.recorded_by || '',
          markedAt: r.marked_at || r.updated_at || r.created_at || ''
        };
      });
      setAttendanceMap(newMap);
      const savedTimes = list
        .map((r) => ({ by: r.marked_by || r.recorded_by || 'Staff', at: r.marked_at || r.updated_at || r.created_at || '' }))
        .filter((x) => x.at)
        .sort((a, b) => String(b.at).localeCompare(String(a.at)));
      setLastSavedMeta(savedTimes[0] || null);
    } catch (err) {
      console.error(err);
      if (onToast) onToast(err.message || 'Failed to load attendance records.', true);
    } finally {
      setLoadingDayRecords(false);
    }
  }, [onToast, students]);

  const loadUnmarkedBatches = useCallback(async (date) => {
    if (!date || typeof api.getUnmarkedBatches !== 'function') return;
    try {
      const res = await api.getUnmarkedBatches(date);
      setUnmarkedData(res || null);
    } catch {
      setUnmarkedData(null);
    }
  }, []);

  useEffect(() => {
    if (attendanceDate) {
      loadDateAttendance(attendanceDate);
      loadUnmarkedBatches(attendanceDate);
    }
  }, [attendanceDate, loadDateAttendance, loadUnmarkedBatches]);

  // Keep the original all-student list and enrich it with saved enrollment and batch data.
  const studentList = useMemo(() => {
    const nameCounts = new Map();
    students.forEach(student => {
      const name = normalizeAttendanceValue(student.name || student.studentName || student.fullName);
      if (name) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    });

    const rows = [];
    const seenKeys = new Set();
    students.forEach(s => {
      const studentId = String(s.student_id || s.studentId || s.id);
      const studentName = s.name || s.studentName || s.fullName || 'Student';
      const normalizedName = normalizeAttendanceValue(studentName);
      const matchingEnrs = enrollments.filter(e => String(e.studentId || e.student_id || '') === studentId);
      const activeEnrs = matchingEnrs.filter(e => normalizeAttendanceValue(e.status || 'Active') === 'active');
      const enrsToUse = activeEnrs.length > 0 ? activeEnrs : (matchingEnrs.length === 0 ? [null] : []);

      enrsToUse.forEach((enr, idx) => {
        const rosterBatch = batches.find(batch => {
          const roster = String(batch.students || '').split(/[\r\n,]+/).map(normalizeAttendanceValue);
          const courseMatches = !enr?.course || normalizeAttendanceValue(batch.course_name) === normalizeAttendanceValue(enr.course);
          return courseMatches && (
            roster.includes(normalizeAttendanceValue(studentId)) ||
            roster.includes(String(s.id)) ||
            (nameCounts.get(normalizedName) === 1 && roster.includes(normalizedName))
          );
        });
        const savedRecord = Object.values(attendanceMap).find(record => record.studentId === studentId);
        const resolvedCourse = enr?.course || enr?.course_name || s.course || savedRecord?.course || 'General';
        const resolvedBatchTime = enr?.batch_time || enr?.batchTime || rosterBatch?.batch_time || s.batchTime || s.batch_time || savedRecord?.batchTime || 'General Batch';
        const resolvedBatchId = enr?.batch_id || rosterBatch?.id || savedRecord?.batchId || '';
        const resolvedFacultyName = enr?.faculty_name || rosterBatch?.instructor_name || '';
        const resolvedFacultyId = enr?.faculty_id || rosterBatch?.instructor_id || '';
        const attendanceKey = getAttendanceRowKey(studentId, resolvedBatchId, resolvedBatchTime);
        const rowKey = `${attendanceKey}::${normalizeAttendanceValue(resolvedCourse)}::${idx}`;
        if (seenKeys.has(rowKey)) return;
        seenKeys.add(rowKey);

        rows.push({
          id: s.id || s.studentId,
          rowKey,
          studentId,
          name: studentName,
          phone: s.phone || s.contactNumber || s.contact_number || '',
          course: resolvedCourse,
          batchTime: resolvedBatchTime,
          batchId: resolvedBatchId,
          batchName: enr?.batch_name || rosterBatch?.batch_name || rosterBatch?.topic || savedRecord?.batchName || '',
          facultyId: resolvedFacultyId,
          facultyName: resolvedFacultyName,
          attendanceKey,
          status: enr?.status || s.status || 'Active'
        });
      });
    });
    return rows;
  }, [students, enrollments, batches, attendanceMap]);

  // Courses list
  const courses = useMemo(() => {
    const set = new Set();
    studentList.forEach(s => {
      if (s.course) set.add(s.course);
    });
    return ['All', ...Array.from(set).sort()];
  }, [studentList]);

  const batchOptions = useMemo(() => {
    return ['All', ...Array.from(new Set([
      ...BATCHES,
      ...studentList.map(student => student.batchTime).filter(Boolean)
    ]))];
  }, [studentList]);

  // Faculty options for filter dropdown
  const facultyOptions = useMemo(() => {
    const set = new Set();
    facultyList.forEach(f => { if (f.name) set.add(String(f.name).trim()); });
    studentList.forEach(s => { if (s.facultyName) set.add(String(s.facultyName).trim()); });
    return ['All', ...Array.from(set).sort()];
  }, [facultyList, studentList]);

  // Teacher-scoped batch picker options (teachers see ONLY their own batches)
  const scopedBatches = useMemo(() => {
    const activeList = batches.filter((b) => {
      const st = String(b.status || '').trim().toLowerCase();
      return !['completed', 'cancelled', 'closed', 'archived', 'draft', 'inactive'].includes(st);
    });
    if (!isTeacherRole) return activeList;
    return activeList.filter((b) => {
      if (currentUserId && String(b.instructor_id || '') === currentUserId) return true;
      const bName = String(b.instructor_name || '').trim().toLowerCase();
      const myName = defaultFaculty.toLowerCase();
      return myName && myName !== 'all' && bName && (bName === myName || bName.includes(myName) || myName.includes(bName));
    });
  }, [batches, isTeacherRole, currentUserId, defaultFaculty]);

  const markedBatchIdsSet = useMemo(() => {
    const set = new Set();
    (unmarkedData?.markedBatches || []).forEach((b) => set.add(String(b.id)));
    Object.values(attendanceMap).forEach((rec) => {
      if (rec?.batchId) set.add(String(rec.batchId));
    });
    return set;
  }, [unmarkedData, attendanceMap]);

  // Filtered students for recording table (Active only + Batch ID + Faculty + Batch Time)
  const filteredStudents = useMemo(() => {
    return studentList.filter(s => {
      if (String(s.status || 'Active').trim().toLowerCase() !== 'active') return false;
      if (selectedBatchId !== 'All' && String(s.batchId || '') !== String(selectedBatchId)) return false;
      if (facultyFilter !== 'All') {
        const sf = String(s.facultyName || '').trim().toLowerCase();
        const ff = String(facultyFilter || '').trim().toLowerCase();
        if (!sf || (!sf.includes(ff) && !ff.includes(sf))) return false;
      }
      if (courseFilter !== 'All' && s.course !== courseFilter) return false;
      if (batchFilter !== 'All' && s.batchTime !== batchFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const name = (s.name || '').toLowerCase();
        const phone = (s.phone || '').toLowerCase();
        const sid = String(s.studentId || '').toLowerCase();
        if (!name.includes(q) && !phone.includes(q) && !sid.includes(q)) return false;
      }
      return true;
    });
  }, [studentList, selectedBatchId, facultyFilter, courseFilter, batchFilter, searchQuery]);

  // Status counters for the selected date — powered by shared utils/kpis.js
  // Rate = present / totalEnrolled (NEVER present / totalMarked)
  const dayStats = useMemo(() => {
    let present = 0;
    let absent = 0;
    let leave = 0;

    filteredStudents.forEach(s => {
      const record = attendanceMap[s.attendanceKey] || attendanceMap[String(s.id)];
      if (!record || !record.status) return;
      if (record.status === 'Present') present++;
      else if (record.status === 'Absent') absent++;
      else if (record.status === 'Leave') leave++;
    });

    const att = computeAttendanceKpis({
      totalEnrolled: filteredStudents.length,
      present,
      absent,
      leave
    });

    return {
      total: att.totalEnrolled,
      present: att.present,
      absent: att.absent,
      leave: att.leave,
      unmarked: att.unmarked,
      totalMarked: att.totalMarked,
      hasMarks: att.hasMarks,
      rate: att.attendancePct,
      rateLabel: att.label
    };
  }, [filteredStudents, attendanceMap]);

  // Set status for single student
  const setStudentStatus = (attendanceKey, status) => {
    setAttendanceMap(prev => ({
      ...prev,
      [String(attendanceKey)]: {
        ...(prev[String(attendanceKey)] || {}),
        status: prev[String(attendanceKey)]?.status === status ? '' : status
      }
    }));
  };

  // Set remarks for single student
  const setStudentRemarks = (attendanceKey, remarks) => {
    setAttendanceMap(prev => ({
      ...prev,
      [String(attendanceKey)]: {
        ...(prev[String(attendanceKey)] || {}),
        remarks
      }
    }));
  };

  // Mark all filtered students as Present
  const handleMarkAllPresent = () => {
    const updated = { ...attendanceMap };
    filteredStudents.forEach(s => {
      updated[s.attendanceKey] = {
        ...(updated[s.attendanceKey] || {}),
        status: 'Present'
      };
    });
    setAttendanceMap(updated);
    if (onToast) onToast(`Marked ${filteredStudents.length} students as Present`);
  };

  // Clear all marked attendance for filtered students
  const handleClearAll = () => {
    const updated = { ...attendanceMap };
    filteredStudents.forEach(s => {
      if (updated[s.attendanceKey]) {
        updated[s.attendanceKey] = {
          ...(updated[s.attendanceKey] || {}),
          status: ''
        };
      }
    });
    setAttendanceMap(updated);
  };

  // Save Attendance to Backend
  const handleSaveAttendance = async () => {
    // Collect records to save
    const recordsToSave = [];
    filteredStudents.forEach(s => {
      const rec = attendanceMap[s.attendanceKey] || attendanceMap[String(s.id)];
      if (rec && rec.status) {
        recordsToSave.push({
          student_id: s.studentId,
          batch_id: s.batchId || null,
          batch_name: s.batchName || '',
          student_name: s.name,
          course: s.course,
          batch_time: s.batchTime,
          date: attendanceDate,
          status: rec.status,
          remarks: rec.remarks || ''
        });
      }
    });

    if (recordsToSave.length === 0) {
      if (onToast) onToast('Please mark attendance for at least one student before saving', true);
      return;
    }

    setSaveError('');
    setSavingAttendance(true);
    try {
      const res = await api.recordStudentAttendance(recordsToSave);
      const savedBy = res?.markedBy || user?.name || user?.fullName || user?.username || 'Staff';
      const savedAt = res?.markedAt || new Date().toISOString();
      setLastSavedMeta({ by: savedBy, at: savedAt });
      if (onToast) onToast(`Attendance saved for ${recordsToSave.length} student(s) by ${savedBy} (${attendanceDate})`);
      await Promise.all([
        loadDateAttendance(attendanceDate),
        loadUnmarkedBatches(attendanceDate)
      ]);
      if (typeof onAttendanceSaved === 'function') {
        onAttendanceSaved();
      }
    } catch (err) {
      console.error('Attendance save error:', err);
      const msg = err?.message || 'Could not save attendance. Your marked values are still on screen.';
      setSaveError(msg);
      if (onToast) onToast(msg, true);
    } finally {
      setSavingAttendance(false);
    }
  };

  // Load individual student history
  const handleViewStudentHistory = async (student) => {
    setSelectedStudentForHistory(student);
    setActiveTab('history');
    setHistoryLoading(true);
    try {
      const res = await api.getStudentAttendanceHistory(student.studentId || student.id);
      const history = res?.history || (Array.isArray(res) ? res : []);
      const stats = res?.stats || null;
      setStudentHistory(history);
      setStudentHistoryStats(stats);
    } catch (err) {
      console.error(err);
      if (onToast) onToast('Failed to load student history', true);
    } finally {
      setHistoryLoading(false);
    }
  };

  // Load monthly summary data
  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      const res = await api.getStudentAttendanceSummary({
        month: summaryMonth,
        course: summaryCourse,
        batch_time: summaryBatchTime,
        faculty: summaryFaculty
      });
      setSummaryStats(res?.stats || null);
      setSummaryData(Array.isArray(res?.students) ? res.students : (Array.isArray(res) ? res : (res?.data || [])));
    } catch (err) {
      console.error(err);
    } finally {
      setSummaryLoading(false);
    }
  }, [summaryMonth, summaryCourse, summaryBatchTime, summaryFaculty]);

  useEffect(() => {
    if (activeTab === 'summary') {
      loadSummary();
    }
  }, [activeTab, loadSummary]);

  // Export daily attendance to CSV safely with Blob
  const handleExportCSV = () => {
    const headers = ['Student ID', 'Student Name', 'Course', 'Batch Time', 'Phone', 'Date', 'Status', 'Remarks'];
    const rows = filteredStudents.map(s => {
      const rec = attendanceMap[s.attendanceKey] || attendanceMap[String(s.id)] || {};
      return [
        `"${String(s.studentId || s.id).replace(/"/g, '""')}"`,
        `"${String(s.name || '').replace(/"/g, '""')}"`,
        `"${String(s.course || '').replace(/"/g, '""')}"`,
        `"${String(s.batchTime || '').replace(/"/g, '""')}"`,
        `"${String(s.phone || '').replace(/"/g, '""')}"`,
        `"${attendanceDate}"`,
        `"${String(rec.status || 'Not Marked').replace(/"/g, '""')}"`,
        `"${String(rec.remarks || '').replace(/"/g, '""')}"`
      ].join(',');
    });

    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Student_Attendance_${attendanceDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    if (onToast) onToast('Attendance report exported to CSV');
  };

  const handleExportSummaryCSV = () => {
    if (!summaryData.length) {
      if (onToast) onToast('No monthly summary records to export.', true);
      return;
    }
    const headers = ['Student ID', 'Student Name', 'Course', 'Batch', 'Total Classes', 'Present', 'Absent', 'Leave', 'Attendance %'];
    const rows = summaryData.map(r => [
      `"${String(r.student_id || '').replace(/"/g, '""')}"`,
      `"${String(r.student_name || '').replace(/"/g, '""')}"`,
      `"${String(r.course || r.course_name || '').replace(/"/g, '""')}"`,
      `"${String(r.batch_name || '').replace(/"/g, '""')}"`,
      r.total_classes || 0,
      r.present_count || 0,
      r.absent_count || 0,
      r.leave_count || 0,
      `${r.percentage || 0}%`
    ].join(','));
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Student_Monthly_Summary_${summaryMonth}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    if (onToast) onToast('Monthly summary exported to CSV');
  };

  const handlePrintSummary = () => {
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const win = window.open('', '_blank', 'width=960,height=700');
    if (!win) return;
    const trs = summaryData.map(r => `
      <tr>
        <td>${esc(r.student_id)}</td>
        <td><b>${esc(r.student_name)}</b></td>
        <td>${esc(r.course || r.course_name || '–')}</td>
        <td>${esc(r.total_classes)}</td>
        <td>${esc(r.present_count)}</td>
        <td>${esc(r.absent_count)}</td>
        <td>${esc(r.leave_count)}</td>
        <td><b>${esc(r.percentage)}%</b></td>
      </tr>
    `).join('');
    win.document.write(`
      <html><head><title>Student Monthly Attendance Report - ${esc(summaryMonth)}</title>
      <style>
        body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
        h2 { margin: 0 0 4px; }
        p { color: #64748b; margin: 0 0 16px; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; font-size: 13px; }
        th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
        th { background: #f1f5f9; }
      </style></head>
      <body>
        <h2>LBSTI Malviya Nagar — Student Monthly Attendance Report</h2>
        <p>Month: ${esc(summaryMonth)} | Course: ${esc(summaryCourse)} | Batch: ${esc(summaryBatchTime)} | Faculty: ${esc(summaryFaculty)} | Generated: ${esc(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))}</p>
        <table>
          <thead><tr><th>ID</th><th>Student Name</th><th>Course</th><th>Total</th><th>Present</th><th>Absent</th><th>Leave</th><th>Rate</th></tr></thead>
          <tbody>${trs}</tbody>
        </table>
      </body></html>
    `);
    win.document.close();
    win.print();
  };

  return (
    <div className="student-attendance-page" style={{ paddingBottom: '3rem' }}>
      {/* Page Header */}
      <div className="page-head" style={{ marginBottom: '1.25rem' }}>
        <div>
          <h2>{isTeacherRole && !isAdminRole ? 'My Batches Today' : 'Student Attendance'}</h2>
          <p>
            {isTeacherRole && !isAdminRole
              ? 'Mark attendance for your assigned batches and review your own students only.'
              : 'Record daily student attendance by batch, manage attendance history, and review reports.'}
          </p>
        </div>
        <div className="controls">
          <button
            className="btn"
            type="button"
            onClick={handleExportCSV}
            title="Export filtered records to CSV"
          >
            <span className="ic"><Icon name="download" size={16} /></span>
            Export CSV
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => {
              loadInitialData();
              loadDateAttendance(attendanceDate);
            }}
            title="Refresh"
          >
            <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={16} /></span>
            Refresh
          </button>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="tabs" role="tablist" style={{ marginBottom: '1.25rem' }}>
        <button
          className="tab"
          role="tab"
          aria-selected={activeTab === 'record'}
          onClick={() => setActiveTab('record')}
        >
          <span className="ic"><Icon name="clock" size={18} /></span>
          Daily Attendance Sheet
        </button>
        <button
          className="tab"
          role="tab"
          aria-selected={activeTab === 'history'}
          onClick={() => setActiveTab('history')}
        >
          <span className="ic"><Icon name="users" size={18} /></span>
          Student History {selectedStudentForHistory ? `(${selectedStudentForHistory.name})` : ''}
        </button>
        <button
          className="tab"
          role="tab"
          aria-selected={activeTab === 'summary'}
          onClick={() => setActiveTab('summary')}
        >
          <span className="ic"><Icon name="dashboard" size={18} /></span>
          Monthly Summary & Reports
        </button>
      </div>

      {/* TAB 1: Daily Attendance Sheet */}
      {activeTab === 'record' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="compact-kpi-strip" role="region" aria-label="Daily student attendance summary">
            <div className="compact-kpi-chip" style={{ borderColor: '#bfdbfe', cursor: 'default' }}>
              <div className="ck-meta">
                <div className="ck-label">Students in View</div>
                <div className="ck-val">{loading ? '—' : dayStats.total}</div>
                <div className="ck-sub">Active in selected filters</div>
              </div>
              <span className="ck-ico" style={{ background: '#eff6ff', color: '#2563eb' }}><Icon name="users" size={16} /></span>
            </div>
            <div className="compact-kpi-chip" style={{ borderColor: '#bbf7d0', cursor: 'default' }}>
              <div className="ck-meta">
                <div className="ck-label">Attendance Rate</div>
                <div className="ck-val" style={{ color: dayStats.hasMarks ? '#15803d' : '#64748b' }}>
                  {loadingDayRecords ? '—' : dayStats.rateLabel}
                </div>
                <div className="ck-sub">
                  {dayStats.hasMarks
                    ? `${dayStats.present}/${dayStats.total} present · ${dayStats.unmarked} unmarked`
                    : `No marks yet for ${attendanceDate}`}
                </div>
              </div>
              <span className="ck-ico" style={{ background: '#f0fdf4', color: '#16a34a' }}><Icon name="check" size={16} /></span>
            </div>
          </div>

          {/* Top Control & Filter Bar */}
          <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '0.85rem', alignItems: 'end' }}>
              <div>
                <label className="label">Attendance Date</label>
                <input
                  type="date"
                  className="input"
                  value={attendanceDate}
                  onChange={(e) => setAttendanceDate(e.target.value)}
                  style={{ width: '100%', fontWeight: 600 }}
                />
              </div>

              <div>
                <label className="label">{isTeacherRole ? 'My Batch' : 'Batch'}</label>
                <select
                  className="select"
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  style={{ width: '100%' }}
                >
                  <option value="All">{isTeacherRole ? 'All My Batches' : 'All Batches'}</option>
                  {scopedBatches.map((b) => {
                    const isMarked = markedBatchIdsSet.has(String(b.id));
                    const lbl = `${isMarked ? '✓' : '○'} ${b.batch_name || b.topic || b.course_name} · ${b.batch_time || ''}`;
                    return (
                      <option key={b.id} value={String(b.id)}>{lbl}</option>
                    );
                  })}
                </select>
              </div>

              {!isTeacherRole && (
                <div>
                  <label className="label">Faculty</label>
                  <select
                    className="select"
                    value={facultyFilter}
                    onChange={(e) => setFacultyFilter(e.target.value)}
                    style={{ width: '100%' }}
                  >
                    {facultyOptions.map(f => (
                      <option key={f} value={f}>{f === 'All' ? 'All Faculty' : f}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="label">Course</label>
                <select
                  className="select"
                  value={courseFilter}
                  onChange={(e) => setCourseFilter(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {courses.map(c => (
                    <option key={c} value={c}>{c === 'All' ? 'All Courses' : c}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="label">Batch Time</label>
                <select
                  className="select"
                  value={batchFilter}
                  onChange={(e) => setBatchFilter(e.target.value)}
                  style={{ width: '100%' }}
                >
                  <option value="All">All Batch Slots</option>
                  {batchOptions.filter(b => b !== 'All').map(b => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="label">Search Student</label>
                <input
                  type="text"
                  className="input"
                  placeholder="Name, Phone, ID..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            {/* Quick Action Buttons & Summary Counters */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid #e2e8f0', flexWrap: 'wrap', gap: '1rem' }}>
              {/* Counters */}
              <div className="student-attendance-counters" style={{ display: 'flex', gap: '1.25rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.9rem' }}>
                <span style={{ color: '#475569' }}>Total Enrolled: <b>{dayStats.total}</b></span>
                <span style={{ color: '#047857' }}>● Present: <b>{dayStats.present}</b></span>
                <span style={{ color: '#b91c1c' }}>● Absent: <b>{dayStats.absent}</b></span>
                <span style={{ color: '#d97706' }}>● Leave: <b>{dayStats.leave}</b></span>
                <span style={{ color: '#64748b' }}>○ Unmarked: <b>{dayStats.unmarked}</b></span>
                <span style={{
                  padding: '3px 10px',
                  background: dayStats.hasMarks ? '#ecfdf5' : '#f1f5f9',
                  color: dayStats.hasMarks ? '#047857' : '#475569',
                  borderRadius: '12px',
                  fontWeight: 600
                }}>
                  {dayStats.hasMarks
                    ? `${dayStats.rate}% Attendance (${dayStats.present}/${dayStats.total})`
                    : 'Not marked'}
                </span>
              </div>

              {/* Batch Controls */}
              <div className="student-attendance-bulk-actions" style={{ display: 'flex', gap: '0.6rem' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={handleMarkAllPresent}
                  style={{ fontSize: '0.85rem' }}
                >
                  ✓ Mark All Present
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={handleClearAll}
                  style={{ fontSize: '0.85rem' }}
                >
                  Clear All
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={savingAttendance}
                  onClick={handleSaveAttendance}
                  style={{ fontSize: '0.85rem', padding: '0.5rem 1.1rem' }}
                >
                  {savingAttendance ? 'Saving...' : '💾 Save Attendance'}
                </button>
              </div>
            </div>
          </div>

          {saveError && (
            <div className="banner" role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '10px 14px', borderRadius: '10px' }}>
              <div>
                <b>Attendance not saved — your marks are still on screen</b>
                <div style={{ fontSize: '0.84rem', marginTop: '2px' }}>{saveError}</div>
              </div>
              <button type="button" className="btn sm primary" disabled={savingAttendance} onClick={handleSaveAttendance}>
                {savingAttendance ? 'Retrying...' : 'Retry Save'}
              </button>
            </div>
          )}

          {lastSavedMeta && (
            <div style={{ fontSize: '0.8rem', color: '#475569', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '7px 12px' }}>
              Last saved by <b>{lastSavedMeta.by}</b> at <b>{formatMarkedTimestamp(lastSavedMeta.at)}</b> IST
            </div>
          )}

          {isAdminRole && unmarkedData && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: '12px' }}>
              <div className="card" style={{ margin: 0, padding: '12px 14px', borderLeft: `4px solid ${unmarkedData.unmarkedBatchCount > 0 ? '#d97706' : '#16a34a'}` }}>
                <button
                  type="button"
                  onClick={() => setUnmarkedOpen((v) => !v)}
                  style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                >
                  <b style={{ fontSize: '0.9rem', color: '#0f172a' }}>
                    Unmarked Batches Today ({unmarkedData.unmarkedBatchCount || 0} of {unmarkedData.totalOngoingWithRoster || 0})
                  </b>
                  <span style={{ fontSize: '0.78rem', color: '#64748b' }}>{unmarkedOpen ? 'Hide' : 'Show'}</span>
                </button>
                {unmarkedOpen && (
                  <div style={{ marginTop: '8px', display: 'grid', gap: '6px', maxHeight: '210px', overflowY: 'auto' }}>
                    {(unmarkedData.byTeacher || []).length === 0 ? (
                      <div style={{ fontSize: '0.82rem', color: '#15803d' }}>All ongoing batches with a roster are marked for {attendanceDate}.</div>
                    ) : (
                      unmarkedData.byTeacher.map((group) => (
                        <div key={group.teacherId ?? group.teacherName} style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '7px 10px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.83rem', fontWeight: 700, color: '#92400e' }}>
                            <span>{group.teacherName}</span>
                            <span>{group.unmarkedCount} unmarked</span>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginTop: '5px' }}>
                            {group.batches.map((b) => (
                              <button
                                key={b.id}
                                type="button"
                                className="btn sm"
                                style={{ fontSize: '0.74rem', padding: '2px 7px' }}
                                onClick={() => {
                                  setSelectedBatchId(String(b.id));
                                  setFacultyFilter('All');
                                }}
                              >
                                {b.batch_code || b.batch_name} ({b.batch_time})
                              </button>
                            ))}
                          </div>
                        </div>
                      ))
                    )}
                    {(unmarkedData.unmarkedEmptyRosterCount || 0) > 0 && (
                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                        +{unmarkedData.unmarkedEmptyRosterCount} ongoing batch(es) excluded because they have an empty roster (see Batches).
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="card" style={{ margin: 0, padding: '12px 14px', borderLeft: `4px solid ${(unmarkedData.absentToday || []).length > 0 ? '#dc2626' : '#64748b'}` }}>
                <button
                  type="button"
                  onClick={() => setAbsentTodayOpen((v) => !v)}
                  style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                >
                  <b style={{ fontSize: '0.9rem', color: '#0f172a' }}>
                    Absent Today — Counselor Follow-up ({(unmarkedData.absentToday || []).length})
                  </b>
                  <span style={{ fontSize: '0.78rem', color: '#64748b' }}>{absentTodayOpen ? 'Hide' : 'Show'}</span>
                </button>
                {absentTodayOpen && (
                  <div style={{ marginTop: '8px', display: 'grid', gap: '6px', maxHeight: '210px', overflowY: 'auto' }}>
                    {(unmarkedData.absentToday || []).length === 0 ? (
                      <div style={{ fontSize: '0.82rem', color: '#64748b' }}>No students marked absent on {attendanceDate}.</div>
                    ) : (
                      unmarkedData.absentToday.map((st) => {
                        const wa = getWhatsAppUrl(st.phone, `Hello ${st.student_name}, we noticed you were absent for your ${st.course || 'class'} batch (${st.batch_time || ''}) on ${attendanceDate} at LBSTI Malviya Nagar. Everything okay? Let us know when you will resume.`);
                        const tel = getTelUrl(st.phone);
                        return (
                          <div key={`${st.id}-${st.student_id}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '7px 10px' }}>
                            <div style={{ minWidth: 0 }}>
                              <b style={{ fontSize: '0.83rem', color: '#0f172a' }}>{st.student_name}</b>
                              <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                                {st.course || '—'} · {st.batch_time || '—'} {st.instructor_name ? `· ${st.instructor_name}` : ''}
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: '5px' }}>
                              {tel && <a href={tel} className="btn sm" style={{ fontSize: '0.74rem', padding: '2px 8px', textDecoration: 'none' }}>Call</a>}
                              {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="btn sm" style={{ fontSize: '0.74rem', padding: '2px 8px', background: '#dcfce7', color: '#15803d', borderColor: '#86efac', textDecoration: 'none' }}>WhatsApp</a>}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          <AbsentAlertsPanel onToast={onToast} minDays={5} unmarkedBatchesCount={unmarkedData?.unmarkedBatchCount || 0} />

          {/* Student Attendance Table */}
          <div className="card section" style={{ margin: 0, padding: 0, overflow: 'hidden' }}>
            {loadingDayRecords ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                <div className="spinner" style={{ margin: '0 auto 0.5rem' }} />
                <span>Loading attendance for {attendanceDate}...</span>
              </div>
            ) : filteredStudents.length === 0 ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                <p>No students match the current filter criteria.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table mobile-card-stack student-attendance-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '1.5px solid #e2e8f0', textAlign: 'left', fontSize: '0.85rem', color: '#475569' }}>
                      <th style={{ padding: '0.85rem 1rem', width: '50px' }}>#</th>
                      <th style={{ padding: '0.85rem 1rem' }}>Student Name</th>
                      <th style={{ padding: '0.85rem 1rem' }}>Course & Batch</th>
                      <th style={{ padding: '0.85rem 1rem' }}>Contact</th>
                      <th style={{ padding: '0.85rem 1rem', textAlign: 'center', width: '240px' }}>Attendance Status</th>
                      <th style={{ padding: '0.85rem 1rem' }}>Remarks / Reason</th>
                      <th style={{ padding: '0.85rem 1rem', textAlign: 'right', width: '90px' }}>History</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStudents.map((s, idx) => {
                      const rec = attendanceMap[s.attendanceKey] || attendanceMap[String(s.id)] || {};
                      const currentStatus = rec.status || '';

                      return (
                        <tr
                          key={s.rowKey || s.attendanceKey || s.id || idx}
                          style={{
                            borderBottom: '1px solid #f1f5f9',
                            backgroundColor: currentStatus === 'Present' ? '#f0fdf4' : currentStatus === 'Absent' ? '#fef2f2' : currentStatus === 'Leave' ? '#fffbeb' : '#ffffff'
                          }}
                        >
                          {/* Index */}
                          <td data-label="#" style={{ padding: '0.85rem 1rem', fontSize: '0.85rem', color: '#64748b' }}>
                            {idx + 1}
                          </td>

                          {/* Student Details */}
                          <td data-label="Student Name" data-card-primary style={{ padding: '0.85rem 1rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                              <div style={{
                                width: '32px',
                                height: '32px',
                                borderRadius: '50%',
                                background: '#e0e7ff',
                                color: '#3730a3',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 700,
                                fontSize: '0.8rem'
                              }}>
                                {initials(s.name)}
                              </div>
                              <div>
                                <b style={{ fontSize: '0.92rem', color: '#0f172a', display: 'block' }}>{s.name}</b>
                                <span style={{ fontSize: '0.78rem', color: '#64748b' }}>ID: {s.studentId || s.id}</span>
                              </div>
                            </div>
                          </td>

                          {/* Course & Batch */}
                          <td data-label="Course & Batch" style={{ padding: '0.85rem 1rem', fontSize: '0.88rem' }}>
                            <span style={{ fontWeight: 600, color: '#1e293b', display: 'block' }}>{s.course}</span>
                            <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{s.batchTime}</span>
                          </td>

                          {/* Contact */}
                          <td data-label="Contact" style={{ padding: '0.85rem 1rem', fontSize: '0.85rem', color: '#334155' }}>
                            {s.phone ? (
                              <a href={`tel:${s.phone}`} style={{ color: '#2563eb', textDecoration: 'none' }}>
                                {s.phone}
                              </a>
                            ) : (
                              <span style={{ color: '#94a3b8' }}>–</span>
                            )}
                          </td>

                          {/* Status Toggles (Present / Absent / Leave) */}
                          <td data-label="Attendance Status" data-card-actions style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>
                            <div data-card-action-grid style={{ display: 'inline-flex', borderRadius: '6px', overflow: 'hidden', border: '1px solid #cbd5e1' }}>
                              <button
                                type="button"
                                onClick={() => setStudentStatus(s.attendanceKey, 'Present')}
                                style={{
                                  padding: '0.35rem 0.75rem',
                                  fontSize: '0.82rem',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  border: 'none',
                                  borderRight: '1px solid #cbd5e1',
                                  backgroundColor: currentStatus === 'Present' ? '#16a34a' : '#ffffff',
                                  color: currentStatus === 'Present' ? '#ffffff' : '#16a34a',
                                  transition: 'background-color 0.1s ease'
                                }}
                              >
                                P (Present)
                              </button>
                              <button
                                type="button"
                                onClick={() => setStudentStatus(s.attendanceKey, 'Absent')}
                                style={{
                                  padding: '0.35rem 0.75rem',
                                  fontSize: '0.82rem',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  border: 'none',
                                  borderRight: '1px solid #cbd5e1',
                                  backgroundColor: currentStatus === 'Absent' ? '#dc2626' : '#ffffff',
                                  color: currentStatus === 'Absent' ? '#ffffff' : '#dc2626',
                                  transition: 'background-color 0.1s ease'
                                }}
                              >
                                A (Absent)
                              </button>
                              <button
                                type="button"
                                onClick={() => setStudentStatus(s.attendanceKey, 'Leave')}
                                style={{
                                  padding: '0.35rem 0.75rem',
                                  fontSize: '0.82rem',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  border: 'none',
                                  backgroundColor: currentStatus === 'Leave' ? '#d97706' : '#ffffff',
                                  color: currentStatus === 'Leave' ? '#ffffff' : '#d97706',
                                  transition: 'background-color 0.1s ease'
                                }}
                              >
                                L (Leave)
                              </button>
                            </div>
                          </td>

                          {/* Remarks */}
                          <td data-label="Remarks / Reason" style={{ padding: '0.85rem 1rem' }}>
                            <input
                              type="text"
                              className="input"
                              placeholder="Reason / notes..."
                              value={rec.remarks || ''}
                              onChange={(e) => setStudentRemarks(s.attendanceKey, e.target.value)}
                              style={{ width: '100%', fontSize: '0.82rem', padding: '0.3rem 0.6rem' }}
                            />
                          </td>

                          {/* Individual History Link */}
                          <td data-label="History" data-card-actions style={{ padding: '0.85rem 1rem', textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn"
                              onClick={() => handleViewStudentHistory(s)}
                              style={{ padding: '0.3rem 0.55rem', fontSize: '0.78rem' }}
                              title="View student attendance history"
                            >
                              <span className="ic"><Icon name="clock" size={13} /></span>
                              Logs
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Individual Student Attendance History */}
      {activeTab === 'history' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

          {/* Student Picker Bar */}
          <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>Student Attendance History</h3>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                  Select a student to inspect full attendance logs, attendance rate, and leave records.
                </p>
              </div>

              <div className="student-attendance-history-picker" style={{ minWidth: '260px' }}>
                <select
                  className="select"
                  value={selectedStudentForHistory?.id || ''}
                  onChange={(e) => {
                    const found = studentList.find(s => String(s.id) === String(e.target.value));
                    if (found) handleViewStudentHistory(found);
                  }}
                  style={{ width: '100%', fontSize: '0.9rem' }}
                >
                  <option value="">-- Choose a Student --</option>
                  {studentList.map(s => (
                    <option key={s.id} value={s.id}>{s.name} ({s.course})</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Selected Student Stat Card */}
          {selectedStudentForHistory ? (
            <div>
              <div className="card section" style={{ margin: 0, padding: '1.25rem', marginBottom: '1.25rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 700, color: '#0f172a' }}>{selectedStudentForHistory.name}</h2>
                    <div className="student-attendance-meta" style={{ display: 'flex', gap: '1rem', marginTop: '0.35rem', fontSize: '0.85rem', color: '#475569' }}>
                      <span><b>Course:</b> {selectedStudentForHistory.course}</span>
                      <span><b>Batch:</b> {selectedStudentForHistory.batchTime}</span>
                      <span><b>Phone:</b> {selectedStudentForHistory.phone || '–'}</span>
                    </div>
                  </div>

                  {studentHistoryStats && (
                    <div className="student-attendance-history-stats" style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                      <div style={{ textAlign: 'center', padding: '0.5rem 1rem', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                        <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Total Sessions</span>
                        <b style={{ fontSize: '1.1rem', color: '#0f172a' }}>{studentHistoryStats.total}</b>
                      </div>
                      <div style={{ textAlign: 'center', padding: '0.5rem 1rem', background: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
                        <span style={{ fontSize: '0.75rem', color: '#166534', display: 'block' }}>Present</span>
                        <b style={{ fontSize: '1.1rem', color: '#16a34a' }}>{studentHistoryStats.present}</b>
                      </div>
                      <div style={{ textAlign: 'center', padding: '0.5rem 1rem', background: '#fef2f2', borderRadius: '8px', border: '1px solid #fecaca' }}>
                        <span style={{ fontSize: '0.75rem', color: '#991b1b', display: 'block' }}>Absent</span>
                        <b style={{ fontSize: '1.1rem', color: '#dc2626' }}>{studentHistoryStats.absent}</b>
                      </div>
                      <div style={{ textAlign: 'center', padding: '0.5rem 1rem', background: '#fffbeb', borderRadius: '8px', border: '1px solid #fef3c7' }}>
                        <span style={{ fontSize: '0.75rem', color: '#92400e', display: 'block' }}>Leave</span>
                        <b style={{ fontSize: '1.1rem', color: '#d97706' }}>{studentHistoryStats.leave}</b>
                      </div>
                      <div style={{ textAlign: 'center', padding: '0.5rem 1.25rem', background: '#eff6ff', borderRadius: '8px', border: '1px solid #bfdbfe' }}>
                        <span style={{ fontSize: '0.75rem', color: '#1e40af', display: 'block' }}>Attendance Rate</span>
                        <b style={{ fontSize: '1.25rem', color: '#2563eb' }}>{studentHistoryStats.percentage}%</b>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* History Table */}
              <div className="card section" style={{ margin: 0, padding: 0, overflow: 'hidden' }}>
                {historyLoading ? (
                  <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                    <div className="spinner" style={{ margin: '0 auto 0.5rem' }} />
                    <span>Loading student records...</span>
                  </div>
                ) : studentHistory.length === 0 ? (
                  <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                    <p>No recorded attendance history for this student yet.</p>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="table mobile-card-stack student-attendance-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1.5px solid #e2e8f0', textAlign: 'left', fontSize: '0.85rem', color: '#475569' }}>
                          <th style={{ padding: '0.85rem 1rem' }}>Date</th>
                          <th style={{ padding: '0.85rem 1rem' }}>Batch Time</th>
                          <th style={{ padding: '0.85rem 1rem' }}>Status</th>
                          <th style={{ padding: '0.85rem 1rem' }}>Remarks</th>
                          <th style={{ padding: '0.85rem 1rem' }}>Logged At</th>
                        </tr>
                      </thead>
                      <tbody>
                        {studentHistory.map((item, idx) => {
                          const statusColor = item.status === 'Present' ? '#16a34a' : item.status === 'Absent' ? '#dc2626' : '#d97706';
                          const statusBg = item.status === 'Present' ? '#dcfce7' : item.status === 'Absent' ? '#fee2e2' : '#fef3c7';

                          return (
                            <tr key={item.id || idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                              <td data-label="Date" data-card-primary style={{ padding: '0.85rem 1rem', fontWeight: 600, color: '#0f172a' }}>
                                {fmtDay(item.date)}
                              </td>
                              <td data-label="Batch Time" style={{ padding: '0.85rem 1rem', color: '#475569', fontSize: '0.88rem' }}>
                                {item.batch_time || '–'}
                              </td>
                              <td data-label="Status" style={{ padding: '0.85rem 1rem' }}>
                                <span style={{
                                  padding: '3px 10px',
                                  borderRadius: '6px',
                                  fontSize: '0.8rem',
                                  fontWeight: 700,
                                  backgroundColor: statusBg,
                                  color: statusColor
                                }}>
                                  {item.status}
                                </span>
                              </td>
                              <td data-label="Remarks" style={{ padding: '0.85rem 1rem', color: '#475569', fontSize: '0.85rem' }}>
                                {item.remarks || '–'}
                              </td>
                              <td data-label="Logged At" style={{ padding: '0.85rem 1rem', color: '#94a3b8', fontSize: '0.8rem' }}>
                                {item.created_at ? fmtDay(item.created_at) : '–'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="card section" style={{ margin: 0, padding: '3.5rem', textAlign: 'center', color: '#64748b' }}>
              <span className="ic" style={{ fontSize: '2.5rem', display: 'block', marginBottom: '0.5rem' }}><Icon name="users" size={36} /></span>
              <p>Please select a student from the dropdown above to view their attendance history.</p>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Monthly Summary & Reports */}
      {activeTab === 'summary' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

          {/* Month & Filter Selector Bar */}
          <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '0.85rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>Monthly Attendance Summary</h3>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                  Comprehensive breakdown of student presence, absence, and attendance percentages for {summaryMonth}.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button type="button" className="btn sm" onClick={loadSummary} disabled={summaryLoading}>
                  Refresh
                </button>
                <button type="button" className="btn sm" onClick={handleExportSummaryCSV} disabled={!summaryData.length}>
                  Export CSV
                </button>
                <button type="button" className="btn sm primary" onClick={handlePrintSummary} disabled={!summaryData.length}>
                  Print / PDF
                </button>
              </div>
            </div>

            <div className="filter-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.75rem', alignItems: 'end' }}>
              <div>
                <label className="label" style={{ marginBottom: '0.3rem', display: 'block', fontSize: '0.78rem' }}>Month</label>
                <input
                  type="month"
                  className="input"
                  value={summaryMonth}
                  onChange={(e) => setSummaryMonth(e.target.value)}
                  style={{ fontWeight: 600, width: '100%' }}
                />
              </div>
              <div>
                <label className="label" style={{ marginBottom: '0.3rem', display: 'block', fontSize: '0.78rem' }}>Faculty</label>
                <select
                  className="input"
                  value={summaryFaculty}
                  onChange={(e) => setSummaryFaculty(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {facultyOptions.map(f => (
                    <option key={f} value={f}>{f === 'All' ? 'All Faculty' : f}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" style={{ marginBottom: '0.3rem', display: 'block', fontSize: '0.78rem' }}>Course</label>
                <select
                  className="input"
                  value={summaryCourse}
                  onChange={(e) => setSummaryCourse(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {courses.map(c => (
                    <option key={c} value={c}>{c === 'All' ? 'All Courses' : c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" style={{ marginBottom: '0.3rem', display: 'block', fontSize: '0.78rem' }}>Batch Time</label>
                <select
                  className="input"
                  value={summaryBatchTime}
                  onChange={(e) => setSummaryBatchTime(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {batchOptions.map(b => (
                    <option key={b} value={b}>{b === 'All' ? 'All Batches' : b}</option>
                  ))}
                </select>
              </div>
            </div>

            {summaryStats && (
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '0.9rem', fontSize: '0.82rem', color: '#334155' }}>
                <span><b>Students:</b> {summaryStats.distinctStudents || summaryData.length}</span>
                <span><b>Class Days Logged:</b> {summaryStats.distinctDates || 0}</span>
                <span style={{ color: '#16a34a' }}><b>Present:</b> {summaryStats.presentCount || 0}</span>
                <span style={{ color: '#dc2626' }}><b>Absent:</b> {summaryStats.absentCount || 0}</span>
                <span style={{ color: '#d97706' }}><b>Leave:</b> {summaryStats.leaveCount || 0}</span>
                <span><b>Overall Rate:</b> {summaryStats.totalSessions > 0 && summaryStats.percentage != null ? `${summaryStats.percentage}%` : 'Not marked'}</span>
              </div>
            )}
          </div>

          {/* Summary Data Table */}
          <div className="card section" style={{ margin: 0, padding: 0, overflow: 'hidden' }}>
            {summaryLoading ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                <div className="spinner" style={{ margin: '0 auto 0.5rem' }} />
                <span>Computing monthly summary...</span>
              </div>
            ) : summaryData.length === 0 ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
                <p>No attendance records found for {summaryMonth}.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table mobile-card-stack student-attendance-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '1.5px solid #e2e8f0', textAlign: 'left', fontSize: '0.85rem', color: '#475569' }}>
                      <th style={{ padding: '0.85rem 1rem' }}>Student Name</th>
                      <th style={{ padding: '0.85rem 1rem' }}>Course</th>
                      <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Total Classes</th>
                      <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Present</th>
                      <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Absent</th>
                      <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Leave</th>
                      <th style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>Attendance Rate</th>
                      <th style={{ padding: '0.85rem 1rem', textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryData.map((row, idx) => {
                      const pct = Number(row.percentage || 0);
                      const rateColor = pct >= 75 ? '#16a34a' : pct >= 50 ? '#d97706' : '#dc2626';

                      return (
                        <tr key={`${row.student_id || idx}-${row.course || ''}-${row.batch_id || idx}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td data-label="Student Name" data-card-primary style={{ padding: '0.85rem 1rem' }}>
                            <b style={{ color: '#0f172a' }}>{row.student_name}</b>
                            <span style={{ fontSize: '0.78rem', color: '#64748b', display: 'block' }}>ID: {row.student_id}</span>
                          </td>
                          <td data-label="Course" style={{ padding: '0.85rem 1rem', color: '#334155', fontSize: '0.88rem' }}>
                            {row.course || row.course_name || '–'}
                          </td>
                          <td data-label="Total Classes" style={{ padding: '0.85rem 1rem', textAlign: 'center', fontWeight: 600 }}>
                            {row.total_classes}
                          </td>
                          <td data-label="Present" style={{ padding: '0.85rem 1rem', textAlign: 'center', color: '#16a34a', fontWeight: 600 }}>
                            {row.present_count}
                          </td>
                          <td data-label="Absent" style={{ padding: '0.85rem 1rem', textAlign: 'center', color: '#dc2626', fontWeight: 600 }}>
                            {row.absent_count}
                          </td>
                          <td data-label="Leave" style={{ padding: '0.85rem 1rem', textAlign: 'center', color: '#d97706', fontWeight: 600 }}>
                            {row.leave_count}
                          </td>
                          <td data-label="Attendance Rate" style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>
                            <span style={{
                              padding: '3px 10px',
                              borderRadius: '12px',
                              fontSize: '0.82rem',
                              fontWeight: 700,
                              color: rateColor,
                              background: pct >= 75 ? '#dcfce7' : pct >= 50 ? '#fef3c7' : '#fee2e2'
                            }}>
                              {pct}%
                            </span>
                          </td>
                          <td data-label="Actions" data-card-actions style={{ padding: '0.85rem 1rem', textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn"
                              onClick={() => {
                                const s = studentList.find(st =>
                                  String(st.studentId) === String(row.student_id) ||
                                  String(st.id) === String(row.student_id)
                                );
                                if (s) handleViewStudentHistory(s);
                              }}
                              style={{ padding: '0.3rem 0.55rem', fontSize: '0.78rem' }}
                            >
                              Details
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

