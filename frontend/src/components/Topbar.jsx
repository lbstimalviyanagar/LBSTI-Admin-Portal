import React, { useState, useEffect, useRef, useMemo } from 'react';
import Icon from './Icons';
import Modal from './Modal';
import api from '../services/api';
import { ORG, parseDate, dayDiff, sod, isPendingFU, getTelUrl, getWhatsAppUrl, initials, avColor } from '../utils/helpers';
import { getTabBreadcrumb } from '../utils/navigation';
import { AVAILABLE_MENUS, hasMenuAccess } from '../utils/permissions';
import { isActiveLead, computeEnquiryKpis } from '../utils/kpis';

const CLEARED_ENQ_KEY = 'lbsti_cleared_notif_ids';
const SEEN_ADM_KEY = 'lbsti_seen_admission_ids';

function resizeAvatarToDataUrl(file, maxSize = 256) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve(canvas.toDataURL(outType, 0.86));
      };
      img.onerror = () => reject(new Error('Could not read the selected image.'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Failed to load image file.'));
    reader.readAsDataURL(file);
  });
}

export default function Topbar({
  user,
  tab = 'table',
  enquiries = [],
  pendingAdmissions = [],
  dueTodayFeesCount = 0,
  dueFeeAlerts = [],
  unmarkedBatchesCount = 0,
  onOpenEdit,
  onNavigateHome,
  onNavigateTab,
  onToggleSidebar,
  onOpenQuickSearch,
  onUpdateUser,
  onQuickAction,
  onToast,
  collapsed
}) {
  const [bellOpen, setBellOpen] = useState(false);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [canNotify, setCanNotify] = useState(false);
  const [filterTab, setFilterTab] = useState('urgent'); // 'urgent' | 'admissions' | 'followups'
  const fileInputRef = useRef(null);
  const quickMenuRef = useRef(null);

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
      if (quickMenuRef.current && !quickMenuRef.current.contains(ev.target)) {
        setQuickMenuOpen(false);
      }
    }
    function handleKeyDown(ev) {
      if (ev.key === 'Escape') {
        setBellOpen(false);
        setQuickMenuOpen(false);
        setProfileOpen(false);
      }
    }
    document.addEventListener('click', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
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
  // Limit Urgent badge noise to today + recent 14d overdue follow-ups (full backlog remains in Follow-ups tab)
  const urgentFollowUps = [
    ...todayList,
    ...overdueList.filter((x) => x.diff >= -14).sort((a, b) => b.diff - a.diff)
  ];

  const admissionRecords = Array.isArray(pendingAdmissions)
    ? pendingAdmissions.filter((adm) => adm && typeof adm === 'object')
    : [];
  const unreadAdmissions = admissionRecords.filter((adm) => !seenAdmissionIds.includes(adm.id));
  const stalePendingAdmissions = admissionRecords.filter((adm) => {
    const d = parseDate(adm.createdAt || adm.created_at || adm.submittedAt);
    return d && dayDiff(sod(d), sod(new Date())) >= 3;
  });
  const unassignedActiveLeadsCount = isAdmin
    ? enquiryRecords.filter((e) => isActiveLead(e) && !String(e.assignedTo || '').trim()).length
    : 0;
  const digestKpis = useMemo(() => computeEnquiryKpis(relevantEnquiries), [relevantEnquiries]);

  const feeAlertsList = Array.isArray(dueFeeAlerts) ? dueFeeAlerts.filter(Boolean) : [];
  const feeAlertsBadgeCount = Math.max(Number(dueTodayFeesCount) || 0, feeAlertsList.length);

  // Strictly urgent actionable items: Pending Online Admissions + Today/Recent Overdue Follow-ups + Today's/Overdue Fee Alerts
  const actionableCount = unreadAdmissions.length + urgentFollowUps.length + feeAlertsBadgeCount;
  const urgentCount = unreadAdmissions.length + urgentFollowUps.length + feeAlertsBadgeCount;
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
  const userAvatar = user?.avatarUrl || user?.profilePhotoUrl || '';
  const assignedMenuLabels = useMemo(() => {
    if (isAdmin) return ['Full Administrator Access (All Modules)'];
    return AVAILABLE_MENUS.filter((m) => hasMenuAccess(user, m.id)).map((m) => m.label);
  }, [isAdmin, user]);

  const handleAvatarFileChange = async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) {
      if (onToast) onToast('Please choose a JPG, PNG, or WebP image.', true);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      if (onToast) onToast('Avatar image must be 2MB or smaller.', true);
      return;
    }
    setAvatarBusy(true);
    try {
      const dataUrl = await resizeAvatarToDataUrl(file, 256);
      const res = await api.updateMyAvatar({ dataUrl });
      const nextAvatar = res?.avatarUrl || res?.profilePhotoUrl || dataUrl;
      if (onUpdateUser) {
        onUpdateUser((prev) => ({
          ...(prev || user),
          ...(res?.user || {}),
          profilePhotoUrl: nextAvatar,
          avatarUrl: nextAvatar
        }));
      }
      if (onToast) onToast(res?.message || 'Profile photo updated.');
    } catch (err) {
      if (onToast) onToast(err?.message || 'Unable to update profile photo.', true);
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarBusy(true);
    try {
      const res = await api.updateMyAvatar({ remove: true });
      if (onUpdateUser) {
        onUpdateUser((prev) => ({
          ...(prev || user),
          ...(res?.user || {}),
          profilePhotoUrl: null,
          avatarUrl: null
        }));
      }
      if (onToast) onToast('Profile photo removed.');
    } catch (err) {
      if (onToast) onToast(err?.message || 'Unable to remove profile photo.', true);
    } finally {
      setAvatarBusy(false);
    }
  };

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
        {onQuickAction && String(user?.role || '').toLowerCase() !== 'student' && (
          <div className="topbar-quick-add-wrap" ref={quickMenuRef}>
            <button
              type="button"
              className="topbar-quick-add-btn"
              aria-label="Quick create menu"
              aria-expanded={quickMenuOpen}
              title="Quick Create (Student, Batch, Payment, Blog)"
              onClick={(ev) => {
                ev.stopPropagation();
                setBellOpen(false);
                setQuickMenuOpen((prev) => !prev);
              }}
            >
              <Icon name="plus" size={16} />
              <span className="qa-label">Quick</span>
            </button>

            {quickMenuOpen && (
              <div className="topbar-quick-add-menu" role="menu" aria-label="Quick create actions" onClick={(e) => e.stopPropagation()}>
                {(isAdmin || hasMenuAccess(user, 'students')) && (
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-quick-add-item"
                    onClick={() => { setQuickMenuOpen(false); onQuickAction('student'); }}
                  >
                    <Icon name="userPlus" size={15} />
                    <span>Add Student</span>
                  </button>
                )}
                {(isAdmin || hasMenuAccess(user, 'batches')) && (
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-quick-add-item"
                    onClick={() => { setQuickMenuOpen(false); onQuickAction('batch'); }}
                  >
                    <Icon name="layers" size={15} />
                    <span>New Batch</span>
                  </button>
                )}
                {(isAdmin || hasMenuAccess(user, 'payments')) && (
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-quick-add-item"
                    onClick={() => { setQuickMenuOpen(false); onQuickAction('payment'); }}
                  >
                    <Icon name="receipt" size={15} />
                    <span>Add Payment</span>
                  </button>
                )}
                {(isAdmin || hasMenuAccess(user, 'blog-manager')) && (
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-quick-add-item"
                    onClick={() => { setQuickMenuOpen(false); onQuickAction('blog'); }}
                  >
                    <Icon name="document" size={15} />
                    <span>New Blog</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {onOpenQuickSearch && (
          <button
            type="button"
            className="topbar-search-btn"
            onClick={onOpenQuickSearch}
            title="Quick Search (Ctrl+K)"
            aria-label="Search student, phone, STU ID (Ctrl+K)"
          >
            <Icon name="search" size={15} />
            <span className="tsb-text">Search student, phone, STU ID...</span>
            <kbd className="tsb-kbd">Ctrl+K</kbd>
          </button>
        )}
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
                {actionableCount}
              </span>
            )}
          </button>

          {bellOpen && (
            <div
              className="rem-panel"
              style={{
                maxHeight: 'min(520px, calc(100vh - 84px))',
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

                {/* Actionable Filter Tabs + Badge Explanation */}
                <div style={{ fontSize: '0.72rem', color: '#64748b', marginBottom: '6px', lineHeight: 1.35 }}>
                  Badge counts: <b>{unreadAdmissions.length}</b> unread admissions + <b>{urgentFollowUps.length}</b> due/recent follow-ups + <b>{feeAlertsBadgeCount}</b> fee alerts.
                  {' '}Daily digest: <b>{digestKpis.dueTodayFollowUps}</b> due today, <b>{digestKpis.overdueFollowUps}</b> overdue.
                </div>
                {isAdmin && (unassignedActiveLeadsCount > 0 || stalePendingAdmissions.length > 0 || unmarkedBatchesCount > 0) && (
                  <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '8px', padding: '7px 10px', marginBottom: '8px', fontSize: '0.74rem', color: '#92400e', display: 'grid', gap: '3px' }}>
                    {unassignedActiveLeadsCount > 0 && (
                      <div>• <b>{unassignedActiveLeadsCount}</b> unassigned active lead{unassignedActiveLeadsCount === 1 ? '' : 's'}</div>
                    )}
                    {stalePendingAdmissions.length > 0 && (
                      <div>
                        • <b>{stalePendingAdmissions.length}</b> pending online admission{stalePendingAdmissions.length === 1 ? '' : 's'} older than 3 days:
                        {' '}
                        {stalePendingAdmissions.slice(0, 3).map(a => a.studentName || a.student_name || a.applicationRef || `#${a.id}`).join(', ')}
                      </div>
                    )}
                    {unmarkedBatchesCount > 0 && (
                      <div>• <b>{unmarkedBatchesCount}</b> ongoing batch{unmarkedBatchesCount === 1 ? '' : 'es'} not marked for attendance today</div>
                    )}
                  </div>
                )}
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
                {/* Individual Due Fee & Scheduled Installment Alerts */}
                {filterTab === 'urgent' && feeAlertsList.length > 0 ? (
                  feeAlertsList.slice(0, 8).map((alert, idx) => {
                    const isOverdue = alert.urgency === 'overdue' || Number(alert.daysLeft) < 0;
                    const amt = Number(alert.amountDue ?? alert.balance ?? 0);
                    const waHref = getWhatsAppUrl(alert.phone, alert.whatsappMessage);
                    return (
                      <li
                        key={`fee-alert-${alert.sourceType || 'enr'}-${alert.installmentId || alert.enrollmentId || alert.studentId}-${idx}`}
                        className="rp-item"
                        style={{
                          borderBottom: '1px solid #f1f5f9',
                          borderLeft: `3px solid ${isOverdue ? '#dc2626' : '#16a34a'}`,
                          background: isOverdue ? '#fef2f2' : '#f0fdf4',
                          padding: '10px 12px',
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: '10px',
                          minHeight: '54px'
                        }}
                      >
                        <div
                          className="rp-item-main"
                          style={{ flex: '1 1 0%', minWidth: 0, cursor: 'pointer', textAlign: 'left' }}
                          onClick={() => {
                            setBellOpen(false);
                            if (onNavigateTab) onNavigateTab('payments');
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', minWidth: 0 }}>
                            <b style={{ fontSize: '0.86rem', color: '#0f172a', overflowWrap: 'anywhere', wordBreak: 'break-word', minWidth: 0 }}>
                              {alert.studentName || 'Student'}
                            </b>
                            <span
                              style={{
                                fontSize: '0.68rem',
                                padding: '2px 7px',
                                borderRadius: '4px',
                                fontWeight: 700,
                                color: isOverdue ? '#b91c1c' : '#15803d',
                                background: isOverdue ? '#fee2e2' : '#dcfce7',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {alert.slotLabel || (isOverdue ? 'Overdue' : 'Due Today')}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.77rem', color: isOverdue ? '#991b1b' : '#166534', marginTop: '3px', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                            {alert.course || 'Course'}{amt > 0 ? ` · Due ₹${amt.toLocaleString('en-IN')}` : ''}{alert.dueDate ? ` (${alert.dueDate})` : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexShrink: 0 }}>
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn sm icon rp-icon-btn"
                              title={`Send WhatsApp reminder to ${alert.studentName}`}
                              aria-label={`Send WhatsApp reminder to ${alert.studentName}`}
                              style={{ color: '#15803d', textDecoration: 'none', flexShrink: 0 }}
                            >
                              <Icon name="whatsapp" size={14} />
                            </a>
                          )}
                          <button
                            type="button"
                            className="btn sm rp-action-btn"
                            style={{ fontSize: '0.72rem', padding: '4px 8px', flexShrink: 0, width: 'auto', minHeight: '28px', whiteSpace: 'nowrap' }}
                            onClick={() => {
                              setBellOpen(false);
                              if (onNavigateTab) onNavigateTab('payments');
                            }}
                          >
                            Collect
                          </button>
                        </div>
                      </li>
                    );
                  })
                ) : (filterTab === 'urgent' && Number(dueTodayFeesCount) > 0 && (
                  <li
                    className="rp-item"
                    style={{
                      borderBottom: '1px solid #f1f5f9',
                      borderLeft: '3px solid #16a34a',
                      background: '#f0fdf4',
                      padding: '10px 12px',
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: '10px',
                      minHeight: '54px'
                    }}
                  >
                    <div
                      className="rp-item-main"
                      style={{ flex: '1 1 0%', minWidth: 0, cursor: 'pointer', textAlign: 'left' }}
                      onClick={() => {
                        setBellOpen(false);
                        if (onNavigateTab) onNavigateTab('payments');
                      }}
                    >
                      <b style={{ display: 'block', fontSize: '0.88rem', color: '#166534', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                        {dueTodayFeesCount} Fee Reminder{dueTodayFeesCount === 1 ? '' : 's'} Due Today
                      </b>
                      <div style={{ fontSize: '0.77rem', color: '#15803d', marginTop: '3px', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                        Open Payments to send 1-click WhatsApp / Email fee alerts.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn sm rp-action-btn"
                      style={{ fontSize: '0.74rem', padding: '5px 10px', flexShrink: 0, width: 'auto', minHeight: '30px', whiteSpace: 'nowrap' }}
                      onClick={() => {
                        setBellOpen(false);
                        if (onNavigateTab) onNavigateTab('payments');
                      }}
                    >
                      View Dues
                    </button>
                  </li>
                ))}

                {/* Pending Online Admissions rows shown in Urgent (top) and Admissions tab */}
                {(filterTab === 'urgent' || filterTab === 'admissions') &&
                  unreadAdmissions.slice(0, 15).map((adm) => (
                    <li
                      key={`adm-${adm.id}`}
                      className="rp-item"
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        borderLeft: '3px solid #2563eb',
                        background: '#eff6ff',
                        padding: '10px 12px',
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '10px',
                        minHeight: '54px'
                      }}
                    >
                      <div
                        className="rp-item-main"
                        style={{ flex: '1 1 0%', minWidth: 0, cursor: 'pointer', textAlign: 'left' }}
                        onClick={() => {
                          setBellOpen(false);
                          if (onNavigateTab) onNavigateTab('online-admissions');
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', minWidth: 0 }}>
                          <b style={{ fontSize: '0.88rem', color: '#0f172a', overflowWrap: 'anywhere', wordBreak: 'break-word', minWidth: 0 }}>
                            {adm.student_name || adm.studentName || 'Online Applicant'}
                          </b>
                          <span
                            style={{
                              fontSize: '0.7rem',
                              padding: '2px 7px',
                              borderRadius: '4px',
                              fontWeight: 700,
                              color: '#1d4ed8',
                              background: '#dbeafe',
                              whiteSpace: 'nowrap',
                              flexShrink: 0
                            }}
                          >
                            Online Admission
                          </span>
                        </div>
                        <div style={{ fontSize: '0.77rem', color: '#475569', marginTop: '3px', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                          {adm.course || 'Course'} &middot; {adm.application_ref || adm.phone || ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn sm rp-action-btn"
                        style={{ fontSize: '0.74rem', padding: '5px 10px', flexShrink: 0, width: 'auto', minHeight: '30px', whiteSpace: 'nowrap' }}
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
                        className="rp-item"
                        style={{
                          borderBottom: '1px solid #f1f5f9',
                          borderLeft: rowBorder,
                          background: rowBg,
                          padding: '10px 12px',
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: '10px',
                          minHeight: '54px'
                        }}
                      >
                        <div
                          className="rp-item-main"
                          style={{ flex: '1 1 0%', minWidth: 0, cursor: 'pointer', textAlign: 'left' }}
                          onClick={() => {
                            setBellOpen(false);
                            onOpenEdit(x.e.id);
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', minWidth: 0 }}>
                            <b style={{ fontSize: '0.88rem', color: '#1e293b', overflowWrap: 'anywhere', wordBreak: 'break-word', minWidth: 0 }}>
                              {x.e.name}
                            </b>
                            <span
                              className={`when ${cls}`}
                              style={{ fontSize: '0.72rem', padding: '2px 7px', borderRadius: '4px', whiteSpace: 'nowrap', flexShrink: 0 }}
                            >
                              {txt}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '3px', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                            {x.e.course || 'Course not specified'} &middot; {x.e.phone}
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0 }}>
                          {getTelUrl(x.e.phone) && (
                            <a
                              href={getTelUrl(x.e.phone)}
                              className="btn sm icon rp-icon-btn"
                              title={`Call ${x.e.name}`}
                              style={{ width: '30px', height: '30px', minHeight: '30px', padding: 0, textDecoration: 'none' }}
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
                              className="btn sm icon rp-icon-btn"
                              style={{ width: '30px', height: '30px', minHeight: '30px', padding: 0, color: '#16a34a', textDecoration: 'none' }}
                              title={`WhatsApp ${x.e.name}`}
                            >
                              <Icon name="whatsapp" size={14} />
                            </a>
                          )}
                          <button
                            type="button"
                            className="btn sm icon rp-icon-btn"
                            style={{ width: '30px', height: '30px', minHeight: '30px', padding: 0 }}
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

        <button
          type="button"
          className="top-user"
          onClick={() => setProfileOpen(true)}
          title="My Profile & Account Settings"
          style={{ background: 'transparent', border: 'none', cursor: 'pointer', borderRadius: '10px' }}
        >
          {userAvatar ? (
            <img src={userAvatar} alt={userName} className="avatar" style={{ objectFit: 'cover' }} />
          ) : (
            <div className="avatar" style={{ background: avColor(userName), color: '#fff' }}>{initials(userName)}</div>
          )}
          <span>{userName}</span>
        </button>
      </div>

      <Modal
        isOpen={profileOpen}
        onClose={() => setProfileOpen(false)}
        maxWidth="480px"
        zIndex={10010}
        ariaLabel="My Profile"
      >
        <div className="modal-head">
          <h3>My Profile &amp; Account</h3>
          <button type="button" className="close-btn" onClick={() => setProfileOpen(false)} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '16px', padding: '18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                {userAvatar ? (
                  <img
                    src={userAvatar}
                    alt={userName}
                    style={{ width: '68px', height: '68px', borderRadius: '50%', objectFit: 'cover', border: '2px solid #cbd5e1' }}
                  />
                ) : (
                  <div
                    style={{
                      width: '68px',
                      height: '68px',
                      borderRadius: '50%',
                      background: avColor(userName),
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '1.35rem',
                      fontWeight: 800
                    }}
                  >
                    {initials(userName)}
                  </div>
                )}
                <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                  <div style={{ fontWeight: 800, fontSize: '1.08rem', color: '#0f172a' }}>{userName}</div>
                  <div style={{ fontSize: '0.84rem', color: '#64748b', marginTop: '2px' }}>
                    @{user?.username || 'staff'} &bull;{' '}
                    <span className="pill" style={{ background: '#eff6ff', color: '#1d4ed8', fontWeight: 700, textTransform: 'capitalize' }}>
                      {user?.role || 'Staff'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                      style={{ display: 'none' }}
                      onChange={handleAvatarFileChange}
                    />
                    <button
                      type="button"
                      className="btn sm primary"
                      disabled={avatarBusy}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {avatarBusy ? 'Saving...' : (userAvatar ? 'Change Photo' : 'Upload Photo')}
                    </button>
                    {userAvatar && (
                      <button
                        type="button"
                        className="btn sm"
                        disabled={avatarBusy}
                        onClick={handleRemoveAvatar}
                      >
                        Remove Photo
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '4px' }}>
                    JPG, PNG, or WebP up to 2MB
                  </div>
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--line)', paddingTop: '12px' }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', marginBottom: '8px' }}>
                  Assigned Permissions
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {assignedMenuLabels.length === 0 ? (
                    <span style={{ fontSize: '0.84rem', color: '#64748b' }}>Student Portal Access</span>
                  ) : assignedMenuLabels.map((lbl) => (
                    <span
                      key={lbl}
                      className="pill"
                      style={{ background: '#f1f5f9', color: '#1e293b', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                    >
                      {lbl}
                    </span>
                  ))}
                </div>
              </div>
            </div>
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={() => setProfileOpen(false)}>Close</button>
        </div>
      </Modal>
    </header>
  );
}
