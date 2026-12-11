import React, { useState, useEffect } from 'react';
import api from '../services/api';

const getMonthIST = () => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit'
    }).format(new Date());
  } catch (e) {
    return new Date().toISOString().slice(0, 7);
  }
};

const escapeHtml = (val) => String(val ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export default function StaffMonthlyReportPanel({ onToast }) {
  const [month, setMonth] = useState(getMonthIST);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  const loadReport = async (m = month) => {
    setLoading(true);
    try {
      const res = await api.getStaffMonthlyAttendanceReport(m);
      setReport(res);
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to load staff monthly report.', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) loadReport(month);
  }, [open, month]);

  const handleExportCSV = () => {
    const rows = report?.staff || [];
    if (!rows.length) return;
    const headers = ['Staff Code', 'Staff Name', 'Role', 'Present Days', 'Half Days', 'Leave Days', 'Absent Days', 'Total Marked', 'Total Hours', 'Avg Hours/Day', 'Attendance %'];
    const csvLines = [
      headers.join(','),
      ...rows.map(r => [
        r.staffCode,
        `"${String(r.staffName || '').replace(/"/g, '""')}"`,
        r.role,
        r.presentDays,
        r.halfDays,
        r.leaveDays,
        r.absentDays,
        r.totalDaysMarked,
        r.totalHours,
        r.avgHours,
        `${r.attendanceRate}%`
      ].join(','))
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LBSTI_Staff_Attendance_Report_${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    const rows = report?.staff || [];
    const win = window.open('', '_blank', 'width=960,height=700');
    if (!win) return;
    const trs = rows.map(r => `
      <tr>
        <td>${escapeHtml(r.staffCode)}</td>
        <td><b>${escapeHtml(r.staffName)}</b></td>
        <td>${escapeHtml(r.role)}</td>
        <td>${escapeHtml(r.presentDays)}</td>
        <td>${escapeHtml(r.halfDays)}</td>
        <td>${escapeHtml(r.leaveDays)}</td>
        <td>${escapeHtml(r.absentDays)}</td>
        <td>${escapeHtml(r.totalHours)}h</td>
        <td><b>${escapeHtml(r.attendanceRate)}%</b></td>
      </tr>
    `).join('');
    win.document.write(`
      <html><head><title>Staff Monthly Attendance Report - ${escapeHtml(month)}</title>
      <style>
        body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
        h2 { margin: 0 0 4px; }
        p { color: #64748b; margin: 0 0 16px; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; font-size: 13px; }
        th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
        th { background: #f1f5f9; }
      </style></head>
      <body>
        <h2>LBSTI Malviya Nagar — Staff Monthly Attendance Report</h2>
        <p>Month: ${escapeHtml(month)} | Generated: ${escapeHtml(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))}</p>
        <table>
          <thead><tr><th>Code</th><th>Name</th><th>Role</th><th>Present</th><th>Half Day</th><th>Leave</th><th>Absent</th><th>Total Hours</th><th>Rate</th></tr></thead>
          <tbody>${trs}</tbody>
        </table>
      </body></html>
    `);
    win.document.close();
    win.print();
  };

  return (
    <div className="card section" style={{ marginBottom: '1.25rem', padding: '1rem 1.25rem', borderLeft: '4px solid #2563eb' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <b style={{ fontSize: '0.98rem', color: '#0f172a' }}>Monthly Staff Attendance Report</b>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
            Generate month-wise staff summary (Present, Half-Day, Leave, Hours &amp; %) with CSV / Print export
          </div>
        </div>
        <button type="button" className="btn sm primary" onClick={() => setOpen(v => !v)}>
          {open ? 'Hide Monthly Report' : 'Open Monthly Report'}
        </button>
      </div>

      {open && (
        <div style={{ marginTop: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <label style={{ fontSize: '0.85rem', fontWeight: 600 }}>Month:</label>
              <input
                type="month"
                className="input"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                style={{ width: '165px', height: '34px' }}
              />
              <button type="button" className="btn sm" onClick={() => loadReport(month)}>Refresh</button>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" className="btn sm" onClick={handleExportCSV} disabled={!report?.staff?.length}>
                Export CSV
              </button>
              <button type="button" className="btn sm primary" onClick={handlePrint} disabled={!report?.staff?.length}>
                Print / PDF
              </button>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: '16px', color: '#64748b' }}>Calculating monthly staff report...</div>
          ) : (
            <div className="table-responsive" style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', fontSize: '0.85rem' }}>
                <thead>
                  <tr>
                    <th>Staff</th>
                    <th>Role</th>
                    <th>Present</th>
                    <th>Half Day</th>
                    <th>Leave</th>
                    <th>Absent</th>
                    <th>Total Hours</th>
                    <th>Avg Hrs/Day</th>
                    <th>Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {(report?.staff || []).map(s => (
                    <tr key={s.staffId}>
                      <td><b>{s.staffName}</b> <span style={{ color: '#64748b', fontSize: '0.75rem' }}>({s.staffCode})</span></td>
                      <td style={{ textTransform: 'capitalize' }}>{s.role}</td>
                      <td style={{ color: '#047857', fontWeight: 600 }}>{s.presentDays}</td>
                      <td style={{ color: '#d97706', fontWeight: 600 }}>{s.halfDays}</td>
                      <td style={{ color: '#6d28d9', fontWeight: 600 }}>{s.leaveDays}</td>
                      <td style={{ color: '#b91c1c', fontWeight: 600 }}>{s.absentDays}</td>
                      <td>{s.totalHours}h</td>
                      <td>{s.avgHours}h</td>
                      <td><b>{s.attendanceRate}%</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
