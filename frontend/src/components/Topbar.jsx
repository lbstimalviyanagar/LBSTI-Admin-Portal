import React, { useState, useEffect, useRef } from 'react';
import Icon from './Icons';
import { ORG, parseDate, dayDiff, sod, isPendingFU, getTelUrl, getWhatsAppUrl } from '../utils/helpers';

export default function Topbar({
  user,
  enquiries = [],
  onOpenEdit,
  onNavigateHome,
  onToggleSidebar,
  collapsed
}) {
  const [bellOpen, setBellOpen] = useState(false);
  const [canNotify, setCanNotify] = useState(false);
  const [filterTab, setFilterTab] = useState('all'); // 'all' | 'overdue' | 'today' | 'upcoming'
  const [dismissedIds, setDismissedIds] = useState(() => {
    try {
      const saved = localStorage.getItem('lbsti_cleared_notif_ids');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  const clearNonUrgentNotifications = () => {
    const idsToClear = allFollowUps.filter(x => x.cat === 'upcoming').map(x => x.e.id);
    const merged = Array.from(new Set([...dismissedIds, ...idsToClear]));
    setDismissedIds(merged);
    try { localStorage.setItem('lbsti_cleared_notif_ids', JSON.stringify(merged)); window.dispatchEvent(new Event('lbsti-notif-updated')); } catch {}
  };
  const clearAllNotifications = () => {
    const merged = Array.from(new Set([...dismissedIds, ...allFollowUps.map(x => x.e.id)]));
    setDismissedIds(merged);
    try { localStorage.setItem('lbsti_cleared_notif_ids', JSON.stringify(merged)); window.dispatchEvent(new Event('lbsti-notif-updated')); } catch {}
  };
  const resetDismissed = () => {
    setDismissedIds([]);
    try { localStorage.removeItem('lbsti_cleared_notif_ids'); window.dispatchEvent(new Event('lbsti-notif-updated')); } catch {}
  };
  const bellRef = useRef(null);

  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
  const uName = String(user?.name || user?.fullName || user?.username || '').toLowerCase();
  const enquiryRecords = Array.isArray(enquiries)
    ? enquiries.filter(enquiry => enquiry && typeof enquiry === 'object')
    : [];

  // Respect user permissions: counselors see only their assigned leads unless admin
  const relevantEnquiries = isAdmin
    ? enquiryRecords
    : enquiryRecords.filter(e => {
        const a = String(e.assignedTo || '').toLowerCase();
        if (!a) return true; // allow unassigned leads for awareness
        return a === uName || a.includes(uName);
      });

  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      setCanNotify(true);
    }
  }, []);

  // Close bell dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(ev) {
      if (bellRef.current && !bellRef.current.contains(ev.target)) {
        setBellOpen(false);
      }
    }
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  // Calculate categorized follow-ups
  const today = sod(new Date());
  const NON_ACTIONABLE_STATUSES = new Set(['verification', 'admission confirmed', 'confirmed', 'lost / closed', 'dropped', 'closed']);
  const allFollowUps = relevantEnquiries
    .filter(e => isPendingFU(e) && !NON_ACTIONABLE_STATUSES.has(String(e.status || '').trim().toLowerCase()) && !dismissedIds.includes(e.id))
    .map(e => {
      const d = parseDate(e.followUpDate);
      if (!d || d.getFullYear() < 2020) return null;
      const diff = dayDiff(today, d);
      let cat = 'upcoming';
      if (diff < 0) cat = 'overdue';
      else if (diff === 0) cat = 'today';
      return { e, d, diff, cat };
    })
    .filter(Boolean)
    .sort((a, b) => a.diff - b.diff);

  const overdueList = allFollowUps.filter(x => x.cat === 'overdue');
  const todayList = allFollowUps.filter(x => x.cat === 'today');
  const upcomingList = allFollowUps.filter(x => x.cat === 'upcoming');

  const dueCount = overdueList.length + todayList.length;

  const displayList = filterTab === 'overdue'
    ? overdueList
    : filterTab === 'today'
      ? todayList
      : filterTab === 'upcoming'
        ? upcomingList
        : allFollowUps;

  // Prevent repeated notifications
  const requestNotificationPermission = async () => {
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        setCanNotify(false);
        const lastNotif = sessionStorage.getItem('lbstimn_last_notif_date');
        const todayStr = new Date().toISOString().slice(0, 10);
        if (dueCount > 0 && lastNotif !== todayStr) {
          sessionStorage.setItem('lbstimn_last_notif_date', todayStr);
          new Notification('Follow-up Reminders', {
            body: `${dueCount} follow-up(s) require attention today or are overdue.`
          });
        }
      }
    } catch (e) {
      console.error(e);
    }
  };

  const userName = String(user?.name || user?.fullName || 'User');

  return (
    <header className="topbar">
      <div className="l">
        <button
          className="icon-btn menu-btn"
          type="button"
          aria-label={collapsed ? "Open sidebar" : "Close sidebar"}
          data-tooltip-bottom={collapsed ? "Open sidebar" : "Close sidebar"}
          onClick={onToggleSidebar}
        >
          <span className="ic"><Icon name="sidebar" size={20} /></span>
        </button>
        <button
          className="logo-mark sm"
          type="button"
          aria-label="Go to Admin Dashboard"
          title="Go to Admin Dashboard"
          onClick={onNavigateHome}
          style={{ border: 0, padding: 0, cursor: 'pointer', userSelect: 'none' }}
        >
          {ORG.logoUrl ? <img src={ORG.logoUrl} alt="" /> : <span>{ORG.initials}</span>}
        </button>
        <h1>Admin Portal</h1>
      </div>

      <div className="r">
        <span className="domain">{ORG.domain}</span>
        <span className="sep" />

        <div className="bell-wrap" ref={bellRef}>
          <button
            className="icon-btn bell"
            type="button"
            aria-label="Follow-up reminders"
            aria-expanded={bellOpen}
            onClick={(ev) => {
              ev.stopPropagation();
              setBellOpen(!bellOpen);
            }}
          >
            <span className="ic"><Icon name="bell" size={19} /></span>
            {dueCount > 0 && (
              <span className="bell-count" style={{ background: '#ef4444', boxShadow: '0 0 0 3px rgba(239,68,68,0.35)', fontWeight: 800 }}>
                {dueCount > 99 ? '99+' : dueCount}
              </span>
            )}
          </button>

          {bellOpen && (
            <div className="rem-panel" style={{ width: 'min(420px, calc(100vw - 24px))', maxHeight: '520px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }} onClick={(e) => e.stopPropagation()}>
              <div className="rp-head" style={{ padding: '12px 14px', borderBottom: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <b style={{ color: '#0f172a', fontSize: '0.94rem', whiteSpace: 'nowrap' }}>Priority Lead Follow-ups</b>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {allFollowUps.length > 0 && (
                      <button type="button" className="btn link sm" onClick={clearAllNotifications} style={{ fontSize: '0.75rem', color: '#64748b', padding: '2px 6px' }}>
                        Clear all
                      </button>
                    )}
                    {dismissedIds.length > 0 && (
                      <button type="button" className="btn link sm" onClick={resetDismissed} style={{ fontSize: '0.75rem', color: '#2563eb', padding: '2px 6px' }}>
                        Restore ({dismissedIds.length})
                      </button>
                    )}
                    {canNotify && (
                      <button
                        className="btn link sm"
                        type="button"
                        onClick={requestNotificationPermission}
                        style={{ fontSize: '0.75rem', padding: '2px 6px' }}
                      >
                        Enable alerts
                      </button>
                    )}
                  </div>
                </div>

                {/* Filter Tabs for Categorized View (Phase 2.7) */}
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn sm ${filterTab === 'all' ? 'primary' : ''}`}
                    style={{ padding: '4px 9px', fontSize: '0.75rem', minHeight: '28px', whiteSpace: 'nowrap' }}
                    onClick={() => setFilterTab('all')}
                  >
                    All ({allFollowUps.length})
                  </button>
                  <button
                    type="button"
                    className={`btn sm ${filterTab === 'overdue' ? 'danger-solid' : ''}`}
                    style={{
                      padding: '4px 9px',
                      fontSize: '0.75rem',
                      minHeight: '28px',
                      whiteSpace: 'nowrap',
                      color: filterTab === 'overdue' ? '#ffffff' : '#b91c1c',
                      borderColor: filterTab === 'overdue' ? '#dc2626' : '#fecaca',
                      background: filterTab === 'overdue' ? '#dc2626' : '#fef2f2'
                    }}
                    onClick={() => setFilterTab('overdue')}
                  >
                    Overdue ({overdueList.length})
                  </button>
                  <button
                    type="button"
                    className={`btn sm ${filterTab === 'today' ? 'primary' : ''}`}
                    style={{
                      padding: '4px 9px',
                      fontSize: '0.75rem',
                      minHeight: '28px',
                      whiteSpace: 'nowrap',
                      color: filterTab === 'today' ? '#ffffff' : '#b45309',
                      borderColor: filterTab === 'today' ? '#d97706' : '#fde68a',
                      background: filterTab === 'today' ? '#d97706' : '#fffbeb'
                    }}
                    onClick={() => setFilterTab('today')}
                  >
                    Today ({todayList.length})
                  </button>
                  <button
                    type="button"
                    className={`btn sm ${filterTab === 'upcoming' ? 'primary' : ''}`}
                    style={{ padding: '4px 9px', fontSize: '0.75rem', minHeight: '28px', whiteSpace: 'nowrap' }}
                    onClick={() => setFilterTab('upcoming')}
                  >
                    Upcoming ({upcomingList.length})
                  </button>
                </div>
              </div>

              <ul className="rp-list" style={{ overflowY: 'auto', flex: 1, margin: 0, padding: 0 }}>
                {displayList.length > 0 ? (
                  displayList.slice(0, 40).map((x) => {
                    const cls = x.diff < 0 ? 'over' : x.diff === 0 ? 'today' : '';
                    const txt = x.diff < 0
                      ? `${Math.abs(x.diff)}d overdue`
                      : x.diff === 0
                        ? 'Today'
                        : `In ${x.diff}d`;

                    const rowBg = x.cat === 'overdue' ? '#fef2f2' : x.cat === 'today' ? '#fffbeb' : '#ffffff';
                    const rowBorder = x.cat === 'overdue' ? '3px solid #ef4444' : x.cat === 'today' ? '3px solid #f59e0b' : '3px solid transparent';
                    return (
                      <li key={x.e.id} style={{ borderBottom: '1px solid #f1f5f9', borderLeft: rowBorder, background: rowBg, padding: '9px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                        <div
                          style={{ flex: 1, minWidth: 0, cursor: 'pointer', textAlign: 'left' }}
                          onClick={() => {
                            setBellOpen(false);
                            onOpenEdit(x.e.id);
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <b style={{ fontSize: '0.88rem', color: '#1e293b', wordBreak: 'break-word' }}>{x.e.name}</b>
                            <span className={`when ${cls}`} style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', whiteSpace: 'nowrap' }}>
                              {txt}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px', overflowWrap: 'anywhere' }}>
                            {x.e.course || 'Course not specified'} &middot; {x.e.phone}
                          </div>
                        </div>

                        {/* Direct action buttons (Phase 2.8) */}
                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0 }}>
                          {getTelUrl(x.e.phone) && (
                            <a
                              href={getTelUrl(x.e.phone)}
                              className="btn sm icon"
                              title={`Call ${x.e.name}`}
                              style={{ width: '28px', height: '28px', padding: 0, textDecoration: 'none' }}
                            >
                              <Icon name="phone" size={13} />
                            </a>
                          )}
                          {getWhatsAppUrl(x.e.phone) && (
                            <a
                              href={getWhatsAppUrl(x.e.phone, `Hello ${x.e.name || ''}, following up regarding your LBSTI admission inquiry.`)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn sm icon"
                              style={{ width: '28px', height: '28px', padding: 0, color: '#16a34a', textDecoration: 'none' }}
                              title={`WhatsApp ${x.e.name}`}
                            >
                              <Icon name="whatsapp" size={14} />
                            </a>
                          )}
                          <button
                            type="button"
                            className="btn sm icon"
                            style={{ width: '28px', height: '28px', padding: 0 }}
                            title="Open lead details & reschedule"
                            onClick={() => {
                              setBellOpen(false);
                              onOpenEdit(x.e.id);
                            }}
                          >
                            <Icon name="edit" size={13} />
                          </button>
                        </div>
                      </li>
                    );
                  })
                ) : (
                  <li className="rp-empty" style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
                    No follow-ups matching this filter.
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>

        <div className="top-user">
          {user?.profilePhotoUrl ? (
            <img src={user.profilePhotoUrl} alt={userName} className="avatar" />
          ) : (
            <div className="avatar">{userName.charAt(0).toUpperCase()}</div>
          )}
          <span>{userName}</span>
        </div>
      </div>
    </header>
  );
}
