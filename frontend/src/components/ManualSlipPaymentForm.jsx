import React, { useState, useEffect, useMemo, useRef } from 'react';
import Icon from './Icons';
import api from '../services/api';
import { SLIP_CATEGORIES, fmtDate, numberToIndianWords, ORG } from '../utils/helpers';

function getTodayIstIso() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[ch]));

export function printManualSlipReceipt(fee, receiptNumber, studentInfo = {}, staffName = 'Admin') {
  const win = window.open('', '_blank', 'width=800,height=780');
  if (!win) return false;

  const breakdown = Array.isArray(fee?.categoryBreakdown)
    ? fee.categoryBreakdown
    : (Array.isArray(fee?.receiptDetails?.categoryLines) ? fee.receiptDetails.categoryLines : []);

  const totalPayable = breakdown.length > 0
    ? breakdown.reduce((s, r) => s + (Number(r.total) || 0), 0)
    : Number(fee?.totalDue || fee?.amount || 0);
  const totalPaid = breakdown.length > 0
    ? breakdown.reduce((s, r) => s + (Number(r.paidNow) || 0), 0)
    : Number(fee?.amount || 0);
  const balanceRemaining = Math.max(0, Math.round((totalPayable - totalPaid) * 100) / 100);
  const dueDate = fee?.balanceDueDate || fee?.receiptDetails?.balanceDueDate || '';
  const mode = String(fee?.mode || 'Cash').trim();
  const utr = String(fee?.transactionId || fee?.receiptDetails?.transactionId || '').trim();
  const stuName = studentInfo.name || fee?.studentName || 'Student';
  const stuId = studentInfo.studentId || fee?.studentId || '–';
  const course = studentInfo.course || fee?.course || '–';
  const phone = studentInfo.phone || fee?.studentPhone || '–';
  const receivedBy = fee?.receivedBy || staffName || 'Admin';

  const rowsHtml = (breakdown.length > 0
    ? breakdown
    : [{ category: course || 'Course Fee', total: totalPayable, paidNow: totalPaid, balance: balanceRemaining }]
  ).map((line, i) => {
    const t = Number(line.total || 0);
    const p = Number(line.paidNow || 0);
    const b = Math.max(0, Math.round((t - p) * 100) / 100);
    return `
      <tr>
        <td>${i + 1}</td>
        <th scope="row">${escapeHtml(line.category)}</th>
        <td style="text-align:right">₹${t.toLocaleString('en-IN')}</td>
        <td style="text-align:right;font-weight:700">₹${p.toLocaleString('en-IN')}</td>
        <td style="text-align:right;color:${b > 0 ? '#b91c1c' : '#15803d'}">₹${b.toLocaleString('en-IN')}</td>
      </tr>
    `;
  }).join('');

  win.document.write(`
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Fee Slip - ${escapeHtml(receiptNumber)}</title>
      <style>
        *{box-sizing:border-box}
        body{font:13.5px Arial,sans-serif;color:#1e293b;margin:20px auto;max-width:720px;padding:18px}
        header{text-align:center;border-bottom:2px solid #1e3a8a;padding-bottom:10px;margin-bottom:14px}
        h1{margin:0;font-size:20px;color:#1e3a8a}
        header p{margin:3px 0 0;color:#64748b;font-size:12px}
        .meta{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;padding:10px 12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:14px;font-size:13px}
        table{width:100%;border-collapse:collapse;margin:10px 0 14px}
        th,td{border:1px solid #94a3b8;padding:8px 10px;text-align:left}
        thead th{background:#eff6ff;color:#1e3a8a;font-size:12.5px}
        tfoot th,tfoot td{background:#f8fafc;font-weight:800;font-size:14px}
        .summary{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px}
        .box{border:1px solid #cbd5e1;border-radius:8px;padding:10px;text-align:center}
        .box small{display:block;font-size:11px;color:#64748b;text-transform:uppercase}
        .box b{font-size:17px;color:#0f172a}
        .words{padding:8px 0;border-bottom:1px dotted #94a3b8;font-size:12.5px;margin-bottom:10px}
        .foot-meta{font-size:12.5px;line-height:1.65;color:#334155}
        .sigs{display:flex;justify-content:space-between;margin-top:42px;font-size:12.5px}
        .sigs span{border-top:1px solid #64748b;padding-top:5px;min-width:150px;text-align:center}
        button{margin-top:20px;padding:10px 18px;border:0;border-radius:6px;background:#1e3a8a;color:#fff;font-weight:700;cursor:pointer}
        @media print{body{margin:0;padding:10px}button{display:none}}
      </style>
    </head>
    <body>
      <header>
        <h1>${escapeHtml(ORG.fullName)}</h1>
        <p>${escapeHtml(ORG.domain || 'lbstimn.com')} &bull; OFFICIAL FEE SLIP</p>
      </header>
      <div class="meta">
        <div><b>Receipt No.:</b> ${escapeHtml(receiptNumber)}</div>
        <div><b>Payment Date:</b> ${escapeHtml(fmtDate(fee.paymentDate))}</div>
        <div><b>Student Name:</b> ${escapeHtml(stuName)}</div>
        <div><b>Student ID:</b> ${escapeHtml(stuId)}</div>
        <div><b>Course:</b> ${escapeHtml(course)}</div>
        <div><b>Phone:</b> ${escapeHtml(phone)}</div>
        <div><b>Payment Mode:</b> ${escapeHtml(mode)}</div>
        ${(mode !== 'Cash' && utr) ? `<div><b>UTR / Reference:</b> ${escapeHtml(utr)}</div>` : '<div></div>'}
      </div>
      <table>
        <thead>
          <tr>
            <th style="width:40px">#</th>
            <th>Category</th>
            <th style="text-align:right">Total (₹)</th>
            <th style="text-align:right">Paid Now (₹)</th>
            <th style="text-align:right">Balance (₹)</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot>
          <tr>
            <th colspan="2">GRAND TOTAL</th>
            <td style="text-align:right">₹${totalPayable.toLocaleString('en-IN')}</td>
            <td style="text-align:right;color:#15803d">₹${totalPaid.toLocaleString('en-IN')}</td>
            <td style="text-align:right;color:${balanceRemaining > 0 ? '#b91c1c' : '#15803d'}">₹${balanceRemaining.toLocaleString('en-IN')}</td>
          </tr>
        </tfoot>
      </table>
      <div class="summary">
        <div class="box"><small>Total Payable</small><b>₹${totalPayable.toLocaleString('en-IN')}</b></div>
        <div class="box" style="background:#f0fdf4;border-color:#86efac"><small>Paid Now</small><b style="color:#15803d">₹${totalPaid.toLocaleString('en-IN')}</b></div>
        <div class="box" style="background:${balanceRemaining > 0 ? '#fef2f2' : '#f0fdf4'};border-color:${balanceRemaining > 0 ? '#fecaca' : '#86efac'}"><small>Balance Remaining</small><b style="color:${balanceRemaining > 0 ? '#b91c1c' : '#15803d'}">₹${balanceRemaining.toLocaleString('en-IN')}</b></div>
      </div>
      <div class="words"><b>Amount in words:</b> ${escapeHtml(numberToIndianWords(totalPaid))}</div>
      <div class="foot-meta">
        ${balanceRemaining > 0 && dueDate ? `<div><b>Balance Due Date:</b> ${escapeHtml(fmtDate(dueDate))}</div>` : ''}
        ${fee.notes ? `<div><b>Note:</b> ${escapeHtml(fee.notes)}</div>` : ''}
        <div><b>Received By:</b> ${escapeHtml(receivedBy)}</div>
      </div>
      <div class="sigs">
        <span>Student / Guardian</span>
        <span>Authorized Signatory (${escapeHtml(receivedBy)})</span>
      </div>
      <button onclick="window.print()">Print / Save PDF</button>
    </body>
    </html>
  `);
  win.document.close();
  return true;
}

const makeEmptyLines = () =>
  Object.fromEntries(SLIP_CATEGORIES.map(({ key }) => [key, { total: '', paidNow: '' }]));

export default function ManualSlipPaymentForm({
  user,
  students = [],
  enrollments = [],
  prefill = null,
  onClearPrefill = null,
  onSaved = null,
  onToast
}) {
  const todayIst = useMemo(() => getTodayIstIso(), []);
  const staffName = user?.name || user?.fullName || user?.username || 'Admin';

  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [selectedCourse, setSelectedCourse] = useState('');
  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIst);
  const [lines, setLines] = useState(makeEmptyLines);
  const [confirmAdvance, setConfirmAdvance] = useState(false);
  const [balanceDueDate, setBalanceDueDate] = useState('');
  const [paymentMode, setPaymentMode] = useState('Cash'); // Cash | UPI | Bank
  const [utrNumber, setUtrNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const searchRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (searchRef.current && !searchRef.current.contains(e.target)) setSearchOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Pre-fill when opened from Student Ledger or Dashboard
  useEffect(() => {
    if (!prefill) return;
    const sid = prefill.studentId || prefill.student?.studentId || '';
    const match = students.find(s => String(s.studentId || '').toLowerCase() === String(sid).toLowerCase()) || prefill.student || null;
    if (match) {
      setSelectedStudent(match);
      setSearchQuery(`${match.name || ''} (${match.studentId || ''})`);
    }
    if (prefill.course) setSelectedCourse(prefill.course);
    if (prefill.enrollmentId) setSelectedEnrollmentId(prefill.enrollmentId);
    if (onClearPrefill) onClearPrefill();
  }, [prefill, students, onClearPrefill]);

  const studentEnrollments = useMemo(() => {
    if (!selectedStudent?.studentId) return [];
    const sid = String(selectedStudent.studentId).toLowerCase();
    return enrollments.filter(e => String(e.studentId || '').toLowerCase() === sid);
  }, [selectedStudent, enrollments]);

  useEffect(() => {
    if (!selectedStudent) return;
    if (studentEnrollments.length > 0 && !selectedCourse) {
      const firstActive = studentEnrollments.find(e => String(e.status || 'Active').toLowerCase() === 'active') || studentEnrollments[0];
      setSelectedCourse(firstActive.course || '');
      setSelectedEnrollmentId(firstActive.enrollmentId || '');
    }
  }, [selectedStudent, studentEnrollments, selectedCourse]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students.slice(0, 12);
    return students.filter(s =>
      String(s.name || '').toLowerCase().includes(q) ||
      String(s.studentId || '').toLowerCase().includes(q) ||
      String(s.phone || '').includes(q)
    ).slice(0, 12);
  }, [students, searchQuery]);

  const activeEnrollment = studentEnrollments.find(e => e.course === selectedCourse) || studentEnrollments[0] || null;
  const currentCourseBalance = activeEnrollment && Number(activeEnrollment.balance || 0) > 0
    ? Number(activeEnrollment.balance)
    : Number(selectedStudent?.balance || 0);

  const summary = useMemo(() => {
    let totalPayable = 0;
    let totalPaidNow = 0;
    let courseFeePaidNow = 0;
    const advanceRows = [];
    const activeLines = [];

    SLIP_CATEGORIES.forEach(({ key, label }) => {
      const t = lines[key]?.total === '' ? 0 : Number(lines[key]?.total || 0);
      const p = lines[key]?.paidNow === '' ? 0 : Number(lines[key]?.paidNow || 0);
      const safeT = Number.isFinite(t) && t >= 0 ? t : 0;
      const safeP = Number.isFinite(p) && p >= 0 ? p : 0;
      totalPayable += safeT;
      totalPaidNow += safeP;
      if (key === 'courseFee') courseFeePaidNow = safeP;
      if (safeP > safeT && safeP > 0) advanceRows.push(label);
      if (safeT > 0 || safeP > 0) {
        activeLines.push({
          key,
          category: label,
          total: Math.round(safeT * 100) / 100,
          paidNow: Math.round(safeP * 100) / 100,
          balance: Math.max(0, Math.round((safeT - safeP) * 100) / 100)
        });
      }
    });

    const balanceRemaining = Math.max(0, Math.round((totalPayable - totalPaidNow) * 100) / 100);
    return {
      totalPayable: Math.round(totalPayable * 100) / 100,
      totalPaidNow: Math.round(totalPaidNow * 100) / 100,
      courseFeePaidNow: Math.round(courseFeePaidNow * 100) / 100,
      balanceRemaining,
      advanceRows,
      activeLines
    };
  }, [lines]);

  const updateLine = (key, field, value) => {
    setLines(prev => ({
      ...prev,
      [key]: { ...prev[key], [field]: value }
    }));
    setErrors(prev => ({ ...prev, lines: '', balanceDueDate: '', advance: '' }));
  };

  const resetForm = () => {
    setSelectedStudent(null);
    setSearchQuery('');
    setSelectedCourse('');
    setSelectedEnrollmentId('');
    setPaymentDate(todayIst);
    setLines(makeEmptyLines());
    setConfirmAdvance(false);
    setBalanceDueDate('');
    setPaymentMode('Cash');
    setUtrNumber('');
    setNotes('');
    setErrors({});
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const nextErrs = {};
    if (!selectedStudent) nextErrs.student = 'Please select a student.';
    if (!paymentDate) nextErrs.paymentDate = 'Payment date is required.';
    else if (paymentDate > todayIst) nextErrs.paymentDate = 'Future payment dates are not allowed.';
    if (summary.totalPaidNow <= 0) nextErrs.lines = 'Enter at least one Paid Now amount above ₹0.';
    if (summary.advanceRows.length > 0 && !confirmAdvance) {
      nextErrs.advance = `Paid Now exceeds Total for: ${summary.advanceRows.join(', ')}. Confirm advance below to continue.`;
    }
    if (summary.balanceRemaining > 0 && !balanceDueDate) {
      nextErrs.balanceDueDate = 'Balance due date is required when Balance Remaining is above ₹0.';
    }
    if ((paymentMode === 'UPI' || paymentMode === 'Bank') && !utrNumber.trim()) {
      nextErrs.utrNumber = `UTR / reference number is required for ${paymentMode} payments.`;
    }

    setErrors(nextErrs);
    if (Object.keys(nextErrs).length > 0) return;

    const newCourseBalance = Math.max(0, Math.round((currentCourseBalance - summary.courseFeePaidNow) * 100) / 100);
    setSaving(true);
    try {
      const payload = {
        enquiryId: selectedStudent.id,
        studentId: selectedStudent.studentId,
        course: selectedCourse || activeEnrollment?.course || 'Course Fee',
        enrollmentId: selectedEnrollmentId || activeEnrollment?.enrollmentId || '',
        amount: summary.totalPaidNow,
        totalCourseFeesDue: Number(selectedStudent.totalFees || 0) > 0 ? Number(selectedStudent.totalFees) : Math.max(currentCourseBalance, summary.courseFeePaidNow),
        outstandingBalance: newCourseBalance,
        paymentDate,
        mode: paymentMode,
        transactionId: paymentMode === 'Cash' ? '' : utrNumber.trim(),
        notes: notes.trim(),
        categoryLines: summary.activeLines,
        balanceDueDate: summary.balanceRemaining > 0 ? balanceDueDate : null,
        confirmAdvance: summary.advanceRows.length > 0 ? confirmAdvance : false,
        receiptDetails: {
          course: selectedCourse || activeEnrollment?.course || 'Course Fee',
          enrollmentId: selectedEnrollmentId || activeEnrollment?.enrollmentId || '',
          categoryLines: summary.activeLines,
          totalPayable: summary.totalPayable,
          paidNow: summary.totalPaidNow,
          balanceRemaining: summary.balanceRemaining,
          balanceDueDate: summary.balanceRemaining > 0 ? balanceDueDate : null,
          transactionId: paymentMode === 'Cash' ? '' : utrNumber.trim()
        }
      };

      const created = await api.createFee(payload);
      let receiptNumber = created?.receiptNumber || '';
      if (!receiptNumber && created?.id) {
        try {
          const issued = await api.issueReceipt(created.id);
          receiptNumber = issued?.receiptNumber || `LBSTI-${paymentDate.slice(0, 4)}-${String(created.id).padStart(6, '0')}`;
        } catch {
          receiptNumber = `LBSTI-${paymentDate.slice(0, 4)}-${String(created.id).padStart(6, '0')}`;
        }
      }

      if (onToast) onToast(`Payment saved! Receipt ${receiptNumber} generated.`);
      printManualSlipReceipt(
        { ...created, categoryBreakdown: summary.activeLines, balanceDueDate: summary.balanceRemaining > 0 ? balanceDueDate : null, paymentDate, mode: paymentMode, transactionId: paymentMode === 'Cash' ? '' : utrNumber.trim(), notes: notes.trim(), receivedBy: staffName },
        receiptNumber,
        { name: selectedStudent.name, studentId: selectedStudent.studentId, course: selectedCourse || activeEnrollment?.course || 'Course Fee', phone: selectedStudent.phone },
        staffName
      );
      resetForm();
      if (onSaved) await onSaved(created);
    } catch (err) {
      if (onToast) onToast(err?.message || 'Unable to save payment. Please retry.', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="card form-card manual-slip-form" onSubmit={handleSubmit} noValidate style={{ maxWidth: '820px', width: '100%', margin: '0 auto', overflowX: 'clip' }}>
      <div className="form-body" style={{ display: 'grid', gap: '14px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '1.1rem', color: '#0f172a' }}>Record Payment (Manual Slip)</h3>
          <p style={{ margin: '3px 0 0', fontSize: '0.82rem', color: '#64748b' }}>
            Only <b>Course Fee</b> paid now reduces course fee balance &amp; installments. Other categories are tracked separately.
          </p>
        </div>

        {/* 1. Student, Course & Current Balance */}
        <div style={{ display: 'grid', gap: '10px', padding: '12px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '10px' }}>
          <div ref={searchRef} style={{ position: 'relative' }}>
            <label htmlFor="slip-student-search" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
              1. Student <span style={{ color: '#b91c1c' }}>*</span>
            </label>
            <input
              id="slip-student-search"
              type="text"
              className="input"
              placeholder="Search student by name, ID (STU...), or phone..."
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
                if (selectedStudent) setSelectedStudent(null);
                setErrors(prev => ({ ...prev, student: '' }));
              }}
              style={{ width: '100%' }}
              autoComplete="off"
            />
            {searchOpen && (
              <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 40, background: '#fff', border: '1px solid #cbd5e1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(15,23,42,0.14)', maxHeight: '220px', overflowY: 'auto', marginTop: '4px' }}>
                {filteredStudents.length === 0 ? (
                  <div style={{ padding: '10px 12px', color: '#64748b', fontSize: '0.84rem' }}>No matching student found.</div>
                ) : filteredStudents.map(st => (
                  <button
                    key={st.id || st.studentId}
                    type="button"
                    style={{ display: 'flex', justifyContent: 'space-between', width: '100%', textAlign: 'left', padding: '9px 12px', border: 0, borderBottom: '1px solid #f1f5f9', background: '#fff', cursor: 'pointer', gap: '8px' }}
                    onClick={() => {
                      setSelectedStudent(st);
                      setSearchQuery(`${st.name} (${st.studentId})`);
                      setSelectedCourse('');
                      setSelectedEnrollmentId('');
                      setSearchOpen(false);
                      setErrors(prev => ({ ...prev, student: '' }));
                    }}
                  >
                    <span style={{ fontWeight: 700, color: '#0f172a', minWidth: 0, overflowWrap: 'anywhere' }}>
                      {st.name} <small style={{ color: '#64748b', fontWeight: 500 }}>({st.studentId})</small>
                    </span>
                    <span style={{ fontSize: '0.78rem', color: '#64748b', whiteSpace: 'nowrap' }}>{st.phone || ''}</span>
                  </button>
                ))}
              </div>
            )}
            {errors.student && <div role="alert" style={{ color: '#b91c1c', fontSize: '0.76rem', fontWeight: 600, marginTop: '3px' }}>{errors.student}</div>}
          </div>

          {selectedStudent && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px', padding: '10px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.82rem' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: '#64748b', fontSize: '0.72rem', fontWeight: 600 }}>STUDENT</div>
                <div style={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{selectedStudent.name}</div>
                <div style={{ color: '#64748b', fontSize: '0.74rem' }}>{selectedStudent.studentId}</div>
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: '#64748b', fontSize: '0.72rem', fontWeight: 600 }}>COURSE</div>
                {studentEnrollments.length > 1 ? (
                  <select
                    className="select"
                    value={selectedCourse}
                    onChange={(e) => {
                      const c = e.target.value;
                      setSelectedCourse(c);
                      const en = studentEnrollments.find(x => x.course === c);
                      setSelectedEnrollmentId(en?.enrollmentId || '');
                    }}
                    style={{ width: '100%', minHeight: '32px', marginTop: '2px', fontSize: '0.82rem' }}
                  >
                    {studentEnrollments.map(en => (
                      <option key={en.id || en.enrollmentId} value={en.course}>{en.course}</option>
                    ))}
                  </select>
                ) : (
                  <div style={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{selectedCourse || activeEnrollment?.course || '—'}</div>
                )}
              </div>
              <div>
                <div style={{ color: '#64748b', fontSize: '0.72rem', fontWeight: 600 }}>CURRENT COURSE BALANCE</div>
                <div style={{ fontWeight: 800, fontSize: '1rem', color: currentCourseBalance > 0 ? '#b91c1c' : '#15803d' }}>
                  ₹{currentCourseBalance.toLocaleString('en-IN')}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 2. Payment Date (no future dates) */}
        <div>
          <label htmlFor="slip-payment-date" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            2. Payment Date <span style={{ color: '#b91c1c' }}>*</span> <small style={{ color: '#64748b', fontWeight: 400 }}>(no future dates)</small>
          </label>
          <input
            id="slip-payment-date"
            type="date"
            max={todayIst}
            className="input"
            value={paymentDate}
            onChange={(e) => { setPaymentDate(e.target.value); setErrors(prev => ({ ...prev, paymentDate: '' })); }}
            style={{ width: '100%', maxWidth: '240px' }}
          />
          {errors.paymentDate && <div role="alert" style={{ color: '#b91c1c', fontSize: '0.76rem', fontWeight: 600, marginTop: '3px' }}>{errors.paymentDate}</div>}
        </div>

        {/* 3. Category Table (Total + Paid Now) */}
        <div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
            3. Payment Categories <small style={{ color: '#64748b', fontWeight: 400 }}>(blank = ₹0)</small>
          </div>
          <div style={{ border: '1px solid #cbd5e1', borderRadius: '10px', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: '#eff6ff', color: '#1e3a8a' }}>
                  <th style={{ padding: '8px 10px', textAlign: 'left', width: '44%' }}>Category</th>
                  <th style={{ padding: '8px 6px', textAlign: 'right', width: '28%' }}>Total (₹)</th>
                  <th style={{ padding: '8px 6px', textAlign: 'right', width: '28%' }}>Paid Now (₹)</th>
                </tr>
              </thead>
              <tbody>
                {SLIP_CATEGORIES.map(({ key, label }) => {
                  const rowT = lines[key]?.total === '' ? 0 : Number(lines[key]?.total || 0);
                  const rowP = lines[key]?.paidNow === '' ? 0 : Number(lines[key]?.paidNow || 0);
                  const isAdv = rowP > rowT && rowP > 0;
                  return (
                    <tr key={key} style={{ borderTop: '1px solid #e2e8f0', background: isAdv ? '#fffbeb' : '#fff' }}>
                      <td style={{ padding: '7px 10px', fontWeight: key === 'courseFee' ? 700 : 500, color: '#0f172a', overflowWrap: 'anywhere' }}>
                        {label}
                      </td>
                      <td style={{ padding: '5px 6px' }}>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          inputMode="decimal"
                          className="input"
                          placeholder="0"
                          aria-label={`${label} Total`}
                          value={lines[key]?.total}
                          onChange={(e) => updateLine(key, 'total', e.target.value)}
                          style={{ width: '100%', minWidth: 0, textAlign: 'right', padding: '6px 8px', minHeight: '38px' }}
                        />
                      </td>
                      <td style={{ padding: '5px 6px' }}>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          inputMode="decimal"
                          className="input"
                          placeholder="0"
                          aria-label={`${label} Paid Now`}
                          value={lines[key]?.paidNow}
                          onChange={(e) => updateLine(key, 'paidNow', e.target.value)}
                          style={{ width: '100%', minWidth: 0, textAlign: 'right', padding: '6px 8px', minHeight: '38px', borderColor: isAdv ? '#f59e0b' : undefined }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {errors.lines && <div role="alert" style={{ color: '#b91c1c', fontSize: '0.76rem', fontWeight: 600, marginTop: '4px' }}>{errors.lines}</div>}
          {summary.advanceRows.length > 0 && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginTop: '8px', padding: '9px 11px', borderRadius: '8px', background: '#fffbeb', border: '1px solid #f59e0b', fontSize: '0.8rem', color: '#92400e', cursor: 'pointer' }}>
              <input type="checkbox" checked={confirmAdvance} onChange={(e) => { setConfirmAdvance(e.target.checked); setErrors(prev => ({ ...prev, advance: '' })); }} style={{ marginTop: '2px' }} />
              <span><b>Warning:</b> Paid Now exceeds Total for <b>{summary.advanceRows.join(', ')}</b>. Tick to confirm this is an advance payment.</span>
            </label>
          )}
          {errors.advance && <div role="alert" style={{ color: '#b91c1c', fontSize: '0.76rem', fontWeight: 600, marginTop: '4px' }}>{errors.advance}</div>}
        </div>

        {/* 4. Auto-Calculated Summary Box */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }}>
          <div style={{ padding: '10px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #cbd5e1', textAlign: 'center' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Payable</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>₹{summary.totalPayable.toLocaleString('en-IN')}</div>
          </div>
          <div style={{ padding: '10px', borderRadius: '10px', background: '#f0fdf4', border: '1px solid #86efac', textAlign: 'center' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#15803d', textTransform: 'uppercase' }}>Paid Now</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#15803d', marginTop: '2px' }}>₹{summary.totalPaidNow.toLocaleString('en-IN')}</div>
          </div>
          <div style={{ padding: '10px', borderRadius: '10px', background: summary.balanceRemaining > 0 ? '#fef2f2' : '#f0fdf4', border: `1px solid ${summary.balanceRemaining > 0 ? '#fecaca' : '#86efac'}`, textAlign: 'center' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: summary.balanceRemaining > 0 ? '#b91c1c' : '#15803d', textTransform: 'uppercase' }}>Balance</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, color: summary.balanceRemaining > 0 ? '#b91c1c' : '#15803d', marginTop: '2px' }}>₹{summary.balanceRemaining.toLocaleString('en-IN')}</div>
          </div>
        </div>

        {/* 5. Balance Due Date (only when Balance Remaining > 0) */}
        {summary.balanceRemaining > 0 && (
          <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#fff7ed', border: '1px solid #fdba74' }}>
            <label htmlFor="slip-balance-due-date" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#9a3412', marginBottom: '4px' }}>
              5. Balance Due Date <span style={{ color: '#b91c1c' }}>*</span> <small style={{ fontWeight: 400 }}>(when student promised to pay ₹{summary.balanceRemaining.toLocaleString('en-IN')})</small>
            </label>
            <input
              id="slip-balance-due-date"
              type="date"
              min={paymentDate}
              className="input"
              value={balanceDueDate}
              onChange={(e) => { setBalanceDueDate(e.target.value); setErrors(prev => ({ ...prev, balanceDueDate: '' })); }}
              style={{ width: '100%', maxWidth: '240px', borderColor: errors.balanceDueDate ? '#dc2626' : undefined }}
            />
            {errors.balanceDueDate && <div role="alert" style={{ color: '#b91c1c', fontSize: '0.76rem', fontWeight: 600, marginTop: '3px' }}>{errors.balanceDueDate}</div>}
          </div>
        )}

        {/* 6. Payment Mode (Cash | UPI | Bank — NO Cheque anywhere) */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
              6. Payment Mode <span style={{ color: '#b91c1c' }}>*</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
              {['Cash', 'UPI', 'Bank'].map(m => (
                <button
                  key={m}
                  type="button"
                  className={`btn sm ${paymentMode === m ? 'primary' : ''}`}
                  style={{ minHeight: '40px', justifyContent: 'center' }}
                  onClick={() => {
                    setPaymentMode(m);
                    if (m === 'Cash') setUtrNumber('');
                    setErrors(prev => ({ ...prev, utrNumber: '' }));
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {(paymentMode === 'UPI' || paymentMode === 'Bank') && (
            <div>
              <label htmlFor="slip-utr" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                UTR / Reference Number <span style={{ color: '#b91c1c' }}>*</span>
              </label>
              <input
                id="slip-utr"
                type="text"
                className="input"
                placeholder={`Enter ${paymentMode} UTR / ref`}
                value={utrNumber}
                onChange={(e) => { setUtrNumber(e.target.value); setErrors(prev => ({ ...prev, utrNumber: '' })); }}
                style={{ width: '100%', minHeight: '40px', borderColor: errors.utrNumber ? '#dc2626' : undefined }}
              />
              {errors.utrNumber && <div role="alert" style={{ color: '#b91c1c', fontSize: '0.76rem', fontWeight: 600, marginTop: '3px' }}>{errors.utrNumber}</div>}
            </div>
          )}
        </div>

        {/* 7. Optional Note */}
        <div>
          <label htmlFor="slip-notes" style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            7. Note <small style={{ color: '#64748b', fontWeight: 400 }}>(optional)</small>
          </label>
          <input
            id="slip-notes"
            type="text"
            className="input"
            placeholder="Optional remark shown on receipt"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            style={{ width: '100%' }}
          />
        </div>
      </div>

      {/* 8. Sticky Save Button (never hidden behind mobile bottom nav) */}
      <div className="form-footer manual-slip-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '12px 16px', borderTop: '1px solid #e2e8f0', background: '#fff' }}>
        <button type="button" className="btn" onClick={resetForm} disabled={saving}>Reset</button>
        <button type="submit" className="btn primary" disabled={saving} style={{ minHeight: '44px', flex: '1 1 200px', justifyContent: 'center' }}>
          <Icon name="check" size={16} />
          {saving ? 'Saving...' : 'Save Payment and Generate Receipt'}
        </button>
      </div>
    </form>
  );
}
