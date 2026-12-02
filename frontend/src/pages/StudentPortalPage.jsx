import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from '../components/Icons';
import api from '../services/api';

const formatDate = (value) => {
  if (!value) return '—';
  const parsed = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleDateString();
};

const formatMoney = (value) => new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2
}).format(Number(value) || 0);

export default function StudentPortalPage() {
  const [portal, setPortal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  const loadPortal = useCallback(async () => {
    try {
      const data = await api.getStudentPortalData();
      setPortal(data);
      setError('');
      setLastUpdated(new Date());
    } catch (requestError) {
      setError(requestError.message || 'Unable to load your student records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPortal();
    const refresh = () => {
      if (document.visibilityState === 'visible') loadPortal();
    };
    const intervalId = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadPortal]);

  const counts = useMemo(() => ({
    enrollments: portal?.enrollments?.length || 0,
    attendance: portal?.attendance?.length || 0,
    payments: portal?.payments?.length || 0
  }), [portal]);

  return (
    <section className="student-portal-page">
      <div className="page-head student-portal-head">
        <div>
          <h2>My Student Portal</h2>
          <p>View your profile, course enrollments, attendance, and recorded payments.</p>
        </div>
        <div className="student-portal-refresh">
          {lastUpdated && <small>Updated {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small>}
          <button type="button" className="btn" onClick={loadPortal} disabled={loading}>
            <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={16} /></span>
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="banner student-portal-error" role="alert">{error}</div>}

      {portal?.student && (
        <>
          <section className="card section student-portal-profile">
            <div>
              <span className="student-portal-eyebrow">Student ID</span>
              <h3>{portal.student.studentId}</h3>
            </div>
            <div>
              <span className="student-portal-eyebrow">Name</span>
              <b>{portal.student.name}</b>
            </div>
            <div>
              <span className="student-portal-eyebrow">Status</span>
              <span className="pill s-active">{portal.student.status || 'Active'}</span>
            </div>
            {portal.student.email && <div><span className="student-portal-eyebrow">Email</span><span>{portal.student.email}</span></div>}
            {portal.student.phone && <div><span className="student-portal-eyebrow">Phone</span><span>{portal.student.phone}</span></div>}
          </section>

          <div className="student-portal-stats">
            <article className="card student-portal-stat">
              <span><Icon name="book" size={18} /> Enrollments</span>
              <b>{counts.enrollments}</b>
            </article>
            <article className="card student-portal-stat">
              <span><Icon name="clipboard" size={18} /> Attendance records</span>
              <b>{counts.attendance}</b>
            </article>
            <article className="card student-portal-stat">
              <span><Icon name="fee" size={18} /> Payments</span>
              <b>{counts.payments}</b>
            </article>
          </div>

          <section className="card section">
            <div className="student-portal-section-heading"><h3>My Enrollments</h3></div>
            {portal.enrollments?.length ? (
              <div className="tbl-scroll">
                <table className="mobile-card-stack">
                  <thead><tr><th>Enrollment ID</th><th>Course</th><th>Date of admission</th><th>Status</th></tr></thead>
                  <tbody>
                    {portal.enrollments.map(item => (
                      <tr key={item.enrollment_id}>
                        <td data-label="Enrollment ID">{item.enrollment_id}</td>
                        <td data-label="Course">{item.course || '—'}</td>
                        <td data-label="Date of admission">{formatDate(item.doa)}</td>
                        <td data-label="Status">{item.status || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="student-portal-empty">{loading ? 'Loading records…' : 'No enrollments are linked to your account yet.'}</p>}
          </section>

          <section className="card section">
            <div className="student-portal-section-heading"><h3>My Attendance</h3><span>Most recent 100 records</span></div>
            {portal.attendance?.length ? (
              <div className="tbl-scroll">
                <table className="mobile-card-stack">
                  <thead><tr><th>Date</th><th>Course</th><th>Batch</th><th>Time</th><th>Status</th></tr></thead>
                  <tbody>
                    {portal.attendance.map((item, index) => (
                      <tr key={`${item.date}-${index}`}>
                        <td data-label="Date">{formatDate(item.date)}</td>
                        <td data-label="Course">{item.course || '—'}</td>
                        <td data-label="Batch">{item.batch_name || '—'}</td>
                        <td data-label="Time">{item.batch_time || '—'}</td>
                        <td data-label="Status">{item.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="student-portal-empty">{loading ? 'Loading records…' : 'No attendance records are linked to your account yet.'}</p>}
          </section>

          <section className="card section">
            <div className="student-portal-section-heading"><h3>My Payments</h3><span>Only payments linked to your student or enrollment ID</span></div>
            {portal.payments?.length ? (
              <div className="tbl-scroll">
                <table className="mobile-card-stack">
                  <thead><tr><th>Date</th><th>Course</th><th>Amount</th><th>Mode</th><th>Receipt</th></tr></thead>
                  <tbody>
                    {portal.payments.map(item => (
                      <tr key={item.id}>
                        <td data-label="Date">{formatDate(item.payment_date)}</td>
                        <td data-label="Course">{item.course || '—'}</td>
                        <td data-label="Amount">{formatMoney(item.amount)}</td>
                        <td data-label="Mode">{item.mode || '—'}</td>
                        <td data-label="Receipt">{item.receipt_number || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="student-portal-empty">{loading ? 'Loading records…' : 'No payments are linked to your account yet.'}</p>}
          </section>
        </>
      )}

      {!portal && !error && !loading && (
        <div className="card section student-portal-empty">No student record is linked to this account.</div>
      )}
      {!portal && loading && <div className="card section student-portal-empty">Loading your records…</div>}
    </section>
  );
}
