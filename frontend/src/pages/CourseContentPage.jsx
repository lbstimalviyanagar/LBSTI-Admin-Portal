import React, { useState, useEffect, useCallback, useMemo } from 'react';
import api, { normalizeDocumentUrl } from '../services/api';
import Icon from '../components/Icons';
import Modal from '../components/Modal';
import { fmtDay, fmtShort } from '../utils/helpers';

function getResourceFileDetails(resource, url) {
  const fileName = resource.file_name || resource.fileName || '';
  let urlName = '';
  let urlHost = '';
  if (url) {
    try {
      const parsed = new URL(url);
      urlName = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
      urlHost = parsed.hostname;
    } catch {
      urlName = '';
    }
  }

  const extension = (fileName || urlName).match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase() || '';
  const declaredType = String(resource.file_type || resource.fileType || '').trim();
  const mimeType = declaredType.toLowerCase();
  const mimeLabels = {
    'application/pdf': 'PDF',
    pdf: 'PDF',
    'application/msword': 'DOC',
    doc: 'DOC',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
    docx: 'DOCX',
    'application/vnd.ms-powerpoint': 'PPT',
    ppt: 'PPT',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
    pptx: 'PPTX',
    'application/octet-stream': 'File'
  };
  const knownMimeLabel = mimeLabels[mimeType];
  const fileType = extension
    || knownMimeLabel
    || (mimeType.startsWith('image/') ? mimeType.split('/')[1].toUpperCase() : mimeType.split('/').pop().toUpperCase())
    || (url ? 'External link' : '');

  return {
    fileName: fileName || urlName || urlHost,
    fileType,
    isFile: Boolean(fileName || (url && (extension || knownMimeLabel || mimeType.startsWith('image/'))))
  };
}

function formatResourceFileSize(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function CourseDataError({ message, onRetry }) {
  return (
    <div role="alert" style={{ padding: '1.5rem', textAlign: 'center', color: '#b91c1c' }}>
      <p>{message}</p>
      <button className="btn" type="button" onClick={onRetry}>Retry</button>
    </div>
  );
}

export default function CourseContentPage({ user, onToast }) {
  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedCourseId, setSelectedCourseId] = useState(null);
  const [activeTab, setActiveTab] = useState('modules'); // 'modules' | 'syllabus' | 'notes' | 'overview'

  // Sub-data for selected course
  const [contentList, setContentList] = useState([]);
  const [syllabusList, setSyllabusList] = useState([]);
  const [notesList, setNotesList] = useState([]);
  const [courseResources, setCourseResources] = useState([]);
  const [batchOptions, setBatchOptions] = useState([]);
  const [subLoading, setSubLoading] = useState(false);
  const [resourceLoadErrors, setResourceLoadErrors] = useState({});
  const [selectedMaterialFile, setSelectedMaterialFile] = useState(null);
  const [materialTitle, setMaterialTitle] = useState('');
  const [materialBatchId, setMaterialBatchId] = useState('');
  const [uploadingMaterial, setUploadingMaterial] = useState(false);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');

  // Modals state
  const [showCourseModal, setShowCourseModal] = useState(false);
  const [courseFormData, setCourseFormData] = useState({
    id: null, name: '', code: '', category: 'General', duration: '3 Months',
    timing: '', schedule: '', description: '', is_active: 1,
    show_on_website: 1, website_fee: '', website_highlights: '', website_image_url: ''
  });
  const [courseUploadFile, setCourseUploadFile] = useState(null);
  const [savingCourse, setSavingCourse] = useState(false);

  const [showModuleModal, setShowModuleModal] = useState(false);
  const [moduleFormData, setModuleFormData] = useState({ id: null, module_no: 1, title: '', topic: '', content: '', order_index: 1, publish_status: 'draft' });
  const [moduleUploadFiles, setModuleUploadFiles] = useState([]);
  const [savingModule, setSavingModule] = useState(false);

  const [showSyllabusModal, setShowSyllabusModal] = useState(false);
  const [syllabusFormData, setSyllabusFormData] = useState({ id: null, title: 'Standard Syllabus', version: '1.0', document_url: '', description: '' });
  const [syllabusUploadFile, setSyllabusUploadFile] = useState(null);
  const [savingSyllabus, setSavingSyllabus] = useState(false);

  const [showNoteModal, setShowNoteModal] = useState(false);
  const [noteFormData, setNoteFormData] = useState({ id: null, title: '', topic: '', content: '', attachment_url: '', file_type: '' });
  const [noteUploadFile, setNoteUploadFile] = useState(null);
  const [savingNote, setSavingNote] = useState(false);

  // Load all courses
  const loadCourses = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getCourses();
      const list = Array.isArray(data) ? data : (data?.data || []);
      setCourses(list);
      if (list.length > 0 && !selectedCourseId) {
        setSelectedCourseId(list[0].id);
      }
    } catch (err) {
      console.error(err);
      if (onToast) onToast('Failed to load courses', true);
    } finally {
      setLoading(false);
    }
  }, [selectedCourseId, onToast]);

  useEffect(() => {
    loadCourses();
  }, []);

  // Load content for selected course
  const loadCourseData = useCallback(async (courseId) => {
    if (!courseId) return;
    setSubLoading(true);
    setResourceLoadErrors({});
    try {
      const results = await Promise.allSettled([
        api.getCourseContent(courseId),
        api.getCourseSyllabus(courseId),
        api.getCourseNotes(courseId),
        api.getCourseResources(courseId)
      ]);
      const errors = {};
      const [contents, syllabuses, notes, resources] = results.map((result, index) => {
        if (result.status === 'rejected') {
          const section = ['modules', 'syllabus', 'notes', 'resources'][index];
          errors[section] = result.reason?.message || 'Unable to load course resources.';
          return [];
        }
        return Array.isArray(result.value) ? result.value : (result.value?.data || []);
      });
      setContentList(contents);
      setSyllabusList(syllabuses);
      setNotesList(notes);
      setCourseResources(resources);
      setResourceLoadErrors(errors);
      if (Object.keys(errors).length && onToast) {
        onToast('Some course resources could not be loaded. Please retry.', true);
      }
    } catch (err) {
      console.error(err);
      if (onToast) onToast('Failed to load course details', true);
    } finally {
      setSubLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let active = true;
    api.getBatches().then(batches => {
      if (active) setBatchOptions(Array.isArray(batches) ? batches : []);
    }).catch(err => {
      console.error('Unable to load batch options for course materials:', err);
      if (active && onToast) onToast(err.message || 'Unable to load batches for material assignment.', true);
    });
    return () => { active = false; };
  }, [isAdmin, onToast]);

  useEffect(() => {
    if (selectedCourseId) {
      loadCourseData(selectedCourseId);
    }
  }, [selectedCourseId, loadCourseData]);

  // Selected course object
  const selectedCourse = useMemo(() => {
    return courses.find(c => String(c.id) === String(selectedCourseId)) || null;
  }, [courses, selectedCourseId]);

  const selectedCourseBatches = useMemo(() => batchOptions.filter(batch =>
    String(batch.course_name || '').trim().toLowerCase() === String(selectedCourse?.name || '').trim().toLowerCase()
  ), [batchOptions, selectedCourse]);

  const handleUploadMaterial = async (event) => {
    event.preventDefault();
    if (!isAdmin) {
      if (onToast) onToast('Only administrators can upload course materials.', true);
      return;
    }
    if (!selectedCourseId || !selectedMaterialFile) {
      if (onToast) onToast('Select a file to upload.', true);
      return;
    }
    if (selectedMaterialFile.size > 20 * 1024 * 1024) {
      if (onToast) onToast('Course materials must not exceed 20 MB.', true);
      return;
    }
    setUploadingMaterial(true);
    try {
      await api.uploadCourseResource({
        courseId: selectedCourseId,
        batchId: materialBatchId,
        title: materialTitle,
        file: selectedMaterialFile
      });
      setSelectedMaterialFile(null);
      setMaterialTitle('');
      setMaterialBatchId('');
      event.target.reset();
      await loadCourseData(selectedCourseId);
      if (onToast) onToast('Course material uploaded.');
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to upload course material.', true);
    } finally {
      setUploadingMaterial(false);
    }
  };

  const handleOpenCourseResource = async (resource, download = false) => {
    const previewWindow = download ? null : window.open('', '_blank');
    try {
      const blob = await api.getCourseResourceFile(resource.id, download);
      const objectUrl = URL.createObjectURL(blob);
      if (download) {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = resource.file_name;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } else if (previewWindow) {
        previewWindow.location.href = objectUrl;
      } else {
        throw new Error('Your browser blocked the preview window. Allow pop-ups and try again.');
      }
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    } catch (err) {
      if (previewWindow && !previewWindow.closed) previewWindow.close();
      if (onToast) onToast(err.message || 'Unable to open course material.', true);
    }
  };

  const handleDeleteCourseResource = async (resource) => {
    if (!isAdmin || !window.confirm(`Delete "${resource.file_name}" from this course?`)) return;
    try {
      await api.deleteCourseResource(resource.id);
      await loadCourseData(selectedCourseId);
      if (onToast) onToast('Course material deleted.');
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to delete course material.', true);
    }
  };

  // Categories extraction
  const categories = useMemo(() => {
    const set = new Set();
    courses.forEach(c => {
      if (c.category) set.add(c.category);
    });
    return ['All', ...Array.from(set).sort()];
  }, [courses]);

  // Filtered courses
  const filteredCourses = useMemo(() => {
    return courses.filter(c => {
      if (categoryFilter !== 'All' && c.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const name = (c.name || '').toLowerCase();
        const code = (c.code || '').toLowerCase();
        const cat = (c.category || '').toLowerCase();
        if (!name.includes(q) && !code.includes(q) && !cat.includes(q)) return false;
      }
      return true;
    });
  }, [courses, categoryFilter, searchQuery]);

  // Handle Course Save
  const handleSaveCourse = async (e) => {
    e.preventDefault();
    if (!courseFormData.name.trim()) {
      if (onToast) onToast('Course name is required', true);
      return;
    }
    if (courseUploadFile && courseUploadFile.size > 20 * 1024 * 1024) {
      if (onToast) onToast('Course materials must not exceed 20 MB.', true);
      return;
    }
    setSavingCourse(true);
    let savedCourse = null;
    try {
      if (courseFormData.id) {
        savedCourse = await api.updateCourse(courseFormData.id, courseFormData);
      } else {
        savedCourse = await api.createCourse(courseFormData);
      }

      if (savedCourse?.id) {
        setSelectedCourseId(savedCourse.id);
        if (courseUploadFile) {
          await api.uploadCourseResource({
            courseId: savedCourse.id,
            file: courseUploadFile
          });
        }
      }

      setCourseUploadFile(null);
      setShowCourseModal(false);
      await loadCourses();
      if (savedCourse?.id) await loadCourseData(savedCourse.id);
      if (onToast) onToast(courseUploadFile ? 'Course and material saved successfully' : 'Course saved successfully');
    } catch (err) {
      if (savedCourse?.id && courseUploadFile) {
        setCourseFormData(current => ({ ...current, id: savedCourse.id }));
        setSelectedCourseId(savedCourse.id);
        await loadCourses();
        if (onToast) onToast(`Course saved, but material upload failed: ${err.message || 'Please retry the upload.'}`, true);
      } else if (onToast) {
        onToast(err.message || 'Failed to save course', true);
      }
    } finally {
      setSavingCourse(false);
    }
  };

  // Handle Course Archive/Delete
  const handleDeleteCourse = async (id, name) => {
    if (!window.confirm(`Are you sure you want to archive "${name}"? Existing references will be preserved.`)) return;
    try {
      await api.deleteCourse(id);
      if (onToast) onToast(`Course "${name}" archived`);
      await loadCourses();
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to archive course', true);
    }
  };

  // Handle Module Save
  const handleSaveModule = async (e) => {
    e.preventDefault();
    if (!moduleFormData.title.trim()) {
      if (onToast) onToast('Module title is required', true);
      return;
    }
    if (moduleUploadFiles.some(file => file.size > 20 * 1024 * 1024)) {
      if (onToast) onToast('Each course material must not exceed 20 MB.', true);
      return;
    }
    const courseId = selectedCourse?.id ?? selectedCourseId;
    if (!courseId) {
      if (onToast) onToast('Select a course before adding a module', true);
      return;
    }
    setSavingModule(true);
    try {
      const orderNum = Number(moduleFormData.order_index || moduleFormData.module_no || 1);
      let desiredStatus = moduleFormData.publish_status || 'draft';
      if (desiredStatus === 'published') {
        const hay = `${moduleFormData.title || ''} ${moduleFormData.topic || ''} ${moduleFormData.content || ''}`.toLowerCase();
        const looksLikeTest = /\b(test\s*\d*|dummy|placeholder|lorem ipsum|todo|update url|coming soon)\b/.test(hay);
        const warning = looksLikeTest
          ? `WARNING: This module appears to contain test/placeholder text ("${moduleFormData.title || moduleFormData.topic}").\n\nPre-publish checklist:\n- No test/placeholder/URL-update text\n- Accurate syllabus topic & description\n- Approved for public lbstimn.com website\n\nClick OK ONLY if you still want to publish live, or Cancel to keep as Draft.`
          : `Publish "${moduleFormData.title || 'this module'}" live on lbstimn.com?\n\nPre-publish checklist:\n✓ No test or placeholder text\n✓ Accurate course syllabus content`;
        if (!window.confirm(warning)) {
          desiredStatus = 'draft';
          if (onToast) onToast('Kept as Draft — review content before publishing live.');
        }
      }
      const payload = {
        ...moduleFormData,
        course_id: courseId,
        module_title: moduleFormData.title.trim(),
        topic_title: (moduleFormData.topic || '').trim(),
        description: (moduleFormData.content || '').trim(),
        content_order: orderNum,
        order_index: orderNum,
        module_no: orderNum,
        publish_status: desiredStatus
      };
      let savedMod;
      if (moduleFormData.id) {
        savedMod = await api.updateCourseContent(moduleFormData.id, payload);
      } else {
        savedMod = await api.createCourseContent(payload);
      }

      const targetModuleId = savedMod?.id || moduleFormData.id;
      let uploadedCount = 0;
      if (moduleUploadFiles.length > 0 && targetModuleId) {
        for (const file of moduleUploadFiles) {
          await api.uploadCourseResource({
            courseId,
            moduleId: targetModuleId,
            title: `${moduleFormData.title.trim()} - ${file.name}`,
            file
          });
          uploadedCount++;
        }
      }

      if (onToast) {
        onToast(
          moduleFormData.id
            ? (uploadedCount ? `Module updated & ${uploadedCount} material(s) uploaded` : 'Module updated')
            : (uploadedCount ? `Module added & ${uploadedCount} material(s) uploaded` : 'Module added')
        );
      }
      setModuleUploadFiles([]);
      setShowModuleModal(false);
      loadCourseData(selectedCourseId);
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to save module', true);
    } finally {
      setSavingModule(false);
    }
  };

  const handleDeleteModule = async (id, title) => {
    if (!window.confirm(`Delete module "${title}"?`)) return;
    try {
      await api.deleteCourseContent(id);
      if (onToast) onToast('Module deleted');
      loadCourseData(selectedCourseId);
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to delete module', true);
    }
  };

  // Handle Syllabus Save
  const handleSaveSyllabus = async (e) => {
    e.preventDefault();
    if (!syllabusFormData.title.trim()) {
      if (onToast) onToast('Syllabus title is required', true);
      return;
    }
    if (syllabusUploadFile && syllabusUploadFile.size > 20 * 1024 * 1024) {
      if (onToast) onToast('Syllabus files must not exceed 20 MB.', true);
      return;
    }
    const documentUrl = normalizeDocumentUrl(syllabusFormData.document_url);
    if (!syllabusUploadFile && syllabusFormData.document_url.trim() && !documentUrl) {
      if (onToast) onToast('Enter a valid HTTP or HTTPS document URL', true);
      return;
    }
    setSavingSyllabus(true);
    let uploadedFileId = null;
    try {
      const uploadedResource = syllabusUploadFile
        ? await api.uploadCourseResource({
            courseId: selectedCourseId,
            title: `${syllabusFormData.title.trim()} - ${syllabusUploadFile.name}`,
            file: syllabusUploadFile
          })
        : null;
      uploadedFileId = uploadedResource?.id || null;
      const payload = {
        ...syllabusFormData,
        document_url: syllabusUploadFile ? '' : documentUrl,
        file_name: uploadedResource?.file_name || (documentUrl ? '' : syllabusFormData.file_name || ''),
        file_size: uploadedResource?.file_size || (documentUrl ? 0 : syllabusFormData.file_size || 0),
        file_type: uploadedResource?.file_type || (documentUrl ? '' : syllabusFormData.file_type || ''),
        resource_id: uploadedResource?.id || (documentUrl ? null : syllabusFormData.resource_id || null),
        course_id: selectedCourseId
      };
      if (syllabusFormData.id) {
        await api.updateCourseSyllabus(syllabusFormData.id, payload);
        if (onToast) onToast('Syllabus updated');
      } else {
        await api.createCourseSyllabus(payload);
        if (onToast) onToast('Syllabus added');
      }
      setSyllabusUploadFile(null);
      setShowSyllabusModal(false);
      await loadCourseData(selectedCourseId);
    } catch (err) {
      if (onToast) onToast(uploadedFileId
        ? `The file uploaded but the syllabus could not be saved; it remains in Uploaded Files. ${err.message || ''}`.trim()
        : err.message || 'Failed to save syllabus.', true);
    } finally {
      setSavingSyllabus(false);
    }
  };

  const handleDeleteSyllabus = async (id, title) => {
    if (!window.confirm(`Delete syllabus "${title}"?`)) return;
    try {
      await api.deleteCourseSyllabus(id);
      if (onToast) onToast('Syllabus deleted');
      loadCourseData(selectedCourseId);
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to delete syllabus', true);
    }
  };

  // Handle Note Save
  const handleSaveNote = async (e) => {
    e.preventDefault();
    if (!noteFormData.title.trim()) {
      if (onToast) onToast('Note title is required', true);
      return;
    }
    if (noteUploadFile && noteUploadFile.size > 20 * 1024 * 1024) {
      if (onToast) onToast('Note attachments must not exceed 20 MB.', true);
      return;
    }
    const attachmentUrl = normalizeDocumentUrl(noteFormData.attachment_url);
    if (!noteUploadFile && noteFormData.attachment_url.trim() && !attachmentUrl) {
      if (onToast) onToast('Enter a valid HTTP or HTTPS resource URL', true);
      return;
    }
    setSavingNote(true);
    let uploadedFileId = null;
    try {
      const uploadedResource = noteUploadFile
        ? await api.uploadCourseResource({
            courseId: selectedCourseId,
            title: `${noteFormData.title.trim()} - ${noteUploadFile.name}`,
            file: noteUploadFile
          })
        : null;
      uploadedFileId = uploadedResource?.id || null;
      const payload = {
        ...noteFormData,
        attachment_url: noteUploadFile ? '' : attachmentUrl,
        file_name: uploadedResource?.file_name || (attachmentUrl ? '' : noteFormData.file_name || ''),
        file_size: uploadedResource?.file_size || (attachmentUrl ? 0 : noteFormData.file_size || 0),
        file_type: uploadedResource?.file_type || (attachmentUrl ? '' : noteFormData.file_type || ''),
        resource_id: uploadedResource?.id || (attachmentUrl ? null : noteFormData.resource_id || null),
        course_id: selectedCourseId
      };
      if (noteFormData.id) {
        await api.updateCourseNotes(noteFormData.id, payload);
        if (onToast) onToast('Note updated');
      } else {
        await api.createCourseNotes(payload);
        if (onToast) onToast('Note added');
      }
      setNoteUploadFile(null);
      setShowNoteModal(false);
      await loadCourseData(selectedCourseId);
    } catch (err) {
      if (onToast) onToast(uploadedFileId
        ? `The file uploaded but the note could not be saved; it remains in Uploaded Files. ${err.message || ''}`.trim()
        : err.message || 'Failed to save note.', true);
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (id, title) => {
    if (!window.confirm(`Delete note "${title}"?`)) return;
    try {
      await api.deleteCourseNotes(id);
      if (onToast) onToast('Note deleted');
      loadCourseData(selectedCourseId);
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to delete note', true);
    }
  };

  return (
    <div className="course-content-page" style={{ paddingBottom: '3rem' }}>
      {/* Page Header */}
      <div className="page-head course-content-page-head" style={{ marginBottom: '1.25rem' }}>
        <div>
          <h2>Course Content & Syllabus</h2>
          <p>Manage courses, syllabus documents, curriculum modules, and study notes.</p>
        </div>
        <div className="controls">
          <button
            className="btn primary"
            type="button"
            onClick={() => {
              setCourseFormData({
                id: null, name: '', code: '', category: 'IT & Software', duration: '3 Months',
                timing: '', schedule: '', description: '', is_active: 1,
                show_on_website: 1, website_fee: '', website_highlights: '', website_image_url: ''
              });
              setCourseUploadFile(null);
              setShowCourseModal(true);
            }}
          >
            <span className="ic"><Icon name="plus" size={16} /></span>
            Add New Course
          </button>
          <button
            className="btn"
            type="button"
            onClick={loadCourses}
            title="Refresh course catalog"
          >
            <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={16} /></span>
            Refresh
          </button>
        </div>
      </div>

      {/* Main Two-Column Layout */}
      <div className="course-content-layout" style={{ display: 'grid', gap: '1.5rem', alignItems: 'start' }}>
        
        {/* Left Column: Course Directory */}
        <div className="card section course-content-directory" style={{ margin: 0, padding: '1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 600 }}>Course Directory</h3>
            <span style={{ fontSize: '0.85rem', color: '#64748b' }}>{filteredCourses.length} courses</span>
          </div>

          {/* Search & Filter */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1rem' }}>
            <input
              type="text"
              className="input"
              placeholder="Search course name or code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: '100%', fontSize: '0.875rem' }}
            />
            {categories.length > 2 && (
              <select
                className="select"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                style={{ width: '100%', fontSize: '0.85rem' }}
              >
                {categories.map(cat => (
                  <option key={cat} value={cat}>{cat} Courses</option>
                ))}
              </select>
            )}
          </div>

          {/* Course List Scrollable */}
          <div className="course-content-course-list" style={{ maxHeight: 'calc(100vh - 280px)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.4rem', paddingRight: '0.25rem' }}>
            {loading ? (
              <div style={{ padding: '2rem 1rem', textAlign: 'center', color: '#64748b' }}>
                <div className="spinner" style={{ margin: '0 auto 0.5rem' }} />
                <span>Loading courses...</span>
              </div>
            ) : filteredCourses.length === 0 ? (
              <div style={{ padding: '2rem 1rem', textAlign: 'center', color: '#64748b' }}>
                <p>No courses found matching filter.</p>
              </div>
            ) : (
              filteredCourses.map(c => {
                const isSelected = String(c.id) === String(selectedCourseId);
                return (
                  <div
                    key={c.id}
                    onClick={() => setSelectedCourseId(c.id)}
                    style={{
                      padding: '0.75rem 0.85rem',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      border: isSelected ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
                      backgroundColor: isSelected ? '#eff6ff' : '#ffffff',
                      transition: 'all 0.15s ease',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.25rem'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <b style={{ fontSize: '0.92rem', color: isSelected ? '#1d4ed8' : '#0f172a' }}>{c.name}</b>
                      {c.code && (
                        <span style={{ fontSize: '0.75rem', fontWeight: 600, padding: '2px 6px', background: '#f1f5f9', borderRadius: '4px', color: '#475569' }}>
                          {c.code}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#64748b' }}>
                      <span>{c.duration || 'Duration flexible'}</span>
                      <span style={{ textTransform: 'capitalize' }}>{c.category || 'General'}</span>
                    </div>
                    {(c.timing || c.schedule) && (
                      <div style={{ fontSize: '0.76rem', color: '#0369a1', marginTop: '0.15rem' }}>
                        {c.timing ? `🕒 ${c.timing}` : ''}{c.timing && c.schedule ? ' · ' : ''}{c.schedule ? `📅 ${c.schedule}` : ''}
                      </div>
                    )}
                    {c.description && (
                      <p style={{
                        margin: '0.2rem 0 0',
                        fontSize: '0.77rem',
                        color: '#475569',
                        lineHeight: 1.35,
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden'
                      }}>
                        {c.description}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Course Detail, Modules, Syllabus, Notes */}
        <div className="course-content-details" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          
          {/* Header Card for Selected Course */}
          {selectedCourse ? (
            <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 700, color: '#0f172a' }}>{selectedCourse.name}</h2>
                    {selectedCourse.code && (
                      <span style={{ fontSize: '0.8rem', fontWeight: 600, padding: '3px 8px', background: '#e0e7ff', color: '#4338ca', borderRadius: '6px' }}>
                        {selectedCourse.code}
                      </span>
                    )}
                    <span style={{ fontSize: '0.8rem', padding: '3px 8px', background: '#ecfdf5', color: '#047857', borderRadius: '6px' }}>
                      {selectedCourse.category || 'Standard'}
                    </span>
                  </div>
                  <p style={{ margin: '0.4rem 0 0', color: '#475569', fontSize: '0.9rem' }}>
                    {selectedCourse.description || 'No specific course description provided.'}
                  </p>
                  <div style={{ marginTop: '0.5rem', display: 'flex', gap: '1rem', flexWrap: 'wrap', fontSize: '0.85rem', color: '#64748b' }}>
                    <span>⏱ <b>Duration:</b> {selectedCourse.duration || 'Flexible'}</span>
                    {selectedCourse.timing && <span>🕒 <b>Timing:</b> {selectedCourse.timing}</span>}
                    {selectedCourse.schedule && <span>📅 <b>Schedule:</b> {selectedCourse.schedule}</span>}
                    {selectedCourse.website_fee && <span>💰 <b>Website Fee:</b> {selectedCourse.website_fee}</span>}
                    <span style={{ color: Number(selectedCourse.show_on_website ?? 1) === 1 ? '#047857' : '#64748b', fontWeight: 600 }}>
                      🌐 {Number(selectedCourse.show_on_website ?? 1) === 1 ? 'Synced to lbstimn.com' : 'Hidden from Website'}
                    </span>
                    <span>📚 <b>Modules:</b> {contentList.length}</span>
                    <span>📑 <b>Syllabus docs:</b> {syllabusList.length}</span>
                    <span>📝 <b>Study notes:</b> {notesList.length}</span>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    className="btn"
                    type="button"
                    style={{ fontSize: '0.85rem', padding: '0.4rem 0.75rem' }}
                    onClick={() => {
                      setCourseFormData({
                        ...selectedCourse,
                        show_on_website: selectedCourse.show_on_website ?? 1,
                        website_fee: selectedCourse.website_fee ?? '',
                        website_highlights: selectedCourse.website_highlights ?? '',
                        website_image_url: selectedCourse.website_image_url ?? ''
                      });
                      setCourseUploadFile(null);
                      setShowCourseModal(true);
                    }}
                  >
                    <span className="ic"><Icon name="edit" size={14} /></span>
                    Edit Course
                  </button>
                  <button
                    className="btn"
                    type="button"
                    style={{ fontSize: '0.85rem', padding: '0.4rem 0.75rem', color: '#b91c1c' }}
                    onClick={() => handleDeleteCourse(selectedCourse.id, selectedCourse.name)}
                    title="Archive this course"
                  >
                    <span className="ic"><Icon name="trash" size={14} /></span>
                    Archive
                  </button>
                </div>
              </div>

              {/* Course Detail Tabs */}
              <div className="tabs course-content-tabs" role="tablist" style={{ marginTop: '1.25rem', borderBottom: '1px solid #e2e8f0' }}>
                <button
                  className="tab"
                  role="tab"
                  aria-selected={activeTab === 'modules'}
                  onClick={() => setActiveTab('modules')}
                >
                  <span className="ic"><Icon name="clipboard" size={16} /></span>
                  Modules & Topics ({contentList.length})
                </button>
                <button
                  className="tab"
                  role="tab"
                  aria-selected={activeTab === 'syllabus'}
                  onClick={() => setActiveTab('syllabus')}
                >
                  <span className="ic"><Icon name="book" size={16} /></span>
                  Syllabus Documents ({syllabusList.length})
                </button>
                <button
                  className="tab"
                  role="tab"
                  aria-selected={activeTab === 'notes'}
                  onClick={() => setActiveTab('notes')}
                >
                  <span className="ic"><Icon name="check" size={16} /></span>
                  Study Notes & Materials ({notesList.length})
                </button>
                <button
                  className="tab"
                  role="tab"
                  aria-selected={activeTab === 'files'}
                  onClick={() => setActiveTab('files')}
                >
                  <span className="ic"><Icon name="download" size={16} /></span>
                  Uploaded Files ({courseResources.length})
                </button>
              </div>
            </div>
          ) : (
            <div className="card section" style={{ margin: 0, padding: '3rem', textAlign: 'center', color: '#64748b' }}>
              <span className="ic" style={{ fontSize: '2rem', display: 'block', marginBottom: '0.5rem' }}><Icon name="book" size={32} /></span>
              <p>Select a course from the directory on the left or add a new course.</p>
            </div>
          )}

          {/* Tab 1: Modules & Topics */}
          {selectedCourse && activeTab === 'modules' && (
            <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
              <div className="course-content-section-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>Curriculum Modules & Topics</h3>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                    Breakdown of learning units, practical topics, and skill milestones.
                  </p>
                </div>
                <button
                  className="btn primary"
                  type="button"
                  style={{ fontSize: '0.85rem', padding: '0.4rem 0.8rem' }}
                  onClick={() => {
                    const nextNo = (contentList.length || 0) + 1;
                    setModuleFormData({ id: null, module_no: nextNo, title: '', topic: '', content: '', order_index: nextNo, publish_status: 'draft' });
                    setModuleUploadFiles([]);
                    setShowModuleModal(true);
                  }}
                >
                  <span className="ic"><Icon name="plus" size={14} /></span>
                  Add Module
                </button>
              </div>

              {subLoading ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
                  <div className="spinner" style={{ margin: '0 auto 0.5rem' }} />
                  <span>Loading curriculum...</span>
                </div>
              ) : resourceLoadErrors.modules ? (
                <CourseDataError message={resourceLoadErrors.modules} onRetry={() => loadCourseData(selectedCourseId)} />
              ) : contentList.length === 0 ? (
                <div style={{ padding: '2.5rem', textAlign: 'center', border: '1.5px dashed #cbd5e1', borderRadius: '8px', color: '#64748b' }}>
                  <p style={{ margin: '0 0 0.75rem' }}>No modules defined yet for {selectedCourse.name}.</p>
                  <button
                    className="btn primary"
                    type="button"
                    onClick={() => {
                      setModuleFormData({ id: null, module_no: 1, title: 'Module 1: Fundamentals', topic: 'Core Concepts', content: '', order_index: 1 });
                      setModuleUploadFiles([]);
                      setShowModuleModal(true);
                    }}
                  >
                    + Add First Module
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  {contentList.map((m, idx) => {
                    const modTitle = m.module_title || m.title || `Module ${idx + 1}`;
                    const modTopic = m.topic_title || m.topic || '';
                    const modContent = m.description || m.content || '';
                    const modNo = m.content_order || m.module_no || (idx + 1);
                    const modFiles = courseResources.filter(r => String(r.module_id) === String(m.id));
                    return (
                    <div className="course-content-module-row"
                      key={m.id || idx}
                      style={{
                        padding: '1rem 1.15rem',
                        borderRadius: '8px',
                        border: '1px solid #e2e8f0',
                        backgroundColor: '#f8fafc',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: '1rem'
                      }}
                    >
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.35rem', flexWrap: 'wrap' }}>
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            minWidth: '24px',
                            height: '24px',
                            borderRadius: '50%',
                            background: '#2563eb',
                            color: '#ffffff',
                            fontSize: '0.75rem',
                            fontWeight: 700
                          }}>
                            {modNo}
                          </span>
                          <b style={{ fontSize: '1rem', color: '#0f172a' }}>{modTitle}</b>
                          {modTopic && (
                            <span style={{ fontSize: '0.8rem', padding: '2px 8px', background: '#e2e8f0', borderRadius: '4px', color: '#334155' }}>
                              {modTopic}
                            </span>
                          )}
                          {(() => {
                            const pubState = String(m.publish_status || 'published').toLowerCase() === 'draft' ? 'draft' : 'published';
                            return (
                              <button
                                type="button"
                                className="pill"
                                title={pubState === 'draft' ? 'Draft — hidden from public website. Click to publish.' : 'Published — visible on public website. Click to move to draft.'}
                                onClick={async () => {
                                  const nextState = pubState === 'draft' ? 'published' : 'draft';
                                  if (nextState === 'published') {
                                    const hay = `${modTitle} ${m.topic || ''} ${m.description || m.content || ''}`.toLowerCase();
                                    const looksLikeTest = /\b(test\s*\d*|dummy|placeholder|lorem ipsum|todo|update url|coming soon)\b/.test(hay);
                                    const ok = window.confirm(
                                      looksLikeTest
                                        ? `WARNING: "${modTitle}" looks like test/placeholder content.\n\nConfirm pre-publish checklist:\n- Remove any "Test" or "Update URL" text\n- Verified for public lbstimn.com\n\nPublish live anyway?`
                                        : `Publish "${modTitle}" live to lbstimn.com?\n\nPre-publish checklist:\n✓ No test or placeholder text\n✓ Ready for students & public site`
                                    );
                                    if (!ok) return;
                                  }
                                  try {
                                    await api.updateCourseContent(m.id, { publish_status: nextState });
                                    if (onToast) onToast(nextState === 'published' ? `"${modTitle}" published to website.` : `"${modTitle}" moved to Draft (hidden from website).`);
                                    loadCourseData(selectedCourseId);
                                  } catch (err) {
                                    if (onToast) onToast(err.message || 'Unable to update publish state.', true);
                                  }
                                }}
                                style={{
                                  border: pubState === 'draft' ? '1px solid #fcd34d' : '1px solid #86efac',
                                  background: pubState === 'draft' ? '#fef3c7' : '#dcfce7',
                                  color: pubState === 'draft' ? '#92400e' : '#15803d',
                                  fontSize: '0.72rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  padding: '2px 8px'
                                }}
                              >
                                {pubState === 'draft' ? 'Draft (Hidden)' : 'Published'}
                              </button>
                            );
                          })()}
                        </div>
                        {modContent && (
                          <div style={{ fontSize: '0.88rem', color: '#334155', whiteSpace: 'pre-wrap', marginTop: '0.4rem', lineHeight: '1.45' }}>
                            {modContent}
                          </div>
                        )}
                        {modFiles.length > 0 && (
                          <div style={{ marginTop: '0.65rem', display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                            {modFiles.map(file => (
                              <span
                                key={file.id}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.4rem',
                                  padding: '0.25rem 0.6rem',
                                  background: '#ffffff',
                                  border: '1px solid #cbd5e1',
                                  borderRadius: '6px',
                                  fontSize: '0.78rem',
                                  color: '#1e293b'
                                }}
                              >
                                <span>📎 {file.file_name}</span>
                                <button
                                  type="button"
                                  className="btn link sm"
                                  style={{ padding: '0 4px', fontSize: '0.75rem' }}
                                  onClick={() => handleDownloadCourseResource(file, true)}
                                  title="Download material"
                                >
                                  Download
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="course-content-actions" style={{ display: 'flex', gap: '0.4rem' }}>
                        <button
                          className="btn"
                          type="button"
                          style={{ padding: '0.3rem 0.55rem', fontSize: '0.8rem' }}
                          onClick={() => {
                            setModuleFormData({
                              id: m.id,
                              module_no: modNo,
                              order_index: modNo,
                              title: modTitle,
                              topic: modTopic,
                              content: modContent,
                              publish_status: String(m.publish_status || 'published').toLowerCase() === 'draft' ? 'draft' : 'published'
                            });
                            setModuleUploadFiles([]);
                            setShowModuleModal(true);
                          }}
                          title="Edit module"
                        >
                          <span className="ic"><Icon name="edit" size={13} /></span>
                        </button>
                        <button
                          className="btn"
                          type="button"
                          style={{ padding: '0.3rem 0.55rem', fontSize: '0.8rem', color: '#b91c1c' }}
                          onClick={() => handleDeleteModule(m.id, modTitle)}
                          title="Delete module"
                        >
                          <span className="ic"><Icon name="trash" size={13} /></span>
                        </button>
                      </div>
                    </div>
                  );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Syllabus Documents */}
          {selectedCourse && activeTab === 'syllabus' && (
            <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
              <div className="course-content-section-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>Syllabus Documents</h3>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                    Official course outline, PDF handouts, and revision versions.
                  </p>
                </div>
                <button
                  className="btn primary"
                  type="button"
                  style={{ fontSize: '0.85rem', padding: '0.4rem 0.8rem' }}
                  onClick={() => {
                    setSyllabusFormData({ id: null, title: `${selectedCourse.name} Full Syllabus`, version: 'v2026.1', document_url: '', description: '' });
                    setSyllabusUploadFile(null);
                    setShowSyllabusModal(true);
                  }}
                >
                  <span className="ic"><Icon name="plus" size={14} /></span>
                  Attach Syllabus
                </button>
              </div>

              {subLoading ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
                  <div className="spinner" style={{ margin: '0 auto 0.5rem' }} />
                  <span>Loading syllabus documents...</span>
                </div>
              ) : resourceLoadErrors.syllabus ? (
                <CourseDataError message={resourceLoadErrors.syllabus} onRetry={() => loadCourseData(selectedCourseId)} />
              ) : syllabusList.length === 0 ? (
                <div style={{ padding: '2.5rem', textAlign: 'center', border: '1.5px dashed #cbd5e1', borderRadius: '8px', color: '#64748b' }}>
                  <p style={{ margin: '0 0 0.75rem' }}>No syllabus documents attached yet for {selectedCourse.name}.</p>
                  <button
                    className="btn primary"
                    type="button"
                    onClick={() => {
                      setSyllabusFormData({ id: null, title: `${selectedCourse.name} Syllabus`, version: '1.0', document_url: '', description: '' });
                      setSyllabusUploadFile(null);
                      setShowSyllabusModal(true);
                    }}
                  >
                    + Add Syllabus Document
                  </button>
                </div>
              ) : (
                <div className="course-content-syllabus-grid" style={{ display: 'grid', gap: '1rem' }}>
                  {syllabusList.map((syl) => {
                    const documentUrl = normalizeDocumentUrl(syl.document_url);
                    const fileDetails = getResourceFileDetails(syl, documentUrl);
                    const fileSize = formatResourceFileSize(syl.file_size);
                    const uploadedResource = courseResources.find(resource => String(resource.id) === String(syl.resource_id));
                    return (
                    <div
                      key={syl.id}
                      style={{
                        padding: '1.1rem',
                        borderRadius: '8px',
                        border: '1px solid #e2e8f0',
                        backgroundColor: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                          <b style={{ fontSize: '1rem', color: '#0f172a' }}>{syl.title}</b>
                          {syl.version && (
                            <span style={{ fontSize: '0.75rem', fontWeight: 600, padding: '2px 6px', background: '#e0f2fe', color: '#0369a1', borderRadius: '4px' }}>
                              {syl.version}
                            </span>
                          )}
                        </div>
                        {(syl.description || syl.summary) && (
                          <p style={{ margin: '0.4rem 0 0', fontSize: '0.85rem', color: '#475569', lineHeight: '1.4' }}>
                            {syl.description || syl.summary}
                          </p>
                        )}
                        <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '0.6rem' }}>
                          Uploaded: {syl.created_at || syl.updated_at ? fmtDay(syl.created_at || syl.updated_at) : 'Date unavailable'}
                        </div>
                        {(syl.file_name || syl.document_url) && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.45rem', fontSize: '0.78rem', color: '#475569' }}>
                            <span className="ic"><Icon name={fileDetails.fileType === 'PDF' ? 'book' : 'download'} size={14} /></span>
                            <span>{fileDetails.fileName || 'Document link'}</span>
                            {fileDetails.fileType && <span>· {fileDetails.fileType}</span>}
                            {fileSize && <span>· {fileSize}</span>}
                          </div>
                        )}
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: '0.35rem', paddingTop: '0.6rem', borderTop: '1px solid #f1f5f9' }}>
                        {uploadedResource && (
                          <>
                            <button type="button" className="btn" style={{ fontSize: '0.8rem', padding: '0.3rem 0.6rem' }} onClick={() => handleOpenCourseResource(uploadedResource)}>
                              <span className="ic"><Icon name="eye" size={13} /></span>
                              View / Preview
                            </button>
                            <button type="button" className="btn primary" style={{ fontSize: '0.8rem', padding: '0.3rem 0.6rem' }} onClick={() => handleOpenCourseResource(uploadedResource, true)}>
                              <span className="ic"><Icon name="download" size={13} /></span>
                              Download
                            </button>
                          </>
                        )}
                        {!uploadedResource && documentUrl && fileDetails.isFile && (
                          <>
                          <a
                            href={documentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn"
                            style={{ fontSize: '0.8rem', padding: '0.3rem 0.6rem', textDecoration: 'none' }}
                          >
                            <span className="ic"><Icon name="eye" size={13} /></span>
                            View / Preview
                          </a>
                          <a
                            href={documentUrl}
                            download={fileDetails.fileName || true}
                            className="btn primary"
                            style={{ fontSize: '0.8rem', padding: '0.3rem 0.6rem', textDecoration: 'none' }}
                          >
                            <span className="ic"><Icon name="download" size={13} /></span>
                            Download
                          </a>
                          </>
                        )}
                        {!uploadedResource && documentUrl && !fileDetails.isFile && (
                          <a
                            href={documentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn primary"
                            style={{ fontSize: '0.8rem', padding: '0.3rem 0.6rem', textDecoration: 'none' }}
                          >
                            <span className="ic"><Icon name="send" size={13} /></span>
                            Open Link
                          </a>
                        )}
                        {!uploadedResource && syl.document_url && !documentUrl && (
                          <span style={{ fontSize: '0.8rem', color: '#b91c1c' }}>Invalid document URL</span>
                        )}
                        {!uploadedResource && syl.resource_id && (
                          <span style={{ fontSize: '0.8rem', color: '#b91c1c', marginRight: 'auto' }}>Uploaded file is unavailable.</span>
                        )}
                        {!uploadedResource && syl.file_name && !documentUrl && !syl.resource_id && (
                          <span style={{ fontSize: '0.8rem', color: '#b91c1c', marginRight: 'auto' }}>File information exists, but its link is unavailable.</span>
                        )}
                        {!syl.document_url && !syl.file_name && !uploadedResource && (
                          <span style={{ fontSize: '0.8rem', color: '#94a3b8', fontStyle: 'italic', marginRight: 'auto' }}>No document attached</span>
                        )}
                        <div style={{ display: 'flex', gap: '0.35rem' }}>
                          <button
                            className="btn"
                            type="button"
                            style={{ padding: '0.3rem 0.55rem', fontSize: '0.8rem' }}
                            onClick={() => {
                              setSyllabusFormData({ ...syl, document_url: syl.resource_id ? '' : syl.document_url || '' });
                              setSyllabusUploadFile(null);
                              setShowSyllabusModal(true);
                            }}
                            title="Edit syllabus"
                          >
                            <span className="ic"><Icon name="edit" size={13} /></span>
                          </button>
                          <button
                            className="btn"
                            type="button"
                            style={{ padding: '0.3rem 0.55rem', fontSize: '0.8rem', color: '#b91c1c' }}
                            onClick={() => handleDeleteSyllabus(syl.id, syl.title)}
                            title="Delete syllabus"
                          >
                            <span className="ic"><Icon name="trash" size={13} /></span>
                          </button>
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Study Notes & Materials */}
          {selectedCourse && activeTab === 'notes' && (
            <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
              <div className="course-content-section-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>Study Notes & Learning Resources</h3>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                    Lecture notes, code examples, cheatsheets, and student reference guides.
                  </p>
                </div>
                <button
                  className="btn primary"
                  type="button"
                  style={{ fontSize: '0.85rem', padding: '0.4rem 0.8rem' }}
                  onClick={() => {
                    setNoteFormData({ id: null, title: '', topic: '', content: '', attachment_url: '', file_type: '' });
                    setNoteUploadFile(null);
                    setShowNoteModal(true);
                  }}
                >
                  <span className="ic"><Icon name="plus" size={14} /></span>
                  Add Notes
                </button>
              </div>

              {subLoading ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
                  <div className="spinner" style={{ margin: '0 auto 0.5rem' }} />
                  <span>Loading notes...</span>
                </div>
              ) : resourceLoadErrors.notes ? (
                <CourseDataError message={resourceLoadErrors.notes} onRetry={() => loadCourseData(selectedCourseId)} />
              ) : notesList.length === 0 ? (
                <div style={{ padding: '2.5rem', textAlign: 'center', border: '1.5px dashed #cbd5e1', borderRadius: '8px', color: '#64748b' }}>
                  <p style={{ margin: '0 0 0.75rem' }}>No notes or study materials uploaded yet for {selectedCourse.name}.</p>
                  <button
                    className="btn primary"
                    type="button"
                    onClick={() => {
                      setNoteFormData({ id: null, title: `${selectedCourse.name} Quick Notes`, topic: 'Overview', content: '', attachment_url: '', file_type: '' });
                      setNoteUploadFile(null);
                      setShowNoteModal(true);
                    }}
                  >
                    + Create First Note
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  {notesList.map((note) => {
                    const attachmentUrl = normalizeDocumentUrl(note.attachment_url);
                    const fileDetails = getResourceFileDetails(note, attachmentUrl);
                    const fileSize = formatResourceFileSize(note.file_size);
                    const uploadedResource = courseResources.find(resource => String(resource.id) === String(note.resource_id));
                    return (
                    <div
                      key={note.id}
                      style={{
                        padding: '1.1rem',
                        borderRadius: '8px',
                        border: '1px solid #e2e8f0',
                        backgroundColor: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.6rem'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <b style={{ fontSize: '1rem', color: '#0f172a' }}>{note.title}</b>
                            {note.topic && (
                              <span style={{ fontSize: '0.75rem', fontWeight: 600, padding: '2px 8px', background: '#f1f5f9', borderRadius: '4px', color: '#475569' }}>
                                {note.topic}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginTop: '0.2rem' }}>
                            Uploaded: {note.created_at ? fmtDay(note.created_at) : 'Date unavailable'}
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '0.35rem' }}>
                          {uploadedResource && (
                            <>
                              <button type="button" className="btn" style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem' }} onClick={() => handleOpenCourseResource(uploadedResource)} title="Open attachment">
                                <span className="ic"><Icon name="eye" size={13} /></span>
                                View
                              </button>
                              <button type="button" className="btn primary" style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem' }} onClick={() => handleOpenCourseResource(uploadedResource, true)} title="Download attachment">
                                <span className="ic"><Icon name="download" size={13} /></span>
                                Download
                              </button>
                            </>
                          )}
                          {!uploadedResource && attachmentUrl && fileDetails.isFile && (
                            <>
                            <a
                              href={attachmentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn"
                              style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem' }}
                              title="Open attachment"
                            >
                              <span className="ic"><Icon name="eye" size={13} /></span>
                              View
                            </a>
                            <a
                              href={attachmentUrl}
                              download={fileDetails.fileName || true}
                              className="btn primary"
                              style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem' }}
                              title="Download attachment"
                            >
                              <span className="ic"><Icon name="download" size={13} /></span>
                              Download
                            </a>
                            </>
                          )}
                          {!uploadedResource && attachmentUrl && !fileDetails.isFile && (
                            <a
                              href={attachmentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn primary"
                              style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem' }}
                              title="Open external resource"
                            >
                              <span className="ic"><Icon name="send" size={13} /></span>
                              Open Link
                            </a>
                          )}
                          <button
                            className="btn"
                            type="button"
                            style={{ padding: '0.3rem 0.55rem', fontSize: '0.8rem' }}
                            onClick={() => {
                              setNoteFormData({ ...note, attachment_url: note.resource_id ? '' : note.attachment_url || '' });
                              setNoteUploadFile(null);
                              setShowNoteModal(true);
                            }}
                            title="Edit note"
                          >
                            <span className="ic"><Icon name="edit" size={13} /></span>
                          </button>
                          <button
                            className="btn"
                            type="button"
                            style={{ padding: '0.3rem 0.55rem', fontSize: '0.8rem', color: '#b91c1c' }}
                            onClick={() => handleDeleteNote(note.id, note.title)}
                            title="Delete note"
                          >
                            <span className="ic"><Icon name="trash" size={13} /></span>
                          </button>
                        </div>
                      </div>

                      {(note.file_name || note.attachment_url) && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', fontSize: '0.78rem', color: '#475569' }}>
                          <span className="ic"><Icon name={fileDetails.fileType === 'PDF' ? 'book' : 'download'} size={14} /></span>
                          <span>{fileDetails.fileName || 'Resource link'}</span>
                          {fileDetails.fileType && <span>· {fileDetails.fileType}</span>}
                          {fileSize && <span>· {fileSize}</span>}
                        </div>
                      )}
                      {!uploadedResource && note.attachment_url && !attachmentUrl && (
                        <div style={{ fontSize: '0.8rem', color: '#b91c1c' }}>The saved resource URL is invalid.</div>
                      )}
                      {!uploadedResource && note.resource_id && (
                        <div style={{ fontSize: '0.8rem', color: '#b91c1c' }}>Uploaded file is unavailable.</div>
                      )}
                      {!uploadedResource && note.file_name && !attachmentUrl && !note.resource_id && (
                        <div style={{ fontSize: '0.8rem', color: '#b91c1c' }}>File information exists, but its link is unavailable.</div>
                      )}
                      {note.content && (
                        <div style={{
                          padding: '0.75rem 0.9rem',
                          background: '#f8fafc',
                          borderRadius: '6px',
                          fontSize: '0.88rem',
                          color: '#334155',
                          whiteSpace: 'pre-wrap',
                          lineHeight: '1.45',
                          border: '1px solid #f1f5f9'
                        }}>
                          {note.content}
                        </div>
                      )}

                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {selectedCourse && activeTab === 'files' && (
            <div className="card section" style={{ margin: 0, padding: '1.25rem' }}>
              <div style={{ marginBottom: '1rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>Course Materials</h3>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                  Upload and manage course files, or assign materials to a batch.
                </p>
              </div>

              {isAdmin && (
                <form onSubmit={handleUploadMaterial} className="card" style={{ padding: '1rem', marginBottom: '1rem', border: '1px solid #dbeafe', background: '#f8fbff' }}>
                  <div className="course-content-upload-grid" style={{ display: 'grid', gap: '0.75rem', alignItems: 'end' }}>
                    <div>
                      <label className="label" htmlFor="course-resource-file">File *</label>
                      <input
                        id="course-resource-file"
                        className="input"
                        type="file"
                        accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp,.txt,.csv,.zip,.mp4"
                        required
                        onChange={event => setSelectedMaterialFile(event.target.files?.[0] || null)}
                      />
                    </div>
                    <div>
                      <label className="label" htmlFor="course-resource-title">Display title (optional)</label>
                      <input
                        id="course-resource-title"
                        className="input"
                        type="text"
                        maxLength={255}
                        value={materialTitle}
                        onChange={event => setMaterialTitle(event.target.value)}
                        placeholder="Use the file name"
                      />
                    </div>
                    <div>
                      <label className="label" htmlFor="course-resource-batch">Assign to batch (optional)</label>
                      <select
                        id="course-resource-batch"
                        className="select"
                        value={materialBatchId}
                        onChange={event => setMaterialBatchId(event.target.value)}
                      >
                        <option value="">All batches for this course</option>
                        {selectedCourseBatches.map(batch => (
                          <option key={batch.id} value={batch.id}>{batch.batch_name || batch.topic || batch.course_name} · {batch.batch_time}</option>
                        ))}
                      </select>
                    </div>
                    <button className="btn primary" type="submit" disabled={uploadingMaterial || !selectedMaterialFile}>
                      <span className="ic"><Icon name="upload" size={15} /></span>
                      {uploadingMaterial ? 'Uploading...' : 'Upload File'}
                    </button>
                  </div>
                  <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '0.55rem' }}>
                    PDF, DOC/DOCX, PPT/PPTX, XLS/XLSX, images, TXT, CSV, ZIP, or MP4 · Maximum 20 MB
                  </div>
                </form>
              )}

              {resourceLoadErrors.resources ? (
                <CourseDataError message={resourceLoadErrors.resources} onRetry={() => loadCourseData(selectedCourseId)} />
              ) : subLoading ? (
                <div style={{ padding: '1.5rem', textAlign: 'center', color: '#64748b' }}>Loading course materials...</div>
              ) : courseResources.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', border: '1.5px dashed #cbd5e1', borderRadius: '8px', color: '#64748b' }}>
                  No uploaded files for {selectedCourse.name}.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  {courseResources.map(resource => (
                    <div key={resource.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', padding: '0.85rem 1rem', border: '1px solid #e2e8f0', borderRadius: '8px', background: '#fff' }}>
                      <div style={{ minWidth: 0, flex: '1 1 260px' }}>
                        <b style={{ display: 'block', color: '#0f172a', overflowWrap: 'anywhere' }}>{resource.title || resource.file_name}</b>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem 0.6rem', marginTop: '0.25rem', color: '#64748b', fontSize: '0.78rem' }}>
                          <span>{resource.file_name}</span>
                          <span>{String(resource.file_type || '').split('/').pop().toUpperCase()}</span>
                          <span>{formatResourceFileSize(resource.file_size)}</span>
                          {resource.batch_id && <span>Batch: {resource.batch_name || resource.batch_course_name || `#${resource.batch_id}`}</span>}
                          <span>Uploaded {resource.created_at ? fmtDay(resource.created_at) : 'date unavailable'}</span>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem' }}>
                        <button className="btn" type="button" onClick={() => handleOpenCourseResource(resource)} title="View course material">
                          <span className="ic"><Icon name="eye" size={14} /></span>
                          View
                        </button>
                        <button className="btn primary" type="button" onClick={() => handleOpenCourseResource(resource, true)} title="Download course material">
                          <span className="ic"><Icon name="download" size={14} /></span>
                          Download
                        </button>
                        {isAdmin && (
                          <button className="btn" type="button" onClick={() => handleDeleteCourseResource(resource)} title="Delete course material" style={{ color: '#b91c1c' }}>
                            <span className="ic"><Icon name="trash" size={14} /></span>
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Modal: Add/Edit Course */}
      <Modal
        isOpen={Boolean(showCourseModal)}
        onClose={() => { if (!savingCourse) { setCourseUploadFile(null); setShowCourseModal(false); } }}
        disableClose={savingCourse}
        className="course-content-modal"
        maxWidth="540px"
        zIndex={9999}
        ariaLabel={courseFormData.id ? 'Edit Course' : 'Add New Course'}
      >
            <div className="modal-head">
              <h3>{courseFormData.id ? 'Edit Course' : 'Add New Course'}</h3>
              <button className="btn close-btn" type="button" onClick={() => { setCourseUploadFile(null); setShowCourseModal(false); }} disabled={savingCourse}>×</button>
            </div>
            <form onSubmit={handleSaveCourse}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div>
                  <label className="label">Course Name *</label>
                  <input
                    type="text"
                    className="input"
                    required
                    value={courseFormData.name}
                    onChange={(e) => setCourseFormData({ ...courseFormData, name: e.target.value })}
                    placeholder="e.g. Python Full Stack, Advance Excel, Tally Prime"
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <div>
                    <label className="label">Course Code</label>
                    <input
                      type="text"
                      className="input"
                      value={courseFormData.code || ''}
                      onChange={(e) => setCourseFormData({ ...courseFormData, code: e.target.value })}
                      placeholder="e.g. PY-101, TALLY"
                    />
                  </div>
                  <div>
                    <label className="label">Duration</label>
                    <input
                      type="text"
                      className="input"
                      value={courseFormData.duration || ''}
                      onChange={(e) => setCourseFormData({ ...courseFormData, duration: e.target.value })}
                      placeholder="e.g. 3 Months, 6 Weeks"
                    />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
                  <div>
                    <label className="label">Course Timing</label>
                    <input
                      type="text"
                      className="input"
                      value={courseFormData.timing || ''}
                      onChange={(e) => setCourseFormData({ ...courseFormData, timing: e.target.value })}
                      placeholder="e.g. 10:00 AM - 12:00 PM"
                    />
                  </div>
                  <div>
                    <label className="label">Schedule / Days</label>
                    <input
                      type="text"
                      className="input"
                      value={courseFormData.schedule || ''}
                      onChange={(e) => setCourseFormData({ ...courseFormData, schedule: e.target.value })}
                      placeholder="e.g. Mon - Fri / Weekends"
                    />
                  </div>
                </div>
                <div>
                  <label className="label">Category</label>
                  <select
                    className="select"
                    value={courseFormData.category || 'General'}
                    onChange={(e) => setCourseFormData({ ...courseFormData, category: e.target.value })}
                  >
                    <option value="IT & Software">IT & Software</option>
                    <option value="Accounting & Finance">Accounting & Finance</option>
                    <option value="Digital Media & Design">Digital Media & Design</option>
                    <option value="Office Productivity">Office Productivity</option>
                    <option value="Hardware & Networking">Hardware & Networking</option>
                    <option value="Language & Communication">Language & Communication</option>
                    <option value="General">General</option>
                  </select>
                </div>
                <div>
                  <label className="label">Overview / Description</label>
                  <textarea
                    className="input"
                    rows={3}
                    value={courseFormData.description || ''}
                    onChange={(e) => setCourseFormData({ ...courseFormData, description: e.target.value })}
                    placeholder="Brief description of the course, target audience, and key skills taught."
                  />
                </div>
                <div style={{ padding: '12px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <b style={{ fontSize: '0.86rem', color: '#0f172a' }}>Official Website CMS (lbstimn.com)</b>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.84rem', fontWeight: 600, cursor: 'pointer', color: '#1e293b' }}>
                      <input
                        type="checkbox"
                        checked={Number(courseFormData.show_on_website ?? 1) === 1}
                        onChange={(e) => setCourseFormData({ ...courseFormData, show_on_website: e.target.checked ? 1 : 0 })}
                      />
                      Show on lbstimn.com
                    </label>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                    <div>
                      <label className="label">Website Fee Display</label>
                      <input
                        type="text"
                        className="input"
                        value={courseFormData.website_fee || ''}
                        onChange={(e) => setCourseFormData({ ...courseFormData, website_fee: e.target.value })}
                        placeholder="e.g., ₹8,500 or ₹1,500/mo"
                      />
                    </div>
                    <div>
                      <label className="label">Website Cover Image URL</label>
                      <input
                        type="url"
                        className="input"
                        value={courseFormData.website_image_url || ''}
                        onChange={(e) => setCourseFormData({ ...courseFormData, website_image_url: e.target.value })}
                        placeholder="https://lbstimn.com/images/..."
                      />
                    </div>
                  </div>
                  <div>
                    <label className="label">Website Course Highlights</label>
                    <textarea
                      className="input"
                      rows={2}
                      value={courseFormData.website_highlights || ''}
                      onChange={(e) => setCourseFormData({ ...courseFormData, website_highlights: e.target.value })}
                      placeholder="Key highlights shown on lbstimn.com (e.g., Live Projects, Govt. Recognized Certificate, 100% Practical)"
                    />
                  </div>
                </div>
                {isAdmin && (
                  <div>
                    <label className="label" htmlFor="new-course-material">Upload course material (optional)</label>
                    <input
                      id="new-course-material"
                      type="file"
                      className="input"
                      accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp,.txt,.csv,.zip,.mp4"
                      onChange={(event) => setCourseUploadFile(event.target.files?.[0] || null)}
                    />
                    <small style={{ color: '#64748b', fontSize: '0.78rem', display: 'block', marginTop: '0.25rem' }}>
                      PDF, Office documents, images, TXT, CSV, ZIP, or MP4 · Maximum 20 MB
                    </small>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => { setCourseUploadFile(null); setShowCourseModal(false); }} disabled={savingCourse}>Cancel</button>
                <button type="submit" className="btn primary" disabled={savingCourse}>{savingCourse ? 'Saving...' : 'Save Course'}</button>
              </div>
            </form>
      </Modal>

      {/* Modal: Add/Edit Module */}
      <Modal
        isOpen={Boolean(showModuleModal)}
        onClose={() => { if (!savingModule) setShowModuleModal(false); }}
        disableClose={savingModule}
        maxWidth="560px"
        zIndex={9999}
        ariaLabelledBy="module-modal-title"
      >
            <div className="modal-head">
              <h3 id="module-modal-title">{moduleFormData.id ? 'Edit Curriculum Module' : 'Add Curriculum Module'}</h3>
              <button className="btn close-btn" type="button" onClick={() => setShowModuleModal(false)}>×</button>
            </div>
            <form onSubmit={handleSaveModule}>
              <div className="modal-body curriculum-module-fields">
                <div className="curriculum-module-grid">
                  <div>
                    <label className="label">Module #</label>
                    <input
                      type="number"
                      className="input"
                      value={moduleFormData.module_no}
                      onChange={(e) => setModuleFormData({ ...moduleFormData, module_no: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="label">Module Title *</label>
                    <input
                      type="text"
                      className="input"
                      required
                      value={moduleFormData.title}
                      onChange={(e) => setModuleFormData({ ...moduleFormData, title: e.target.value })}
                      placeholder="e.g. Introduction to Variables & Data Types"
                    />
                  </div>
                </div>
                <div>
                  <label className="label">Topic / Subject Area</label>
                  <input
                    type="text"
                    className="input"
                    value={moduleFormData.topic || ''}
                    onChange={(e) => setModuleFormData({ ...moduleFormData, topic: e.target.value })}
                    placeholder="e.g. Chapter 1, Syntax, Practical Lab"
                  />
                </div>
                <div>
                  <label className="label">Detailed Content & Learning Objectives</label>
                  <textarea
                    className="input"
                    rows={4}
                    value={moduleFormData.content || ''}
                    onChange={(e) => setModuleFormData({ ...moduleFormData, content: e.target.value })}
                    placeholder="List the specific topics, exercises, and outcomes for this module."
                  />
                </div>
                <div>
                  <label className="label" htmlFor="module-publish-status">Website Visibility (Publish Status)</label>
                  <select
                    id="module-publish-status"
                    className="select"
                    value={moduleFormData.publish_status || 'draft'}
                    onChange={(e) => setModuleFormData({ ...moduleFormData, publish_status: e.target.value })}
                  >
                    <option value="draft">Draft — Internal only (hidden from lbstimn.com)</option>
                    <option value="published">Published — Visible on lbstimn.com</option>
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="module-material-upload">Attach Course Materials (PDF, PPT, DOC, etc.)</label>
                  <input
                    id="module-material-upload"
                    type="file"
                    multiple
                    className="input"
                    accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp,.txt,.csv,.zip,.mp4"
                    onChange={(e) => setModuleUploadFiles(Array.from(e.target.files || []))}
                  />
                  {moduleUploadFiles.length > 0 && (
                    <div style={{ marginTop: '0.35rem', fontSize: '0.8rem', color: '#0369a1' }}>
                      {moduleUploadFiles.length} file(s) selected: {moduleUploadFiles.map(f => f.name).join(', ')}
                    </div>
                  )}
                  <small style={{ color: '#64748b', fontSize: '0.78rem', display: 'block', marginTop: '0.25rem' }}>
                    Supports PDF, PPT/PPTX, DOC/DOCX, XLS/XLSX, images, TXT, CSV, ZIP, MP4 · Max 20 MB per file
                  </small>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => { setModuleUploadFiles([]); setShowModuleModal(false); }} disabled={savingModule}>Cancel</button>
                <button type="submit" className="btn primary" disabled={savingModule}>{savingModule ? 'Saving...' : 'Save Module'}</button>
              </div>
            </form>
      </Modal>

      {/* Modal: Add/Edit Syllabus */}
      <Modal
        isOpen={Boolean(showSyllabusModal)}
        onClose={() => { if (!savingSyllabus) setShowSyllabusModal(false); }}
        disableClose={savingSyllabus}
        className="course-content-modal"
        maxWidth="540px"
        zIndex={9999}
        ariaLabel={syllabusFormData.id ? 'Edit Syllabus' : 'Attach Syllabus Document'}
      >
            <div className="modal-head">
              <h3>{syllabusFormData.id ? 'Edit Syllabus' : 'Attach Syllabus Document'}</h3>
              <button className="btn close-btn" onClick={() => setShowSyllabusModal(false)}>×</button>
            </div>
            <form onSubmit={handleSaveSyllabus}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div>
                  <label className="label">Syllabus Title *</label>
                  <input
                    type="text"
                    className="input"
                    required
                    value={syllabusFormData.title}
                    onChange={(e) => setSyllabusFormData({ ...syllabusFormData, title: e.target.value })}
                    placeholder="e.g. Full Syllabus & Certification Guide"
                  />
                </div>
                <div>
                  <label className="label">Version / Year</label>
                  <input
                    type="text"
                    className="input"
                    value={syllabusFormData.version || ''}
                    onChange={(e) => setSyllabusFormData({ ...syllabusFormData, version: e.target.value })}
                    placeholder="e.g. v2026.1, Rev 2.0"
                  />
                </div>
                <div>
                  <label className="label">Document Link / URL</label>
                  <input
                    type="text"
                    inputMode="url"
                    className="input"
                    value={syllabusFormData.document_url || ''}
                    onChange={(e) => setSyllabusFormData({ ...syllabusFormData, document_url: e.target.value })}
                    placeholder="example.com/syllabus.pdf or /uploads/syllabus.pdf"
                  />
                  <small style={{ color: '#64748b', fontSize: '0.78rem', display: 'block', marginTop: '0.25rem' }}>
                    Paste a direct link, or choose a file below.
                  </small>
                </div>
                <div>
                  <label className="label" htmlFor="syllabus-file-upload">Upload Syllabus File</label>
                  <input
                    id="syllabus-file-upload"
                    className="input"
                    type="file"
                    accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp,.txt,.csv,.zip,.mp4"
                    onChange={(event) => setSyllabusUploadFile(event.target.files?.[0] || null)}
                  />
                  <small style={{ color: '#64748b', fontSize: '0.78rem', display: 'block', marginTop: '0.25rem' }}>
                    Accepted documents and media · Maximum 20 MB. Selecting a file uses it instead of the link.
                  </small>
                  {syllabusUploadFile && <small style={{ display: 'block', marginTop: '0.25rem', color: '#0369a1', overflowWrap: 'anywhere' }}>{syllabusUploadFile.name}</small>}
                </div>
                <div>
                  <label className="label">Description / Remarks</label>
                  <textarea
                    className="input"
                    rows={3}
                    value={syllabusFormData.description || ''}
                    onChange={(e) => setSyllabusFormData({ ...syllabusFormData, description: e.target.value })}
                    placeholder="Brief description of what is covered in this syllabus edition."
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setShowSyllabusModal(false)} disabled={savingSyllabus}>Cancel</button>
                <button type="submit" className="btn primary" disabled={savingSyllabus}>{savingSyllabus ? 'Saving...' : 'Save Syllabus'}</button>
              </div>
            </form>
      </Modal>

      {/* Modal: Add/Edit Notes */}
      <Modal
        isOpen={Boolean(showNoteModal)}
        onClose={() => { if (!savingNote) setShowNoteModal(false); }}
        disableClose={savingNote}
        className="course-content-modal"
        maxWidth="560px"
        zIndex={9999}
        ariaLabel={noteFormData.id ? 'Edit Study Note' : 'Add Study Note'}
      >
            <div className="modal-head">
              <h3>{noteFormData.id ? 'Edit Study Note' : 'Add Study Note'}</h3>
              <button className="btn close-btn" onClick={() => setShowNoteModal(false)}>×</button>
            </div>
            <form onSubmit={handleSaveNote}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div>
                  <label className="label">Note Title *</label>
                  <input
                    type="text"
                    className="input"
                    required
                    value={noteFormData.title}
                    onChange={(e) => setNoteFormData({ ...noteFormData, title: e.target.value })}
                    placeholder="e.g. Formula Cheatsheet, Interview Q&A"
                  />
                </div>
                <div>
                  <label className="label">Topic / Unit</label>
                  <input
                    type="text"
                    className="input"
                    value={noteFormData.topic || ''}
                    onChange={(e) => setNoteFormData({ ...noteFormData, topic: e.target.value })}
                    placeholder="e.g. Chapter 4: VLOOKUP & XLOOKUP"
                  />
                </div>
                <div>
                  <label className="label">Note Content / Summary</label>
                  <textarea
                    className="input"
                    rows={4}
                    value={noteFormData.content || ''}
                    onChange={(e) => setNoteFormData({ ...noteFormData, content: e.target.value })}
                    placeholder="Write key takeaways, explanations, formulas, or instructions."
                  />
                </div>
                <div>
                  <label className="label">File / Reference URL (Optional)</label>
                  <input
                    type="text"
                    inputMode="url"
                    className="input"
                    value={noteFormData.attachment_url || ''}
                    onChange={(e) => setNoteFormData({ ...noteFormData, attachment_url: e.target.value })}
                    placeholder="example.com/document.pdf or /uploads/document.pdf"
                  />
                </div>
                <div>
                  <label className="label" htmlFor="note-file-upload">Upload Note Attachment</label>
                  <input
                    id="note-file-upload"
                    className="input"
                    type="file"
                    accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp,.txt,.csv,.zip,.mp4"
                    onChange={(event) => setNoteUploadFile(event.target.files?.[0] || null)}
                  />
                  <small style={{ color: '#64748b', fontSize: '0.78rem', display: 'block', marginTop: '0.25rem' }}>
                    Accepted documents and media · Maximum 20 MB. Selecting a file uses it instead of the link.
                  </small>
                  {noteUploadFile && <small style={{ display: 'block', marginTop: '0.25rem', color: '#0369a1', overflowWrap: 'anywhere' }}>{noteUploadFile.name}</small>}
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setShowNoteModal(false)} disabled={savingNote}>Cancel</button>
                <button type="submit" className="btn primary" disabled={savingNote}>{savingNote ? 'Saving...' : 'Save Note'}</button>
              </div>
            </form>
      </Modal>
    </div>
  );
}
