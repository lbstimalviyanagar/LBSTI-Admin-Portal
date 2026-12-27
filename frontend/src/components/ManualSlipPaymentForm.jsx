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

const getFatherName = (student) => {
  const raw = String(
    student?.guardianName ||
    student?.fatherName ||
    student?.guardian_name ||
    student?.father_name ||
    ''
  ).trim();
  return raw;
};

const formatPhoneEnding = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return 'Not recorded';
  if (digits.length <= 4) return digits;
  return `•••• ${digits.slice(-4)}`;
};

const getEnrollmentBatchTime = (enr) =>
  String(enr?.batchTime || enr?.assignedBatchTime || enr?.batch?.batchTime || enr?.batch?.timing || '').trim();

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
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [selectedCourse, setSelectedCourse] = useState('');
  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState('');
  const [selectedBatchTime, setSelectedBatchTime] = useState('');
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
  const searchInputRef = useRef(null);
  const dropdownListRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (searchRef.current && !searchRef.current.contains(e.target)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('touchstart', onDocClick);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('touchstart', onDocClick);
    };
  }, []);

  // Build searchable options: ONE row per ACTIVE enrollment (so multi-course students record against the exact course)
  const searchOptions = useMemo(() => {
    const enrBySid = new Map();
    (Array.isArray(enrollments) ? enrollments : []).forEach((enr) => {
      if (!enr) return;
      const sid = String(enr.studentId || '').trim().toLowerCase();
      if (!sid) return;
      if (!enrBySid.has(sid)) enrBySid.set(sid, []);
      enrBySid.get(sid).push(enr);
    });

    const opts = [];
    (Array.isArray(students) ? students : []).forEach((st) => {
      if (!st) return;
      const sid = String(st.studentId || '').trim().toLowerCase();
      const linked = sid ? (enrBySid.get(sid) || []) : [];
      const activeEnrs = linked.filter((e) => {
        const s = String(e.status || 'Active').trim().toLowerCase();
        return s === '' || s === 'active' || s === 'ongoing' || s === 'enrolled';
      });
      const father = getFatherName(st);
      const phoneRaw = String(st.phone || '').trim();
      const phoneDigits = phoneRaw.replace(/\D/g, '');

      if (activeEnrs.length > 0) {
        activeEnrs.forEach((enr) => {
          const enrBal = Number(enr.balance || 0);
          const bal = enrBal > 0 ? enrBal : Number(st.balance || 0);
          opts.push({
            optionKey: `${st.id || st.studentId}::${enr.enrollmentId || enr.id || enr.course}`,
            student: st,
            enrollment: enr,
            course: String(enr.course || '').trim() || 'Course',
            enrollmentId: String(enr.enrollmentId || '').trim(),
            batchTime: getEnrollmentBatchTime(enr),
            fatherName: father,
            phone: phoneRaw,
            phoneDigits,
            balance: Number.isFinite(bal) && bal > 0 ? bal : 0
          });
        });
      } else {
        const fallbackEnr = linked[0] || null;
        const bal = Number(st.balance || 0);
        opts.push({
          optionKey: `${st.id || st.studentId}::default`,
          student: st,
          enrollment: fallbackEnr,
          course: String(fallbackEnr?.course || st.course || '').trim() || 'No active course',
          enrollmentId: String(fallbackEnr?.enrollmentId || '').trim(),
          batchTime: getEnrollmentBatchTime(fallbackEnr),
          fatherName: father,
          phone: phoneRaw,
          phoneDigits,
          balance: Number.isFinite(bal) && bal > 0 ? bal : 0
        });
      }
    });
    return opts;
  }, [students, enrollments]);

  // Pre-fill when opened from Student Ledger or Dashboard
  useEffect(() => {
    if (!prefill) return;
    const sid = prefill.studentId || prefill.student?.studentId || '';
    const match = students.find(s => String(s.studentId || '').toLowerCase() === String(sid).toLowerCase()) || prefill.student || null;
    if (match) {
      setSelectedStudent(match);
      setSearchQuery('');
      setSearchOpen(false);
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
      setSelectedBatchTime(getEnrollmentBatchTime(firstActive));
    }
  }, [selectedStudent, studentEnrollments, selectedCourse]);

  // Match by name, student ID, mobile number, or father's name (max 10 rows)
  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    if (!q) return searchOptions.slice(0, 10);
    return searchOptions.filter((opt) => {
      const nameMatch = String(opt.student?.name || '').toLowerCase().includes(q);
      const idMatch = String(opt.student?.studentId || '').toLowerCase().includes(q);
      const fatherMatch = opt.fatherName.toLowerCase().includes(q);
      const phoneMatch = qDigits.length >= 2 && opt.phoneDigits.includes(qDigits);
      const courseMatch = opt.course.toLowerCase().includes(q);
      return nameMatch || idMatch || fatherMatch || phoneMatch || courseMatch;
    }).slice(0, 10);
  }, [searchOptions, searchQuery]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [searchQuery, searchOpen]);

  useEffect(() => {
    if (!searchOpen || !dropdownListRef.current) return;
    const activeEl = dropdownListRef.current.querySelector(`[data-opt-idx="${highlightedIdx}"]`);
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIdx, searchOpen]);

  const selectOption = (opt) => {
    if (!opt?.student) return;
    setSelectedStudent(opt.student);
    setSelectedCourse(opt.course === 'No active course' ? '' : opt.course);
    setSelectedEnrollmentId(opt.enrollmentId || '');
    setSelectedBatchTime(opt.batchTime || '');
    setSearchQuery('');
    setSearchOpen(false);
    setErrors(prev => ({ ...prev, student: '' }));
  };

  const handleChangeStudent = () => {
    setSelectedStudent(null);
    setSelectedCourse('');
    setSelectedEnrollmentId('');
    setSelectedBatchTime('');
    setSearchQuery('');
    setSearchOpen(true);
    setTimeout(() => searchInputRef.current?.focus(), 0);
  };

  const handleSearchKeyDown = (e) => {
    if (!searchOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setSearchOpen(true);
      return;
    }
    if (!searchOpen) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) => (filteredOptions.length ? (prev + 1) % filteredOptions.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) => (filteredOptions.length ? (prev - 1 + filteredOptions.length) % filteredOptions.length : 0));
    } else if (e.key === 'Enter') {
      if (filteredOptions[highlightedIdx]) {
        e.preventDefault();
        selectOption(filteredOptions[highlightedIdx]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setSearchOpen(false);
    }
  };

  const activeEnrollment = studentEnrollments.find(e => e.course === selectedCourse) || studentEnrollments[0] || null;
  const currentCourseBalance = activeEnrollment && Number(activeEnrollment.balance || 0) > 0
    ? Number(activeEnrollment.balance)
    : Number(selectedStudent?.balance || 0);
  const selectedFatherName = selectedStudent ? getFatherName(selectedStudent) : '';
  const selectedBatchDisplay = selectedBatchTime || getEnrollmentBatchTime(activeEnrollment);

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
    setSearchOpen(false);
    setSelectedCourse('');
    setSelectedEnrollmentId('');
    setSelectedBatchTime('');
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
    <form className="card form-card manual-slip-form" onSubmit={handleSubmit} noValidate>
      <div className="form-body manual-slip-body">
        <div className="slip-header">
          <h3>Record Payment (Manual Slip)</h3>
          <p>
            Only <b>Course Fee</b> paid now reduces course fee balance &amp; installments. Other categories are tracked separately.
          </p>
        </div>

        {/* Student Search / Selected Summary Card */}
        <section className="slip-student-section">
          {!selectedStudent ? (
            <div ref={searchRef} className="slip-search-wrap">
              <label htmlFor="slip-student-search" className="slip-label">
                Student <span className="slip-req">*</span>
              </label>
              <input
                ref={searchInputRef}
                id="slip-student-search"
                type="text"
                className="input slip-search-input"
                placeholder="Search by name, ID (STU...), mobile, or father's name..."
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                  setErrors(prev => ({ ...prev, student: '' }));
                }}
                onKeyDown={handleSearchKeyDown}
                autoComplete="off"
                role="combobox"
                aria-expanded={searchOpen}
                aria-autocomplete="list"
                aria-controls="slip-student-listbox"
              />
              {searchOpen && (
                <div
                  id="slip-student-listbox"
                  ref={dropdownListRef}
                  className="slip-dropdown"
                  role="listbox"
                  aria-label="Matching students"
                >
                  {filteredOptions.length === 0 ? (
                    <div className="slip-dropdown-empty">No matching student found.</div>
                  ) : filteredOptions.map((opt, idx) => {
                    const isActive = idx === highlightedIdx;
                    return (
                      <button
                        key={opt.optionKey}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        data-opt-idx={idx}
                        className={`slip-dropdown-item${isActive ? ' is-active' : ''}`}
                        onMouseEnter={() => setHighlightedIdx(idx)}
                        onClick={() => selectOption(opt)}
                      >
                        <div className="slip-opt-top">
                          <span className="slip-opt-name">{opt.student.name || 'Student'}</span>
                          <span className="slip-opt-id">{opt.student.studentId || ''}</span>
                        </div>
                        <div className="slip-opt-course">
                          {opt.course}{opt.batchTime ? ` · ${opt.batchTime}` : ''}
                        </div>
                        <div className={`slip-opt-father${opt.fatherName ? '' : ' is-missing'}`}>
                          Father: {opt.fatherName || 'Not recorded'}
                        </div>
                        <div className="slip-opt-meta">
                          <span>Mobile: {formatPhoneEnding(opt.phone)}</span>
                          {opt.balance > 0 && (
                            <span className="slip-opt-bal">Balance: ₹{opt.balance.toLocaleString('en-IN')}</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
              {errors.student && <div role="alert" className="slip-error">{errors.student}</div>}
            </div>
          ) : (
            <div className="slip-selected-card">
              <div className="slip-selected-head">
                <div className="slip-selected-identity">
                  <div className="slip-selected-name">
                    {selectedStudent.name} <span className="slip-opt-id">{selectedStudent.studentId}</span>
                  </div>
                  <div className="slip-selected-course">
                    {selectedCourse || activeEnrollment?.course || 'No active course'}
                    {selectedBatchDisplay ? ` · ${selectedBatchDisplay}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn sm slip-change-btn"
                  onClick={handleChangeStudent}
                >
                  Change
                </button>
              </div>
              <div className="slip-selected-meta">
                <div>
                  <span className="slip-meta-k">Father</span>
                  <span className={`slip-meta-v${selectedFatherName ? '' : ' is-missing'}`}>
                    {selectedFatherName || 'Not recorded'}
                  </span>
                </div>
                <div>
                  <span className="slip-meta-k">Mobile</span>
                  <span className="slip-meta-v">{selectedStudent.phone || 'Not recorded'}</span>
                </div>
                <div>
                  <span className="slip-meta-k">Course Balance</span>
                  <span className={`slip-meta-v slip-meta-bal${currentCourseBalance > 0 ? ' is-due' : ' is-clear'}`}>
                    ₹{currentCourseBalance.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Payment Date (no future dates) */}
        <div className="slip-block">
          <label htmlFor="slip-payment-date" className="slip-label">
            Payment Date <span className="slip-req">*</span> <small className="slip-hint">(no future dates)</small>
          </label>
          <input
            id="slip-payment-date"
            type="date"
            max={todayIst}
            className="input slip-date-input"
            value={paymentDate}
            onChange={(e) => { setPaymentDate(e.target.value); setErrors(prev => ({ ...prev, paymentDate: '' })); }}
          />
          {errors.paymentDate && <div role="alert" className="slip-error">{errors.paymentDate}</div>}
        </div>

        {/* Category Grid (CSS Grid — immune to global table min-width: 980px!) */}
        <div className="slip-block">
          <div className="slip-label">
            Payment Categories <small className="slip-hint">(blank = ₹0)</small>
          </div>
          <div className="slip-cat-grid" role="group" aria-label="Payment categories">
            <div className="slip-cat-head" aria-hidden="true">
              <span>Category</span>
              <span className="slip-num-col">Total (₹)</span>
              <span className="slip-num-col">Paid Now (₹)</span>
            </div>
            {SLIP_CATEGORIES.map(({ key, label }) => {
              const rowT = lines[key]?.total === '' ? 0 : Number(lines[key]?.total || 0);
              const rowP = lines[key]?.paidNow === '' ? 0 : Number(lines[key]?.paidNow || 0);
              const isAdv = rowP > rowT && rowP > 0;
              return (
                <div key={key} className={`slip-cat-row${isAdv ? ' is-advance' : ''}`}>
                  <div className={`slip-cat-name${key === 'courseFee' ? ' is-primary' : ''}`}>
                    {label}
                  </div>
                  <div className="slip-cat-inputs">
                    <div className="slip-cat-cell">
                      <span className="slip-mobile-col-label">Total (₹)</span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        inputMode="decimal"
                        className="input slip-amt-input"
                        placeholder="0"
                        aria-label={`${label} Total`}
                        value={lines[key]?.total}
                        onChange={(e) => updateLine(key, 'total', e.target.value)}
                      />
                    </div>
                    <div className="slip-cat-cell">
                      <span className="slip-mobile-col-label">Paid Now (₹)</span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        inputMode="decimal"
                        className={`input slip-amt-input${isAdv ? ' is-advance' : ''}`}
                        placeholder="0"
                        aria-label={`${label} Paid Now`}
                        value={lines[key]?.paidNow}
                        onChange={(e) => updateLine(key, 'paidNow', e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {errors.lines && <div role="alert" className="slip-error">{errors.lines}</div>}
          {summary.advanceRows.length > 0 && (
            <label className="slip-advance-warning">
              <input
                type="checkbox"
                checked={confirmAdvance}
                onChange={(e) => { setConfirmAdvance(e.target.checked); setErrors(prev => ({ ...prev, advance: '' })); }}
              />
              <span><b>Warning:</b> Paid Now exceeds Total for <b>{summary.advanceRows.join(', ')}</b>. Tick to confirm this is an advance payment.</span>
            </label>
          )}
          {errors.advance && <div role="alert" className="slip-error">{errors.advance}</div>}
        </div>

        {/* Auto-Calculated Summary Box */}
        <div className="slip-summary-grid">
          <div className="slip-sum-box">
            <div className="slip-sum-label">Total Payable</div>
            <div className="slip-sum-val">₹{summary.totalPayable.toLocaleString('en-IN')}</div>
          </div>
          <div className="slip-sum-box is-paid">
            <div className="slip-sum-label">Paid Now</div>
            <div className="slip-sum-val">₹{summary.totalPaidNow.toLocaleString('en-IN')}</div>
          </div>
          <div className={`slip-sum-box ${summary.balanceRemaining > 0 ? 'is-due' : 'is-paid'}`}>
            <div className="slip-sum-label">Balance Remaining</div>
            <div className="slip-sum-val">₹{summary.balanceRemaining.toLocaleString('en-IN')}</div>
          </div>
        </div>

        {/* Balance Due Date (only when Balance Remaining > 0) */}
        {summary.balanceRemaining > 0 && (
          <div className="slip-due-box">
            <label htmlFor="slip-balance-due-date" className="slip-label slip-due-label">
              Balance Due Date <span className="slip-req">*</span> <small className="slip-hint">(promised date for ₹{summary.balanceRemaining.toLocaleString('en-IN')})</small>
            </label>
            <input
              id="slip-balance-due-date"
              type="date"
              min={paymentDate}
              className={`input slip-date-input${errors.balanceDueDate ? ' is-error' : ''}`}
              value={balanceDueDate}
              onChange={(e) => { setBalanceDueDate(e.target.value); setErrors(prev => ({ ...prev, balanceDueDate: '' })); }}
            />
            {errors.balanceDueDate && <div role="alert" className="slip-error">{errors.balanceDueDate}</div>}
          </div>
        )}

        {/* Payment Mode (Cash | UPI | Bank — NO Cheque anywhere) */}
        <div className="slip-mode-grid">
          <div>
            <div className="slip-label">
              Payment Mode <span className="slip-req">*</span>
            </div>
            <div className="slip-mode-btns">
              {['Cash', 'UPI', 'Bank'].map(m => (
                <button
                  key={m}
                  type="button"
                  className={`btn sm slip-mode-btn${paymentMode === m ? ' primary' : ''}`}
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
              <label htmlFor="slip-utr" className="slip-label">
                UTR / Reference Number <span className="slip-req">*</span>
              </label>
              <input
                id="slip-utr"
                type="text"
                className={`input slip-utr-input${errors.utrNumber ? ' is-error' : ''}`}
                placeholder={`Enter ${paymentMode} UTR / ref`}
                value={utrNumber}
                onChange={(e) => { setUtrNumber(e.target.value); setErrors(prev => ({ ...prev, utrNumber: '' })); }}
              />
              {errors.utrNumber && <div role="alert" className="slip-error">{errors.utrNumber}</div>}
            </div>
          )}
        </div>

        {/* Optional Note */}
        <div className="slip-block">
          <label htmlFor="slip-notes" className="slip-label">
            Note <small className="slip-hint">(optional)</small>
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

      {/* Footer Actions — clear bottom padding so never hidden behind mobile nav or taskbar */}
      <div className="form-footer manual-slip-footer">
        <button type="button" className="btn slip-reset-btn" onClick={resetForm} disabled={saving}>
          Reset
        </button>
        <button type="submit" className="btn primary slip-save-btn" disabled={saving}>
          <Icon name="check" size={16} />
          {saving ? 'Saving...' : 'Save Payment and Generate Receipt'}
        </button>
      </div>
    </form>
  );
}
