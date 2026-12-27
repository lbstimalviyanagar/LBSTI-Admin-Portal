import React, { useState, useEffect, useMemo } from 'react';
import api from '../services/api';
import Icon from './Icons';
import StudentFeeLedgerModal from './StudentFeeLedgerModal';
import { getWhatsAppUrl, getTelUrl } from '../utils/helpers';
import { computeActiveStudentDuesBuckets } from '../utils/kpis';

export default function DailyFeeDuePanel({ onToast, compact = false, onRecordPayment, onRefresh, onDataLoaded = null, students = null, enrollments = null }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('dueToday'); // 'dueToday' | 'overdue' | 'dueSoon' | 'upcoming' | 'feeCompleted'
  const [search, setSearch] = useState('');
  const [sendingId, setSendingId] = useState(null);
  const [expanded, setExpanded] = useState(!compact);
  const [ledgerTarget, setLedgerTarget] = useState(null);

  const loadReminders = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getDailyDueFeeReminders();
      setData(res);
      if (typeof onDataLoaded === 'function') onDataLoaded(res);
      if ((res?.summary?.dueTodayCount || 0) > 0) {
        setTab('dueToday');
      } else if ((res?.summary?.overdueCount || 0) > 0) {
        setTab('overdue');
      } else if ((res?.summary?.dueSoonCount || 0) > 0) {
        setTab('dueSoon');
      } else if ((res?.summary?.upcomingCount || 0) > 0) {
        setTab('upcoming');
      }
    } catch (err) {
      setError(err.message || 'Unable to load daily fee reminders.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReminders();
  }, []);

  const list = useMemo(() => {
    if (!data) return [];
    const base =
      tab === 'dueToday' ? (data.dueToday || []) :
      tab === 'overdue' ? (data.overdue || []) :
      tab === 'dueSoon' ? (data.dueSoon || []) :
      tab === 'scheduleNotSet' ? (data.scheduleNotSet || []) :
      tab === 'feeCompleted' ? (data.feeCompleted || []) :
      (data.upcoming || []);
    if (!search.trim()) return base;
    const q = search.toLowerCase();
    return base.filter(item =>
      String(item.studentName || '').toLowerCase().includes(q) ||
      String(item.studentId || '').toLowerCase().includes(q) ||
      String(item.course || '').toLowerCase().includes(q) ||
      String(item.phone || '').includes(q) ||
      String(item.facultyName || '').toLowerCase().includes(q)
    );
  }, [data, tab, search]);

  const handleSendEmailOrApi = async (item) => {
    const key = `${item.studentId}-${item.enrollmentId}`;
    setSendingId(key);
    try {
      const res = await api.sendFeeReminder({
        studentName: item.studentName,
        email: item.email,
        phone: item.phone,
        course: item.course,
        dueDate: item.dueDate,
        message: item.whatsappMessage
      });
      const emailStatus = res?.channels?.email || 'skipped';
      const waStatus = res?.channels?.whatsapp_api || 'skipped';
      if (onToast) {
        onToast(`Reminder processed for ${item.studentName} (Email: ${emailStatus}, WA API: ${waStatus}).`);
      }
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to send reminder.', true);
    } finally {
      setSendingId(null);
    }
  };

  const reconciledBuckets = useMemo(() => {
    if (!data || !Array.isArray(students) || students.length === 0) return null;
    return computeActiveStudentDuesBuckets(students, enrollments || [], data);
  }, [students, enrollments, data]);

  if (loading) {
    return (
      <div className="card" style={{ padding: '14px 18px', borderLeft: '4px solid #2563eb' }}>
        <span style={{ color: '#64748b', fontSize: '0.9rem' }}>Loading daily fee due reminders...</span>
      </div>
    );
  }
  if (error) {
    return (
      <div className="card" style={{ padding: '14px 18px', borderLeft: '4px solid #ef4444' }}>
        <span style={{ color: '#b91c1c', fontSize: '0.9rem' }}>{error}</span>
      </div>
    );
  }

  const summary = data?.summary || { dueTodayCount: 0, overdueCount: 0, dueSoonCount: 0, upcomingCount: 0, feeCompletedCount: 0, totalActionable: 0 };

  return (
    <div className="card" style={{ padding: '16px 20px', borderLeft: '4px solid #d97706', background: '#fffdf7' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <b style={{ fontSize: '1rem', color: '#0f172a' }}>Daily Fee Due &amp; Reminders ({data?.month})</b>
            <span style={{ background: '#dcfce7', color: '#15803d', fontSize: '0.75rem', fontWeight: 700, padding: '2px 8px', borderRadius: '999px' }}>
              Due Today: {summary.dueTodayCount || 0}
            </span>
            <span style={{ background: '#fee2e2', color: '#b91c1c', fontSize: '0.75rem', fontWeight: 700, padding: '2px 8px', borderRadius: '999px' }}>
              Overdue: {summary.overdueCount}
            </span>
            <span style={{ background: '#fef3c7', color: '#b45309', fontSize: '0.75rem', fontWeight: 700, padding: '2px 8px', borderRadius: '999px' }}>
              Due Soon: {summary.dueSoonCount}
            </span>
            <span style={{ background: '#e0f2fe', color: '#0369a1', fontSize: '0.75rem', fontWeight: 600, padding: '2px 8px', borderRadius: '999px' }}>
              Upcoming: {summary.upcomingCount}
            </span>
            <span style={{ background: '#f1f5f9', color: '#475569', fontSize: '0.75rem', fontWeight: 700, padding: '2px 8px', borderRadius: '999px' }}>
              Schedule not set: {summary.scheduleNotSetCount || 0}
            </span>
            <span style={{ background: '#dcfce7', color: '#166534', border: '1px solid #86efac', fontSize: '0.75rem', fontWeight: 700, padding: '2px 8px', borderRadius: '999px' }}>
              ✓ Fee Completed: {summary.feeCompletedCount || 0}
            </span>
          </div>
          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px' }}>
            Installments due today or earlier only (Active students) &bull; Currently Due: <b>₹{Math.round(Number(summary.totalDueAmount || 0)).toLocaleString('en-IN')}</b> ({summary.dueStudentCount || 0} student(s))
            {Number(summary.nonActiveCount || 0) > 0 ? ` · Excluded Non-Active: ${summary.nonActiveCount} (₹${Math.round(Number(summary.nonActiveTotal || 0)).toLocaleString('en-IN')})` : ''}
          </div>
          {reconciledBuckets && (
            <div style={{ fontSize: '0.75rem', color: '#334155', marginTop: '4px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <b>Active Student Buckets ({reconciledBuckets.bucketSum}/{reconciledBuckets.totalActiveStudents}):</b>
              <span>Overdue {reconciledBuckets.overdue}</span>
              <span>· Due Today {reconciledBuckets.dueToday}</span>
              <span>· Next 7d {reconciledBuckets.dueIn7Days}</span>
              <span>· Upcoming {reconciledBuckets.upcoming}</span>
              <span>· No Due Date {reconciledBuckets.noDueDateSet}</span>
              <span>· Settled ₹0 {reconciledBuckets.settled}</span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn sm" onClick={loadReminders}>Refresh</button>
          {compact && (
            <button type="button" className="btn sm primary" onClick={() => setExpanded(v => !v)}>
              {expanded ? 'Hide List' : `View Details (${summary.totalActionable})`}
            </button>
          )}
        </div>
      </div>

      {(data?.dueToday?.length > 0) && (
        <div style={{ marginTop: '12px', padding: '10px 14px', borderRadius: '8px', background: '#f0fdf4', border: '1px solid #86efac', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '0.84rem', color: '#166534' }}>
            <b>Due Today ({data.dueToday.length}):</b> Immediate on-date reminders pending for {data.date}.
          </div>
          {(!expanded || tab !== 'dueToday') && (
            <button type="button" className="btn sm primary" onClick={() => { setExpanded(true); setTab('dueToday'); }}>
              Review Due Today
            </button>
          )}
        </div>
      )}

      {expanded && (
        <div style={{ marginTop: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button type="button" className={`btn sm ${tab === 'dueToday' ? 'primary' : ''}`} onClick={() => setTab('dueToday')}>
                Due Today ({summary.dueTodayCount || 0})
              </button>
              <button type="button" className={`btn sm ${tab === 'overdue' ? 'danger' : ''}`} onClick={() => setTab('overdue')}>
                Overdue ({summary.overdueCount})
              </button>
              <button type="button" className={`btn sm ${tab === 'dueSoon' ? 'primary' : ''}`} onClick={() => setTab('dueSoon')}>
                Due Soon ({summary.dueSoonCount})
              </button>
              <button type="button" className={`btn sm ${tab === 'upcoming' ? 'primary' : ''}`} onClick={() => setTab('upcoming')}>
                Upcoming ({summary.upcomingCount})
              </button>
              <button type="button" className={`btn sm ${tab === 'scheduleNotSet' ? 'primary' : ''}`} onClick={() => setTab('scheduleNotSet')}>
                Schedule not set ({summary.scheduleNotSetCount || 0})
              </button>
              <button
                type="button"
                className={`btn sm ${tab === 'feeCompleted' ? 'primary' : ''}`}
                style={tab === 'feeCompleted' ? { background: '#15803d', borderColor: '#15803d' } : { color: '#15803d', borderColor: '#86efac', background: '#f0fdf4' }}
                onClick={() => setTab('feeCompleted')}
              >
                ✓ Fee Completed ({summary.feeCompletedCount || 0})
              </button>
            </div>
            <input
              type="text"
              className="input"
              placeholder="Search student, course, phone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ maxWidth: '240px', height: '32px', fontSize: '0.84rem' }}
            />
          </div>

          <div className="table-responsive" style={{ overflowX: 'auto', maxHeight: '340px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px', background: '#fff' }}>
            <table className="table" style={{ width: '100%', fontSize: '0.84rem', margin: 0 }}>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Course & Slot</th>
                  <th>Due Date</th>
                  <th>Last Paid / Balance</th>
                  <th style={{ textAlign: 'right' }}>Send Reminder</th>
                </tr>
              </thead>
              <tbody>
                {list.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '18px', color: '#64748b' }}>
                      No students in this category.
                    </td>
                  </tr>
                ) : list.slice(0, 80).map((item, idx) => {
                  const key = `${item.sourceType || 'enr'}-${item.installmentId || item.enrollmentId || item.studentId}-${idx}`;
                  const waUrl = getWhatsAppUrl(item.phone, item.whatsappMessage);
                  const telUrl = getTelUrl(item.phone);
                  return (
                    <tr key={key}>
                      <td>
                        <button
                          type="button"
                          className="student-ledger-link"
                          onClick={() => setLedgerTarget({ studentId: item.studentId || item.studentRecordId, initialStudent: item })}
                          style={{
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            textAlign: 'left',
                            cursor: 'pointer',
                            fontWeight: 700,
                            color: '#1d4ed8',
                            fontSize: 'inherit',
                            fontFamily: 'inherit'
                          }}
                          title="Open Student Fee Ledger & Profile"
                        >
                          {item.studentName}
                        </button>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{item.studentId} &bull; {item.phone || 'No phone'}</div>
                      </td>
                      <td>
                        <div>{item.course}</div>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                          {item.slotLabel}{item.facultyName ? ` · ${item.facultyName}` : ''}{item.batchTime ? ` (${item.batchTime})` : ''}
                        </div>
                      </td>
                      <td>
                        {item.feeCompleted ? (
                          <>
                            <span style={{ fontWeight: 700, color: '#15803d' }}>✓ Fee Completed</span>
                            <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                              {item.feeCompletedBy ? `By ${item.feeCompletedBy}` : item.dueDate}
                            </div>
                          </>
                        ) : (
                          <>
                            <span style={{
                              fontWeight: 700,
                              color: item.urgency === 'due_today' ? '#15803d' : item.urgency === 'overdue' ? '#b91c1c' : item.urgency === 'due_soon' ? '#b45309' : '#0369a1'
                            }}>
                              {item.dueDate}
                            </span>
                            <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                              {item.daysLeft < 0 ? `${Math.abs(item.daysLeft)}d overdue` : item.daysLeft === 0 ? 'Due Today' : `In ${item.daysLeft}d`}
                            </div>
                          </>
                        )}
                      </td>
                      <td>
                        <div>{item.lastPaymentDate ? `Last: ${item.lastPaymentDate}` : (item.feeCompleted ? 'Settled' : 'Not paid this month')}</div>
                        {item.balance > 0 && !item.feeCompleted && (
                          <div style={{ fontSize: '0.75rem', color: '#b91c1c', fontWeight: 600 }}>
                            Balance: ₹{Number(item.balance).toLocaleString('en-IN')}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '6px' }}>
                          {item.feeCompleted ? (
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => setLedgerTarget({ studentId: item.studentId || item.studentRecordId, initialStudent: item })}
                            >
                              View Ledger
                            </button>
                          ) : (
                            <>
                              {waUrl ? (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn sm"
                                  style={{ background: '#dcfce7', color: '#15803d', borderColor: '#86efac', textDecoration: 'none' }}
                                  title="Send WhatsApp Fee Reminder"
                                >
                                  WhatsApp
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  className="btn sm"
                                  disabled
                                  title="No valid student phone registered"
                                  style={{ opacity: 0.55, cursor: 'not-allowed' }}
                                >
                                  WhatsApp
                                </button>
                              )}
                              {telUrl && (
                                <a href={telUrl} className="btn sm" style={{ textDecoration: 'none' }} title="Call Student">
                                  Call
                                </a>
                              )}
                              <button
                                type="button"
                                className="btn sm primary"
                                disabled={sendingId === key}
                                onClick={() => handleSendEmailOrApi(item)}
                                title={item.email ? `Email to ${item.email}` : 'Trigger Email / WhatsApp API'}
                              >
                                {sendingId === key ? 'Sending...' : 'Email / API'}
                              </button>
                            </>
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
      )}

      <StudentFeeLedgerModal
        studentId={ledgerTarget?.studentId}
        initialStudent={ledgerTarget?.initialStudent}
        onClose={() => setLedgerTarget(null)}
        onRecordPayment={onRecordPayment ? (payload) => {
          setLedgerTarget(null);
          onRecordPayment(payload);
        } : undefined}
        onFeeStatusChanged={async () => {
          await loadReminders();
          if (onRefresh) await onRefresh();
        }}
        onToast={onToast}
      />
    </div>
  );
}
