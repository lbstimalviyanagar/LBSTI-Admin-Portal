import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import api from '../services/api';
import Icon from '../components/Icons';
import Modal from '../components/Modal';
import { useTableSort } from '../hooks/useTableSort';
import { SortableTh } from '../components/SortableHeader';
import {
  getBatchSeatCountShared,
  getBatchRosterTokensShared,
  computeFacultyUtilization
} from '../utils/kpis';
import {
  BATCH_LEVELS,
  composeBatchName,
  isPlaceholderBatchName,
  getBatchStatusMeta
} from '../utils/batchNaming';

/**
 * Parses any time slot string into minutes from midnight (0 - 1439).
 * Evaluates chronological order accurately for 12-hour AM/PM formats
 * (e.g., '06:00 AM - 07:00 AM' -> 360, '07:00 AM' -> 420, '12:00 PM' -> 720, '01:00 PM' -> 780).
 */
export function parseTimeSlotMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return 9999;

  // Extract start time part (e.g. "06:00 AM" from "06:00 AM - 07:00 AM" or "06:00 AM to 07:00 AM")
  const startPart = timeStr.split(/[-–—]|to/i)[0].trim();
  const match = startPart.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!match) return 9999;

  let hours = parseInt(match[1], 10);
  const minutes = match[2] ? parseInt(match[2], 10) : 0;
  let meridian = match[3] ? match[3].toUpperCase() : null;

  if (!meridian) {
    const fullMeridian = timeStr.match(/\b(am|pm)\b/i);
    if (fullMeridian) meridian = fullMeridian[1].toUpperCase();
  }

  if (meridian === 'PM' && hours < 12) {
    hours += 12;
  } else if (meridian === 'AM' && hours === 12) {
    hours = 0;
  }

  return hours * 60 + minutes;
}

/**
 * Sorts a batch array strictly chronologically by time slot, with stable tie-breaking.
 */
export function sortBatchesChronologically(list) {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const timeA = parseTimeSlotMinutes(a?.batch_time);
    const timeB = parseTimeSlotMinutes(b?.batch_time);
    if (timeA !== timeB) return timeA - timeB;
    const courseA = String(a?.course_name || '');
    const courseB = String(b?.course_name || '');
    const cComp = courseA.localeCompare(courseB, undefined, { sensitivity: 'base' });
    if (cComp !== 0) return cComp;
    return String(a?.id || '').localeCompare(String(b?.id || ''), undefined, { numeric: true });
  });
}

function getBatchStudentCount(batch) {
  return getBatchSeatCountShared(batch);
}

function getBatchStudentRoster(batch) {
  return getBatchRosterTokensShared(batch);
}

function getBatchPresentation(batch) {
  const course = String(batch?.course_name || '').trim();
  const topic = String(batch?.topic || '').trim();
  const batchName = String(batch?.batch_name || '').trim();
  const isCustomBatchName =
    batchName !== '' &&
    batchName.toLowerCase() !== course.toLowerCase() &&
    !batchName.toLowerCase().startsWith(`${course.toLowerCase()} (`);

  let primaryTitle = course || 'Batch';
  let secondaryTag = '';
  let topicNote = '';

  if (topic !== '') {
    if (topic.length > 45 && isCustomBatchName) {
      primaryTitle = batchName;
      topicNote = topic;
    } else {
      primaryTitle = topic;
      if (isCustomBatchName && batchName.toLowerCase() !== topic.toLowerCase()) {
        secondaryTag = batchName;
      }
    }
  } else if (isCustomBatchName) {
    primaryTitle = batchName;
  }

  const courseLabel =
    course && primaryTitle.toLowerCase() !== course.toLowerCase()
      ? course
      : '';

  return { primaryTitle, secondaryTag, courseLabel, topicNote };
}

export default function BatchesPage({ user, users = [], enrollments = [], enquiries = [], onToast, quickAction = null, onConsumeQuickAction = null }) {
  const isAdmin = user?.role === 'admin';
  const isTeacher = user?.role === 'teacher';
  const canManageAny = isAdmin || isTeacher;

  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState(null);
  const [savingBatch, setSavingBatch] = useState(false);
  const [filterOptions, setFilterOptions] = useState({ courses: [], faculty: [] });

  // Delete Confirmation Modal State
  const [batchToDelete, setBatchToDelete] = useState(null);
  const [deletingBatch, setDeletingBatch] = useState(false);

  // View Mode: 'routine' (Master Routine table) vs 'cards' (Responsive Cards view)
  const [viewMode, setViewMode] = useState('routine');

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState('All');
  const [topicFilter, setTopicFilter] = useState('All');
  const [facultyFilter, setFacultyFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');

  // Pagination State
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Unscheduled slots view toggle
  const [showUnscheduled, setShowUnscheduled] = useState(true);

  // Form State
  const [formData, setFormData] = useState({
    batchName: '',
    batchTime: '',
    instructorId: '',
    courseName: '',
    batchLevel: 'Foundation',
    customBatchName: false,
    topic: '',
    studentCount: 0,
    students: '',
    status: 'Upcoming',
    date: new Date().toISOString().slice(0, 10)
  });

  // Master institute routine time slots (08:00 AM to 09:00 PM)
  const timeSlots = [
    '08:00 AM - 09:00 AM',
    '09:00 AM - 10:00 AM',
    '10:00 AM - 11:00 AM',
    '11:00 AM - 12:00 PM',
    '12:00 PM - 01:00 PM',
    '01:00 PM - 02:00 PM',
    '02:00 PM - 03:00 PM',
    '03:00 PM - 04:00 PM',
    '04:00 PM - 05:00 PM',
    '05:00 PM - 06:00 PM',
    '06:00 PM - 07:00 PM',
    '07:00 PM - 08:00 PM',
    '08:00 PM - 09:00 PM'
  ];

  // Calculate Last Updated status indicator for a slot
  const formatSlotLastUpdated = (slotBatches) => {
    if (!slotBatches || slotBatches.length === 0) {
      return 'Last Updated: Routine Active';
    }

    const timestamps = slotBatches
      .map(b => b.updated_at || b.created_at)
      .filter(Boolean)
      .map(t => new Date(String(t).replace(' ', 'T')).getTime())
      .filter(t => !isNaN(t));

    if (timestamps.length === 0) {
      return 'Last Updated: Today';
    }

    const latestTime = Math.max(...timestamps);
    const now = Date.now();
    const diffMinutes = Math.floor((now - latestTime) / (1000 * 60));

    if (diffMinutes < 0 || diffMinutes < 15) {
      return 'Last Updated: Just now';
    }
    if (diffMinutes < 60) {
      return `Last Updated: ${diffMinutes} Mins Ago`;
    }
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours === 1) {
      return 'Last Updated: 1 Hour Ago';
    }
    if (diffHours < 24) {
      return `Last Updated: ${diffHours} Hours Ago`;
    }
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) {
      return 'Last Updated: Yesterday';
    }
    return `Last Updated: ${diffDays} Days Ago`;
  };

  const loadBatches = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await api.getBatches();
      if (!Array.isArray(data)) throw new Error("The server returned an invalid batch list.");
      setBatches(sortBatchesChronologically(data.map(batch => ({
        ...batch,
        student_count: getBatchStudentCount(batch)
      }))));
    } catch (err) {
      console.error("Unable to load batches:", err);
      setBatches([]);
      setLoadError(err.message || "Couldn't load batches from the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBatches();

    const interval = setInterval(() => {
      loadBatches();
    }, 30000);

    const handleFocus = () => {
      loadBatches();
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [loadBatches]);

  // Load filter options dynamically from backend API on mount
  useEffect(() => {
    let isMounted = true;
    if (typeof api.getBatchFilterOptions === 'function') {
      api.getBatchFilterOptions()
        .then(res => {
          if (isMounted && res && typeof res === 'object') {
            setFilterOptions(res);
          }
        })
        .catch(() => {});
    }
    return () => { isMounted = false; };
  }, []);

  // Dynamically extract unique course options
  const courseOptions = useMemo(() => {
    const set = new Set();
    if (Array.isArray(filterOptions?.courses)) {
      filterOptions.courses.forEach(c => {
        if (c && typeof c === 'string' && c.trim()) set.add(c.trim());
      });
    }
    batches.forEach(b => {
      if (b.course_name && b.course_name.trim()) set.add(b.course_name.trim());
    });
    if (Array.isArray(enrollments)) {
      enrollments.forEach(e => {
        if (e.course && typeof e.course === 'string' && e.course.trim()) set.add(e.course.trim());
      });
    }
    if (Array.isArray(enquiries)) {
      enquiries.forEach(e => {
        if (e.course && typeof e.course === 'string' && e.course.trim()) set.add(e.course.trim());
      });
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [batches, enrollments, enquiries, filterOptions]);

  const topicOptions = useMemo(() => {
    const topics = new Set();
    batches.forEach(batch => {
      const topic = String(batch.topic || '').trim();
      if (topic) topics.add(topic);
    });
    return Array.from(topics).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [batches]);

  // Dynamically extract unique faculty options
  const facultyOptions = useMemo(() => {
    const set = new Set();
    if (Array.isArray(filterOptions?.faculty)) {
      filterOptions.faculty.forEach(f => {
        const name = typeof f === 'string' ? f : (f.name || f.fullName);
        if (name && name.trim() && name.trim().toLowerCase() !== 'unassigned') {
          set.add(name.trim());
        }
      });
    }
    if (Array.isArray(users)) {
      users.forEach(u => {
        const name = (u.fullName || u.full_name || u.username || '').trim();
        if (name && name.toLowerCase() !== 'unassigned') {
          set.add(name);
        }
      });
    }
    batches.forEach(b => {
      const name = (b.instructor_name || '').trim();
      if (name && name.toLowerCase() !== 'unassigned') {
        set.add(name);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [batches, users, filterOptions]);

  // Canonical Course Master options for Create/Edit naming consistency
  const canonicalCourseOptions = useMemo(() => {
    const canon = Array.isArray(filterOptions?.canonicalCourses)
      ? filterOptions.canonicalCourses.filter(c => c && typeof c === 'string' && c.trim()).map(c => c.trim())
      : [];
    if (canon.length > 0) return Array.from(new Set(canon)).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return courseOptions;
  }, [filterOptions, courseOptions]);

  // Detect whether any search/filter is active
  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
    courseFilter !== 'All' ||
    topicFilter !== 'All' ||
    facultyFilter !== 'All' ||
    statusFilter !== 'All'
  );

  // Multi-field dynamic filtering
  const filteredBatches = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

    return batches.filter(batch => {
      // 1. Course Filter
      if (courseFilter !== 'All') {
        if ((batch.course_name || '').trim().toLowerCase() !== courseFilter.toLowerCase()) {
          return false;
        }
      }

      // 2. Topic Filter
      if (topicFilter !== 'All') {
        if ((batch.topic || '').trim().toLowerCase() !== topicFilter.toLowerCase()) {
          return false;
        }
      }

      // 3. Faculty Filter (including Unassigned)
      if (facultyFilter !== 'All') {
        if (facultyFilter === 'Unassigned') {
          const hasAssigned = Boolean(
            batch.instructor_name &&
            batch.instructor_name.trim() !== '' &&
            batch.instructor_name.trim().toLowerCase() !== 'unassigned' &&
            batch.instructor_id
          );
          if (hasAssigned) return false;
        } else {
          const bInst = (batch.instructor_name || '').trim().toLowerCase();
          const selInst = facultyFilter.trim().toLowerCase();
          const matchByName = bInst === selInst;
          const matchById = users?.some(u => 
            (u.fullName || u.full_name || u.username || '').trim().toLowerCase() === selInst &&
            Number(u.id) === Number(batch.instructor_id)
          );
          if (!matchByName && !matchById) return false;
        }
      }

      // 4. Status Filter (supports EmptyRoster special audit filter)
      if (statusFilter !== 'All') {
        if (statusFilter === 'EmptyRoster') {
          const isOngoingEmpty = String(batch.status || '').trim().toLowerCase() === 'ongoing' && getBatchStudentCount(batch) === 0;
          if (!isOngoingEmpty) return false;
        } else if ((batch.status || '').toLowerCase() !== statusFilter.toLowerCase()) {
          return false;
        }
      }

      // 5. Search Bar Filter
      if (tokens.length > 0) {
        const bName = String(batch.batch_name || '').toLowerCase();
        const course = String(batch.course_name || '').toLowerCase();
        const topic = String(batch.topic || '').toLowerCase();
        const instructor = String(batch.instructor_name || 'unassigned').toLowerCase();
        const time = String(batch.batch_time || '').toLowerCase();
        const status = String(batch.status || '').toLowerCase();
        const students = String(batch.students || '').toLowerCase();
        const combined = `${bName} ${course} ${topic} ${instructor} ${time} ${status} ${students}`;

        const allTokensMatch = tokens.every(token => combined.includes(token));
        if (!allTokensMatch) return false;
      }

      return true;
    });
  }, [batches, courseFilter, topicFilter, facultyFilter, statusFilter, searchQuery, users]);

  // All time slots
  const allTimeSlots = useMemo(() => {
    const slotSet = new Set(timeSlots);
    batches.forEach(b => {
      if (b.batch_time && typeof b.batch_time === 'string' && b.batch_time.trim()) {
        slotSet.add(b.batch_time.trim());
      }
    });
    return Array.from(slotSet).sort((a, b) => {
      const minA = parseTimeSlotMinutes(a);
      const minB = parseTimeSlotMinutes(b);
      if (minA !== minB) return minA - minB;
      return a.localeCompare(b, undefined, { numeric: true });
    });
  }, [batches, timeSlots]);

  // Sorting state for Batches table
  const {
    sortKey: batchSortKey,
    sortDirection: batchSortDir,
    handleSort: handleBatchSort,
    resetSort: resetBatchSort,
    sortList: sortBatches
  } = useTableSort({ key: null, direction: null });

  const isSortingActive = Boolean(batchSortKey && batchSortDir);
  const isCustomView = hasActiveFilters || isSortingActive || viewMode === 'cards';

  // Custom getters for sorting
  const batchCustomGetters = useMemo(() => ({
    batch_time: (b) => parseTimeSlotMinutes(b.batch_time),
    student_count: (b) => (b.student_count != null ? Number(b.student_count) : 0),
    instructor_name: (b) => b.instructor_name || 'Unassigned',
    batch_name: (b) => getBatchPresentation(b).primaryTitle
  }), []);

  const sortedBatches = useMemo(() => {
    if (!batchSortKey) {
      return sortBatchesChronologically(filteredBatches);
    }
    return sortBatches(filteredBatches, batchCustomGetters);
  }, [filteredBatches, batchSortKey, sortBatches, batchCustomGetters]);

  const statusCounts = useMemo(() => batches.reduce((counts, batch) => {
    const status = String(batch.status || '').trim().toLowerCase();
    if (status === 'ongoing') {
      counts.ongoing += 1;
      if (getBatchStudentCount(batch) === 0) counts.emptyRoster += 1;
    }
    if (status === 'upcoming') counts.upcoming += 1;
    if (status === 'completed') counts.completed += 1;
    if (status === 'draft') counts.draft += 1;
    if (status === 'inactive') counts.inactive += 1;
    return counts;
  }, { ongoing: 0, upcoming: 0, completed: 0, draft: 0, inactive: 0, emptyRoster: 0 }), [batches]);

  const teacherCards = useMemo(() => {
    return computeFacultyUtilization(filteredBatches, users)
      .filter(row => row.id != null)
      .sort((a, b) => a.teacher.localeCompare(b.teacher, undefined, { sensitivity: 'base' }));
  }, [filteredBatches, users]);

  // Bar graph data: number of students taught by each teacher, categorized by their respective batches
  const teacherBatchChart = useMemo(() => {
    const teacherMap = new Map();
    const batchLabels = [];
    const seenBatchKeys = new Set();

    filteredBatches.forEach((batch, idx) => {
      const teacherName = String(batch.instructor_name || 'Unassigned').trim() || 'Unassigned';
      const batchLabel = batch.batch_code
        ? `${batch.batch_code} (${batch.course_name || batch.batch_name || ''})`
        : (batch.batch_name || batch.course_name || `Batch ${batch.id || idx + 1}`);
      const count = getBatchStudentCount(batch);

      if (!teacherMap.has(teacherName)) {
        teacherMap.set(teacherName, { teacher: teacherName, totalStudents: 0 });
      }
      const entry = teacherMap.get(teacherName);
      entry[batchLabel] = (entry[batchLabel] || 0) + count;
      entry.totalStudents += count;

      if (!seenBatchKeys.has(batchLabel)) {
        seenBatchKeys.add(batchLabel);
        batchLabels.push(batchLabel);
      }
    });

    const data = Array.from(teacherMap.values()).sort((a, b) => b.totalStudents - a.totalStudents);
    return { data, batchLabels };
  }, [filteredBatches]);

  const clearFilters = () => {
    setSearchQuery('');
    setCourseFilter('All');
    setTopicFilter('All');
    setFacultyFilter('All');
    setStatusFilter('All');
    resetBatchSort();
    setPage(1);
  };

  const totalCount = isCustomView
    ? sortedBatches.length
    : (showUnscheduled ? allTimeSlots.length : batches.length);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * pageSize;

  const [isViewOnly, setIsViewOnly] = useState(false);

  // Role-based permissions: Admins and Teachers can manage batches
  const canEditBatch = () => isAdmin || isTeacher;
  const canDeleteBatch = () => isAdmin || isTeacher;

  // Modal open handlers
  const openNewBatch = (timeSlot = '') => {
    setEditingBatch(null);
    setIsViewOnly(false);
    const defaultCourse = canonicalCourseOptions[0] || '';
    const defaultTime = timeSlot || (timeSlots[0] || '09:00 AM - 10:00 AM');
    const defaultLevel = 'Foundation';
    setFormData({
      batchName: composeBatchName({ courseName: defaultCourse, batchLevel: defaultLevel, batchTime: defaultTime }),
      batchTime: defaultTime,
      instructorId: isAdmin ? '' : (user?.id || ''),
      courseName: defaultCourse,
      batchLevel: defaultLevel,
      customBatchName: false,
      topic: '',
      studentCount: 0,
      students: '',
      status: 'Upcoming',
      date: new Date().toISOString().slice(0, 10)
    });
    setIsModalOpen(true);
  };

  useEffect(() => {
    if (quickAction?.type === 'batch') {
      openNewBatch();
      if (onConsumeQuickAction) onConsumeQuickAction();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction]);

  const [batchStudentsModal, setBatchStudentsModal] = useState({ open: false, loading: false, batch: null, students: [], error: '' });

  const openBatchStudentsModal = async (batch) => {
    setBatchStudentsModal({ open: true, loading: true, batch, students: [], error: '' });
    try {
      const res = await api.getBatchStudents(batch.id);
      setBatchStudentsModal({
        open: true,
        loading: false,
        batch: res?.batch || batch,
        students: Array.isArray(res?.students) ? res.students : [],
        error: ''
      });
    } catch (err) {
      setBatchStudentsModal({
        open: true,
        loading: false,
        batch,
        students: [],
        error: err.message || 'Failed to load batch students.'
      });
    }
  };

  const openViewBatch = (batch) => {
    setEditingBatch(batch);
    setIsViewOnly(true);
    setFormData({
      batchName: batch.batch_name || batch.topic || '',
      batchTime: batch.batch_time || '',
      instructorId: batch.instructor_id != null ? String(batch.instructor_id) : '',
      courseName: batch.course_name || '',
      batchLevel: batch.batch_level || '',
      customBatchName: true,
      topic: batch.topic || '',
      studentCount: batch.student_count != null ? batch.student_count : 0,
      students: batch.students || '',
      status: batch.status || 'Upcoming',
      date: batch.date ? String(batch.date).split('T')[0] : new Date().toISOString().slice(0, 10)
    });
    setIsModalOpen(true);
  };

  useEffect(() => {
    if (quickAction?.type === 'batch') {
      openNewBatch();
      if (onConsumeQuickAction) onConsumeQuickAction();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction]);

  const openEditBatch = (batch) => {
    setEditingBatch(batch);
    setIsViewOnly(false);
    setFormData({
      batchName: batch.batch_name || batch.topic || '',
      batchTime: batch.batch_time || '',
      instructorId: batch.instructor_id != null ? String(batch.instructor_id) : '',
      courseName: batch.course_name || '',
      batchLevel: batch.batch_level || '',
      customBatchName: Boolean(batch.batch_name),
      topic: batch.topic || '',
      studentCount: batch.student_count != null ? batch.student_count : 0,
      students: batch.students || '',
      status: batch.status || 'Upcoming',
      date: batch.date ? String(batch.date).split('T')[0] : new Date().toISOString().slice(0, 10)
    });
    setIsModalOpen(true);
  };

  useEffect(() => {
    if (quickAction?.type === 'batch') {
      openNewBatch();
      if (onConsumeQuickAction) onConsumeQuickAction();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction]);

  // Submit Add or Edit
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.batchTime) {
      onToast('Please select a time slot.', true);
      return;
    }
    if (!formData.courseName) {
      onToast('Please provide a course name.', true);
      return;
    }

    setSavingBatch(true);
    try {
      const composed = composeBatchName({
        courseName: formData.courseName,
        batchLevel: formData.batchLevel,
        batchTime: formData.batchTime
      });
      const resolvedBatchName = formData.customBatchName && formData.batchName.trim()
        ? formData.batchName.trim()
        : (composed || formData.batchName.trim() || formData.topic.trim() || `${formData.courseName} (${formData.batchTime})`);
      const payload = {
        batchName: resolvedBatchName,
        batchTime: formData.batchTime.trim(),
        courseName: formData.courseName.trim(),
        batchLevel: (formData.batchLevel || '').trim(),
        topic: formData.topic.trim() || resolvedBatchName,
        instructorId: formData.instructorId ? Number(formData.instructorId) : null,
        studentCount: getBatchStudentCount({ students: formData.students, student_count: formData.studentCount }),
        students: formData.students.trim(),
        status: formData.status,
        date: formData.date
      };

      if (editingBatch) {
        await api.updateBatch(editingBatch.id, payload);
        onToast('Batch updated successfully.');
      } else {
        await api.createBatch(payload);
        onToast('New batch created successfully.');
      }

      setIsModalOpen(false);
      await loadBatches();
    } catch (err) {
      onToast(err.message || 'Failed to save batch.', true);
    } finally {
      setSavingBatch(false);
    }
  };

  // Delete Confirmation flow
  const promptDeleteBatch = (batch) => {
    setBatchToDelete(batch);
  };

  const confirmDeleteBatch = async () => {
    if (!batchToDelete) return;
    setDeletingBatch(true);
    try {
      const res = await api.deleteBatch(batchToDelete.id);
      onToast(res?.message || 'Batch moved to Inactive (history preserved).');
      setBatchToDelete(null);
      await loadBatches();
    } catch (err) {
      onToast(err.message || 'Failed to archive batch.', true);
    } finally {
      setDeletingBatch(false);
    }
  };

  return (
    <div className="page-section">
      {/* Page Header */}
      <div className="page-head" style={{ flexWrap: 'wrap', gap: '14px' }}>
        <div>
          <h2>Daily Batch Management</h2>
          <p>Schedule, manage, edit, and monitor active training batches and assigned faculty.</p>
        </div>

        <div className="controls" style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          {/* View Mode Toggle: Grid vs Cards */}
          <div
            className="segmented-control"
            style={{
              display: 'inline-flex',
              background: '#f1f5f9',
              borderRadius: '8px',
              padding: '3px',
              border: '1px solid #e2e8f0'
            }}
          >
            <button
              type="button"
              className={`btn sm ${viewMode === 'routine' ? 'active' : ''}`}
              onClick={() => setViewMode('routine')}
              style={{
                background: viewMode === 'routine' ? '#fff' : 'transparent',
                fontWeight: viewMode === 'routine' ? 700 : 500,
                color: viewMode === 'routine' ? '#1e293b' : '#64748b',
                boxShadow: viewMode === 'routine' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                border: 'none',
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '0.82rem'
              }}
              title="Table view with time slots"
            >
              Routine Table
            </button>
            <button
              type="button"
              className={`btn sm ${viewMode === 'cards' ? 'active' : ''}`}
              onClick={() => setViewMode('cards')}
              style={{
                background: viewMode === 'cards' ? '#fff' : 'transparent',
                fontWeight: viewMode === 'cards' ? 700 : 500,
                color: viewMode === 'cards' ? '#1e293b' : '#64748b',
                boxShadow: viewMode === 'cards' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                border: 'none',
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '0.82rem'
              }}
              title="Responsive Cards View"
            >
              Cards View
            </button>
          </div>

          {/* Add Batch Button (Accessible to Admin and Teachers) */}
          {canManageAny && (
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => openNewBatch()}
              title="Schedule a new training batch"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <span className="ic"><Icon name="plus" size={16} /></span>
              Add Batch
            </button>
          )}

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              background: 'var(--card)',
              border: '1px solid var(--line)',
              borderRadius: '8px',
              fontSize: '0.82rem',
              color: 'var(--muted)',
              fontWeight: '600'
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: '#10b981',
                boxShadow: '0 0 0 3px rgba(16, 185, 129, 0.2)'
              }}
            />
            {batches.length} Total Batches
          </div>
        </div>
      </div>

      {loadError && (
        <div className="banner" role="alert">
          <div>
            <b>Couldn't load batches</b>
            <span>{loadError}</span>
          </div>
          <button className="btn" type="button" onClick={loadBatches}>Try again</button>
        </div>
      )}

      <div className="compact-kpi-strip" role="region" aria-label="Batch status summary">
        {[
          { status: 'Ongoing', label: 'Ongoing Batches', count: statusCounts.ongoing, color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
          { status: 'Upcoming', label: 'Upcoming Batches', count: statusCounts.upcoming, color: '#a16207', bg: '#fffbeb', border: '#fde68a' },
          { status: 'Completed', label: 'Completed Batches', count: statusCounts.completed, color: '#475569', bg: '#f8fafc', border: '#cbd5e1' },
          { status: 'Draft', label: 'Draft / Placeholder', count: statusCounts.draft, color: '#6b21a8', bg: '#faf5ff', border: '#d8b4fe' },
          { status: 'Inactive', label: 'Inactive / Archived', count: statusCounts.inactive, color: '#64748b', bg: '#f1f5f9', border: '#cbd5e1' },
          ...(statusCounts.emptyRoster > 0
            ? [{ status: 'EmptyRoster', label: 'Empty Roster (Ongoing)', count: statusCounts.emptyRoster, color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' }]
            : [])
        ].map(card => {
          const isSelected = statusFilter === card.status;
          return (
            <button
              key={card.status}
              type="button"
              className="compact-kpi-chip"
              aria-pressed={isSelected}
              aria-label={`Filter ${card.label.toLowerCase()}, ${card.count} total`}
              onClick={() => {
                setStatusFilter(current => current === card.status ? 'All' : card.status);
                setPage(1);
              }}
              style={{
                background: card.bg,
                borderColor: isSelected ? card.color : card.border,
                boxShadow: isSelected ? `0 0 0 2px ${card.border}` : undefined
              }}
            >
              <div className="ck-meta">
                <div className="ck-label" style={{ color: card.color }}>{card.label}</div>
                <div className="ck-val" style={{ color: card.color }}>{card.count}</div>
              </div>
              <span className="ck-ico" style={{ background: '#fff', color: card.color }}><Icon name="layers" size={16} /></span>
            </button>
          );
        })}
      </div>

      <div className="card section" style={{ margin: '0 0 1.25rem', padding: '1.1rem 1.25rem' }}>
        <div style={{ marginBottom: '1rem' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Teacher Overview</h3>
          <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: '0.84rem' }}>
            Unique students, assigned batches, and courses or topics for each teacher. Results follow the selected filters.
          </p>
        </div>
        {loading && batches.length === 0 ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--muted)' }}>Loading teacher data...</div>
        ) : batches.length === 0 ? (
          <div style={{ padding: '1.25rem', textAlign: 'center', color: 'var(--muted)' }}>No batch data is available yet.</div>
        ) : teacherCards.length === 0 ? (
          <div style={{ padding: '1.25rem', textAlign: 'center', color: 'var(--muted)' }}>
            No assigned teacher data matches the selected filters.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))', gap: '12px' }}>
            {teacherCards.map(teacher => (
              <article
                key={teacher.id}
                style={{
                  minWidth: 0,
                  border: '1px solid var(--line)',
                  borderRadius: '9px',
                  padding: '14px',
                  background: 'var(--card)'
                }}
              >
                <h4 style={{ margin: '0 0 12px', color: '#0f172a', fontSize: '1rem', overflowWrap: 'anywhere' }}>
                  {teacher.teacher}
                </h4>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px', marginBottom: '12px' }}>
                  {[
                    { label: 'Total students', value: teacher.students },
                    { label: 'Total batches', value: teacher.batches }
                  ].map(stat => (
                    <div key={stat.label} style={{ minWidth: 0, borderRadius: '7px', padding: '10px', background: 'var(--bg, #f8fafc)' }}>
                      <div style={{ color: 'var(--muted)', fontSize: '0.76rem' }}>{stat.label}</div>
                      <div style={{ marginTop: '3px', color: '#0f172a', fontWeight: 700, fontSize: '1.25rem' }}>{stat.value}</div>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'grid', gap: '8px', fontSize: '0.82rem', overflowWrap: 'anywhere' }}>
                  <div>
                    <strong style={{ color: '#334155' }}>Courses: </strong>
                    <span style={{ color: 'var(--muted)' }}>{teacher.courses.join(', ') || 'None'}</span>
                  </div>
                  <div>
                    <strong style={{ color: '#334155' }}>Topics: </strong>
                    <span style={{ color: 'var(--muted)' }}>{teacher.topics.join(', ') || 'None'}</span>
                  </div>
                </div>
                {teacher.batchesWithoutRoster > 0 && (
                  <p style={{ margin: '10px 0 0', color: 'var(--muted)', fontSize: '0.75rem' }}>
                    {teacher.batchesWithoutRoster} assigned {teacher.batchesWithoutRoster === 1 ? 'batch has' : 'batches have'} no student roster; only identifiable roster entries are counted.
                  </p>
                )}
              </article>
            ))}
          </div>
        )}

        {teacherBatchChart.data.length > 0 && (
          <div style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--line)' }}>
            <div style={{ marginBottom: '0.75rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#0f172a' }}>
                Students Taught per Teacher (Categorized by Batch)
              </h4>
              <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: 'var(--muted)' }}>
                Stacked breakdown by batch ID &amp; course. Updates automatically with batch changes and filters.
              </p>
            </div>
            <div style={{ width: '100%', overflowX: 'auto' }}>
              <div style={{ width: `max(100%, ${teacherBatchChart.data.length * 130}px)`, height: 320 }}>
                <ResponsiveContainer>
                  <BarChart data={teacherBatchChart.data} margin={{ top: 10, right: 20, left: 4, bottom: 24 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="teacher" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} width={40} />
                    <Tooltip />
                    {teacherBatchChart.batchLabels.length <= 12 && <Legend />}
                    {teacherBatchChart.batchLabels.map((bLabel, i) => {
                      const palette = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#6366f1', '#14b8a6', '#f97316', '#84cc16'];
                      return (
                        <Bar
                          key={bLabel}
                          dataKey={bLabel}
                          stackId="teacherBatches"
                          fill={palette[i % palette.length]}
                          maxBarSize={54}
                        />
                      );
                    })}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="card table-container">
        {/* Dynamic Search & Collapsible Filters Toolbar */}
        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
          <div className="unified-toolbar" style={{ marginBottom: filtersOpen ? '10px' : 0 }}>
            <div className="search" style={{ flex: '1 1 220px' }}>
              <span className="si"><Icon name="search" size={17} /></span>
              <input
                className="input"
                type="search"
                placeholder="Search batch name, course, topic, faculty, slot..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                autoComplete="off"
                aria-label="Search batches"
              />
            </div>

            <button
              type="button"
              className={`btn sm ${(filtersOpen || courseFilter !== 'All' || topicFilter !== 'All' || facultyFilter !== 'All' || statusFilter !== 'All') ? 'primary' : ''}`}
              onClick={() => setFiltersOpen((prev) => !prev)}
              aria-expanded={filtersOpen}
            >
              <Icon name="filter" size={15} />
              <span>Filters{(() => {
                const n = [courseFilter, topicFilter, facultyFilter, statusFilter].filter((v) => v !== 'All').length;
                return n > 0 ? ` (${n})` : '';
              })()}</span>
            </button>

            {(hasActiveFilters || isSortingActive) && (
              <button
                className="btn sm"
                type="button"
                onClick={clearFilters}
                title="Clear all search, filters, and sorting"
              >
                <Icon name="x" size={14} /> Clear
              </button>
            )}

            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.82rem', color: 'var(--muted)', fontWeight: 600 }}>
                {isCustomView
                  ? `${sortedBatches.length} / ${batches.length} batches`
                  : `${batches.length} batches`}
              </span>
              {canManageAny && (
                <button className="btn primary sm" type="button" onClick={() => openNewBatch()}>
                  <Icon name="plus" size={14} /> New Batch
                </button>
              )}

            <button
              className="btn sm icon-btn"
              type="button"
              onClick={loadBatches}
              title="Refresh latest batches from server"
              disabled={loading}
              aria-label="Refresh"
            >
              <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={15} /></span>
            </button>
          </div>
          </div>

          {filtersOpen && (
            <div className="collapsible-filters-panel" style={{ marginBottom: 0 }}>
              <div className="fl">
                <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569' }}>Course</label>
                <select
                  className="select"
                  value={courseFilter}
                  onChange={(e) => {
                    setCourseFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by course"
                >
                  <option value="All">All Courses</option>
                  {courseOptions.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="fl">
                <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569' }}>Topic</label>
                <select
                  className="select"
                  value={topicFilter}
                  onChange={(e) => {
                    setTopicFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by topic"
                >
                  <option value="All">All Topics</option>
                  {topicOptions.map(topic => (
                    <option key={topic} value={topic}>{topic}</option>
                  ))}
                </select>
              </div>
              <div className="fl">
                <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569' }}>Faculty</label>
                <select
                  className="select"
                  value={facultyFilter}
                  onChange={(e) => {
                    setFacultyFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by faculty"
                >
                  <option value="All">All Faculty</option>
                  <option value="Unassigned">Unassigned</option>
                  {facultyOptions.map(f => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </div>
              <div className="fl">
                <label style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569' }}>Status</label>
                <select
                  className="select"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by status"
                >
                  <option value="All">All Statuses</option>
                  <option value="Ongoing">Ongoing</option>
                  <option value="Upcoming">Upcoming</option>
                  <option value="Completed">Completed</option>
                  <option value="Draft">Draft</option>
                  <option value="Inactive">Inactive</option>
                  <option value="EmptyRoster">Empty Roster (Ongoing)</option>
                </select>
              </div>
              {!isCustomView && viewMode === 'routine' && (
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    fontSize: '0.82rem',
                    color: '#334155',
                    cursor: 'pointer',
                    userSelect: 'none',
                    paddingBottom: '6px'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={showUnscheduled}
                    onChange={e => {
                      setShowUnscheduled(e.target.checked);
                      setPage(1);
                    }}
                  />
                  Show empty routine slots
                </label>
              )}
            </div>
          )}
        </div>

        {/* ============================================================ */}
        {/* VIEW 1: Responsive Cards View (Ideal for mobile & touch)    */}
        {/* ============================================================ */}
        {viewMode === 'cards' ? (
          <div style={{ padding: '20px' }}>
            {loading ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--muted)' }}>
                Loading batches...
              </div>
            ) : sortedBatches.length === 0 ? (
              <div className="empty" style={{ padding: '40px 16px', textAlign: 'center' }}>
                <div className="ei" style={{ margin: '0 auto 12px' }}><Icon name="search" size={26} /></div>
                <b>No batches match criteria</b>
                <p style={{ color: 'var(--muted)', margin: '4px 0 12px' }}>
                  No batches match your selected search or filter settings.
                </p>
                <button className="btn" type="button" onClick={clearFilters}>Clear Filters</button>
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
                  gap: '16px'
                }}
              >
                {sortedBatches.slice(startIndex, startIndex + pageSize).map((b) => {
                  const canEdit = canEditBatch(b);
                  const canDelete = canDeleteBatch(b);
                  const statusMeta = getBatchStatusMeta(b.status);
                  const statusColor = statusMeta.color;
                  const statusBg = statusMeta.bg;
                  const isEmptyOngoing = String(b.status || '').trim().toLowerCase() === 'ongoing' && getBatchStudentCount(b) === 0;
                  const isPlaceholder = isPlaceholderBatchName(b.batch_name || b.topic || '') && !['draft', 'inactive', 'completed'].includes(String(b.status || '').trim().toLowerCase());

                  return (
                    <div
                      key={b.id}
                      style={{
                        background: '#fff',
                        border: '1px solid #e2e8f0',
                        borderRadius: '12px',
                        padding: '16px',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                        position: 'relative'
                      }}
                    >
                      <div>
                        {/* Header: Timing & Status */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                          <span
                            style={{
                              background: '#eff6ff',
                              color: '#1d4ed8',
                              border: '1px solid #bfdbfe',
                              borderRadius: '6px',
                              padding: '3px 8px',
                              fontSize: '0.78rem',
                              fontWeight: 700,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                          >
                            <Icon name="clock" size={12} />
                            {b.batch_time}
                          </span>

                          <span
                            style={{
                              background: statusBg,
                              color: statusColor,
                              borderRadius: '12px',
                              padding: '2px 8px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                          >
                            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: statusColor }} />
                            {b.status || 'Upcoming'}
                          </span>
                        </div>

                        {/* Topic / Application Name on top, Course below */}
                        {(() => {
                          const { primaryTitle, secondaryTag, courseLabel, topicNote } = getBatchPresentation(b);
                          return (
                            <>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '4px' }}>
                                {b.batch_code && (
                                  <span style={{ fontSize: '0.74rem', fontWeight: 700, padding: '2px 7px', borderRadius: '5px', background: '#e0e7ff', color: '#3730a3' }}>
                                    {b.batch_code}
                                  </span>
                                )}
                                <h4 style={{ margin: 0, fontSize: '1.02rem', color: '#0f172a' }}>
                                  {primaryTitle}
                                </h4>
                                {secondaryTag && (
                                  <span style={{ fontSize: '0.76rem', fontWeight: 600, color: '#2563eb' }}>
                                    ({secondaryTag})
                                  </span>
                                )}
                              </div>
                              {courseLabel && (
                                <div style={{ color: '#2563eb', fontWeight: 600, fontSize: '0.84rem', marginBottom: '6px' }}>
                                  Course: {courseLabel}
                                </div>
                              )}
                              {topicNote && (
                                <div style={{ fontSize: '0.8rem', color: '#64748b', marginBottom: '10px' }}>
                                  {topicNote}
                                </div>
                              )}
                            </>
                          );
                        })()}

                        {/* Details Grid */}
                        <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.82rem', color: '#475569' }}>
                          <div>
                            <b>Instructor:</b> {b.instructor_name || 'Unassigned'}
                          </div>
                          <div>
                            <b>Enrolled Students:</b> {b.student_count || 0} students
                            {isEmptyOngoing && (
                              <span style={{ marginLeft: '6px', background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', borderRadius: '999px', padding: '1px 7px', fontSize: '0.71rem', fontWeight: 700 }}>
                                Empty Roster
                              </span>
                            )}
                            {isPlaceholder && (
                              <span style={{ marginLeft: '6px', background: '#faf5ff', color: '#6b21a8', border: '1px solid #d8b4fe', borderRadius: '999px', padding: '1px 7px', fontSize: '0.71rem', fontWeight: 700 }}>
                                Draft Candidate
                              </span>
                            )}
                          </div>
                          {b.students && (
                            <div style={{ color: 'var(--muted)', fontSize: '0.78rem' }}>
                              <b>Students:</b> {b.students}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Action Buttons */}
                      <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid #e2e8f0', display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                        <button
                          className="btn sm"
                          type="button"
                          onClick={() => openBatchStudentsModal(b)}
                          title="View assigned students"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#1d4ed8' }}
                        >
                          <span className="ic"><Icon name="users" size={13} /></span>
                          Students ({b.student_count || 0})
                        </button>
                        <button
                          className="btn sm"
                          type="button"
                          onClick={() => openViewBatch(b)}
                          title="View batch details"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          <span className="ic"><Icon name="eye" size={13} /></span>
                          View
                        </button>
                        <button
                          className="btn sm"
                          type="button"
                          onClick={() => openEditBatch(b)}
                          title="Edit batch details"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          <span className="ic"><Icon name="edit" size={13} /></span>
                          Edit
                        </button>
                        <button
                          className="btn sm danger"
                          type="button"
                          onClick={() => promptDeleteBatch(b)}
                          title="Delete this batch"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          <span className="ic"><Icon name="trash" size={13} /></span>
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* ============================================================ */
          /* VIEW 2: Master Routine Table (Desktop & Tablets)             */
          /* ============================================================ */
          <div className="table-responsive tbl-scroll" style={{ overflowX: 'auto' }}>
            {loading ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--muted)' }}>Loading schedule...</div>
            ) : (
              <table className="table mobile-card-stack" style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <SortableTh colKey="batch_time" label="Time Slot" sortKey={batchSortKey} sortDirection={batchSortDir} onSort={handleBatchSort} style={{ width: '220px' }} />
                    <SortableTh colKey="course_name" label="Course & Batch Details" sortKey={batchSortKey} sortDirection={batchSortDir} onSort={handleBatchSort} />
                    <SortableTh colKey="instructor_name" label="Instructor" sortKey={batchSortKey} sortDirection={batchSortDir} onSort={handleBatchSort} />
                    <SortableTh colKey="student_count" label="Students" sortKey={batchSortKey} sortDirection={batchSortDir} onSort={handleBatchSort} />
                    <SortableTh colKey="status" label="Status" sortKey={batchSortKey} sortDirection={batchSortDir} onSort={handleBatchSort} />
                    <th style={{ width: '130px', textAlign: 'center' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {isCustomView && sortedBatches.length === 0 ? (
                    <tr className="empty-row">
                      <td colSpan={6} style={{ padding: 0 }}>
                        <div className="empty" style={{ padding: '48px 16px', textAlign: 'center' }}>
                          <div className="ei" style={{ margin: '0 auto 12px' }}>
                            <Icon name="search" size={24} />
                          </div>
                          <b style={{ fontSize: '1.05rem', color: 'var(--text)' }}>No batches match</b>
                          <span style={{ color: 'var(--muted)', display: 'block', marginTop: '4px' }}>
                            No batches match your current search, filter, or sorting criteria.
                          </span>
                          <button
                            className="btn"
                            type="button"
                            onClick={clearFilters}
                            style={{ marginTop: '16px' }}
                          >
                            <span className="ic"><Icon name="x" size={15} /></span>
                            Clear Filters
                          </button>
                        </div>
                      </td>
                    </tr>
                  ) : isCustomView ? (
                    (() => {
                      const paginatedBatches = sortedBatches.slice(startIndex, startIndex + pageSize);
                      const slotGroups = [];
                      paginatedBatches.forEach(batch => {
                        const lastGroup = slotGroups[slotGroups.length - 1];
                        if (lastGroup && lastGroup.slot === batch.batch_time) {
                          lastGroup.batches.push(batch);
                        } else {
                          slotGroups.push({ slot: batch.batch_time, batches: [batch] });
                        }
                      });

                      return slotGroups.map(group => {
                        return group.batches.map((batch, index) => {
                          const canEdit = canEditBatch(batch);
                          const canDelete = canDeleteBatch(batch);
                          return (
                            <tr
                              key={batch.id}
                              style={{
                                background: batch.status === 'Ongoing' ? '#f0fdf4' : 'transparent',
                                transition: 'background 0.15s ease'
                              }}
                            >
                              {index === 0 && (
                                <td
                                  rowSpan={group.batches.length}
                                  data-label="Time Slot"
                                  style={{
                                    fontWeight: '500',
                                    color: '#1e293b',
                                    verticalAlign: 'top',
                                    background: '#fafbfc',
                                    borderRight: '1px solid #edf2f7',
                                    padding: '12px 14px'
                                  }}
                                >
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                    <div style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      padding: '4px 9px',
                                      borderRadius: '6px',
                                      fontSize: '0.74rem',
                                      fontWeight: '700',
                                      letterSpacing: '0.01em',
                                      background: '#eff6ff',
                                      color: '#1d4ed8',
                                      border: '1px solid #bfdbfe',
                                      width: 'fit-content'
                                    }}>
                                      <Icon name="clock" size={12} />
                                      <span>{formatSlotLastUpdated(group.batches)}</span>
                                    </div>
                                    <div style={{ fontWeight: '700', color: '#0f172a', fontSize: '0.94rem' }}>
                                      {group.slot}
                                    </div>
                                    {canManageAny && (
                                      <div style={{ marginTop: '2px' }}>
                                        <button
                                          className="btn icon-btn"
                                          type="button"
                                          onClick={() => openNewBatch(group.slot)}
                                          title="Add parallel batch for this slot"
                                          style={{ width: '28px', height: '28px', padding: 0 }}
                                        >
                                          <Icon name="plus" size={13} />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </td>
                              )}
                              <td data-label="Course & Batch Details" data-card-primary style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                                {(() => {
                                  const { primaryTitle, secondaryTag, courseLabel, topicNote } = getBatchPresentation(batch);
                                  return (
                                    <>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                        {batch.batch_code && (
                                          <span style={{ fontSize: '0.73rem', fontWeight: 700, padding: '2px 7px', borderRadius: '5px', background: '#e0e7ff', color: '#3730a3' }}>
                                            {batch.batch_code}
                                          </span>
                                        )}
                                        <strong style={{ fontSize: '0.94rem', color: '#0f172a' }}>
                                          {primaryTitle}
                                        </strong>
                                        {secondaryTag && (
                                          <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#2563eb' }}>
                                            ({secondaryTag})
                                          </span>
                                        )}
                                      </div>
                                      {courseLabel && (
                                        <div style={{ fontSize: '0.84rem', color: '#2563eb', fontWeight: 600, marginTop: '2px' }}>
                                          Course: {courseLabel}
                                        </div>
                                      )}
                                      {topicNote && (
                                        <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>
                                          {topicNote}
                                        </div>
                                      )}
                                      {batch.students && (
                                        <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: '2px' }}>
                                          <b>Students:</b> {batch.students}
                                        </div>
                                      )}
                                    </>
                                  );
                                })()}
                              </td>
                              <td data-label="Instructor" style={{ verticalAlign: 'middle', padding: '12px 14px', fontWeight: '500' }}>
                                {batch.instructor_name || 'Unassigned'}
                              </td>
                              <td data-label="Students" style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                                <button
                                  type="button"
                                  className="btn sm"
                                  onClick={() => openBatchStudentsModal(batch)}
                                  title={`View students in ${batch.batch_code || 'batch'}`}
                                  style={{ fontWeight: '600', color: '#1d4ed8', padding: '3px 9px' }}
                                >
                                  {batch.student_count || 0} students
                                </button>
                              </td>
                              <td data-label="Status" style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                                {(() => {
                                  const sm = getBatchStatusMeta(batch.status);
                                  const isEmpty = String(batch.status || '').trim().toLowerCase() === 'ongoing' && getBatchStudentCount(batch) === 0;
                                  const isPl = isPlaceholderBatchName(batch.batch_name || batch.topic || '') && !['draft', 'inactive', 'completed'].includes(String(batch.status || '').trim().toLowerCase());
                                  return (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '3px 10px', borderRadius: '12px', fontSize: '0.8rem', fontWeight: '700', background: sm.bg, color: sm.color, border: `1px solid ${sm.border}` }}>
                                        <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: sm.dot }} />
                                        {sm.label}
                                      </span>
                                      {isEmpty && (
                                        <span style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', borderRadius: '999px', padding: '1px 7px', fontSize: '0.7rem', fontWeight: 700 }}>
                                          Empty Roster
                                        </span>
                                      )}
                                      {isPl && (
                                        <span style={{ background: '#faf5ff', color: '#6b21a8', border: '1px solid #d8b4fe', borderRadius: '999px', padding: '1px 7px', fontSize: '0.7rem', fontWeight: 700 }}>
                                          Draft Candidate
                                        </span>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>
                              <td data-label="Actions" data-card-actions style={{ verticalAlign: 'middle', padding: '12px 14px', textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center', justifyContent: 'center' }}>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => openViewBatch(batch)}
                                    title="View Details"
                                    aria-label="View batch"
                                  >
                                    <Icon name="eye" size={15} />
                                  </button>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => openEditBatch(batch)}
                                    title="Edit Batch"
                                    aria-label="Edit batch"
                                  >
                                    <Icon name="edit" size={15} />
                                  </button>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => promptDeleteBatch(batch)}
                                    title="Delete Batch"
                                    aria-label="Delete batch"
                                    style={{ color: '#dc2626' }}
                                  >
                                    <Icon name="trash" size={15} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        });
                      });
                    })()
                  ) : showUnscheduled ? (
                    allTimeSlots.slice(startIndex, startIndex + pageSize).map(slot => {
                      const slotBatches = batches.filter(b => b.batch_time === slot);

                      if (slotBatches.length === 0) {
                        return (
                          <tr key={slot}>
                            <td data-label="Time Slot" style={{
                              fontWeight: '500',
                              color: '#64748b',
                              verticalAlign: 'top',
                              background: '#fafbfc',
                              borderRight: '1px solid #edf2f7',
                              padding: '12px 14px'
                            }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                <div style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                  fontSize: '0.72rem',
                                  fontWeight: '600',
                                  background: '#f1f5f9',
                                  color: '#64748b',
                                  border: '1px solid #e2e8f0',
                                  width: 'fit-content'
                                }}>
                                  <Icon name="clock" size={11} />
                                  <span>Last Updated: Routine Active</span>
                                </div>
                                <div style={{ fontWeight: '600', color: '#64748b', fontSize: '0.9rem' }}>
                                  {slot}
                                </div>
                              </div>
                            </td>
                            <td colSpan={5} className="muted" data-label="Schedule" style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                              <span>No batch scheduled.</span>
                              {canManageAny && (
                                <button
                                  className="btn btn-sm"
                                  type="button"
                                  style={{ marginLeft: '1rem' }}
                                  onClick={() => openNewBatch(slot)}
                                >
                                  + Schedule Batch
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      }

                      return slotBatches.map((batch, index) => {
                        const canEdit = canEditBatch(batch);
                        const canDelete = canDeleteBatch(batch);
                        return (
                          <tr
                            key={batch.id}
                            style={{
                              background: batch.status === 'Ongoing' ? '#f0fdf4' : 'transparent',
                              transition: 'background 0.15s ease'
                            }}
                          >
                            {index === 0 && (
                              <td
                                rowSpan={slotBatches.length}
                                data-label="Time Slot"
                                style={{
                                  fontWeight: '500',
                                  color: '#1e293b',
                                  verticalAlign: 'top',
                                  background: '#fafbfc',
                                  borderRight: '1px solid #edf2f7',
                                  padding: '12px 14px'
                                }}
                              >
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                  <div style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    padding: '4px 9px',
                                    borderRadius: '6px',
                                    fontSize: '0.74rem',
                                    fontWeight: '700',
                                    background: '#eff6ff',
                                    color: '#1d4ed8',
                                    border: '1px solid #bfdbfe',
                                    width: 'fit-content'
                                  }}>
                                    <Icon name="clock" size={12} />
                                    <span>{formatSlotLastUpdated(slotBatches)}</span>
                                  </div>
                                  <div style={{ fontWeight: '700', color: '#0f172a', fontSize: '0.94rem' }}>
                                    {slot}
                                  </div>
                                  {canManageAny && (
                                    <div style={{ marginTop: '2px' }}>
                                      <button
                                        className="btn icon-btn"
                                        type="button"
                                        onClick={() => openNewBatch(slot)}
                                        title="Add parallel batch for this slot"
                                        style={{ width: '28px', height: '28px', padding: 0 }}
                                      >
                                        <Icon name="plus" size={13} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </td>
                            )}
                            <td data-label="Course & Batch Details" data-card-primary style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                              {(() => {
                                const { primaryTitle, secondaryTag, courseLabel, topicNote } = getBatchPresentation(batch);
                                return (
                                  <>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                      <strong style={{ fontSize: '0.94rem', color: '#0f172a' }}>{primaryTitle}</strong>
                                      {secondaryTag && (
                                        <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#2563eb' }}>
                                          ({secondaryTag})
                                        </span>
                                      )}
                                    </div>
                                    {courseLabel && (
                                      <div style={{ fontSize: '0.84rem', color: '#2563eb', fontWeight: 600, marginTop: '2px' }}>
                                        Course: {courseLabel}
                                      </div>
                                    )}
                                    {topicNote && (
                                      <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>
                                        {topicNote}
                                      </div>
                                    )}
                                    {batch.students && (
                                      <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: '2px' }}>
                                        <b>Students:</b> {batch.students}
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </td>
                            <td data-label="Instructor" style={{ verticalAlign: 'middle', padding: '12px 14px', fontWeight: '500' }}>
                              {batch.instructor_name || 'Unassigned'}
                            </td>
                            <td data-label="Students" style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                              <span style={{ fontWeight: '600', color: '#1e293b' }}>{batch.student_count || 0}</span>
                            </td>
                            <td data-label="Status" style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                              {(() => {
                                const sm = getBatchStatusMeta(batch.status);
                                const isEmpty = String(batch.status || '').trim().toLowerCase() === 'ongoing' && getBatchStudentCount(batch) === 0;
                                const isPl = isPlaceholderBatchName(batch.batch_name || batch.topic || '') && !['draft', 'inactive', 'completed'].includes(String(batch.status || '').trim().toLowerCase());
                                return (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '3px 10px', borderRadius: '12px', fontSize: '0.8rem', fontWeight: '700', background: sm.bg, color: sm.color, border: `1px solid ${sm.border}` }}>
                                      <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: sm.dot }} />
                                      {sm.label}
                                    </span>
                                    {isEmpty && (
                                      <span style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', borderRadius: '999px', padding: '1px 7px', fontSize: '0.7rem', fontWeight: 700 }}>
                                        Empty Roster
                                      </span>
                                    )}
                                    {isPl && (
                                      <span style={{ background: '#faf5ff', color: '#6b21a8', border: '1px solid #d8b4fe', borderRadius: '999px', padding: '1px 7px', fontSize: '0.7rem', fontWeight: 700 }}>
                                        Draft Candidate
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                            <td data-label="Actions" data-card-actions style={{ verticalAlign: 'middle', padding: '12px 14px', textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center', justifyContent: 'center' }}>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => openViewBatch(batch)}
                                    title="View Details"
                                    aria-label="View batch"
                                  >
                                    <Icon name="eye" size={15} />
                                  </button>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => openEditBatch(batch)}
                                    title="Edit Batch"
                                    aria-label="Edit batch"
                                  >
                                    <Icon name="edit" size={15} />
                                  </button>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => promptDeleteBatch(batch)}
                                    title="Delete Batch"
                                    aria-label="Delete batch"
                                    style={{ color: '#dc2626' }}
                                  >
                                    <Icon name="trash" size={15} />
                                  </button>
                                </div>
                              </td>
                          </tr>
                        );
                      });
                    })
                  ) : (
                    sortedBatches.slice(startIndex, startIndex + pageSize).map((batch) => {
                      const canEdit = canEditBatch(batch);
                      const canDelete = canDeleteBatch(batch);
                      return (
                        <tr
                          key={batch.id}
                          style={{
                            background: batch.status === 'Ongoing' ? '#f0fdf4' : 'transparent',
                            transition: 'background 0.15s ease'
                          }}
                        >
                          <td data-label="Time Slot" style={{ verticalAlign: 'middle', padding: '12px 14px', fontWeight: '600' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <Icon name="clock" size={13} />
                              {batch.batch_time}
                            </div>
                          </td>
                          <td data-label="Course & Batch Details" data-card-primary style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                            {(() => {
                              const { primaryTitle, secondaryTag, courseLabel, topicNote } = getBatchPresentation(batch);
                              return (
                                <>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                    <strong style={{ fontSize: '0.94rem', color: '#0f172a' }}>{primaryTitle}</strong>
                                    {secondaryTag && (
                                      <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#2563eb' }}>
                                        ({secondaryTag})
                                      </span>
                                    )}
                                  </div>
                                  {courseLabel && (
                                    <div style={{ fontSize: '0.84rem', color: '#2563eb', fontWeight: 600, marginTop: '2px' }}>
                                      Course: {courseLabel}
                                    </div>
                                  )}
                                  {topicNote && (
                                    <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>
                                      {topicNote}
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </td>
                          <td data-label="Instructor" style={{ verticalAlign: 'middle', padding: '12px 14px', fontWeight: '500' }}>
                            {batch.instructor_name || 'Unassigned'}
                          </td>
                          <td data-label="Students" style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                            <span style={{ fontWeight: '600', color: '#1e293b' }}>{batch.student_count || 0}</span>
                          </td>
                          <td data-label="Status" style={{ verticalAlign: 'middle', padding: '12px 14px' }}>
                            {(() => {
                              const sm = getBatchStatusMeta(batch.status);
                              const isEmpty = String(batch.status || '').trim().toLowerCase() === 'ongoing' && getBatchStudentCount(batch) === 0;
                              const isPl = isPlaceholderBatchName(batch.batch_name || batch.topic || '') && !['draft', 'inactive', 'completed'].includes(String(batch.status || '').trim().toLowerCase());
                              return (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '3px 10px', borderRadius: '12px', fontSize: '0.8rem', fontWeight: '700', background: sm.bg, color: sm.color, border: `1px solid ${sm.border}` }}>
                                    <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: sm.dot }} />
                                    {sm.label}
                                  </span>
                                  {isEmpty && (
                                    <span style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', borderRadius: '999px', padding: '1px 7px', fontSize: '0.7rem', fontWeight: 700 }}>
                                      Empty Roster
                                    </span>
                                  )}
                                  {isPl && (
                                    <span style={{ background: '#faf5ff', color: '#6b21a8', border: '1px solid #d8b4fe', borderRadius: '999px', padding: '1px 7px', fontSize: '0.7rem', fontWeight: 700 }}>
                                      Draft Candidate
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td data-label="Actions" data-card-actions style={{ verticalAlign: 'middle', padding: '12px 14px', textAlign: 'center' }}>
                                <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center', justifyContent: 'center' }}>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => openViewBatch(batch)}
                                    title="View Details"
                                    aria-label="View batch"
                                  >
                                    <Icon name="eye" size={15} />
                                  </button>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => openEditBatch(batch)}
                                    title="Edit Batch"
                                    aria-label="Edit batch"
                                  >
                                    <Icon name="edit" size={15} />
                                  </button>
                                  <button
                                    className="btn icon-btn"
                                    type="button"
                                    onClick={() => promptDeleteBatch(batch)}
                                    title="Delete Batch"
                                    aria-label="Delete batch"
                                    style={{ color: '#dc2626' }}
                                  >
                                    <Icon name="trash" size={15} />
                                  </button>
                                </div>
                              </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Pager Section */}
        <div className="pager" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <span>
            {totalCount > 0
              ? `Showing ${startIndex + 1}–${Math.min(startIndex + pageSize, totalCount)} of ${totalCount} ${isCustomView ? 'batches' : 'slots'}${hasActiveFilters ? ` (filtered from ${batches.length} total)` : ''}`
              : 'Showing 0 of 0 batches'}
          </span>
          <div className="btns">
            <span className="rows">
              Rows per page
              <select
                className="select"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Rows per page"
              >
                <option value={10}>10</option>
                <option value={15}>15</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </span>
            <button
              className="btn sm"
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span>Page {currentPage} of {totalPages}</span>
            <button
              className="btn sm"
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* ============================================================ */}
      {/* MODAL 1: Schedule / Edit Batch Modal                        */}
      {/* ============================================================ */}
      {(() => {
        const isReadOnly = isViewOnly || (!isAdmin && !isTeacher);
        return (
          <Modal
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            disableClose={savingBatch}
            backdropId="batchOverlay"
            maxWidth="600px"
            zIndex={9999}
          >
            <header style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div className="t">
                <h3 style={{ margin: 0, fontSize: '1.15rem' }}>
                  {isReadOnly
                    ? 'Batch Details (View Only)'
                    : editingBatch
                      ? 'Edit Batch Details'
                      : 'Create New Batch'}
                </h3>
                <p style={{ margin: '3px 0 0', fontSize: '0.82rem', color: 'var(--muted)' }}>
                  {editingBatch
                    ? `Updating schedule & assignments for #${editingBatch.id}`
                    : 'Set batch name, course, instructor, schedule, and student capacity.'}
                </p>
              </div>
              <button
                className="icon-btn"
                type="button"
                aria-label="Close"
                onClick={() => setIsModalOpen(false)}
              >
                <span className="ic"><Icon name="x" size={18} /></span>
              </button>
            </header>

            <div className="modal-body">
                <form onSubmit={handleSubmit} style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  {/* Structured Batch Naming: Course (Master) + Level + Timing */}
                  <div className="responsive-two-col">
                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                        Course (from Master) *
                      </label>
                      <select
                        required
                        disabled={isReadOnly}
                        className="select"
                        value={formData.courseName}
                        onChange={e => {
                          const courseName = e.target.value;
                          const nextName = formData.customBatchName
                            ? formData.batchName
                            : composeBatchName({ courseName, batchLevel: formData.batchLevel, batchTime: formData.batchTime });
                          setFormData({ ...formData, courseName, batchName: nextName });
                        }}
                        style={{ width: '100%' }}
                      >
                        <option value="">-- Select Course --</option>
                        {formData.courseName && !canonicalCourseOptions.includes(formData.courseName) && (
                          <option value={formData.courseName}>{formData.courseName} (legacy)</option>
                        )}
                        {canonicalCourseOptions.map(c => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>

                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                        Batch Level *
                      </label>
                      <select
                        required={!formData.customBatchName}
                        disabled={isReadOnly}
                        className="select"
                        value={formData.batchLevel || ''}
                        onChange={e => {
                          const batchLevel = e.target.value;
                          const nextName = formData.customBatchName
                            ? formData.batchName
                            : composeBatchName({ courseName: formData.courseName, batchLevel, batchTime: formData.batchTime });
                          setFormData({ ...formData, batchLevel, batchName: nextName });
                        }}
                        style={{ width: '100%' }}
                      >
                        <option value="">-- Select Level --</option>
                        {BATCH_LEVELS.map(lv => (
                          <option key={lv} value={lv}>{lv}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Timing Slot & Auto-Composed Batch Name */}
                  <div className="responsive-two-col">
                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                        Timing / Time Slot *
                      </label>
                      <select
                        required
                        disabled={isReadOnly}
                        className="select"
                        value={timeSlots.includes(formData.batchTime) ? formData.batchTime : (formData.batchTime ? 'Other' : '')}
                        onChange={e => {
                          const val = e.target.value;
                          const batchTime = val === 'Other' ? (formData.batchTime || '07:00 AM - 08:00 AM') : val;
                          const nextName = formData.customBatchName
                            ? formData.batchName
                            : composeBatchName({ courseName: formData.courseName, batchLevel: formData.batchLevel, batchTime });
                          setFormData({ ...formData, batchTime, batchName: nextName });
                        }}
                        style={{ width: '100%' }}
                      >
                        <option value="">-- Select Time Slot --</option>
                        {timeSlots.map(slot => (
                          <option key={slot} value={slot}>{slot}</option>
                        ))}
                        <option value="Other">Custom Time Slot...</option>
                      </select>
                    </div>

                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                        Batch Name (Structured)
                      </label>
                      <input
                        disabled
                        className="input"
                        value={
                          formData.customBatchName && formData.batchName
                            ? formData.batchName
                            : composeBatchName({ courseName: formData.courseName, batchLevel: formData.batchLevel, batchTime: formData.batchTime })
                        }
                        placeholder="Course · Level · Timing"
                        style={{ width: '100%', background: '#f8fafc', fontWeight: 600, color: '#1e293b' }}
                      />
                      {editingBatch && !isReadOnly && (
                        <button
                          type="button"
                          className="btn link sm"
                          style={{ padding: '2px 0', fontSize: '0.74rem' }}
                          onClick={() => setFormData({
                            ...formData,
                            customBatchName: !formData.customBatchName,
                            batchName: formData.customBatchName
                              ? composeBatchName({ courseName: formData.courseName, batchLevel: formData.batchLevel, batchTime: formData.batchTime })
                              : (editingBatch.batch_name || formData.batchName)
                          })}
                        >
                          {formData.customBatchName ? 'Switch to standard Course · Level · Timing name' : 'Keep legacy batch name'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Custom Time Slot if 'Other' */}
                  {(!timeSlots.includes(formData.batchTime) || formData.batchTime === 'Other') && (
                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.82rem', display: 'block', marginBottom: '4px' }}>
                        Specify Custom Time Slot *
                      </label>
                      <input
                        required
                        disabled={isReadOnly}
                        className="input"
                        value={formData.batchTime === 'Other' ? '' : formData.batchTime}
                        placeholder="e.g. 07:30 AM - 08:30 AM"
                        onChange={e => setFormData({ ...formData, batchTime: e.target.value })}
                        style={{ width: '100%' }}
                      />
                    </div>
                  )}

                  {/* Assigned Teacher & Status */}
                  <div className="responsive-two-col">
                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                        Assigned Teacher / Faculty
                      </label>
                      <select
                        disabled={isReadOnly}
                        className="select"
                        value={formData.instructorId}
                        onChange={e => setFormData({ ...formData, instructorId: e.target.value })}
                        style={{ width: '100%' }}
                      >
                        <option value="">Unassigned</option>
                        {users?.filter(u => {
                          const isCurrent = editingBatch && String(u.id) === String(editingBatch.instructor_id);
                          if (isCurrent) return true; // preserve legacy assignment display
                          if (u.isActive === false) return false;
                          const role = String(u.role || '').toLowerCase();
                          const isSahil = role === 'admin' && String(u.fullName || u.full_name || u.username || '').toLowerCase().includes('sahil');
                          return u.canTeach === true || ['teacher', 'faculty'].includes(role) || isSahil;
                        }).map(u => (
                          <option key={u.id} value={u.id}>
                            {u.fullName || u.full_name || u.username} {u.role ? `(${u.role})` : ''}{u.isActive === false ? ' [Inactive]' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                        Batch Status *
                      </label>
                      <select
                        disabled={isReadOnly}
                        className="select"
                        value={formData.status}
                        onChange={e => setFormData({ ...formData, status: e.target.value })}
                        style={{ width: '100%' }}
                      >
                        <option value="Upcoming">Upcoming</option>
                        <option value="Ongoing">Ongoing</option>
                        <option value="Completed">Completed</option>
                        <option value="Draft">Draft (Not Active Yet)</option>
                        <option value="Inactive">Inactive / Archived</option>
                      </select>
                    </div>
                  </div>

                  {/* Student Count & Date */}
                  <div className="responsive-two-col">
                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                        Student Count
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="200"
                        className="input"
                        value={formData.studentCount}
                        onChange={e => setFormData({ ...formData, studentCount: e.target.value })}
                        placeholder="0"
                        style={{ width: '100%' }}
                        disabled={isReadOnly || Boolean(formData.students.trim())}
                      />
                      <small style={{ display: 'block', marginTop: '4px', color: 'var(--muted)' }}>
                        Count is calculated from the roster when names or IDs are entered.
                      </small>
                    </div>

                    <div className="fld">
                      <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                        Batch Schedule Date
                      </label>
                      <input
                        type="date"
                        disabled={isReadOnly}
                        className="input"
                        value={formData.date}
                        onChange={e => setFormData({ ...formData, date: e.target.value })}
                        style={{ width: '100%' }}
                      />
                    </div>
                  </div>

                  {/* Topic / Description */}
                  <div className="fld">
                    <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                      Topic / Curriculum Module
                    </label>
                    <input
                      disabled={isReadOnly}
                      className="input"
                      value={formData.topic}
                      onChange={e => setFormData({ ...formData, topic: e.target.value })}
                      placeholder="e.g. Chapter 30: Cost Centers & GST Reconciliation"
                      style={{ width: '100%' }}
                    />
                  </div>

                  {/* Enrolled Students list / Notes */}
                  <div className="fld">
                    <label style={{ fontWeight: 600, fontSize: '0.85rem', display: 'block', marginBottom: '4px' }}>
                      Enrolled Students (Names or IDs)
                    </label>
                    <textarea
                      disabled={isReadOnly}
                      className="input"
                      rows={3}
                      value={formData.students}
                      onChange={e => {
                        const val = e.target.value;
                        const items = val.split(/[\r\n,]+/).map(s => s.trim()).filter(s => s.length > 0);
                        setFormData({
                          ...formData,
                          students: val,
                          studentCount: items.length
                        });
                      }}
                      placeholder="e.g. Saksham Arya, Taufeeq Ahmad Bhat, Kirandeep Kaur (one per line or comma-separated)"
                      style={{ width: '100%', resize: 'vertical' }}
                    />
                  </div>

                  <div className="form-foot" style={{ marginTop: '8px', display: 'flex', gap: '10px', justifyContent: 'flex-end', borderTop: '1px solid var(--line)', paddingTop: '14px' }}>
                    {isReadOnly ? (
                      <div style={{ display: 'flex', gap: '10px' }}>
                        {(isAdmin || isTeacher) && (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => setIsViewOnly(false)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                          >
                            <span className="ic"><Icon name="edit" size={14} /></span>
                            Edit This Batch
                          </button>
                        )}
                        <button type="button" className="btn primary" onClick={() => setIsModalOpen(false)}>Close</button>
                      </div>
                    ) : (
                      <>
                        <button type="button" className="btn" onClick={() => setIsModalOpen(false)} disabled={savingBatch}>
                          Cancel
                        </button>
                        <button type="submit" className="btn primary" disabled={savingBatch}>
                          {savingBatch ? 'Saving...' : editingBatch ? 'Update Batch' : 'Create Batch'}
                        </button>
                      </>
                    )}
                  </div>
                </form>
              </div>
          </Modal>
        );
      })()}

      {/* ============================================================ */}
      {/* MODAL 2: Delete Confirmation Modal Popup                    */}
      {/* ============================================================ */}
      <Modal
        isOpen={Boolean(batchToDelete)}
        onClose={() => { if (!deletingBatch) setBatchToDelete(null); }}
        disableClose={deletingBatch}
        backdropId="deleteOverlay"
        maxWidth="460px"
        zIndex={10010}
        className="dialog"
        role="alertdialog"
      >
        {batchToDelete && (
          <>
            <div style={{ padding: '20px', display: 'flex', gap: '14px', alignItems: 'flex-start' }}>
              <div
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: '50%',
                  background: '#fef2f2',
                  color: '#dc2626',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <Icon name="alert" size={22} />
              </div>

              <div style={{ flex: 1 }}>
                <h4 style={{ margin: '0 0 6px', fontSize: '1.1rem', color: '#0f172a' }}>
                  Move Batch to Inactive?
                </h4>
                <p style={{ margin: '0 0 12px', fontSize: '0.86rem', color: '#64748b', lineHeight: 1.5 }}>
                  Batches are never hard-deleted. This batch will be marked <b>Inactive</b>; if it has linked attendance or enrollment history, all historical records remain safely preserved.
                </p>

                {/* Batch Summary Card */}
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px', fontSize: '0.82rem' }}>
                  <div><b>Batch Name:</b> {batchToDelete.batch_name || batchToDelete.topic || batchToDelete.course_name}</div>
                  <div style={{ marginTop: '3px' }}><b>Course:</b> {batchToDelete.course_name}</div>
                  <div style={{ marginTop: '3px' }}><b>Time Slot:</b> {batchToDelete.batch_time}</div>
                  <div style={{ marginTop: '3px' }}><b>Instructor:</b> {batchToDelete.instructor_name || 'Unassigned'}</div>
                </div>
              </div>
            </div>

            <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                className="btn"
                onClick={() => setBatchToDelete(null)}
                disabled={deletingBatch}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn danger-solid"
                onClick={confirmDeleteBatch}
                disabled={deletingBatch}
                style={{ background: '#dc2626', color: '#fff' }}
              >
                {deletingBatch ? 'Archiving...' : 'Move to Inactive'}
              </button>
            </div>
          </>
        )}
      </Modal>

      {/* ============================================================ */}
      {/* BATCH STUDENTS MODAL (View students by Batch ID)             */}
      {/* ============================================================ */}
      <Modal
        isOpen={batchStudentsModal.open}
        onClose={() => setBatchStudentsModal({ open: false, loading: false, batch: null, students: [], error: '' })}
        maxWidth="780px"
        zIndex={10000}
      >
        <div className="modal-head" style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem' }}>
                  {batchStudentsModal.batch?.batch_code ? `${batchStudentsModal.batch.batch_code} · ` : ''}
                  {batchStudentsModal.batch?.batch_name || batchStudentsModal.batch?.course_name || 'Batch Students'}
                </h3>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: '3px' }}>
                  Course: <b>{batchStudentsModal.batch?.course_name}</b> · Timing: <b>{batchStudentsModal.batch?.batch_time}</b> · Faculty: <b>{batchStudentsModal.batch?.instructor_name || 'Unassigned'}</b>
                </div>
              </div>
              <button
                className="btn close-btn"
                type="button"
                onClick={() => setBatchStudentsModal({ open: false, loading: false, batch: null, students: [], error: '' })}
              >
                ×
              </button>
            </div>
            <div className="modal-body" style={{ padding: '16px 20px' }}>
              {batchStudentsModal.loading ? (
                <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--muted)' }}>Loading assigned students...</div>
              ) : batchStudentsModal.error ? (
                <div className="banner" role="alert">{batchStudentsModal.error}</div>
              ) : batchStudentsModal.students.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--muted)' }}>
                  No students are currently linked to this Batch ID.
                </div>
              ) : (
                <div className="table-responsive" style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', fontSize: '0.86rem' }}>
                    <thead>
                      <tr>
                        <th>Student ID</th>
                        <th>Reg. No.</th>
                        <th>Student Name</th>
                        <th>Guardian</th>
                        <th>Phone</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batchStudentsModal.students.map((st, idx) => (
                        <tr key={st.studentId || idx}>
                          <td><b>{st.studentId}</b></td>
                          <td>{st.registrationNumber || '—'}</td>
                          <td style={{ fontWeight: 600 }}>{st.name}</td>
                          <td>{st.guardianName || '—'}</td>
                          <td>{st.phone || '—'}</td>
                          <td>
                            <span className="pill" style={{
                              background: String(st.status || 'Active').toLowerCase() === 'inactive' ? '#fee2e2' : '#dcfce7',
                              color: String(st.status || 'Active').toLowerCase() === 'inactive' ? '#b91c1c' : '#15803d'
                            }}>
                              {st.status || 'Active'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="modal-footer" style={{ padding: '12px 20px', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
                Total Students: <b>{batchStudentsModal.students.length}</b>
              </span>
              <button
                type="button"
                className="btn"
                onClick={() => setBatchStudentsModal({ open: false, loading: false, batch: null, students: [], error: '' })}
              >
                Close
              </button>
            </div>
      </Modal>
    </div>
  );
}
