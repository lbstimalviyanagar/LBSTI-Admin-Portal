import React, { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../services/api';
import Icon from '../components/Icons';
import { getTelUrl, getWhatsAppUrl } from '../utils/helpers';

const STATUS_TABS = [
  { key: 'Pending Approval', label: 'Pending Approval' },
  { key: 'Approved', label: 'Approved' },
  { key: 'Rejected', label: 'Rejected' },
  { key: 'All', label: 'All' }
];

function statusPillClass(status) {
  const s = String(status || '').toLowerCase().replace(/[^a-z]/g, '');
  if (s === 'approved') return 'pill s-approved';
  if (s === 'rejected') return 'pill s-rejected';
  return 'pill s-pendingapproval';
}

function formatDateTimeIst(value) {
  if (!value) return '—';
  const str = String(value).trim();
  const normalized = str.includes('T') ? str : str.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return str;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatDateOnly(value) {
  if (!value) return '—';
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function resolvePaymentProofSrc(rawData, fileName = '') {
  const raw = String(rawData || '').trim();
  if (!raw) return null;
  if (raw.startsWith('data:')) {
    const isPdf = raw.startsWith('data:application/pdf');
    return { src: raw, isPdf };
  }
  const lowerName = String(fileName || '').toLowerCase();
  if (lowerName.endsWith('.pdf') || raw.startsWith('JVBERi0')) {
    return { src: `data:application/pdf;base64,${raw}`, isPdf: true };
  }
  const mime = lowerName.endsWith('.png')
    ? 'image/png'
    : lowerName.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg';
  return { src: `data:${mime};base64,${raw}`, isPdf: false };
}

export default function OnlineAdmissionsPage({ onToast, onPendingCountChange, onApproved }) {
  const [applications, setApplications] = useState([]);
  const [statusFilter, setStatusFilter] = useState('Pending Approval');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [acting, setActing] = useState('');

  const fetchAllApplications = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError('');
    try {
      const list = await api.getOnlineAdmissions('All');
      setApplications(list);
      const pendingCount = list.filter(item => item.status === 'Pending Approval').length;
      if (onPendingCountChange) onPendingCountChange(pendingCount);
    } catch (err) {
      setLoadError(err.message || 'Could not load online admission applications.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    fetchAllApplications(false);
  }, [fetchAllApplications]);

  const counts = useMemo(() => {
    const c = { 'Pending Approval': 0, Approved: 0, Rejected: 0, All: applications.length };
    applications.forEach((app) => {
      if (c[app.status] !== undefined) c[app.status] += 1;
    });
    return c;
  }, [applications]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applications.filter((app) => {
      if (statusFilter !== 'All' && app.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = [
        app.application_ref,
        app.student_name,
        app.guardian_name,
        app.phone,
        app.alt_phone,
        app.email,
        app.course,
        app.preferred_batch_time,
        app.utr_number,
        app.approved_student_id,
        app.approved_enrollment_id
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [applications, statusFilter, search]);

  const openDetailModal = async (appRow) => {
    setSelectedId(appRow.id);
    setDetail(appRow);
    setDetailError('');
    setReviewNotes(appRow.review_notes || '');
    setDetailLoading(true);
    try {
      const full = await api.getOnlineAdmissionDetail(appRow.id);
      setDetail(full);
      setReviewNotes(full.review_notes || '');
    } catch (err) {
      setDetailError(err.message || 'Unable to load full application details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetailModal = () => {
    if (acting) return;
    setSelectedId(null);
    setDetail(null);
    setDetailError('');
    setReviewNotes('');
  };

  const handleApprove = async (targetApp) => {
    if (!targetApp || acting) return;
    setActing('approve');
    try {
      const res = await api.approveOnlineAdmission(targetApp.id);
      if (onToast) {
        onToast(
          `Approved! Student ID: ${res.studentId || 'Created'} | Enrollment ID: ${res.enrollmentId || 'Created'}`
        );
      }
      await fetchAllApplications(true);
      if (onApproved) onApproved();
      if (selectedId === targetApp.id) {
        setSelectedId(null);
        setDetail(null);
      }
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to approve application.', true);
    } finally {
      setActing('');
    }
  };

  const handleReject = async (targetApp) => {
    if (!targetApp || acting) return;
    setActing('reject');
    try {
      await api.rejectOnlineAdmission(targetApp.id, reviewNotes.trim());
      if (onToast) onToast(`Application ${targetApp.application_ref} marked as Rejected.`);
      await fetchAllApplications(true);
      if (selectedId === targetApp.id) {
        setSelectedId(null);
        setDetail(null);
        setReviewNotes('');
      }
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to reject application.', true);
    } finally {
      setActing('');
    }
  };

  const proof = useMemo(
    () => resolvePaymentProofSrc(detail?.payment_screenshot_data, detail?.payment_screenshot_name),
    [detail]
  );

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Online Admissions</h2>
          <p>
            Review incoming website admission applications from <code>lbstimn.com/admission/</code> before adding them to Students &amp; Enrollments.
          </p>
        </div>

        <div className="controls">
          <button
            className="btn"
            type="button"
            onClick={() => fetchAllApplications(false)}
            disabled={loading}
          >
            <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={18} /></span>
            Refresh
          </button>
        </div>
      </div>

      {loadError && (
        <div className="banner" role="alert">
          <div>
            <b>Couldn&apos;t load online admissions</b>
            <span>{loadError}</span>
          </div>
          <button className="btn" type="button" onClick={() => fetchAllApplications(false)}>
            Try again
          </button>
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Application Status Filters">
        {STATUS_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            className="tab"
            aria-selected={statusFilter === t.key ? 'true' : 'false'}
            onClick={() => setStatusFilter(t.key)}
          >
            <span>{t.label}</span>
            <span className="count">({counts[t.key] ?? 0})</span>
          </button>
        ))}
      </div>

      <div className="card">
        <div className="toolbar">
          <div className="search">
            <span className="si"><Icon name="search" size={16} /></span>
            <input
              type="search"
              className="input"
              style={{ paddingLeft: '36px' }}
              placeholder="Search by ref, student name, phone, course, or UTR..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div style={{ fontSize: '0.85rem', color: 'var(--muted)', fontWeight: 600 }}>
            Showing {filteredRows.length} {filteredRows.length === 1 ? 'application' : 'applications'}
          </div>
        </div>

        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>Application Ref</th>
                <th>Student &amp; Guardian</th>
                <th>Phone</th>
                <th>Course &amp; Batch</th>
                <th>Payment &amp; UTR</th>
                <th>Status</th>
                <th>Submitted</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '32px', color: 'var(--muted)' }}>
                    Loading online admission applications...
                  </td>
                </tr>
              )}
              {!loading && filteredRows.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: 'var(--muted)' }}>
                    No {statusFilter !== 'All' ? statusFilter.toLowerCase() : ''} admission applications found.
                  </td>
                </tr>
              )}
              {!loading && filteredRows.map((app) => {
                const telUrl = getTelUrl(app.phone);
                const waUrl = getWhatsAppUrl(
                  app.phone,
                  `Hello ${app.student_name}, regarding your LBSTI admission application (${app.application_ref}) for ${app.course}...`
                );
                return (
                  <tr key={app.id}>
                    <td>
                      <div style={{ fontWeight: 800, color: 'var(--navy-900)', fontSize: '0.86rem' }}>
                        {app.application_ref}
                      </div>
                      {app.has_screenshot && (
                        <div style={{ fontSize: '0.75rem', color: '#047857', fontWeight: 700, marginTop: '2px' }}>
                          Proof attached
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ fontWeight: 700, color: 'var(--text)' }}>{app.student_name}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                        S/o, D/o: {app.guardian_name}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{app.phone}</div>
                      <div style={{ display: 'flex', gap: '8px', marginTop: '4px', alignItems: 'center' }}>
                        {telUrl && (
                          <a
                            href={telUrl}
                            title={`Call ${app.phone}`}
                            style={{ color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.76rem', fontWeight: 700 }}
                          >
                            <Icon name="phone" size={13} /> Call
                          </a>
                        )}
                        {waUrl && (
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`WhatsApp ${app.phone}`}
                            style={{ color: '#059669', display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.76rem', fontWeight: 700 }}
                          >
                            <Icon name="whatsapp" size={14} /> WhatsApp
                          </a>
                        )}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 700, color: 'var(--text)' }}>{app.course}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                        {app.preferred_batch_time || 'Batch: Flexible'}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{app.payment_mode || 'Pay at Campus'}</div>
                      {app.utr_number && (
                        <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                          UTR: {app.utr_number}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={statusPillClass(app.status)}>{app.status}</span>
                      {app.status === 'Approved' && app.approved_student_id && (
                        <div style={{ fontSize: '0.75rem', color: '#047857', fontWeight: 700, marginTop: '4px' }}>
                          {app.approved_student_id} &bull; {app.approved_enrollment_id}
                        </div>
                      )}
                    </td>
                    <td style={{ fontSize: '0.82rem', color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                      {formatDateTimeIst(app.created_at)}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn sm primary"
                        onClick={() => openDetailModal(app)}
                      >
                        <span className="ic"><Icon name="eye" size={15} /></span>
                        View Details
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {selectedId !== null && detail && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="oadm-modal-title"
          onClick={(e) => { if (e.target === e.currentTarget) closeDetailModal(); }}
        >
          <div className="modal" style={{ width: 'min(860px, 100%)' }}>
            <div className="modal-head">
              <div>
                <h3 id="oadm-modal-title" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <span>{detail.student_name}</span>
                  <span className={statusPillClass(detail.status)}>{detail.status}</span>
                </h3>
                <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: '3px' }}>
                  Ref: <b>{detail.application_ref}</b> &bull; Submitted {formatDateTimeIst(detail.created_at)}
                </div>
              </div>
              <button
                type="button"
                className="icon-btn close-btn"
                aria-label="Close modal"
                onClick={closeDetailModal}
                disabled={!!acting}
              >
                <Icon name="x" size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {detailError && (
                <div className="banner" role="alert">
                  <span>{detailError}</span>
                </div>
              )}

              {detail.status === 'Approved' && (
                <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '12px', padding: '12px 14px', color: '#065f46', fontSize: '0.9rem' }}>
                  <b>Approved &amp; Enrolled</b> &mdash; Student ID: <b>{detail.approved_student_id}</b> &bull; Enrollment ID: <b>{detail.approved_enrollment_id}</b>
                  {detail.reviewed_by && (
                    <div style={{ fontSize: '0.8rem', marginTop: '3px' }}>
                      Reviewed by {detail.reviewed_by} on {formatDateTimeIst(detail.reviewed_at)}
                    </div>
                  )}
                </div>
              )}

              {detail.status === 'Rejected' && (
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', padding: '12px 14px', color: '#991b1b', fontSize: '0.9rem' }}>
                  <b>Rejected</b>
                  {detail.reviewed_by && ` by ${detail.reviewed_by}`}
                  {detail.reviewed_at && ` on ${formatDateTimeIst(detail.reviewed_at)}`}
                  {detail.review_notes && (
                    <div style={{ marginTop: '4px', fontSize: '0.86rem' }}>
                      Reason: {detail.review_notes}
                    </div>
                  )}
                </div>
              )}

              <div className="oadm-detail-grid">
                <div className="oadm-detail-item">
                  <div className="k">Student Name</div>
                  <div className="v">{detail.student_name}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Guardian / Father Name</div>
                  <div className="v">{detail.guardian_name || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Date of Birth</div>
                  <div className="v">{formatDateOnly(detail.dob)}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Gender</div>
                  <div className="v">{detail.gender || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Primary Phone</div>
                  <div className="v" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span>{detail.phone}</span>
                    {getTelUrl(detail.phone) && (
                      <a href={getTelUrl(detail.phone)} className="btn sm" style={{ padding: '4px 9px', fontSize: '0.78rem' }}>
                        <Icon name="phone" size={13} /> Call
                      </a>
                    )}
                    {getWhatsAppUrl(detail.phone, `Hello ${detail.student_name}, regarding your LBSTI admission (${detail.application_ref})...`) && (
                      <a
                        href={getWhatsAppUrl(detail.phone, `Hello ${detail.student_name}, regarding your LBSTI admission (${detail.application_ref})...`)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn sm"
                        style={{ padding: '4px 9px', fontSize: '0.78rem', color: '#047857' }}
                      >
                        <Icon name="whatsapp" size={14} /> WhatsApp
                      </a>
                    )}
                  </div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Alternate Phone</div>
                  <div className="v">{detail.alt_phone || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Email</div>
                  <div className="v">{detail.email || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Qualification</div>
                  <div className="v">{detail.qualification || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Selected Course</div>
                  <div className="v">{detail.course}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Preferred Batch Time</div>
                  <div className="v">{detail.preferred_batch_time || 'Flexible'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Payment Mode</div>
                  <div className="v">{detail.payment_mode || 'Pay at Campus'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">UTR / Reference Number</div>
                  <div className="v">{detail.utr_number || '—'}</div>
                </div>
              </div>

              <div className="oadm-detail-item">
                <div className="k">Full Residential Address</div>
                <div className="v">{detail.address || '—'}</div>
              </div>

              <div className="oadm-detail-item">
                <div className="k" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Payment Proof {detail.payment_screenshot_name ? `(${detail.payment_screenshot_name})` : ''}</span>
                  {proof && (
                    <a
                      href={proof.src}
                      download={detail.payment_screenshot_name || `${detail.application_ref}-proof`}
                      className="btn sm"
                      style={{ textTransform: 'none', letterSpacing: 0 }}
                    >
                      <Icon name="download" size={14} /> Download
                    </a>
                  )}
                </div>
                {detailLoading ? (
                  <div style={{ padding: '18px 0', color: 'var(--muted)', fontSize: '0.88rem' }}>
                    Loading payment proof...
                  </div>
                ) : proof ? (
                  proof.isPdf ? (
                    <iframe
                      title="Payment Proof PDF"
                      src={proof.src}
                      style={{ width: '100%', height: '360px', border: '1px solid var(--line)', borderRadius: '10px', marginTop: '8px', background: '#fff' }}
                    />
                  ) : (
                    <div style={{ marginTop: '8px', textAlign: 'center', background: '#fff', border: '1px solid var(--line)', borderRadius: '10px', padding: '10px' }}>
                      <img
                        src={proof.src}
                        alt={detail.payment_screenshot_name || 'Payment proof'}
                        style={{ maxWidth: '100%', maxHeight: '380px', borderRadius: '8px', objectFit: 'contain' }}
                      />
                    </div>
                  )
                ) : (
                  <div style={{ color: 'var(--muted)', fontSize: '0.86rem', marginTop: '4px' }}>
                    No payment screenshot or PDF uploaded.
                  </div>
                )}
              </div>

              {detail.status === 'Pending Approval' && (
                <div className="fld">
                  <label htmlFor="oadm-review-notes">Review Notes (optional &mdash; recorded if rejected)</label>
                  <textarea
                    id="oadm-review-notes"
                    className="textarea"
                    rows={2}
                    placeholder="e.g., Duplicate application, invalid UTR, or verification remarks..."
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    disabled={!!acting}
                  />
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={closeDetailModal}
                disabled={!!acting}
              >
                Close
              </button>
              {detail.status === 'Pending Approval' && (
                <>
                  <button
                    type="button"
                    className="btn danger-solid"
                    onClick={() => handleReject(detail)}
                    disabled={!!acting}
                  >
                    <Icon name="x" size={16} />
                    {acting === 'reject' ? 'Rejecting...' : 'Reject'}
                  </button>
                  <button
                    type="button"
                    className="btn success"
                    onClick={() => handleApprove(detail)}
                    disabled={!!acting}
                  >
                    <Icon name="check" size={16} />
                    {acting === 'approve' ? 'Approving...' : 'Approve & Enroll'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
