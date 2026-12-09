import React, { useState, useEffect, useCallback } from 'react';
import Icon from './Icons';
import api from '../services/api';
import {
  FEE_ITEMS,
  feeBreakdownTotals,
  numberToIndianWords,
  fmtDate,
  ORG,
  getTelUrl,
  getWhatsAppUrl
} from '../utils/helpers';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[char]));

function formatIstDateTime(raw) {
  if (!raw) return '';
  const str = String(raw).trim();
  const normalized = str.includes('T') ? str : str.replace(' ', 'T');
  const d = new Date(normalized.endsWith('Z') || normalized.includes('+') ? normalized : `${normalized}+05:30`);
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

export function FeeCompleteConfirmDialog({
  isOpen,
  isReopen = false,
  studentName = '',
  studentId = '',
  courseName = '',
  enrollmentId = '',
  busy = false,
  onConfirm,
  onCancel
}) {
  const [note, setNote] = useState('');

  useEffect(() => {
    if (isOpen) setNote('');
  }, [isOpen, studentId, enrollmentId, isReopen]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 1300 }}
      onMouseDown={(e) => {
        if (e.target.classList.contains('modal-backdrop') && !busy) onCancel();
      }}
    >
      <div
        className="modal"
        role="alertdialog"
        aria-modal="true"
        style={{ maxWidth: '480px', width: 'calc(100vw - 24px)' }}
      >
        <div className="modal-head">
          <h3>{isReopen ? 'Reopen Fee Status' : 'Mark Fee as Completed'}</h3>
          <button type="button" className="close-btn" onClick={onCancel} disabled={busy} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'grid', gap: '12px' }}>
          <div style={{
            padding: '10px 14px',
            borderRadius: '8px',
            background: isReopen ? '#fffbeb' : '#f0fdf4',
            border: `1px solid ${isReopen ? '#fde68a' : '#bbf7d0'}`,
            color: isReopen ? '#92400e' : '#166534',
            fontSize: '0.88rem',
            lineHeight: 1.45
          }}>
            {isReopen ? (
              <>
                Reopening fee for <strong>{studentName || studentId}</strong>
                {courseName ? <> (<strong>{courseName}</strong>)</> : ' (all active courses)'} will allow monthly fee reminders to resume.
              </>
            ) : (
              <>
                Marking fee complete for <strong>{studentName || studentId}</strong>
                {courseName ? <> (<strong>{courseName}</strong>)</> : ' (all active enrollments)'} will set remaining due balance to <strong>₹0</strong> and automatically skip all automated monthly fee reminders.
              </>
            )}
          </div>
          <div>
            <label className="label" htmlFor="fee-complete-note-input" style={{ display: 'block', marginBottom: '6px' }}>
              Optional Note / Remarks
            </label>
            <textarea
              id="fee-complete-note-input"
              className="input"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={busy}
              placeholder={isReopen ? 'Reason for reopening fee status (optional)' : 'e.g., Full lump-sum fee settled / Approved by Admin'}
              style={{ width: '100%', resize: 'vertical' }}
            />
          </div>
        </div>
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${isReopen ? '' : 'primary'}`}
            style={isReopen ? { background: '#fef3c7', color: '#92400e', borderColor: '#f59e0b' } : { background: '#15803d', borderColor: '#15803d' }}
            disabled={busy}
            onClick={() => onConfirm(note.trim())}
          >
            {busy ? 'Saving...' : (isReopen ? 'Confirm Reopen Fee' : 'Confirm Fee Completed')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function StudentFeeLedgerModal({
  studentId,
  initialStudent = null,
  canMarkFeeComplete = true,
  onClose,
  onRecordPayment,
  onFeeStatusChanged,
  onToast
}) {
  const [ledger, setLedger] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmState, setConfirmState] = useState({ open: false, enrollment: null, isReopen: false });
  const [savingStatus, setSavingStatus] = useState(false);

  const toast = useCallback((msg, isErr = false) => {
    if (onToast) onToast(msg, isErr);
  }, [onToast]);

  const loadLedger = useCallback(async () => {
    if (!studentId) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.getStudentFeeLedger(studentId);
      setLedger(res);
    } catch (err) {
      setError(err?.message || 'Unable to load student fee ledger.');
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    if (studentId) {
      setLedger(null);
      loadLedger();
    }
  }, [studentId, loadLedger]);

  useEffect(() => {
    if (!studentId) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (confirmState.open && !savingStatus) {
          setConfirmState({ open: false, enrollment: null, isReopen: false });
        } else if (!confirmState.open && onClose) {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [studentId, confirmState.open, savingStatus, onClose]);

  if (!studentId) return null;

  const student = ledger?.student || initialStudent || { studentId, name: 'Student' };
  const enrollments = Array.isArray(ledger?.enrollments) ? ledger.enrollments : [];
  const payments = Array.isArray(ledger?.payments) ? ledger.payments : [];
  const summary = ledger?.summary || {
    totalPaid: 0,
    totalCourseFees: 0,
    remainingBalance: Number(student.balance || 0),
    paymentCount: 0,
    lastPaymentDate: null,
    allFeesCompleted: !!student.feeCompleted
  };

  const completedEnrollmentMeta = enrollments.find(e => e.feeCompleted && (e.feeCompletedAt || e.feeCompletedBy));
  const telUrl = getTelUrl(student.phone);
  const waUrl = getWhatsAppUrl(
    student.phone,
    `Hello ${student.name || 'Student'}, this is a message from ${ORG.fullName} regarding your student profile (${student.studentId || studentId}).`
  );

  const handleConfirmStatusChange = async (note) => {
    setSavingStatus(true);
    try {
      const enr = confirmState.enrollment;
      const payload = enr
        ? {
            enrollmentId: enr.enrollmentId || enr.id,
            studentId: student.studentId || studentId,
            completed: !confirmState.isReopen,
            note
          }
        : {
            studentId: student.studentId || studentId,
            markAllActive: true,
            completed: !confirmState.isReopen,
            note
          };
      const res = await api.markFeeComplete(payload);
      toast(res?.message || (confirmState.isReopen ? 'Fee status reopened.' : 'Fee marked as completed.'));
      setConfirmState({ open: false, enrollment: null, isReopen: false });
      await loadLedger();
      if (onFeeStatusChanged) await onFeeStatusChanged();
    } catch (err) {
      toast(err?.message || 'Failed to update fee completion status.', true);
    } finally {
      setSavingStatus(false);
    }
  };

  const handlePrintReceipt = async (payment) => {
    const receiptWin = window.open('', '_blank', 'width=820,height=750');
    if (!receiptWin) {
      toast('Allow pop-ups to print the receipt.', true);
      return;
    }

    let receiptNumber = payment.receiptNumber || payment.receiptNo;
    try {
      const issued = await api.issueReceipt(payment.id);
      if (issued?.receiptNumber) receiptNumber = issued.receiptNumber;
    } catch (err) {
      receiptWin.close();
      toast(err?.message || 'Receipt could not be issued. Please try again.', true);
      return;
    }

    const details = payment.receiptDetails || {};
    const isOnline = String(payment.mode || payment.paymentMode || '').toLowerCase().includes('upi') || String(payment.mode || payment.paymentMode || '').toLowerCase().includes('online');
    const isCheque = String(payment.mode || payment.paymentMode || '').toLowerCase().includes('cheque') || String(payment.mode || payment.paymentMode || '').toLowerCase().includes('bank') || String(payment.mode || payment.paymentMode || '').toLowerCase().includes('card');
    const items = details.items && typeof details.items === 'object' ? details.items : {
      others: {
        cash: (!isOnline && !isCheque) ? Number(payment.amount || 0) : 0,
        cheque: isCheque ? Number(payment.amount || 0) : 0,
        online: isOnline ? Number(payment.amount || 0) : 0
      }
    };
    const feeTotals = feeBreakdownTotals(Object.assign(
      Object.fromEntries(FEE_ITEMS.map(([key]) => [key, { cash: 0, cheque: 0, online: 0 }])),
      items
    ));
    const total = Number(payment.amount || 0);
    const othersDesc = payment.othersDescription || details.othersDescription || '';
    const rowsHtml = FEE_ITEMS.map(([key, label], index) => {
      const item = items[key] || {};
      const cash = Number(item.cash) || 0;
      const cheque = Number(item.cheque) || 0;
      const online = Number(item.online) || 0;
      const itemTotal = cash + cheque + online;
      const displayLabel = (key === 'others' && othersDesc) ? `${label} (${othersDesc})` : label;
      return `
        <tr>
          <td>${index + 1}.</td>
          <th scope="row">${escapeHtml(displayLabel)}</th>
          <td>${cash ? `₹${cash.toLocaleString('en-IN')}` : ''}</td>
          <td>${cheque ? `₹${cheque.toLocaleString('en-IN')}` : ''}</td>
          <td>${online ? `₹${online.toLocaleString('en-IN')}` : ''}</td>
          <td>${itemTotal ? `₹${itemTotal.toLocaleString('en-IN')}` : ''}</td>
        </tr>
      `;
    }).join('');

    receiptWin.document.write(`
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Receipt - ${escapeHtml(receiptNumber)}</title>
        <style>
          *{box-sizing:border-box}
          body{font:14px Arial,sans-serif;color:#273044;margin:24px auto;max-width:760px;padding:24px}
          header{text-align:center;border-bottom:2px solid #c95f58;padding-bottom:14px;margin-bottom:16px}
          h1{font-size:22px;color:#a84e49;margin:0 0 5px}
          header p{margin:0;color:#596275}
          .topline,.studentline{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:8px 0;border-bottom:1px solid #cbd0d8}
          .topline div:last-child{text-align:right}
          .studentline div{padding:4px 0}
          .receipt-title{text-align:center;font-weight:700;margin:16px 0 8px;font-size:16px;color:#173a80}
          table{width:100%;border-collapse:collapse;margin:12px 0}
          th,td{border:1px solid #aeb6c2;padding:8px 9px;text-align:left}
          thead th{color:#b2544e;background:#fff7f5}
          tbody td:nth-child(n+3),tfoot td{text-align:right}
          .words{padding:8px 0;border-bottom:1px dotted #8b929e;margin-top:10px}
          .note{font-size:12px;margin-top:22px;color:#6b7280}
          .signatures{display:flex;justify-content:space-between;margin-top:44px}
          .signatures span{min-width:150px;border-top:1px solid #717987;text-align:center;padding-top:6px}
          button{margin-top:24px;padding:10px 18px;border:0;background:#173a80;color:#fff;border-radius:6px;cursor:pointer;font-weight:bold}
          @media print{body{margin:0 auto;padding:12px}button{display:none}}
        </style>
      </head>
      <body>
        <header>
          <h1>${escapeHtml(ORG.fullName)}</h1>
          <p>${escapeHtml(ORG.domain || '')}</p>
        </header>
        <div class="topline">
          <div><b>Receipt No.:</b> ${escapeHtml(receiptNumber)}</div>
          <div><b>Payment Date:</b> ${escapeHtml(fmtDate(payment.paymentDate))}</div>
        </div>
        <div class="studentline">
          <div><b>Student:</b> ${escapeHtml(student.name || payment.studentName)}</div>
          <div><b>Student ID:</b> ${escapeHtml(student.studentId)}</div>
          <div><b>Course:</b> ${escapeHtml(payment.course || '–')}</div>
          <div><b>Phone:</b> ${escapeHtml(student.phone || '–')}</div>
          <div><b>Guardian:</b> ${escapeHtml(student.guardianName || details.relation || '–')}</div>
          <div><b>Collected By:</b> ${escapeHtml(payment.collectedBy || 'Admin')}</div>
        </div>
        <div class="receipt-title">OFFICIAL FEE RECEIPT</div>
        <table>
          <thead>
            <tr><th>S.No.</th><th>Particulars</th><th>Cash</th><th>Cheque</th><th>UPI/Online</th><th>Total</th></tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr>
              <th colspan="2">TOTAL</th>
              <td>₹${feeTotals.cash.toLocaleString('en-IN')}</td>
              <td>₹${feeTotals.cheque.toLocaleString('en-IN')}</td>
              <td>₹${feeTotals.online.toLocaleString('en-IN')}</td>
              <td><b>₹${total.toLocaleString('en-IN')}</b></td>
            </tr>
          </tfoot>
        </table>
        <div class="words"><b>Amount in words:</b> ${escapeHtml(numberToIndianWords(total))}</div>
        <div style="margin-top:10px;font-size:12px;color:#5f6877;">
          <b>Mode:</b> ${escapeHtml(payment.paymentMode || payment.mode || 'Cash')}
          ${payment.transactionId ? ` &nbsp;|&nbsp; <b>Transaction ID:</b> ${escapeHtml(payment.transactionId)}` : ''}
          ${payment.notes ? ` &nbsp;|&nbsp; <b>Notes:</b> ${escapeHtml(payment.notes)}` : ''}
        </div>
        <p class="note"><b>Note:</b> Fee once deposited will not be refundable in any condition.</p>
        <div class="signatures"><span>Student / Payer</span><span>Authorized Signature</span></div>
        <button onclick="window.print()">Print / Save as PDF</button>
      </body>
      </html>
    `);
    receiptWin.document.close();
  };

  const handlePrintStatement = () => {
    const win = window.open('', '_blank', 'width=900,height=780');
    if (!win) {
      toast('Allow pop-ups to print the fee statement.', true);
      return;
    }

    const enrRows = enrollments.map(e => `
      <tr>
        <td>${escapeHtml(e.enrollmentId)}</td>
        <td>${escapeHtml(e.course)}</td>
        <td>${escapeHtml(e.doa || '–')}</td>
        <td>${escapeHtml([e.batchTime, e.facultyName].filter(Boolean).join(' · ') || '–')}</td>
        <td>${escapeHtml(e.status)}</td>
        <td>${e.feeCompleted ? '✓ Fee Completed' : `₹${Number(e.balance || 0).toLocaleString('en-IN')} Due`}</td>
      </tr>
    `).join('');

    const payRows = payments.map((p, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td>${escapeHtml(fmtDate(p.paymentDate))}</td>
        <td>${escapeHtml(p.receiptNo)}</td>
        <td>${escapeHtml(p.course || '–')}</td>
        <td>${escapeHtml(p.particulars || p.feeType || 'Course Fee')}</td>
        <td>${escapeHtml(p.paymentMode || p.mode || 'Cash')}</td>
        <td style="text-align:right;font-weight:700;">₹${Number(p.amount || 0).toLocaleString('en-IN')}</td>
        <td>${escapeHtml(p.collectedBy || 'Admin')}</td>
      </tr>
    `).join('');

    win.document.write(`
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Fee Statement - ${escapeHtml(student.name)} (${escapeHtml(student.studentId)})</title>
        <style>
          *{box-sizing:border-box}
          body{font:13.5px Arial,sans-serif;color:#1e293b;margin:24px auto;max-width:860px;padding:20px}
          header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1e3a8a;padding-bottom:12px;margin-bottom:16px}
          h1{margin:0;font-size:20px;color:#1e3a8a}
          .meta{display:grid;grid-template-columns:repeat(2,1fr);gap:8px 18px;padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:16px}
          .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:18px}
          .kpi{border:1px solid #cbd5e1;border-radius:8px;padding:10px}
          .kpi small{display:block;color:#64748b;font-size:11px;text-transform:uppercase}
          .kpi b{font-size:16px;color:#0f172a}
          h3{font-size:14px;color:#1e3a8a;margin:16px 0 8px}
          table{width:100%;border-collapse:collapse;margin-bottom:14px}
          th,td{border:1px solid #cbd5e1;padding:7px 9px;text-align:left;font-size:12.5px}
          th{background:#f1f5f9;color:#334155}
          .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-weight:700;font-size:12px;background:${summary.allFeesCompleted ? '#dcfce7' : '#fef3c7'};color:${summary.allFeesCompleted ? '#15803d' : '#92400e'}}
          button{padding:9px 16px;background:#1e3a8a;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:700}
          @media print{body{margin:0;padding:10px}button{display:none}}
        </style>
      </head>
      <body>
        <header>
          <div>
            <h1>${escapeHtml(ORG.fullName)}</h1>
            <div style="color:#64748b;font-size:12px;">Student Fee Statement &amp; Ledger &bull; ${escapeHtml(ORG.domain || '')}</div>
          </div>
          <div>
            <span class="badge">${summary.allFeesCompleted ? '✓ FEE COMPLETED' : 'FEE ACTIVE'}</span>
          </div>
        </header>
        <div class="meta">
          <div><b>Student Name:</b> ${escapeHtml(student.name || '–')}</div>
          <div><b>Student ID:</b> ${escapeHtml(student.studentId || '–')}</div>
          <div><b>Guardian:</b> ${escapeHtml(student.guardianName || '–')}</div>
          <div><b>Phone:</b> ${escapeHtml(student.phone || '–')}${student.altPhone ? ` (Alt: ${escapeHtml(student.altPhone)})` : ''}</div>
          <div><b>Email:</b> ${escapeHtml(student.email || '–')}</div>
          <div><b>DOB / Gender:</b> ${escapeHtml([student.dob ? fmtDate(student.dob) : '', student.gender || ''].filter(Boolean).join(' · ') || '–')}</div>
          <div><b>Qualification:</b> ${escapeHtml(student.qualification || '–')}</div>
          <div><b>Address:</b> ${escapeHtml(student.address || '–')}</div>
          ${student.admissionRef ? `<div><b>Admission Ref:</b> ${escapeHtml(student.admissionRef)}</div>` : ''}
          <div><b>Generated On:</b> ${escapeHtml(formatIstDateTime(new Date().toISOString()))}</div>
        </div>
        <div class="kpis">
          <div class="kpi"><small>Total Fee Paid</small><b>₹${Number(summary.totalPaid || 0).toLocaleString('en-IN')}</b></div>
          <div class="kpi"><small>Total Installments</small><b>${Number(summary.paymentCount || 0)}</b></div>
          <div class="kpi"><small>Remaining Balance</small><b>${summary.allFeesCompleted ? '₹0 (Completed)' : `₹${Number(summary.remainingBalance || 0).toLocaleString('en-IN')}`}</b></div>
          <div class="kpi"><small>Last Payment Date</small><b>${escapeHtml(summary.lastPaymentDate ? fmtDate(summary.lastPaymentDate) : '–')}</b></div>
        </div>
        <h3>Enrolled Courses</h3>
        <table>
          <thead><tr><th>REG ID</th><th>Course</th><th>DOA</th><th>Batch &amp; Faculty</th><th>Status</th><th>Fee Status</th></tr></thead>
          <tbody>${enrRows || '<tr><td colspan="6" style="text-align:center;">No enrollments found.</td></tr>'}</tbody>
        </table>
        <h3>Date-Wise Fee Payment History</h3>
        <table>
          <thead><tr><th>#</th><th>Date</th><th>Receipt No</th><th>Course</th><th>Particulars</th><th>Mode</th><th style="text-align:right;">Amount (₹)</th><th>Collected By</th></tr></thead>
          <tbody>${payRows || '<tr><td colspan="8" style="text-align:center;">No payments recorded yet.</td></tr>'}</tbody>
        </table>
        <button onclick="window.print()">Print / Save as PDF</button>
      </body>
      </html>
    `);
    win.document.close();
  };

  return (
    <>
      <div
        className="modal-backdrop"
        style={{ zIndex: 1200 }}
        onMouseDown={(e) => {
          if (e.target.classList.contains('modal-backdrop')) onClose();
        }}
      >
        <div
          className="modal"
          role="dialog"
          aria-modal="true"
          aria-label="Student Fee Ledger"
          style={{
            maxWidth: '1040px',
            width: 'calc(100vw - 24px)',
            maxHeight: '92vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}
        >
          {/* Sticky Header & Quick Actions */}
          <div
            className="modal-head"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
              borderBottom: '1px solid var(--line)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', minWidth: 0 }}>
              <button type="button" className="btn sm" onClick={onClose} title="Back">
                <span className="ic"><Icon name="chevL" size={16} /></span>
                <span>Back</span>
              </button>
              <div style={{ minWidth: 0 }}>
                <h3 style={{ margin: 0, fontSize: '1.08rem', overflowWrap: 'anywhere' }}>
                  {student.name || 'Student'} <span style={{ color: '#64748b', fontWeight: 600, fontSize: '0.88rem' }}>({student.studentId || studentId})</span>
                </h3>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {onRecordPayment && (
                <button
                  type="button"
                  className="btn sm primary"
                  onClick={() => onRecordPayment({ student, enrollments })}
                >
                  <span className="ic"><Icon name="plus" size={15} /></span>
                  <span>+ Record Payment</span>
                </button>
              )}
              <button
                type="button"
                className="btn sm"
                onClick={handlePrintStatement}
                disabled={loading}
              >
                <span className="ic"><Icon name="download" size={15} /></span>
                <span>Print Fee Statement</span>
              </button>
              <button type="button" className="close-btn" onClick={onClose} aria-label="Close">
                <Icon name="x" size={18} />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="modal-body" style={{ overflowY: 'auto', display: 'grid', gap: '16px', padding: '18px' }}>
            {loading && !ledger ? (
              <div style={{ padding: '32px', textAlign: 'center', color: 'var(--muted)' }}>
                Loading complete fee ledger &amp; profile...
              </div>
            ) : error ? (
              <div className="banner" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div>
                  <b>Unable to load student fee ledger</b>
                  <span>{error}</span>
                </div>
                <button type="button" className="btn sm" onClick={loadLedger}>Retry</button>
              </div>
            ) : (
              <>
                {/* 1) Student Identity & Fee Completion Banner */}
                <div
                  style={{
                    borderRadius: '12px',
                    border: `1px solid ${summary.allFeesCompleted ? '#86efac' : '#cbd5e1'}`,
                    background: summary.allFeesCompleted ? '#f0fdf4' : '#f8fafc',
                    padding: '14px 16px',
                    display: 'grid',
                    gap: '12px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
                    <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '1.1rem', color: '#0f172a' }}>{student.name}</strong>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, padding: '2px 8px', borderRadius: '6px', background: '#e2e8f0', color: '#1e293b' }}>
                          {student.studentId}
                        </span>
                        <span
                          className="pill"
                          style={{
                            color: String(student.status || 'Active').toLowerCase() === 'inactive' ? '#b91c1c' : '#15803d',
                            background: String(student.status || 'Active').toLowerCase() === 'inactive' ? '#fee2e2' : '#dcfce7'
                          }}
                        >
                          {student.status || 'Active'}
                        </span>
                        {summary.allFeesCompleted ? (
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            background: '#15803d',
                            color: '#fff',
                            padding: '3px 10px',
                            borderRadius: '999px',
                            fontSize: '0.78rem',
                            fontWeight: 700
                          }}>
                            ✓ Fee Completed
                          </span>
                        ) : (
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            background: '#fef3c7',
                            color: '#92400e',
                            border: '1px solid #fde68a',
                            padding: '3px 10px',
                            borderRadius: '999px',
                            fontSize: '0.78rem',
                            fontWeight: 700
                          }}>
                            Active / Fee Pending
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '6px 16px', marginTop: '10px', fontSize: '0.85rem', color: '#334155' }}>
                        <div><strong>Guardian:</strong> {student.guardianName || '–'}</div>
                        <div><strong>Phone:</strong> {student.phone || '–'}</div>
                        <div><strong>Alt Phone:</strong> {student.altPhone || '–'}</div>
                        <div><strong>Email:</strong> {student.email || '–'}</div>
                        <div><strong>DOB / Gender:</strong> {[student.dob ? fmtDate(student.dob) : '', student.gender || ''].filter(Boolean).join(' · ') || '–'}</div>
                        <div><strong>Qualification:</strong> {student.qualification || '–'}</div>
                        {student.admissionRef ? <div><strong>Admission Ref:</strong> {student.admissionRef}</div> : null}
                        <div style={{ gridColumn: '1 / -1' }}><strong>Address:</strong> {student.address || '–'}</div>
                        {student.remarks ? <div style={{ gridColumn: '1 / -1' }}><strong>Remarks:</strong> {student.remarks}</div> : null}
                      </div>

                      {summary.allFeesCompleted && completedEnrollmentMeta && (
                        <div style={{ marginTop: '6px', fontSize: '0.8rem', color: '#166534' }}>
                          Marked Fee Completed{completedEnrollmentMeta.feeCompletedBy ? ` by ${completedEnrollmentMeta.feeCompletedBy}` : ''}
                          {completedEnrollmentMeta.feeCompletedAt ? ` on ${formatIstDateTime(completedEnrollmentMeta.feeCompletedAt)}` : ''}
                          {completedEnrollmentMeta.feeCompletedNote ? ` — Note: ${completedEnrollmentMeta.feeCompletedNote}` : ''}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {telUrl && (
                        <a href={telUrl} className="btn sm" style={{ textDecoration: 'none' }}>
                          <span className="ic"><Icon name="phone" size={14} /></span>
                          <span>Call</span>
                        </a>
                      )}
                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn sm"
                          style={{ background: '#dcfce7', color: '#15803d', borderColor: '#86efac', textDecoration: 'none' }}
                        >
                          <span className="ic"><Icon name="whatsapp" size={14} /></span>
                          <span>WhatsApp</span>
                        </a>
                      )}
                      {canMarkFeeComplete && (summary.allFeesCompleted ? (
                        <button
                          type="button"
                          className="btn sm"
                          style={{ background: '#fef3c7', color: '#92400e', borderColor: '#f59e0b' }}
                          onClick={() => setConfirmState({ open: true, enrollment: null, isReopen: true })}
                        >
                          Reopen Fee
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn sm primary"
                          style={{ background: '#15803d', borderColor: '#15803d' }}
                          onClick={() => setConfirmState({ open: true, enrollment: null, isReopen: false })}
                        >
                          ✓ Mark Fee Complete
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 2) 4 Summary KPI Cards */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                  <div className="card" style={{ padding: '12px 14px', borderTop: '3px solid #16a34a' }}>
                    <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Total Fee Paid</div>
                    <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#15803d', marginTop: '4px' }}>
                      ₹{Number(summary.totalPaid || 0).toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div className="card" style={{ padding: '12px 14px', borderTop: '3px solid #2563eb' }}>
                    <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Total Installments</div>
                    <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#1d4ed8', marginTop: '4px' }}>
                      {Number(summary.paymentCount || 0)}
                    </div>
                  </div>
                  <div className="card" style={{ padding: '12px 14px', borderTop: `3px solid ${summary.allFeesCompleted ? '#16a34a' : '#dc2626'}` }}>
                    <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Remaining Balance</div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 800, color: summary.allFeesCompleted ? '#15803d' : (summary.remainingBalance > 0 ? '#b91c1c' : '#0f172a'), marginTop: '4px' }}>
                      {summary.allFeesCompleted
                        ? '₹0 — Completed'
                        : `₹${Number(summary.remainingBalance || 0).toLocaleString('en-IN')}`}
                    </div>
                  </div>
                  <div className="card" style={{ padding: '12px 14px', borderTop: '3px solid #7c3aed' }}>
                    <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Last Payment Date</div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#0f172a', marginTop: '6px' }}>
                      {summary.lastPaymentDate ? fmtDate(summary.lastPaymentDate) : 'No payments yet'}
                    </div>
                  </div>
                </div>

                {/* 3) Enrolled Courses & Fee Status List */}
                <div className="card" style={{ padding: '14px 16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                    <h4 style={{ margin: 0, fontSize: '0.96rem', color: '#0f172a' }}>
                      Enrolled Courses &amp; Fee Status ({enrollments.length})
                    </h4>
                  </div>
                  <div className="tbl-scroll">
                    <table className="table" style={{ width: '100%', fontSize: '0.84rem', margin: 0 }}>
                      <thead>
                        <tr>
                          <th>REG ID</th>
                          <th>Course</th>
                          <th>DOA</th>
                          <th>Batch &amp; Faculty</th>
                          <th>Status</th>
                          <th>Fee Status</th>
                          <th style={{ textAlign: 'right' }}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {enrollments.length === 0 ? (
                          <tr>
                            <td colSpan={7} style={{ textAlign: 'center', padding: '16px', color: '#64748b' }}>
                              No enrollments found for this student.
                            </td>
                          </tr>
                        ) : enrollments.map((enr) => {
                          const completedTooltip = enr.feeCompleted
                            ? `Completed${enr.feeCompletedAt ? ` on ${formatIstDateTime(enr.feeCompletedAt)}` : ''}${enr.feeCompletedBy ? ` by ${enr.feeCompletedBy}` : ''}${enr.feeCompletedNote ? ` (${enr.feeCompletedNote})` : ''}`
                            : '';
                          return (
                            <tr key={enr.id}>
                              <td style={{ fontWeight: 700 }}>{enr.enrollmentId}</td>
                              <td>
                                <div>{enr.course || '–'}</div>
                                {enr.courseCode && <small style={{ color: '#64748b' }}>{enr.courseCode}</small>}
                              </td>
                              <td>{enr.doa ? fmtDate(enr.doa) : '–'}</td>
                              <td>
                                <div>{enr.batchTime || enr.batchCode || '–'}</div>
                                {enr.facultyName && <small style={{ color: '#64748b' }}>{enr.facultyName}</small>}
                              </td>
                              <td>
                                <span className="pill" style={{
                                  background: enr.status === 'Completed' ? '#dcfce7' : enr.status === 'Dropped' ? '#fee2e2' : '#dbeafe',
                                  color: enr.status === 'Completed' ? '#15803d' : enr.status === 'Dropped' ? '#b91c1c' : '#1d4ed8'
                                }}>
                                  {enr.status}
                                </span>
                              </td>
                              <td>
                                {enr.feeCompleted ? (
                                  <div>
                                    <span
                                      title={completedTooltip}
                                      style={{
                                        display: 'inline-block',
                                        background: '#dcfce7',
                                        color: '#15803d',
                                        border: '1px solid #86efac',
                                        padding: '2px 8px',
                                        borderRadius: '999px',
                                        fontWeight: 700,
                                        fontSize: '0.76rem'
                                      }}
                                    >
                                      ✓ Fee Completed
                                    </span>
                                    {(enr.feeCompletedAt || enr.feeCompletedBy) && (
                                      <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '2px' }}>
                                        {[enr.feeCompletedBy, enr.feeCompletedAt ? formatIstDateTime(enr.feeCompletedAt) : ''].filter(Boolean).join(' · ')}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div>
                                    <span style={{
                                      display: 'inline-block',
                                      background: '#fef3c7',
                                      color: '#92400e',
                                      border: '1px solid #fde68a',
                                      padding: '2px 8px',
                                      borderRadius: '999px',
                                      fontWeight: 600,
                                      fontSize: '0.76rem'
                                    }}>
                                      {enr.balance > 0 ? `Due: ₹${Number(enr.balance).toLocaleString('en-IN')}` : 'Active / Fee Due'}
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                {canMarkFeeComplete ? (enr.feeCompleted ? (
                                  <button
                                    type="button"
                                    className="btn sm"
                                    style={{ background: '#fef3c7', color: '#92400e', borderColor: '#f59e0b' }}
                                    onClick={() => setConfirmState({ open: true, enrollment: enr, isReopen: true })}
                                  >
                                    Reopen Fee
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="btn sm primary"
                                    style={{ background: '#15803d', borderColor: '#15803d' }}
                                    onClick={() => setConfirmState({ open: true, enrollment: enr, isReopen: false })}
                                  >
                                    ✓ Mark Complete
                                  </button>
                                )) : '–'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 4) Complete Date-Wise Payment History Table */}
                <div className="card" style={{ padding: '14px 16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                    <h4 style={{ margin: 0, fontSize: '0.96rem', color: '#0f172a' }}>
                      Date-Wise Fee Payment History ({payments.length})
                    </h4>
                  </div>
                  <div className="tbl-scroll">
                    <table className="table" style={{ width: '100%', fontSize: '0.84rem', margin: 0 }}>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Receipt No</th>
                          <th>Course</th>
                          <th>Particulars / Fee Type</th>
                          <th>Mode</th>
                          <th style={{ textAlign: 'right' }}>Amount (₹)</th>
                          <th>Collected By</th>
                          <th style={{ textAlign: 'right' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payments.length === 0 ? (
                          <tr>
                            <td colSpan={8} style={{ textAlign: 'center', padding: '26px 14px', color: '#64748b' }}>
                              <div style={{ fontWeight: 600, color: '#334155', marginBottom: '4px' }}>
                                No fee payments recorded yet
                              </div>
                              <div style={{ fontSize: '0.8rem' }}>
                                Use the &quot;+ Record Payment&quot; button above to record this student&apos;s first installment.
                              </div>
                            </td>
                          </tr>
                        ) : payments.map((pay) => (
                          <tr key={pay.id}>
                            <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(pay.paymentDate)}</td>
                            <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{pay.receiptNo}</td>
                            <td>{pay.course || '–'}</td>
                            <td>
                              <div>{pay.particulars || pay.feeType || 'Course Fee'}</div>
                              {pay.notes && <small style={{ color: '#64748b' }}>{pay.notes}</small>}
                            </td>
                            <td>
                              <span className="pill" style={{ background: '#f1f5f9', color: '#334155', fontSize: '0.76rem' }}>
                                {pay.paymentMode || pay.mode || 'Cash'}
                              </span>
                            </td>
                            <td style={{ textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>
                              ₹{Number(pay.amount || 0).toLocaleString('en-IN')}
                            </td>
                            <td>{pay.collectedBy || 'Admin'}</td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                className="btn sm"
                                onClick={() => handlePrintReceipt(pay)}
                                title="Issue & Print Receipt"
                              >
                                <span className="ic"><Icon name="download" size={14} /></span>
                                <span>Print Receipt</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <FeeCompleteConfirmDialog
        isOpen={confirmState.open}
        isReopen={confirmState.isReopen}
        studentName={student.name}
        studentId={student.studentId || studentId}
        courseName={confirmState.enrollment?.course || ''}
        enrollmentId={confirmState.enrollment?.enrollmentId || ''}
        busy={savingStatus}
        onConfirm={handleConfirmStatusChange}
        onCancel={() => !savingStatus && setConfirmState({ open: false, enrollment: null, isReopen: false })}
      />
    </>
  );
}
