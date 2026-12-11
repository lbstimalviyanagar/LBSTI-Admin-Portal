import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Icon from './Icons';
import api from '../services/api';

function buildStudentMetrics(st, enrollments = []) {
  if (!st) return null;
  const sidKey = String(st.studentId || '').trim().toLowerCase();
  const matchedEnr = Array.isArray(st.enrollments)
    ? st.enrollments
    : enrollments.filter(e => String(e.studentId || '').trim().toLowerCase() === sidKey);
  const courses = Array.isArray(st.courses)
    ? st.courses
    : Array.from(new Set(matchedEnr.map(e => String(e.course || '').trim()).filter(Boolean)));
  return {
    ...st,
    enrollments: matchedEnr,
    enrollmentCount: st.enrollmentCount ?? matchedEnr.length,
    courses,
    feesCount: st.feesCount ?? st.paymentCount ?? 0,
    totalPaid: st.totalPaid ?? 0
  };
}

export default function StudentMergeModal({
  isOpen,
  initialStudent = null,
  students = [],
  enrollments = [],
  onClose,
  onMerged,
  onToast
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [groups, setGroups] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [primaryId, setPrimaryId] = useState('');
  const [duplicateId, setDuplicateId] = useState('');
  const [candidateSearch, setCandidateSearch] = useState('');
  const [keepGuardian, setKeepGuardian] = useState('primary'); // 'primary' | 'duplicate'
  const [merging, setMerging] = useState(false);

  const toast = useCallback((msg, isErr = false) => {
    if (onToast) onToast(msg, isErr);
  }, [onToast]);

  const enrichedMap = useMemo(() => {
    const map = new Map();
    (students || []).forEach(s => {
      if (s.studentId) {
        map.set(String(s.studentId).trim().toLowerCase(), buildStudentMetrics(s, enrollments));
      }
    });
    (groups || []).forEach(g => {
      (g.records || []).forEach(r => {
        if (r.studentId) {
          map.set(String(r.studentId).trim().toLowerCase(), buildStudentMetrics(r, enrollments));
        }
      });
    });
    return map;
  }, [students, enrollments, groups]);

  const loadDuplicates = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getDuplicateStudents();
      const fetchedGroups = Array.isArray(res?.groups) ? res.groups : [];
      setGroups(fetchedGroups);
      return fetchedGroups;
    } catch (err) {
      setError(err?.message || 'Unable to scan duplicate student records.');
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setKeepGuardian('primary');
    setSearchQuery('');
    setCandidateSearch('');

    const initSid = initialStudent?.studentId || '';
    setPrimaryId(initSid);
    setDuplicateId('');

    loadDuplicates().then((fetchedGroups) => {
      if (initSid) {
        const initKey = String(initSid).trim().toLowerCase();
        const matchingGroup = fetchedGroups.find(g =>
          (g.records || []).some(r => String(r.studentId || '').trim().toLowerCase() === initKey)
        );
        if (matchingGroup) {
          const other = matchingGroup.records.find(r => String(r.studentId || '').trim().toLowerCase() !== initKey);
          if (other?.studentId) setDuplicateId(other.studentId);
        }
      } else if (fetchedGroups.length > 0 && fetchedGroups[0].records?.length >= 2) {
        setPrimaryId(fetchedGroups[0].records[0].studentId);
        setDuplicateId(fetchedGroups[0].records[1].studentId);
      }
    });
  }, [isOpen, initialStudent, loadDuplicates]);

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(g => {
      if (String(g.displayName || '').toLowerCase().includes(q)) return true;
      return (g.records || []).some(r =>
        String(r.studentId || '').toLowerCase().includes(q) ||
        String(r.phone || '').toLowerCase().includes(q) ||
        String(r.altPhone || '').toLowerCase().includes(q) ||
        String(r.guardianName || '').toLowerCase().includes(q)
      );
    });
  }, [groups, searchQuery]);

  const searchableCandidates = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    const pKey = String(primaryId || '').trim().toLowerCase();
    const list = (students || []).filter(s => String(s.studentId || '').trim().toLowerCase() !== pKey);
    if (!q) return list.slice(0, 30);
    return list.filter(s =>
      String(s.name || '').toLowerCase().includes(q) ||
      String(s.studentId || '').toLowerCase().includes(q) ||
      String(s.phone || '').toLowerCase().includes(q) ||
      String(s.guardianName || '').toLowerCase().includes(q)
    ).slice(0, 30);
  }, [students, primaryId, candidateSearch]);

  if (!isOpen) return null;

  const primaryStudent = primaryId ? enrichedMap.get(String(primaryId).trim().toLowerCase()) : null;
  const duplicateStudent = duplicateId ? enrichedMap.get(String(duplicateId).trim().toLowerCase()) : null;

  const handleSwap = () => {
    setPrimaryId(duplicateId);
    setDuplicateId(primaryId);
    setKeepGuardian(prev => (prev === 'primary' ? 'duplicate' : 'primary'));
  };

  const handleMerge = async () => {
    if (!primaryStudent || !duplicateStudent) return;
    setMerging(true);
    try {
      const res = await api.mergeStudents({
        primaryStudentId: primaryStudent.studentId,
        duplicateStudentId: duplicateStudent.studentId,
        keepGuardian
      });
      toast(res?.message || `Merged ${duplicateStudent.studentId} into ${primaryStudent.studentId}.`);
      const nextGroups = await loadDuplicates();
      if (onMerged) await onMerged();
      if (nextGroups.length > 0 && nextGroups[0].records?.length >= 2) {
        setPrimaryId(nextGroups[0].records[0].studentId);
        setDuplicateId(nextGroups[0].records[1].studentId);
        setKeepGuardian('primary');
      } else {
        setDuplicateId('');
        if (initialStudent) onClose();
      }
    } catch (err) {
      toast(err?.message || 'Failed to merge student records.', true);
    } finally {
      setMerging(false);
    }
  };

  const renderStudentCard = (st, roleLabel, accentColor, bgColor) => (
    <div style={{
      border: `1.5px solid ${accentColor}`,
      borderRadius: '10px',
      background: bgColor,
      padding: '12px 14px',
      display: 'grid',
      gap: '6px',
      minWidth: 0
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.74rem', fontWeight: 800, textTransform: 'uppercase', color: accentColor }}>
          {roleLabel}
        </span>
        {st && (
          <span style={{ fontSize: '0.78rem', fontWeight: 700, padding: '2px 8px', borderRadius: '6px', background: '#fff', border: '1px solid #cbd5e1', color: '#0f172a' }}>
            {st.studentId}
          </span>
        )}
      </div>
      {!st ? (
        <div style={{ padding: '18px 8px', textAlign: 'center', color: '#64748b', fontSize: '0.84rem' }}>
          Select a student record to compare
        </div>
      ) : (
        <>
          <div style={{ fontWeight: 700, fontSize: '1rem', color: '#0f172a' }}>{st.name}</div>
          <div style={{ fontSize: '0.82rem', color: '#334155', display: 'grid', gap: '3px' }}>
            <div><strong>Guardian:</strong> {st.guardianName || '–'}</div>
            <div><strong>Phone:</strong> {st.phone || '–'}{st.altPhone ? ` (Alt: ${st.altPhone})` : ''}</div>
            <div><strong>Email:</strong> {st.email || '–'}</div>
            <div><strong>Address:</strong> {st.address || '–'}</div>
            <div>
              <strong>Enrollments ({st.enrollmentCount || 0}):</strong>{' '}
              {(st.courses && st.courses.length > 0) ? st.courses.join(', ') : 'None'}
            </div>
            <div>
              <strong>Fee Payments:</strong> {st.feesCount || 0} receipt(s) &bull; ₹{Number(st.totalPaid || 0).toLocaleString('en-IN')}
            </div>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 1250 }}
      onMouseDown={(e) => {
        if (e.target.classList.contains('modal-backdrop') && !merging) onClose();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Merge Duplicate Students"
        style={{
          maxWidth: '980px',
          width: 'calc(100vw - 24px)',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        <div className="modal-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0 }}>Scan &amp; Merge Duplicate Students</h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '2px' }}>
              Safely combine duplicate student profiles (e.g. Father&apos;s vs Husband&apos;s guardian or changed phone) inside a database transaction.
            </div>
          </div>
          <button type="button" className="close-btn" onClick={onClose} disabled={merging} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '16px', padding: '18px' }}>
          {/* Filter / Group selector */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div className="search" style={{ flex: '1 1 260px', maxWidth: '420px' }}>
              <span className="si"><Icon name="search" size={16} /></span>
              <input
                type="search"
                className="input"
                placeholder="Search duplicate groups by Name, STU ID, Phone, Guardian..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <button type="button" className="btn sm" onClick={loadDuplicates} disabled={loading || merging}>
              <span className="ic"><Icon name="refresh" size={14} /></span>
              <span>{loading ? 'Scanning...' : `Rescan (${groups.length} groups)`}</span>
            </button>
          </div>

          {error && (
            <div className="banner" role="alert">
              <div>
                <b>Duplicate scan failed</b>
                <span>{error}</span>
              </div>
            </div>
          )}

          {/* Duplicate Groups List */}
          {!loading && filteredGroups.length > 0 && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', maxHeight: '190px', overflowY: 'auto', background: '#fff' }}>
              {filteredGroups.map((g) => (
                <div
                  key={g.normalizedName}
                  style={{
                    padding: '10px 14px',
                    borderBottom: '1px solid #f1f5f9',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '8px'
                  }}
                >
                  <div>
                    <strong style={{ color: '#0f172a' }}>{g.displayName}</strong>{' '}
                    <span className="pill" style={{ background: '#fef3c7', color: '#92400e', fontSize: '0.73rem', fontWeight: 700 }}>
                      {g.count} records
                    </span>
                    <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '3px' }}>
                      {g.records.map(r => `${r.studentId} (${r.guardianName || 'No guardian'} · ${r.phone || 'No phone'})`).join('  |  ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn sm primary"
                    onClick={() => {
                      if (g.records.length >= 2) {
                        setPrimaryId(g.records[0].studentId);
                        setDuplicateId(g.records[1].studentId);
                        setKeepGuardian('primary');
                      }
                    }}
                  >
                    Compare &amp; Merge
                  </button>
                </div>
              ))}
            </div>
          )}

          {!loading && groups.length === 0 && (
            <div style={{ padding: '14px 16px', borderRadius: '8px', background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', fontSize: '0.86rem' }}>
              ✓ No exact-name duplicate student groups detected automatically. You can still pick any two records below by searching Name, ID, or Phone.
            </div>
          )}

          {/* Manual Student Pickers */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px', alignItems: 'end' }}>
            <div>
              <label className="label" style={{ display: 'block', marginBottom: '4px' }}>Primary Record (Keep)</label>
              <select
                className="select"
                value={primaryId}
                onChange={(e) => setPrimaryId(e.target.value)}
                disabled={merging}
                style={{ width: '100%' }}
              >
                <option value="">Select primary student...</option>
                {(students || []).map(s => (
                  <option key={s.studentId} value={s.studentId}>
                    {s.studentId} — {s.name} ({s.phone || 'No phone'})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" style={{ display: 'block', marginBottom: '4px' }}>
                Search &amp; Select Duplicate Record (Will Be Merged &amp; Removed)
              </label>
              <div style={{ display: 'grid', gap: '6px' }}>
                <input
                  type="search"
                  className="input"
                  placeholder="Filter duplicate by Name, STU ID, Phone..."
                  value={candidateSearch}
                  onChange={(e) => setCandidateSearch(e.target.value)}
                  disabled={merging}
                />
                <select
                  className="select"
                  value={duplicateId}
                  onChange={(e) => setDuplicateId(e.target.value)}
                  disabled={merging}
                  style={{ width: '100%' }}
                >
                  <option value="">Select duplicate student to merge...</option>
                  {searchableCandidates.map(s => (
                    <option key={s.studentId} value={s.studentId}>
                      {s.studentId} — {s.name} ({s.guardianName || 'No guardian'} · {s.phone || 'No phone'})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Side-by-Side Comparison */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '12px' }}>
            {renderStudentCard(primaryStudent, 'Primary Record (Keep)', '#15803d', '#f0fdf4')}
            {renderStudentCard(duplicateStudent, 'Duplicate Record (Merge & Delete)', '#b91c1c', '#fef2f2')}
          </div>

          {/* Controls: Swap + Keep Guardian */}
          {primaryStudent && duplicateStudent && (
            <div style={{
              padding: '12px 14px',
              borderRadius: '10px',
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0f172a' }}>Keep Guardian Name:</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.84rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="keep-guardian-choice"
                    checked={keepGuardian === 'primary'}
                    onChange={() => setKeepGuardian('primary')}
                    disabled={merging}
                  />
                  <span>Primary ({primaryStudent.guardianName || 'Blank'})</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.84rem', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="keep-guardian-choice"
                    checked={keepGuardian === 'duplicate'}
                    onChange={() => setKeepGuardian('duplicate')}
                    disabled={merging}
                  />
                  <span>Duplicate ({duplicateStudent.guardianName || 'Blank'})</span>
                </label>
              </div>

              <button type="button" className="btn sm" onClick={handleSwap} disabled={merging}>
                ⇄ Swap Primary ↔ Duplicate
              </button>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
            All enrollments, fees, attendance &amp; batch links move to Primary; Duplicate&apos;s phone is saved as Alt Phone.
          </span>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={onClose} disabled={merging}>Close</button>
            <button
              type="button"
              className="btn danger-solid"
              disabled={!primaryStudent || !duplicateStudent || merging}
              onClick={handleMerge}
            >
              {merging ? 'Merging Safely...' : `Merge ${duplicateStudent?.studentId || 'Duplicate'} into ${primaryStudent?.studentId || 'Primary'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
