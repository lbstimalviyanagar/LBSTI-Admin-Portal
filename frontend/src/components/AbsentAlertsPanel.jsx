import React, { useState, useEffect } from 'react';
import api from '../services/api';
import { getWhatsAppUrl, getTelUrl } from '../utils/helpers';

export default function AbsentAlertsPanel({ onToast, minDays = 5 }) {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sendingId, setSendingId] = useState(null);

  const loadAlerts = async () => {
    setLoading(true);
    try {
      const res = await api.getStudentAbsentAlerts(minDays);
      setAlerts(Array.isArray(res?.alerts) ? res.alerts : []);
    } catch {
      setAlerts([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAlerts();
  }, [minDays]);

  const handleSendAlert = async (item) => {
    setSendingId(item.studentId);
    try {
      const res = await api.sendStudentAbsentAlert({
        studentName: item.studentName,
        email: item.email,
        phone: item.phone,
        course: item.course,
        consecutiveAbsentDays: item.consecutiveAbsentDays,
        message: item.whatsappMessage
      });
      if (onToast) {
        onToast(`5-Day Absence alert sent for ${item.studentName} (Email: ${res?.channels?.email || 'skipped'}).`);
      }
    } catch (err) {
      if (onToast) onToast(err.message || 'Unable to send absence alert.', true);
    } finally {
      setSendingId(null);
    }
  };

  if (loading || alerts.length === 0) return null;

  return (
    <div className="card" style={{ padding: '14px 18px', borderLeft: '4px solid #dc2626', background: '#fef2f2', marginBottom: '1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ background: '#dc2626', color: '#fff', fontWeight: 700, fontSize: '0.75rem', padding: '2px 8px', borderRadius: '999px' }}>
            ALERT
          </span>
          <b style={{ color: '#991b1b', fontSize: '0.96rem' }}>
            {alerts.length} Active Student{alerts.length === 1 ? '' : 's'} Absent for {minDays}+ Consecutive Days
          </b>
        </div>
        <button type="button" className="btn sm" onClick={loadAlerts}>Refresh</button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '220px', overflowY: 'auto' }}>
        {alerts.map(item => {
          const waUrl = getWhatsAppUrl(item.phone, item.whatsappMessage);
          const telUrl = getTelUrl(item.phone);
          return (
            <div key={item.studentId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', background: '#fff', padding: '8px 12px', borderRadius: '8px', border: '1px solid #fecaca' }}>
              <div>
                <b style={{ color: '#0f172a', fontSize: '0.88rem' }}>{item.studentName}</b>{' '}
                <span style={{ background: '#fee2e2', color: '#b91c1c', fontWeight: 700, fontSize: '0.74rem', padding: '1px 6px', borderRadius: '4px' }}>
                  {item.consecutiveAbsentDays} Days Absent
                </span>
                <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px' }}>
                  {item.studentId} &bull; {item.course} {item.facultyName ? `· ${item.facultyName}` : ''} {item.batchTime ? `(${item.batchTime})` : ''} &bull; Last Absent: {item.lastAbsentDate}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                {waUrl && (
                  <a href={waUrl} target="_blank" rel="noopener noreferrer" className="btn sm" style={{ background: '#dcfce7', color: '#15803d', borderColor: '#86efac', textDecoration: 'none' }}>
                    WhatsApp
                  </a>
                )}
                {telUrl && (
                  <a href={telUrl} className="btn sm" style={{ textDecoration: 'none' }}>Call</a>
                )}
                <button
                  type="button"
                  className="btn sm danger"
                  disabled={sendingId === item.studentId}
                  onClick={() => handleSendAlert(item)}
                >
                  {sendingId === item.studentId ? 'Sending...' : 'Send Alert'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
