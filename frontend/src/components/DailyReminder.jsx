import React, { useState, useEffect } from 'react';
import Icon from './Icons';
import { sod, parseDate, dayDiff, isoDay, isPendingFU } from '../utils/helpers';

const NON_ACTIONABLE = new Set([
  'verification',
  'admission confirmed',
  'confirmed',
  'lost / closed',
  'dropped',
  'closed'
]);

export default function DailyReminder({ enquiries = [], loading = false }) {
  const [dismissed, setDismissed] = useState(false);
  const [clearedIds, setClearedIds] = useState([]);

  useEffect(() => {
    const key = 'lbstimn_daily_dismiss_' + isoDay(new Date());
    try {
      if (sessionStorage.getItem(key)) setDismissed(true);
      const saved = localStorage.getItem('lbsti_cleared_notif_ids');
      if (saved) setClearedIds(JSON.parse(saved));
    } catch {}
    const onSync = () => {
      try {
        const saved = localStorage.getItem('lbsti_cleared_notif_ids');
        setClearedIds(saved ? JSON.parse(saved) : []);
      } catch {}
    };
    window.addEventListener('lbsti-notif-updated', onSync);
    return () => window.removeEventListener('lbsti-notif-updated', onSync);
  }, []);

  if (loading || dismissed) return null;

  const today = sod(new Date());
  const dueItems = enquiries
    .filter(e =>
      isPendingFU(e) && !['verification', 'admission confirmed', 'confirmed', 'lost / closed', 'dropped', 'closed'].includes(String(e.status || '').trim().toLowerCase()) &&
      !NON_ACTIONABLE.has(String(e.status || '').trim().toLowerCase()) &&
      !clearedIds.includes(e.id)
    )
    .map(e => ({ e, d: parseDate(e.followUpDate) }))
    .filter(x => x.d && x.d.getFullYear() >= 2020)
    .map(x => ({ diff: dayDiff(today, x.d) }))
    .filter(x => x.diff <= 0);

  const dueToday = dueItems.filter(x => x.diff === 0).length;
  const overdue = dueItems.filter(x => x.diff < 0).length;

  if (!dueToday && !overdue) return null;

  const handleDismiss = () => {
    try {
      sessionStorage.setItem('lbstimn_daily_dismiss_' + isoDay(new Date()), '1');
    } catch {}
    setDismissed(true);
  };

  return (
    <div
      className="daily-reminder"
      role="status"
      style={{
        borderLeft: '4px solid #ef4444',
        background: '#fffbeb',
        boxShadow: '0 10px 28px rgba(15, 23, 42, 0.18)'
      }}
    >
      <button
        className="icon-btn dr-close"
        type="button"
        aria-label="Dismiss"
        onClick={handleDismiss}
      >
        <span className="ic"><Icon name="x" size={15} /></span>
      </button>
      <b style={{ color: '#991b1b' }}>Priority Lead Follow-ups</b>
      <p style={{ margin: '4px 0 0', color: '#1e293b' }}>
        <b>{dueToday}</b> due today &bull; <b style={{ color: '#dc2626' }}>{overdue}</b> overdue follow-up{overdue === 1 ? '' : 's'}.
      </p>
    </div>
  );
}
