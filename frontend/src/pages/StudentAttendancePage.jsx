import React, { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../services/api';
import Icon from '../components/Icons';
import { fmtDay, initials } from '../utils/helpers';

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

const normalizeRosterValue = (value) => String(value || '').trim().toLowerCase();
const getAttendanceRowKey = (studentId, batchId) => `${studentId}::batch:${batchId}`;
const getLegacyAttendanceRowKey = (studentId, batchTime) => `${studentId}::time:${normalizeRosterValue(batchTime)}`;

export default function StudentAttendancePage({ user, onToast }) {
  const [activeTab, setActiveTab] = useState('record'); // 'record' | 'history' | 'summary'

  // Global student data
  const [students, setStudents] = useState([]);
  const [batches, setBatches] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters for recording
  const [attendanceDate, setAttendanceDate] = useState(getTodayIST);
  const [batchFilter, setBatchFilter] = useState('All');
  const [courseFilter, setCourseFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Daily attendance state is keyed by student and batch.
  const [attendanceMap, setAttendanceMap] = useState({});
  const [savingAttendance, setSavingAttendance] = useState(false);
  const [loadingDayRecords, setLoadingDayRecords] = useState(false);

  // History tab state
  const [selectedStudentForHistory, setSelectedStudentForHistory] = useState(null);
  const [studentHistory, setStudentHistory] = useState([]);
  const [studentHistoryStats, setStudentHistoryStats] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Summary tab state
  const [summaryMonth, setSummaryMonth] = useState(() => getTodayIST().slice(0, 7)); // YYYY-MM
  const [summaryData, setSummaryData] = useState([]);
  const [summaryStats, setSummaryStats] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  // Fetch students and their assigned batch rosters.
  const loadInitialData = useCallback(async () => {
    setLoading(true);
    try {
      try {
        const roster = await api.getStudentAttendanceRoster();
        setStudents(Array.isArray(roster?.students) ? roster.students : []);
        setBatches(Array.isArray(roster?.batches) ? roster.batches : []);
        setEnrollments(Array.isArray(roster?.enrollments) ? roster.enrollments : []);
      } catch (rosterError) {
        console.error('Unable to load attendance batch roster:', rosterError);
        const [studentRows, enrollmentRows] = await Promise.all([
          api.getStudents(),
          api.getEnrollments()
        ]);
        setStudents(Array.isArray(studentRows) ? studentRows : []);
        setBatches([]);
        setEnrollments(Array.isArray(enrollmentRows) ? enrollmentRows : []);
        if (onToast) onToast('Batch roster unavailable; showing student and enrollment data. Assign batches to record new attendance.', true);
      }
    } catch (err) {
      console.error(err);
      if (onToast) onToast(err.message || 'Failed to load the student attendance roster.', true);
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
        const key = r.batch_id
          ? getAttendanceRowKey(studentId, r.batch_id)
          : getLegacyAttendanceRowKey(studentId, r.batch_time);
        newMap[key] = {
          status: r.status,
          remarks: r.remarks || '',
          id: r.id,
          batchId: r.batch_id,
          batchName: r.batch_name || '',
          batchTime: r.batch_time || '',
          course: r.course || r.course_name || '',
          studentId
        };
      });
      setAttendanceMap(newMap);
    } catch (err) {
      console.error(err);
      if (onToast) onToast(err.message || 'Failed to load attendance records.', true);
    } finally {
      setLoadingDayRecords(false);
    }
  }, [onToast, students]);

  useEffect(() => {
    if (attendanceDate) {
      loadDateAttendance(attendanceDate);
    }
  }, [attendanceDate, loadDateAttendance]);

  // Prefer assigned batch rosters, but keep unassigned students and saved records visible.
  const studentList = useMemo(() => {
    const activeStudents = students.filter(s => normalizeRosterValue(s.status || 'Active') !== 'inactive');
    const nameCounts = new Map();
    students.forEach(student => {
      const name = normalizeRosterValue(student.name);
      if (name) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    });

    const assignedRows = batches.flatMap(batch => {
      const rosterTokens = String(batch.students || '')
        .split(/[\r\n,]+/)
        .map(normalizeRosterValue)
        .filter(Boolean);
      if (!rosterTokens.length || !batch.id) return [];

      return activeStudents
        .filter(student => {
          const studentId = String(student.student_id || student.studentId || '').trim();
          const name = normalizeRosterValue(student.name);
          return rosterTokens.some(token =>
            token === normalizeRosterValue(studentId) ||
            token === String(student.id) ||
            (nameCounts.get(name) === 1 && token === name)
          );
        })
        .map(student => {
          const studentId = String(student.student_id || student.studentId || '').trim();
          const batchId = String(batch.id);
          return {
            id: getAttendanceRowKey(studentId, batchId),
            attendanceKey: getAttendanceRowKey(studentId, batchId),
            legacyAttendanceKey: getLegacyAttendanceRowKey(studentId, batch.batch_time),
            databaseId: student.id,
            studentId,
            name: student.name || 'Student',
            phone: student.phone || '',
            course: batch.course_name || '–',
            batchId,
            batchName: batch.batch_name || batch.topic || batch.course_name || `Batch ${batchId}`,
            batchTime: batch.batch_time || 'Unscheduled',
            status: student.status || 'Active',
            canRecord: true
          };
        });
    });
    const fallbackRows = activeStudents
      .flatMap(student => {
        const studentId = String(student.student_id || student.studentId || '').trim();
        if (!studentId) return [];
        const studentRows = assignedRows.filter(row => row.studentId === studentId);
        const savedRecords = Object.values(attendanceMap).filter(record => record.studentId === studentId);
        const unmatchedRecords = savedRecords.filter(record => !studentRows.some(row => (
          record.batchId
            ? String(row.batchId) === String(record.batchId)
            : row.legacyAttendanceKey === getLegacyAttendanceRowKey(studentId, record.batchTime)
        )));
        const enrollment = enrollments.find(item =>
          String(item.student_id || item.studentId || '').trim() === studentId &&
          normalizeRosterValue(item.status || 'Active') === 'active'
        );
        const course = enrollment?.course || '–';

        if (unmatchedRecords.length) {
          return unmatchedRecords.map((record, index) => {
            const batchId = record.batchId ? String(record.batchId) : '';
            const batch = batches.find(item => String(item.id) === batchId);
            const batchTime = record.batchTime || batch?.batch_time || 'Unassigned';
            const attendanceKey = batchId
              ? getAttendanceRowKey(studentId, batchId)
              : getLegacyAttendanceRowKey(studentId, batchTime);
            return {
              id: attendanceKey || `${studentId}::legacy:${index}`,
              attendanceKey,
              legacyAttendanceKey: getLegacyAttendanceRowKey(studentId, batchTime),
              databaseId: student.id,
              studentId,
              name: student.name || 'Student',
              phone: student.phone || '',
              course: record.course || batch?.course_name || course,
              batchId,
              batchName: record.batchName || batch?.batch_name || batch?.topic || 'Previous batch assignment',
              batchTime,
              status: student.status || 'Active',
              canRecord: Boolean(batchId && batch)
            };
          });
        }

        if (studentRows.length) return [];

        return [{
          id: `${studentId}::unassigned`,
          attendanceKey: `${studentId}::unassigned`,
          legacyAttendanceKey: getLegacyAttendanceRowKey(studentId, 'Unassigned'),
          databaseId: student.id,
          studentId,
          name: student.name || 'Student',
          phone: student.phone || '',
          course,
          batchId: '',
          batchName: 'Batch not assigned',
          batchTime: 'Unassigned',
          status: student.status || 'Active',
          canRecord: false
        }];
      });

    return [...assignedRows, ...fallbackRows];
  }, [students, batches, enrollments, attendanceMap]);

  // Courses list
  const courses = useMemo(() => {
    const set = new Set();
    studentList.forEach(s => {
      if (s.course) set.add(s.course);
    });
    return ['All', ...Array.from(set).sort()];
  }, [studentList]);

  const batchOptions = useMemo(() => {
    const options = new Map();
    studentList.forEach(student => {
      if (!student.batchId) return;
      options.set(String(student.batchId), {
        id: String(student.batchId),
        label: `${student.batchName} · ${student.batchTime}`
      });
    });
    return Array.from(options.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [studentList]);

  const historyStudents = useMemo(() => students.map(student => {
    const studentId = String(student.student_id || student.studentId || '').trim();
    const attendanceRow = studentList.find(row => row.studentId === studentId);
    return {
      id: studentId,
      studentId,
      name: student.name || 'Student',
      phone: student.phone || '',
      course: attendanceRow?.course || '–',
      batchTime: attendanceRow?.batchTime || '–'
    };
  }), [students, studentList]);

  // Filtered students for recording table
  const filteredStudents = useMemo(() => {
    return studentList.filter(s => {
      if (courseFilter !== 'All' && s.course !== courseFilter) return false;
      if (batchFilter !== 'All' && String(s.batchId) !== batchFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const name = (s.name || '').toLowerCase();
        const phone = (s.phone || '').toLowerCase();
        const sid = String(s.studentId || '').toLowerCase();
        if (!name.includes(q) && !phone.includes(q) && !sid.includes(q)) return false;
      }
      return true;
    });
  }, [studentList, courseFilter, batchFilter, searchQuery]);

  // Status counters for the selected date
  const dayStats = useMemo(() => {
    let present = 0;
    let absent = 0;
    let leave = 0;
    let unmarked = 0;

    filteredStudents.forEach(s => {
      const record = attendanceMap[s.attendanceKey] || attendanceMap[s.legacyAttendanceKey];
      if (!record || !record.status) {
        unmarked++;
      } else if (record.status === 'Present') {
        present++;
      } else if (record.status === 'Absent') {
        absent++;
      } else if (record.status === 'Leave') {
        leave++;
      }
    });

    const totalMarked = present + absent + leave;
    const rate = totalMarked > 0 ? Math.round((present / totalMarked) * 100) : 0;

    return { total: filteredStudents.length, present, absent, leave, unmarked, totalMarked, rate };
  }, [filteredStudents, attendanceMap]);

  // Set status for single student
  const setStudentStatus = (attendanceKey, status, legacyKey) => {
    setAttendanceMap(prev => {
      const current = prev[String(attendanceKey)] || prev[String(legacyKey)] || {};
      return {
        ...prev,
        [String(attendanceKey)]: {
          ...current,
          status: current.status === status ? '' : status
        }
      };
    });
  };

  // Set remarks for single student
  const setStudentRemarks = (attendanceKey, remarks, legacyKey) => {
    setAttendanceMap(prev => ({
      ...prev,
      [String(attendanceKey)]: {
        ...(prev[String(attendanceKey)] || prev[String(legacyKey)] || {}),
        remarks
      }
    }));
  };

  // Mark all filtered students as Present
  const handleMarkAllPresent = () => {
    const updated = { ...attendanceMap };
    const recordableStudents = filteredStudents.filter(s => s.canRecord);
    recordableStudents.forEach(s => {
      updated[s.attendanceKey] = {
        ...(updated[s.attendanceKey] || updated[s.legacyAttendanceKey] || {}),
        status: 'Present'
      };
    });
    setAttendanceMap(updated);
    if (onToast) onToast(`Marked ${recordableStudents.length} students as Present`);
  };

  // Clear all marked attendance for filtered students
  const handleClearAll = () => {
    const updated = { ...attendanceMap };
    filteredStudents.forEach(s => {
      if (updated[s.attendanceKey] || updated[s.legacyAttendanceKey]) {
        updated[s.attendanceKey] = {
          ...(updated[s.attendanceKey] || updated[s.legacyAttendanceKey] || {}),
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
    const unassignedRecords = [];
    filteredStudents.forEach(s => {
      const rec = attendanceMap[s.attendanceKey] || attendanceMap[s.legacyAttendanceKey];
      if (rec && rec.status) {
        if (!s.canRecord) {
          unassignedRecords.push(s);
          return;
        }
        recordsToSave.push({
          student_id: s.studentId,
          batch_id: s.batchId,
          batch_name: s.batchName,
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
      const message = unassignedRecords.length
        ? 'Existing records are visible, but these students need a valid batch assignment before attendance can be saved.'
        : 'Please mark attendance for at least one student before saving.';
      if (onToast) onToast(message, true);
      return;
    }

    setSavingAttendance(true);
    try {
      const result = await api.recordStudentAttendance(recordsToSave);
      const errors = Array.isArray(result?.errors) ? result.errors : [];
      if (onToast) {
        const skipped = unassignedRecords.length;
        if (errors.length || skipped) {
          const details = [...errors.slice(0, 2)];
          if (skipped) details.push(`${skipped} student(s) without a valid batch were skipped.`);
          onToast(`${result?.message || 'Attendance saved.'} ${details.join(' ')}`, true);
        } else onToast(`Attendance saved for ${result?.savedCount ?? recordsToSave.length} students (${attendanceDate})`);
      }
      await loadDateAttendance(attendanceDate);
    } catch (err) {
      console.error(err);
      if (onToast) onToast(err.message || 'Failed to save attendance', true);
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
      const res = await api.getStudentAttendanceHistory(student.studentId);
      const history = res?.history || (Array.isArray(res) ? res : []);
      const stats = res?.stats || (res ? {
        total: Number(res.totalSessions || 0),
        present: Number(res.presentCount || 0),
        absent: Number(res.absentCount || 0),
        leave: Number(res.leaveCount || 0),
        percentage: Number(res.percentage || 0)
      } : null);
      setStudentHistory(history);
      setStudentHistoryStats(stats);
    } catch (err) {
      console.error(err);
      if (onToast) onToast(err.message || 'Failed to load student history.', true);
    } finally {
      setHistoryLoading(false);
    }
  };

  // Load monthly summary data
  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      const res = await api.getStudentAttendanceSummary({ month: summaryMonth });
      setSummaryData(Array.isArray(res?.students) ? res.students : []);
      setSummaryStats(res?.stats || null);
    } catch (err) {
      console.error(err);
      if (onToast) onToast(err.message || 'Failed to load attendance summary.', true);
    } finally {
      setSummaryLoading(false);
    }
  }, [summaryMonth, onToast]);

  useEffect(() => {
    if (activeTab === 'summary') {
      loadSummary();
    }
  }, [activeTab, loadSummary]);

  // Export to CSV
  const handleExportCSV = () => {
    const headers = ['Student ID', 'Student Name', 'Course', 'Batch', 'Batch Time', 'Phone', 'Date', 'Status', 'Remarks'];
    const rows = filteredStudents.map(s => {
      const rec = attendanceMap[s.attendanceKey] || attendanceMap[s.legacyAttendanceKey] || {};
      return [
        `"${String(s.studentId || '').replace(/"/g, '""')}"`,
        `"${String(s.name || '').replace(/"/g, '""')}"`,
        `"${String(s.course || '').replace(/"/g, '""')}"`,
        `"${String(s.batchName || '').replace(/"/g, '""')}"`,
        `"${String(s.batchTime || '').replace(/"/g, '""')}"`,
        `"${String(s.phone || '').replace(/"/g, '""')}"`,
        `"${String(attendanceDate).replace(/"/g, '""')}"`,
        `"${rec.status || 'Not Marked'}"`,
        `"${(rec.remarks || '').replace(/"/g, '""')}"`
      ].join(',');
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Student_Attendance_${attendanceDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (onToast) onToast('Attendance report exported to CSV');
  };

  return (
    <div className="student-attendance-page" style={{ paddingBottom: '3rem' }}>
      {/* Page Header */}
      <div className="page-head" style={{ marginBottom: '1.25rem' }}>
        <div>
          <h2>Student Attendance</h2>
          <p>Record daily student attendance by batch, manage attendance history, and review reports.</p>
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
            <div className="card section" style={{ margin: 0, padding: '1.1rem 1.25rem' }}>
              <span style={{ display: 'block', color: '#64748b', fontSize: '0.85rem' }}>Total Student Attendance</span>
              <strong style={{ display: 'block', marginTop: '0.35rem', color: '#0f172a', fontSize: '1.7rem' }}>{dayStats.total}</strong>
              <span style={{ color: '#64748b', fontSize: '0.8rem' }}>{dayStats.totalMarked} marked for {attendanceDate}</span>
            </div>
            <div className="card section" style={{ margin: 0, padding: '1.1rem 1.25rem' }}>
              <span style={{ display: 'block', color: '#64748b', fontSize: '0.85rem' }}>Overall Attendance Percentage</span>
              <strong style={{ display: 'block', marginTop: '0.35rem', color: '#047857', fontSize: '1.7rem' }}>{dayStats.rate}%</strong>
              <span style={{ color: '#64748b', fontSize: '0.8rem' }}>{dayStats.present} present of {dayStats.totalMarked} marked</span>
            </div>
          </div>
          
          {/* Top Control & Filter Bar */}
          <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.85rem', alignItems: 'end' }}>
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
                <label className="label">Batch</label>
                <select
                  className="select"
                  value={batchFilter}
                  onChange={(e) => setBatchFilter(e.target.value)}
                  style={{ width: '100%' }}
                >
                  <option value="All">All Batches</option>
                  {batchOptions.map(batch => (
                    <option key={batch.id} value={batch.id}>{batch.label}</option>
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
              <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.9rem' }}>
                <span style={{ color: '#475569' }}>Total Enrolled: <b>{dayStats.total}</b></span>
                <span style={{ color: '#047857' }}>● Present: <b>{dayStats.present}</b></span>
                <span style={{ color: '#b91c1c' }}>● Absent: <b>{dayStats.absent}</b></span>
                <span style={{ color: '#d97706' }}>● Leave: <b>{dayStats.leave}</b></span>
                <span style={{ color: '#64748b' }}>○ Unmarked: <b>{dayStats.unmarked}</b></span>
                {dayStats.totalMarked > 0 && (
                  <span style={{ padding: '3px 10px', background: '#ecfdf5', color: '#047857', borderRadius: '12px', fontWeight: 600 }}>
                    {dayStats.rate}% Attendance
                  </span>
                )}
              </div>

              {/* Batch Controls */}
              <div style={{ display: 'flex', gap: '0.6rem' }}>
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
                <table className="table mobile-card-stack" style={{ width: '100%', borderCollapse: 'collapse' }}>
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
                      const rec = attendanceMap[s.attendanceKey] || attendanceMap[s.legacyAttendanceKey] || {};
                      const currentStatus = rec.status || '';

                      return (
                        <tr
                          key={s.attendanceKey || idx}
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
                                <span style={{ fontSize: '0.78rem', color: '#64748b' }}>ID: {s.studentId}</span>
                              </div>
                            </div>
                          </td>

                          {/* Course & Batch */}
                          <td data-label="Course & Batch" style={{ padding: '0.85rem 1rem', fontSize: '0.88rem' }}>
                            <span style={{ fontWeight: 600, color: '#1e293b', display: 'block' }}>{s.course}</span>
                            <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{s.batchName} · {s.batchTime}</span>
                            {!s.canRecord && (
                              <span style={{ display: 'block', marginTop: '0.2rem', color: '#b45309', fontSize: '0.76rem' }}>
                                Assign a batch to record attendance
                              </span>
                            )}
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
                                disabled={!s.canRecord}
                                onClick={() => setStudentStatus(s.attendanceKey, 'Present', s.legacyAttendanceKey)}
                                title={s.canRecord ? 'Mark Present' : 'Assign this student to a batch first'}
                                style={{
                                  padding: '0.35rem 0.75rem',
                                  fontSize: '0.82rem',
                                  fontWeight: 600,
                                  cursor: s.canRecord ? 'pointer' : 'not-allowed',
                                  opacity: s.canRecord ? 1 : 0.55,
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
                                disabled={!s.canRecord}
                                onClick={() => setStudentStatus(s.attendanceKey, 'Absent', s.legacyAttendanceKey)}
                                title={s.canRecord ? 'Mark Absent' : 'Assign this student to a batch first'}
                                style={{
                                  padding: '0.35rem 0.75rem',
                                  fontSize: '0.82rem',
                                  fontWeight: 600,
                                  cursor: s.canRecord ? 'pointer' : 'not-allowed',
                                  opacity: s.canRecord ? 1 : 0.55,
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
                                disabled={!s.canRecord}
                                onClick={() => setStudentStatus(s.attendanceKey, 'Leave', s.legacyAttendanceKey)}
                                title={s.canRecord ? 'Mark Leave' : 'Assign this student to a batch first'}
                                style={{
                                  padding: '0.35rem 0.75rem',
                                  fontSize: '0.82rem',
                                  fontWeight: 600,
                                  cursor: s.canRecord ? 'pointer' : 'not-allowed',
                                  opacity: s.canRecord ? 1 : 0.55,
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
                              disabled={!s.canRecord}
                              placeholder="Reason / notes..."
                              value={rec.remarks || ''}
                              onChange={(e) => setStudentRemarks(s.attendanceKey, e.target.value, s.legacyAttendanceKey)}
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

              <div style={{ minWidth: '260px' }}>
                <select
                  className="select"
                  value={selectedStudentForHistory?.studentId || ''}
                  onChange={(e) => {
                    const found = historyStudents.find(s => s.studentId === e.target.value);
                    if (found) handleViewStudentHistory(found);
                  }}
                  style={{ width: '100%', fontSize: '0.9rem' }}
                >
                  <option value="">-- Choose a Student --</option>
                  {historyStudents.map(s => (
                    <option key={s.studentId} value={s.studentId}>{s.name} ({s.studentId})</option>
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
                    <div style={{ display: 'flex', gap: '1rem', marginTop: '0.35rem', fontSize: '0.85rem', color: '#475569' }}>
                      <span><b>Course:</b> {selectedStudentForHistory.course}</span>
                      <span><b>Batch:</b> {selectedStudentForHistory.batchTime}</span>
                      <span><b>Phone:</b> {selectedStudentForHistory.phone || '–'}</span>
                    </div>
                  </div>

                  {studentHistoryStats && (
                    <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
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
                    <table className="table mobile-card-stack" style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1.5px solid #e2e8f0', textAlign: 'left', fontSize: '0.85rem', color: '#475569' }}>
                          <th style={{ padding: '0.85rem 1rem' }}>Date</th>
                          <th style={{ padding: '0.85rem 1rem' }}>Batch</th>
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
                              <td data-label="Batch" style={{ padding: '0.85rem 1rem', color: '#475569', fontSize: '0.88rem' }}>
                                {item.batch_name || item.batch_time || '–'}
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
          
          {/* Month Selector Bar */}
          <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>Monthly Attendance Summary</h3>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                  Comprehensive breakdown of student presence, absence, and attendance percentages for {summaryMonth}.
                </p>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                <label className="label" style={{ margin: 0 }}>Select Month:</label>
                <input
                  type="month"
                  className="input"
                  value={summaryMonth}
                  onChange={(e) => setSummaryMonth(e.target.value)}
                  style={{ fontWeight: 600 }}
                />
              </div>
            </div>
          </div>

          {summaryStats && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '1rem' }}>
              <div className="card section" style={{ margin: 0, padding: '1rem 1.15rem' }}>
                <span style={{ display: 'block', color: '#64748b', fontSize: '0.82rem' }}>Attendance Records</span>
                <strong style={{ display: 'block', marginTop: '0.3rem', fontSize: '1.4rem' }}>{summaryStats.totalSessions}</strong>
              </div>
              <div className="card section" style={{ margin: 0, padding: '1rem 1.15rem' }}>
                <span style={{ display: 'block', color: '#64748b', fontSize: '0.82rem' }}>Overall Attendance</span>
                <strong style={{ display: 'block', marginTop: '0.3rem', color: '#047857', fontSize: '1.4rem' }}>{summaryStats.percentage}%</strong>
              </div>
              <div className="card section" style={{ margin: 0, padding: '1rem 1.15rem' }}>
                <span style={{ display: 'block', color: '#64748b', fontSize: '0.82rem' }}>Students Attended</span>
                <strong style={{ display: 'block', marginTop: '0.3rem', fontSize: '1.4rem' }}>{summaryStats.distinctStudents}</strong>
              </div>
            </div>
          )}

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
                <table className="table mobile-card-stack" style={{ width: '100%', borderCollapse: 'collapse' }}>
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
                        <tr key={`${row.student_id}-${row.batch_id || 'legacy'}-${idx}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td data-label="Student Name" data-card-primary style={{ padding: '0.85rem 1rem' }}>
                            <b style={{ color: '#0f172a' }}>{row.student_name}</b>
                            <span style={{ fontSize: '0.78rem', color: '#64748b', display: 'block' }}>ID: {row.student_id}</span>
                          </td>
                          <td data-label="Course" style={{ padding: '0.85rem 1rem', color: '#334155', fontSize: '0.88rem' }}>
                            {row.course || '–'}
                            {row.batch_name ? <span style={{ display: 'block', color: '#64748b', fontSize: '0.78rem' }}>{row.batch_name}</span> : null}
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
                                const s = historyStudents.find(st => st.studentId === String(row.student_id));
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

