import React, { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../services/api';
import Icon from '../components/Icons';
import ConfirmDialog from '../components/ConfirmDialog';
import Modal from '../components/Modal';
import { getTelUrl, getWhatsAppUrl, buildFeeReceiptWhatsAppMessage } from '../utils/helpers';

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
  let normalized = str.includes('T') ? str : str.replace(' ', 'T');
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)) {
    normalized += '+05:30';
  }
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return str;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata'
  });
}

function formatDateOnly(value) {
  if (!value) return '—';
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata'
  });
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

function openDataUrlInNewTab(dataUrl, title = 'Payment Proof') {
  try {
    const parts = dataUrl.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const bstr = atob(parts[1] || '');
    const u8 = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i += 1) {
      u8[i] = bstr.charCodeAt(i);
    }
    const blob = new Blob([u8], { type: mime });
    const blobUrl = URL.createObjectURL(blob);
    const win = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    if (!win) {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  } catch (e) {
    const win = window.open('', '_blank', 'noopener,noreferrer');
    if (win) {
      win.document.title = title;
      win.document.write(`<img src="${dataUrl}" style="max-width:100%;height:auto;" />`);
    }
  }
}

export default function OnlineAdmissionsPage({ user, onToast, onPendingCountChange, onApproved }) {
  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';

  const [applications, setApplications] = useState([]);
  const [statusFilter, setStatusFilter] = useState('Pending Approval');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [selectedApp, setSelectedApp] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [acting, setActing] = useState('');
  const [confirmDeleteApp, setConfirmDeleteApp] = useState(null);
  const [batches, setBatches] = useState([]);
  const [approveBatchId, setApproveBatchId] = useState('');
  const [approveTotalFee, setApproveTotalFee] = useState('');
  const [approveInitialPaid, setApproveInitialPaid] = useState('');
  const [approvePaymentMode, setApprovePaymentMode] = useState('Cash');
  const [approveUtrNumber, setApproveUtrNumber] = useState('');
  const [approvalErrors, setApprovalErrors] = useState({});

  const deriveDefaultPaymentMode = (app) => {
    const rawMode = String(app?.payment_mode || '').trim();
    const hasUtr = Boolean(String(app?.utr_number || '').trim());
    if (rawMode.toLowerCase().includes('pay at campus') || rawMode.toLowerCase() === 'cash') return 'Cash';
    if (hasUtr) {
      if (rawMode.toLowerCase() === 'bank transfer') return 'Bank Transfer';
      if (rawMode.toLowerCase() === 'card') return 'Card';
      return 'UPI';
    }
    if (['UPI', 'Bank Transfer', 'Card', 'Cash'].includes(rawMode)) return rawMode;
    return 'Cash';
  };

  useEffect(() => {
    api.getBatches().then((list) => {
      if (Array.isArray(list)) setBatches(list);
    }).catch(() => {});
  }, []);

  const fetchAllApplications = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError('');
    try {
      const list = await api.getAdmissions('All');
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

  const openDetailModal = async (row) => {
    setSelectedApp(row);
    setDetailError('');
    setReviewNotes(row.review_notes || '');
    const matchingBatch = batches.find(b =>
      String(b.status || '').toLowerCase() !== 'completed' &&
      String(b.course_name || '').trim().toLowerCase() === String(row.course || '').trim().toLowerCase() &&
      (!row.preferred_batch_time || String(b.batch_time || '').toLowerCase().includes(String(row.preferred_batch_time).toLowerCase()))
    ) || batches.find(b =>
      String(b.status || '').toLowerCase() !== 'completed' &&
      String(b.course_name || '').trim().toLowerCase() === String(row.course || '').trim().toLowerCase()
    );
    setApproveBatchId(matchingBatch ? String(matchingBatch.id) : '');
    setApproveTotalFee('');
    setApproveInitialPaid('');
    setApprovePaymentMode(deriveDefaultPaymentMode(row));
    setApproveUtrNumber(String(row.utr_number || '').trim());
    setApprovalErrors({});
    setDetailLoading(true);
    try {
      const res = await api.getAdmissionDetail(row.id);
      const full = res?.application || res;
      setSelectedApp(prev => ({ ...(prev && prev.id === row.id ? prev : row), ...(full || {}) }));
      setReviewNotes((full?.review_notes ?? row.review_notes) || '');
      setApprovePaymentMode(deriveDefaultPaymentMode(full || row));
      setApproveUtrNumber(String((full?.utr_number ?? row.utr_number) || '').trim());
    } catch (err) {
      setDetailError(err.message || 'Unable to load full application details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetailModal = () => {
    if (acting) return;
    setSelectedApp(null);
    setDetailError('');
    setReviewNotes('');
    setApprovalErrors({});
  };

  const handleApprove = async (targetApp) => {
    if (!targetApp || acting) return;

    const isFromDetailModal = selectedApp?.id === targetApp.id;
    const totalFeeVal = isFromDetailModal && approveTotalFee !== '' ? Number(approveTotalFee) : 0;
    const initialPaidVal = isFromDetailModal && approveInitialPaid !== '' ? Number(approveInitialPaid) : 0;
    const modeVal = isFromDetailModal ? approvePaymentMode : deriveDefaultPaymentMode(targetApp);
    const utrVal = isFromDetailModal ? approveUtrNumber.trim() : String(targetApp.utr_number || '').trim();

    if (isFromDetailModal) {
      const errs = {};
      if (!Number.isFinite(totalFeeVal) || totalFeeVal <= 0) {
        errs.totalFee = 'Total Course Fee is required and must be greater than 0.';
      }
      if (!Number.isFinite(initialPaidVal) || initialPaidVal < 0) {
        errs.initialPaid = 'Initial Fee Received cannot be negative.';
      } else if (Number.isFinite(totalFeeVal) && totalFeeVal > 0 && initialPaidVal > totalFeeVal) {
        errs.initialPaid = 'Initial Fee Received cannot exceed Total Course Fee.';
      }
      if (initialPaidVal > 0 && modeVal !== 'Cash' && !utrVal) {
        errs.utrNumber = 'UTR is required for non-cash payments.';
      }
      if (Object.keys(errs).length > 0) {
        setApprovalErrors(errs);
        return;
      }
      setApprovalErrors({});
    }

    setActing('approve');
    try {
      const payload = isFromDetailModal ? {
        batchId: approveBatchId ? Number(approveBatchId) : undefined,
        totalCourseFees: totalFeeVal,
        initialPaidAmount: initialPaidVal,
        paymentMode: modeVal,
        utrNumber: utrVal,
        review_notes: reviewNotes.trim()
      } : {};
      const res = await api.approveAdmission(targetApp.id, payload);
      if (onToast) {
        const extras = [
          res.batchAssigned ? 'Batch Assigned' : null,
          res.initialPaymentRecorded ? 'Initial Payment Recorded' : null
        ].filter(Boolean).join(' · ');
        onToast(
          `Approved! Student ID: ${res.studentId || res?.application?.approved_student_id || 'Created'} | Enrollment ID: ${res.enrollmentId || res?.application?.approved_enrollment_id || 'Created'}${extras ? ` (${extras})` : ''}`
        );
      }
      await fetchAllApplications(true);
      if (onApproved) onApproved();
      if (selectedApp?.id === targetApp.id) {
        setSelectedApp(null);
        setReviewNotes('');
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
      await api.rejectAdmission(targetApp.id, reviewNotes.trim());
      if (onToast) onToast(`Application ${targetApp.application_ref} marked as Rejected.`);
      await fetchAllApplications(true);
      if (onApproved) onApproved();
      if (selectedApp?.id === targetApp.id) {
        setSelectedApp(null);
        setReviewNotes('');
      }
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to reject application.', true);
    } finally {
      setActing('');
    }
  };

  const handleMoveToPending = async (targetApp) => {
    if (!targetApp || acting) return;
    setActing('pending');
    try {
      await api.updateAdmissionStatus(targetApp.id, {
        status: 'Pending Approval',
        review_notes: reviewNotes.trim()
      });
      if (onToast) onToast(`Application ${targetApp.application_ref} moved to Pending Approval.`);
      await fetchAllApplications(true);
      if (onApproved) onApproved();
      if (selectedApp?.id === targetApp.id) {
        setSelectedApp(null);
        setReviewNotes('');
      }
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to move application to Pending.', true);
    } finally {
      setActing('');
    }
  };

  const handleConfirmDelete = async () => {
    const targetApp = confirmDeleteApp;
    if (!targetApp || acting) return;
    setActing('delete');
    try {
      await api.deleteAdmission(targetApp.id);
      if (onToast) onToast(`Deleted admission application ${targetApp.application_ref}.`);
      setConfirmDeleteApp(null);
      if (selectedApp?.id === targetApp.id) {
        setSelectedApp(null);
        setReviewNotes('');
      }
      await fetchAllApplications(true);
      if (onApproved) onApproved();
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to delete application.', true);
    } finally {
      setActing('');
    }
  };

  const proof = useMemo(
    () => resolvePaymentProofSrc(selectedApp?.payment_screenshot_data, selectedApp?.payment_screenshot_name),
    [selectedApp]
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

        <div className="table-responsive table-container tbl-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Application Ref</th>
                <th>Student &amp; Guardian</th>
                <th>Phone</th>
                <th>Course &amp; Batch</th>
                <th>Payment &amp; UTR</th>
                <th>Status</th>
                <th>Submitted (IST)</th>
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
                const feeMsg = buildFeeReceiptWhatsAppMessage({
                  studentName: app.student_name,
                  studentId: app.approved_student_id || '',
                  course: app.course,
                  paidAmount: app.utr_number ? Number(approveInitialPaid || 0) : 0,
                  remainingBalance: 0,
                  receiptRef: [app.application_ref, app.utr_number ? `UTR: ${app.utr_number}` : ''].filter(Boolean).join(' / '),
                  paymentMode: app.payment_mode || 'Pay at Campus',
                  isReminderOnly: !app.utr_number
                });
                const waUrl = getWhatsAppUrl(app.phone, feeMsg);
                const hasProof = !!(app.has_proof || app.has_screenshot);
                return (
                  <tr key={app.id}>
                    <td>
                      <div style={{ fontWeight: 800, color: 'var(--navy-900)', fontSize: '0.86rem' }}>
                        {app.application_ref}
                      </div>
                      {hasProof && (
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
                      <div style={{ fontWeight: 700, color: app.payment_amount != null ? '#0f172a' : '#64748b' }}>
                        {app.payment_amount != null && Number(app.payment_amount) > 0
                          ? `₹${Number(app.payment_amount).toLocaleString('en-IN')}`
                          : 'Amount not entered'}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: '#334155' }}>
                        {app.payment_mode || 'Pay at Campus'}
                      </div>
                      {app.utr_number && (
                        <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                          UTR: {app.utr_number}
                        </div>
                      )}
                      <span
                        className="pill"
                        style={{
                          marginTop: '3px',
                          fontSize: '0.68rem',
                          fontWeight: 700,
                          background: String(app.payment_status || '').toLowerCase() === 'verified'
                            ? '#dcfce7'
                            : (app.utr_number ? '#fef3c7' : '#f1f5f9'),
                          color: String(app.payment_status || '').toLowerCase() === 'verified'
                            ? '#15803d'
                            : (app.utr_number ? '#92400e' : '#475569')
                        }}
                      >
                        {app.payment_status || (app.utr_number ? 'Submitted (Verify)' : 'Pending')}
                      </span>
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
                      <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                        <button
                          type="button"
                          className="btn sm primary"
                          onClick={() => openDetailModal(app)}
                        >
                          <span className="ic"><Icon name="eye" size={15} /></span>
                          View Details
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn sm icon"
                            title={`Delete ${app.application_ref}`}
                            aria-label={`Delete ${app.application_ref}`}
                            style={{ color: '#dc2626' }}
                            disabled={!!acting}
                            onClick={() => setConfirmDeleteApp(app)}
                          >
                            <Icon name="trash" size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        isOpen={Boolean(selectedApp)}
        onClose={() => { if (!acting) closeDetailModal(); }}
        disableClose={Boolean(acting)}
        maxWidth="860px"
        zIndex={9999}
        ariaLabelledBy="oadm-modal-title"
      >
        {selectedApp && (
          <>
            <div className="modal-head">
              <div>
                <h3 id="oadm-modal-title" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <span>{selectedApp.student_name}</span>
                  <span className={statusPillClass(selectedApp.status)}>{selectedApp.status}</span>
                </h3>
                <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: '3px' }}>
                  Ref: <b>{selectedApp.application_ref}</b> &bull; Submitted {formatDateTimeIst(selectedApp.created_at)} IST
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

              {selectedApp.status === 'Approved' && (
                <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '12px', padding: '12px 14px', color: '#065f46', fontSize: '0.9rem' }}>
                  <b>Approved &amp; Enrolled</b> &mdash; Student ID: <b>{selectedApp.approved_student_id}</b> &bull; Enrollment ID: <b>{selectedApp.approved_enrollment_id}</b>
                  {selectedApp.reviewed_by && (
                    <div style={{ fontSize: '0.8rem', marginTop: '3px' }}>
                      Reviewed by {selectedApp.reviewed_by} on {formatDateTimeIst(selectedApp.reviewed_at)} IST
                    </div>
                  )}
                </div>
              )}

              {selectedApp.status === 'Rejected' && (
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', padding: '12px 14px', color: '#991b1b', fontSize: '0.9rem' }}>
                  <b>Rejected</b>
                  {selectedApp.reviewed_by && ` by ${selectedApp.reviewed_by}`}
                  {selectedApp.reviewed_at && ` on ${formatDateTimeIst(selectedApp.reviewed_at)} IST`}
                  {selectedApp.review_notes && (
                    <div style={{ marginTop: '4px', fontSize: '0.86rem' }}>
                      Reason: {selectedApp.review_notes}
                    </div>
                  )}
                </div>
              )}

              <div className="oadm-detail-grid">
                <div className="oadm-detail-item">
                  <div className="k">Student Name</div>
                  <div className="v">{selectedApp.student_name || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Guardian / Father Name</div>
                  <div className="v">{selectedApp.guardian_name || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Date of Birth</div>
                  <div className="v">{formatDateOnly(selectedApp.dob)}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Gender</div>
                  <div className="v">{selectedApp.gender || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Primary Phone</div>
                  <div className="v" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span>{selectedApp.phone || '—'}</span>
                    {getTelUrl(selectedApp.phone) && (
                      <a href={getTelUrl(selectedApp.phone)} className="btn sm" style={{ padding: '4px 9px', fontSize: '0.78rem' }}>
                        <Icon name="phone" size={13} /> Call
                      </a>
                    )}
                    {getWhatsAppUrl(
                      selectedApp.phone,
                      buildFeeReceiptWhatsAppMessage({
                        studentName: selectedApp.student_name,
                        studentId: selectedApp.approved_student_id || '',
                        course: selectedApp.course,
                        paidAmount: Number(approveInitialPaid || 0),
                        remainingBalance: Math.max(0, Number(approveTotalFee || 0) - Number(approveInitialPaid || 0)),
                        receiptRef: [selectedApp.application_ref, selectedApp.utr_number ? `UTR: ${selectedApp.utr_number}` : ''].filter(Boolean).join(' / '),
                        paymentMode: selectedApp.payment_mode || '',
                        isReminderOnly: !(Number(approveInitialPaid || 0) > 0) && !selectedApp.utr_number
                      })
                    ) && (
                      <a
                        href={getWhatsAppUrl(
                          selectedApp.phone,
                          buildFeeReceiptWhatsAppMessage({
                            studentName: selectedApp.student_name,
                            studentId: selectedApp.approved_student_id || '',
                            course: selectedApp.course,
                            paidAmount: Number(approveInitialPaid || 0),
                            remainingBalance: Math.max(0, Number(approveTotalFee || 0) - Number(approveInitialPaid || 0)),
                            receiptRef: [selectedApp.application_ref, selectedApp.utr_number ? `UTR: ${selectedApp.utr_number}` : ''].filter(Boolean).join(' / '),
                            paymentMode: selectedApp.payment_mode || '',
                            isReminderOnly: !(Number(approveInitialPaid || 0) > 0) && !selectedApp.utr_number
                          })
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn sm"
                        style={{ padding: '4px 9px', fontSize: '0.78rem', color: '#047857', background: '#dcfce7', borderColor: '#86efac', textDecoration: 'none' }}
                        title="Send WhatsApp Fee Receipt / Reminder"
                      >
                        <Icon name="whatsapp" size={14} /> Send Fee Receipt / Reminder
                      </a>
                    )}
                  </div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Alternate Phone</div>
                  <div className="v">{selectedApp.alt_phone || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Email</div>
                  <div className="v">{selectedApp.email || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Qualification</div>
                  <div className="v">{selectedApp.qualification || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Selected Course</div>
                  <div className="v">{selectedApp.course || '—'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Preferred Batch Time</div>
                  <div className="v">{selectedApp.preferred_batch_time || 'Flexible'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">Payment Mode</div>
                  <div className="v">{selectedApp.payment_mode || 'Pay at Campus'}</div>
                </div>
                <div className="oadm-detail-item">
                  <div className="k">UTR / Reference Number</div>
                  <div className="v">{selectedApp.utr_number || '—'}</div>
                </div>
              </div>

              <div className="oadm-detail-item">
                <div className="k">Full Residential Address</div>
                <div className="v">{selectedApp.address || '—'}</div>
              </div>

              <div className="oadm-detail-item">
                <div className="k" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <span>Payment Proof {selectedApp.payment_screenshot_name ? `(${selectedApp.payment_screenshot_name})` : ''}</span>
                  {proof && (
                    <div style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn sm"
                        style={{ textTransform: 'none', letterSpacing: 0 }}
                        onClick={() => openDataUrlInNewTab(proof.src, selectedApp.payment_screenshot_name || `${selectedApp.application_ref} Proof`)}
                      >
                        <Icon name="eye" size={14} /> View Full Proof
                      </button>
                      <a
                        href={proof.src}
                        download={selectedApp.payment_screenshot_name || `${selectedApp.application_ref}-proof`}
                        className="btn sm"
                        style={{ textTransform: 'none', letterSpacing: 0 }}
                      >
                        <Icon name="download" size={14} /> Download
                      </a>
                    </div>
                  )}
                </div>
                {detailLoading && !proof ? (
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
                        alt={selectedApp.payment_screenshot_name || 'Payment proof'}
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

              {selectedApp.status !== 'Approved' && (
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #cbd5e1',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    display: 'grid',
                    gap: '10px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <strong style={{ fontSize: '0.88rem', color: '#0f172a' }}>
                      Atomic Approval Setup (Student + Enrollment + Batch + Initial Payment)
                    </strong>
                    {getWhatsAppUrl(
                      selectedApp.phone,
                      `Hello *${selectedApp.student_name}*,\n\nTo complete your LBSTI Malviya Nagar admission (${selectedApp.application_ref}) for *${selectedApp.course}*, you may pay the admission fee via UPI to *9990352721@okbizaxis* (LBSTI Malviya Nagar) or UPI Link:\nupi://pay?pa=9990352721@okbizaxis&pn=LBSTI%20Malviya%20Nagar&tn=${encodeURIComponent(selectedApp.application_ref || 'LBSTI')}${Number(approveTotalFee || 0) > 0 ? `&am=${Number(approveTotalFee)}` : ''}\n\nShare screenshot once paid. Thank you!`
                    ) && (
                      <a
                        href={getWhatsAppUrl(
                          selectedApp.phone,
                          `Hello *${selectedApp.student_name}*,\n\nTo complete your LBSTI Malviya Nagar admission (${selectedApp.application_ref}) for *${selectedApp.course}*, you may pay the admission fee via UPI to *9990352721@okbizaxis* (LBSTI Malviya Nagar) or UPI Link:\nupi://pay?pa=9990352721@okbizaxis&pn=LBSTI%20Malviya%20Nagar&tn=${encodeURIComponent(selectedApp.application_ref || 'LBSTI')}${Number(approveTotalFee || 0) > 0 ? `&am=${Number(approveTotalFee)}` : ''}\n\nShare screenshot once paid. Thank you!`
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn sm"
                        style={{ background: '#eff6ff', color: '#1d4ed8', borderColor: '#bfdbfe', textDecoration: 'none' }}
                      >
                        <Icon name="send" size={13} /> Share UPI Payment Link
                      </a>
                    )}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                    <label style={{ display: 'grid', gap: '4px', fontSize: '0.78rem', fontWeight: 600, color: '#475569' }}>
                      Assign Batch (Optional)
                      <select
                        className="select"
                        value={approveBatchId}
                        onChange={(e) => setApproveBatchId(e.target.value)}
                        disabled={!!acting}
                      >
                        <option value="">Auto / Preferred ({selectedApp.preferred_batch_time || 'Flexible'})</option>
                        {batches.filter(b => String(b.status || '').toLowerCase() !== 'completed').map(b => (
                          <option key={b.id} value={String(b.id)}>
                            {[b.batch_code, b.course_name || b.batch_name, b.batch_time, b.instructor_name].filter(Boolean).join(' · ')}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: 'grid', gap: '4px', fontSize: '0.78rem', fontWeight: 600, color: '#475569' }}>
                      <span>Total Course Fee (₹) <span style={{ color: '#dc2626' }}>*</span></span>
                      <input
                        type="number"
                        min="1"
                        required
                        className="input"
                        placeholder="e.g. 5000"
                        value={approveTotalFee}
                        onChange={(e) => {
                          setApproveTotalFee(e.target.value);
                          if (approvalErrors.totalFee || approvalErrors.initialPaid) {
                            setApprovalErrors(prev => ({ ...prev, totalFee: '', initialPaid: '' }));
                          }
                        }}
                        disabled={!!acting}
                        style={approvalErrors.totalFee ? { borderColor: '#dc2626' } : undefined}
                      />
                      {approvalErrors.totalFee && (
                        <span style={{ color: '#dc2626', fontSize: '0.75rem', fontWeight: 500 }}>{approvalErrors.totalFee}</span>
                      )}
                    </label>
                    <label style={{ display: 'grid', gap: '4px', fontSize: '0.78rem', fontWeight: 600, color: '#475569' }}>
                      Initial Fee Received Now (₹, 0 if none yet)
                      <input
                        type="number"
                        min="0"
                        className="input"
                        placeholder="e.g. 5000 or 0"
                        value={approveInitialPaid}
                        onChange={(e) => {
                          setApproveInitialPaid(e.target.value);
                          if (approvalErrors.initialPaid || approvalErrors.utrNumber) {
                            setApprovalErrors(prev => ({ ...prev, initialPaid: '', utrNumber: '' }));
                          }
                        }}
                        disabled={!!acting}
                        style={approvalErrors.initialPaid ? { borderColor: '#dc2626' } : undefined}
                      />
                      {approvalErrors.initialPaid && (
                        <span style={{ color: '#dc2626', fontSize: '0.75rem', fontWeight: 500 }}>{approvalErrors.initialPaid}</span>
                      )}
                    </label>
                    <label style={{ display: 'grid', gap: '4px', fontSize: '0.78rem', fontWeight: 600, color: '#475569' }}>
                      Payment Mode
                      <select
                        className="select"
                        value={approvePaymentMode}
                        onChange={(e) => {
                          const nextMode = e.target.value;
                          setApprovePaymentMode(nextMode);
                          if (nextMode === 'Cash' && approvalErrors.utrNumber) {
                            setApprovalErrors(prev => ({ ...prev, utrNumber: '' }));
                          }
                        }}
                        disabled={!!acting}
                      >
                        <option value="Cash">Cash</option>
                        <option value="UPI">UPI</option>
                        <option value="Bank Transfer">Bank Transfer</option>
                        <option value="Card">Card</option>
                      </select>
                    </label>
                    <label style={{ display: 'grid', gap: '4px', fontSize: '0.78rem', fontWeight: 600, color: '#475569' }}>
                      <span>
                        UTR / Transaction Reference
                        {Number(approveInitialPaid || 0) > 0 && approvePaymentMode !== 'Cash' ? (
                          <span style={{ color: '#dc2626' }}> *</span>
                        ) : (
                          ' (Optional for Cash)'
                        )}
                      </span>
                      <input
                        type="text"
                        className="input"
                        placeholder={approvePaymentMode === 'Cash' ? 'Optional for Cash' : 'Enter UTR / Transaction Ref'}
                        value={approveUtrNumber}
                        onChange={(e) => {
                          setApproveUtrNumber(e.target.value);
                          if (approvalErrors.utrNumber) {
                            setApprovalErrors(prev => ({ ...prev, utrNumber: '' }));
                          }
                        }}
                        disabled={!!acting}
                        style={approvalErrors.utrNumber ? { borderColor: '#dc2626' } : undefined}
                      />
                      {approvalErrors.utrNumber && (
                        <span style={{ color: '#dc2626', fontSize: '0.75rem', fontWeight: 500 }}>{approvalErrors.utrNumber}</span>
                      )}
                    </label>
                  </div>
                </div>
              )}

              <div className="fld">
                <label htmlFor="oadm-review-notes">Review Notes / Rejection Reason</label>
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
            </div>

            <div className="modal-footer" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <button
                type="button"
                className="btn"
                onClick={closeDetailModal}
                disabled={!!acting}
              >
                Close
              </button>
              {isAdmin && (
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => setConfirmDeleteApp(selectedApp)}
                  disabled={!!acting}
                >
                  <Icon name="trash" size={15} />
                  {acting === 'delete' ? 'Deleting...' : 'Delete'}
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={() => handleMoveToPending(selectedApp)}
                disabled={!!acting || selectedApp.status === 'Pending Approval'}
              >
                <Icon name="clock" size={15} />
                {acting === 'pending' ? 'Updating...' : 'Move to Pending'}
              </button>
              <button
                type="button"
                className="btn danger-solid"
                onClick={() => handleReject(selectedApp)}
                disabled={!!acting || selectedApp.status === 'Rejected'}
              >
                <Icon name="x" size={16} />
                {acting === 'reject' ? 'Rejecting...' : 'Reject'}
              </button>
              <button
                type="button"
                className="btn success"
                onClick={() => handleApprove(selectedApp)}
                disabled={!!acting || selectedApp.status === 'Approved'}
              >
                <Icon name="check" size={16} />
                {acting === 'approve' ? 'Approving...' : 'Approve & Add to Students'}
              </button>
            </div>
          </>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(confirmDeleteApp)}
        title="Delete online admission application?"
        message={
          confirmDeleteApp
            ? `Permanently delete ${confirmDeleteApp.application_ref} (${confirmDeleteApp.student_name})? This cannot be undone.`
            : ''
        }
        confirmText={acting === 'delete' ? 'Deleting...' : 'Delete'}
        danger
        onConfirm={handleConfirmDelete}
        onCancel={() => { if (!acting) setConfirmDeleteApp(null); }}
      />
    </div>
  );
}
