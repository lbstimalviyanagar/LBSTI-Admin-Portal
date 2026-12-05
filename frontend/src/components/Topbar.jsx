import React, { useState, useEffect, useRef, useMemo } from 'react';
import Icon from './Icons';
import { ORG, parseDate, dayDiff, sod, isPendingFU, getTelUrl, getWhatsAppUrl } from '../utils/helpers';
import { getTabBreadcrumb } from '../utils/navigation';

const CLEARED_ENQ_KEY = 'lbsti_cleared_notif_ids';
const SEEN_ADM_KEY = 'lbsti_seen_admission_ids';

export default function Topbar({
  user,
  tab = 'table',
  enquiries = [],
  pendingAdmissions = [],
  onOpenEdit,
  onNavigateHome,
  onNavigateTab,
  onToggleSidebar,
  collapsed
}) {
  const [bellOpen, setBellOpen] = useState(false);
  const [canNotify, setCanNotify] = useState(false);
  const [filterTab, setFilterTab] = useState('urgent'); // 'urgent' | 'admissions' | 'followups'

  const [dismissedIds, setDismissedIds] = useState(() => {
    try {
      const saved = localStorage.getItem(CLEARED_ENQ_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [seenAdmissionIds, setSeenAdmissionIds] = useState(() => {
    try {
      const saved = localStorage.getItem(SEEN_ADM_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const bellRef = useRef(null);

  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
  const uName = String(user?.name || user?.fullName || user?.username || '').toLowerCase();
  const breadcrumb = useMemo(() => getTabBreadcrumb(tab, user), [tab, user]);

  const enquiryRecords = Array.isArray(enquiries)
    ? enquiries.filter((enquiry) => enquiry && typeof enquiry === 'object')
    : [];

  const relevantEnquiries = isAdmin
    ? enquiryRecords
    : enquiryRecords.filter((e) => {
        const a = String(e.assignedTo || '').toLowerCase();
        if (!a) return true;
        return a === uName || a.includes(uName);
      });

  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      setCanNotify(true);
    }
  }, []);

  useEffect(() => {
    function handleClickOutside(ev) {
      if (bellRef.current && !bellRef.current.contains(ev.target)) {
        setBellOpen(false);
      }
    }
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  // Categorized follow-ups (excluding non-actionable or already-dismissed leads)
  const today = sod(new Date());
  const NON_ACTIONABLE_STATUSES = new Set([
    'verification',
    'admission confirmed',
    'confirmed',
    'lost / closed',
    'dropped',
    'closed'
  ]);

  const allFollowUps = relevantEnquiries
    .filter(
      (e) =>
        isPendingFU(e) &&
        !NON_ACTIONABLE_STATUSES.has(String(e.status || '').trim().toLowerCase()) &&
        !dismissedIds.includes(e.id)
    )
    .map((e) => {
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

  const overdueList = allFollowUps.filter((x) => x.cat === 'overdue');
  const todayList = allFollowUps.filter((x) => x.cat === 'today');
  const urgentFollowUps = [...overdueList, ...todayList];

  const admissionRecords = Array.isArray(pendingAdmissions)
    ? pendingAdmissions.filter((adm) => adm && typeof adm === 'object')
    : [];
  const unreadAdmissions = admissionRecords.filter((adm) => !seenAdmissionIds.includes(adm.id));

  // Only count high-priority actionable items in bell badge
  const actionableCount = unreadAdmissions.length + urgentFollowUps.length;
  const urgentCount = unreadAdmissions.length + urgentFollowUps.length;
  const hasAnyDismissed = dismissedIds.length > 0 || seenAdmissionIds.length > 0;

  const markAllRead = () => {
    const mergedEnq = Array.from(new Set([...dismissedIds, ...allFollowUps.map((x) => x.e.id)]));
    const mergedAdm = Array.from(new Set([...seenAdmissionIds, ...admissionRecords.map((a) => a.id)]));
    setDismissedIds(mergedEnq);
    setSeenAdmissionIds(mergedAdm);
    try {
      localStorage.setItem(CLEARED_ENQ_KEY, JSON.stringify(mergedEnq));
      localStorage.setItem(SEEN_ADM_KEY, JSON.stringify(mergedAdm));
      window.dispatchEvent(new Event('lbsti-notif-updated'));
    } catch {
      // ignore
    }
  };

  const resetDismissed = () => {
    setDismissedIds([]);
    setSeenAdmissionIds([]);
    try {
      localStorage.removeItem(CLEARED_ENQ_KEY);
      localStorage.removeItem(SEEN_ADM_KEY);
      window.dispatchEvent(new Event('lbsti-notif-updated'));
    } catch {
      // ignore
    }
  };

  const requestNotificationPermission = async () => {
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        setCanNotify(false);
        const lastNotif = sessionStorage.getItem('lbstimn_last_notif_date');
        const todayStr = new Date().toISOString().slice(0, 10);
        if (actionableCount > 0 && lastNotif !== todayStr) {
          sessionStorage.setItem('lbstimn_last_notif_date', todayStr);
          new Notification('Actionable Reminders', {
            body: `${actionableCount} high-priority item(s) require attention today.`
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
          aria-label={collapsed ? 'Open navigation menu' : 'Toggle navigation menu'}
          onClick={onToggleSidebar}
        >
          <span className="ic"><Icon name="menu" size={20} /></span>
        </button>

        {/* Mobile compact logo + page title (<= 768px) */}
        <button
          className="logo-mark sm topbar-mobile-logo"
          type="button"
          aria-label="Go to Master Dashboard"
          title="Go to Master Dashboard"
          onClick={onNavigateHome}
          style={{ border: 0, padding: 0, cursor: 'pointer', userSelect: 'none' }}
        >
          {ORG.logoUrl ? <img src={ORG.logoUrl} alt="" /> : <span>{ORG.initials}</span>}
        </button>
        <h1 className="topbar-mobile-title">{breadcrumb.pageLabel}</h1>

        {/* Desktop dynamic Group / Page Breadcrumb (> 768px) */}
        <nav className="topbar-breadcrumb" aria-label="Breadcrumb">
          <button
            type="button"
            className="tb-bc-group"
            onClick={onNavigateHome}
            title="Go to Master Dashboard"
          >
            {breadcrumb.groupLabel}
          </button>
          <span className="tb-bc-sep" aria-hidden="true">/</span>
          <span className="tb-bc-current">{breadcrumb.pageLabel}</span>
        </nav>
      </div>

      <div className="r">
        <span className="domain">{ORG.domain}</span>
        <span className="sep" />

        <div className="bell-wrap" ref={bellRef}>
          <button
            className="icon-btn bell"
            type="button"
            aria-label="Priority notifications"
            aria-expanded={bellOpen}
            onClick={(ev) => {
              ev.stopPropagation();
              setBellOpen(!bellOpen);
            }}
          >
            <span className="ic"><Icon name="bell" size={19} /></span>
            {actionableCount > 0 && (
              <span
                className="bell-count"
                style={{
                  background: '#ef4444',
                  boxShadow: '0 0 0 3px rgba(239,68,68,0.35)',
                  fontWeight: 800
                }}
              >
                {actionableCount > 99 ? '99+' : actionableCount}
              </span>
            )}
          </button>

          {bellOpen && (
            <div
              className="rem-panel"
              style={{
                width: 'min(420px, calc(100vw - 24px))',
                maxHeight: '520px',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="rp-head"
                style={{
                  padding: '12px 14px',
                  borderBottom: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: '8px'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                    flexWrap: 'wrap'
                  }}
                >
                  <b style={{ color: '#0f172a', fontSize: '0.94rem', whiteSpace: 'nowrap' }}>
                    Notifications
                  </b>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {(actionableCount > 0 || allFollowUps.length > 0) && (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={markAllRead}
                        style={{
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          color: '#1e3a8a',
                          background: '#eff6ff',
                          borderColor: '#bfdbfe',
                          padding: '3px 9px',
                          minHeight: '26px'
                        }}
                      >
                        Mark all read
                      </button>
                    )}
                    {hasAnyDismissed && (
                      <button
                        type="button"
                        className="btn link sm"
                        onClick={resetDismissed}
                        style={{ fontSize: '0.74rem', color: '#2563eb', padding: '2px 6px' }}
                      >
                        Restore
                      </button>
                    )}
                    {canNotify && (
                      <button
                        className="btn link sm"
                        type="button"
                        onClick={requestNotificationPermission}
                        style={{ fontSize: '0.74rem', padding: '2px 6px' }}
                      >
                        Enable alerts
                      </button>
                    )}
                  </div>
                </div>

                {/* Actionable Filter Tabs */}
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn sm ${filterTab === 'urgent' ? 'danger-solid' : ''}`}
                    style={{
                      padding: '4px 10px',
                      fontSize: '0.75rem',
                      minHeight: '28px',
                      whiteSpace: 'nowrap',
                      color: filterTab === 'urgent' ? '#ffffff' : '#b91c1c',
                      borderColor: filterTab === 'urgent' ? '#dc2626' : '#fecaca',
                      background: filterTab === 'urgent' ? '#dc2626' : '#fef2f2'
                    }}
                    onClick={() => setFilterTab('urgent')}
                  >
                    Urgent ({urgentCount})
                  </button>
                  <button
                    type="button"
                    className={`btn sm ${filterTab === 'admissions' ? 'primary' : ''}`}
                    style={{
                      padding: '4px 10px',
                      fontSize: '0.75rem',
                      minHeight: '28px',
                      whiteSpace: 'nowrap',
                      color: filterTab === 'admissions' ? '#ffffff' : '#1d4ed8',
                      borderColor: filterTab === 'admissions' ? '#2563eb' : '#bfdbfe',
                      background: filterTab === 'admissions' ? '#2563eb' : '#eff6ff'
                    }}
                    onClick={() => setFilterTab('admissions')}
                  >
                    Admissions ({unreadAdmissions.length})
                  </button>
                  <button
                    type="button"
                    className={`btn sm ${filterTab === 'followups' ? 'primary' : ''}`}
                    style={{
                      padding: '4px 10px',
                      fontSize: '0.75rem',
                      minHeight: '28px',
                      whiteSpace: 'nowrap'
                    }}
                    onClick={() => setFilterTab('followups')}
                  >
                    Follow-ups ({allFollowUps.length})
                  </button>
                </div>
              </div>

              <ul className="rp-list" style={{ overflowY: 'auto', flex: 1, margin: 0, padding: 0 }}>
                {/* Pending Online Admissions rows shown in Urgent (top) and Admissions tab */}
                {(filterTab === 'urgent' || filterTab === 'admissions') &&
                  unreadAdmissions.slice(0, 15).map((adm) => (
                    <li
                      key={`adm-${adm.id}`}
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        borderLeft: '3px solid #2563eb',
                        background: '#eff6ff',
                        padding: '9px 12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px'
                      }}
                    >
                      <div
                        style={{ flex: 1, minWidth: 0, cursor: 'pointer', textAlign: 'left' }}
                        onClick={() => {
                          setBellOpen(false);
                          if (onNavigateTab) onNavigateTab('online-admissions');
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <b style={{ fontSize: '0.88rem', color: '#0f172a', wordBreak: 'break-word' }}>
                            {adm.student_name || adm.studentName || 'Online Applicant'}
                          </b>
                          <span
                            style={{
                              fontSize: '0.7rem',
                              padding: '1px 6px',
                              borderRadius: '4px',
                              fontWeight: 700,
                              color: '#1d4ed8',
                              background: '#dbeafe',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            Online Admission
                          </span>
                        </div>
                        <div style={{ fontSize: '0.77rem', color: '#475569', marginTop: '2px', overflowWrap: 'anywhere' }}>
                          {adm.course || 'Course'} &middot; {adm.application_ref || adm.phone || ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn sm"
                        style={{ fontSize: '0.74rem', padding: '4px 8px', flexShrink: 0 }}
                        onClick={() => {
                          setBellOpen(false);
                          if (onNavigateTab) onNavigateTab('online-admissions');
                        }}
                      >
                        Review
                      </button>
                    </li>
                  ))}

                {/* Urgent Follow-ups (Overdue + Today) in Urgent tab, or Full Follow-ups in Follow-ups tab */}
                {(filterTab === 'urgent' ? urgentFollowUps : filterTab === 'followups' ? allFollowUps : [])
                  .slice(0, 40)
                  .map((x) => {
                    const cls = x.diff < 0 ? 'over' : x.diff === 0 ? 'today' : '';
                    const txt =
                      x.diff < 0 ? `${Math.abs(x.diff)}d overdue` : x.diff === 0 ? 'Today' : `In ${x.diff}d`;

                    const rowBg = x.cat === 'overdue' ? '#fef2f2' : x.cat === 'today' ? '#fffbeb' : '#ffffff';
                    const rowBorder =
                      x.cat === 'overdue'
                        ? '3px solid #ef4444'
                        : x.cat === 'today'
                          ? '3px solid #f59e0b'
                          : '3px solid transparent';

                    return (
                      <li
                        key={`enq-${x.e.id}`}
                        style={{
                          borderBottom: '1px solid #f1f5f9',
                          borderLeft: rowBorder,
                          background: rowBg,
                          padding: '9px 12px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px'
                        }}
                      >
                        <div
                          style={{ flex: 1, minWidth: 0, cursor: 'pointer', textAlign: 'left' }}
                          onClick={() => {
                            setBellOpen(false);
                            onOpenEdit(x.e.id);
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <b style={{ fontSize: '0.88rem', color: '#1e293b', wordBreak: 'break-word' }}>
                              {x.e.name}
                            </b>
                            <span
                              className={`when ${cls}`}
                              style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', whiteSpace: 'nowrap' }}
                            >
                              {txt}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px', overflowWrap: 'anywhere' }}>
                            {x.e.course || 'Course not specified'} &middot; {x.e.phone}
                          </div>
                        </div>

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
                              href={getWhatsAppUrl(
                                x.e.phone,
                                `Hello ${x.e.name || ''}, following up regarding your LBSTI admission inquiry.`
                              )}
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
                  })}

                {/* Empty States */}
                {((filterTab === 'urgent' && urgentCount === 0) ||
                  (filterTab === 'admissions' && unreadAdmissions.length === 0) ||
                  (filterTab === 'followups' && allFollowUps.length === 0)) && (
                  <li className="rp-empty" style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
                    {filterTab === 'urgent'
                      ? 'All caught up! No urgent admissions or follow-ups.'
                      : filterTab === 'admissions'
                        ? 'No unread pending online admissions.'
                        : 'No follow-ups matching this filter.'}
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
