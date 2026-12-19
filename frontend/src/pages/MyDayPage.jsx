import React, { useMemo, useState } from 'react';
import Icon from '../components/Icons';
import Modal from '../components/Modal';
import api from '../services/api';
import {
  normalizeStatus,
  canonicalCounselorName,
  fmtDate,
  parseDate,
  sod,
  dayDiff,
  isoDay,
  addDays,
  slug,
  getTelUrl,
  getWhatsAppUrl,
  getSuggestedFollowUpDate
} from '../utils/helpers';
import {
  computeEnquiryKpis,
  scopeEnquiriesForUser
} from '../utils/kpis';
import {
  buildEnquiryFollowUpMessage,
  getLatestRemarkText,
  getFollowUpLang
} from '../utils/enquiryFollowUp';

const OUTCOMES = [
  { id: 'Connected', label: 'Connected', tone: '#1d4ed8', bg: '#eff6ff', closes: false, nextStatusHint: 'Moves New Enquiry → In Discussion' },
  { id: 'Not picked', label: 'Not picked', tone: '#b45309', bg: '#fffbeb', closes: false, nextStatusHint: 'Moves New Enquiry → Deferred / Follow-up' },
  { id: 'Switched off', label: 'Switched off', tone: '#b45309', bg: '#fffbeb', closes: false, nextStatusHint: 'Moves New Enquiry → Deferred / Follow-up' },
  { id: 'Demo booked', label: 'Demo booked', tone: '#7c3aed', bg: '#f5f3ff', closes: false, nextStatusHint: 'Updates status → In Discussion' },
  { id: 'Visit booked', label: 'Visit booked', tone: '#0d9488', bg: '#f0fdfa', closes: false, nextStatusHint: 'Updates status → Campus Visit Booked' },
  { id: 'Not interested', label: 'Not interested', tone: '#b91c1c', bg: '#fef2f2', closes: true, nextStatusHint: 'Updates status → Lost / Closed' },
  { id: 'Wrong number', label: 'Wrong number', tone: '#b91c1c', bg: '#fef2f2', closes: true, nextStatusHint: 'Updates status → Lost / Closed' }
];

export default function MyDayPage({
  user,
  enquiries = [],
  loading = false,
  onOpenEdit,
  onRefresh,
  onToast
}) {
  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
  const [scopeMode, setScopeMode] = useState('mine'); // 'mine' | 'all'
  const [outcomeTarget, setOutcomeTarget] = useState(null);
  const [selectedOutcome, setSelectedOutcome] = useState('Connected');
  const [quickPreset, setQuickPreset] = useState('tomorrow'); // 'tomorrow' | '3days' | '1week' | 'custom'
  const [nextFollowUpDate, setNextFollowUpDate] = useState(() => getSuggestedFollowUpDate());
  const [outcomeNotes, setOutcomeNotes] = useState('');
  const [savingOutcome, setSavingOutcome] = useState(false);

  const followUpLang = getFollowUpLang();
  const today = sod(new Date());

  const scopedLeads = useMemo(() => {
    if (isAdmin && scopeMode === 'all') return Array.isArray(enquiries) ? enquiries : [];
    const me = String(user?.name || user?.fullName || user?.username || '').trim().toLowerCase();
    if (!me) return scopeEnquiriesForUser(enquiries, user);
    return (Array.isArray(enquiries) ? enquiries : []).filter((e) => {
      if (!e || typeof e !== 'object') return false;
      const a = String(e.assignedTo || '').trim().toLowerCase();
      return a === me || (a && a.includes(me)) || (isAdmin && !a);
    });
  }, [enquiries, user, isAdmin, scopeMode]);

  const kpis = useMemo(() => computeEnquiryKpis(scopedLeads, { refDate: today }), [scopedLeads, today]);

  const queueRows = useMemo(() => {
    const combined = [...kpis.overdueList, ...kpis.dueTodayList];
    return combined.sort((a, b) => {
      const fuA = parseDate(a.followUpDate)?.getTime() || 0;
      const fuB = parseDate(b.followUpDate)?.getTime() || 0;
      if (fuA !== fuB) return fuA - fuB;
      const inqA = parseDate(a.inquiryDate || a.createdAt)?.getTime() || 0;
      const inqB = parseDate(b.inquiryDate || b.createdAt)?.getTime() || 0;
      return inqA - inqB;
    });
  }, [kpis.overdueList, kpis.dueTodayList]);

  const applyPreset = (preset) => {
    setQuickPreset(preset);
    if (preset === 'tomorrow') {
      setNextFollowUpDate(getSuggestedFollowUpDate());
    } else if (preset === '3days') {
      let d = addDays(new Date(), 3);
      if (d.getDay() === 0) d = addDays(d, 1);
      setNextFollowUpDate(isoDay(d));
    } else if (preset === '1week') {
      let d = addDays(new Date(), 7);
      if (d.getDay() === 0) d = addDays(d, 1);
      setNextFollowUpDate(isoDay(d));
    }
  };

  const openOutcomeLogger = (lead) => {
    setOutcomeTarget(lead);
    setSelectedOutcome('Connected');
    applyPreset('tomorrow');
    setOutcomeNotes('');
  };

  const selectedOutcomeMeta = OUTCOMES.find((o) => o.id === selectedOutcome) || OUTCOMES[0];

  const handleSaveOutcome = async (e) => {
    e.preventDefault();
    if (!outcomeTarget) return;
    if (!selectedOutcomeMeta.closes && !nextFollowUpDate) {
      if (onToast) onToast('Please choose the next follow-up date.', true);
      return;
    }
    setSavingOutcome(true);
    try {
      await api.logLeadOutcome(outcomeTarget.id, {
        outcome: selectedOutcome,
        nextFollowUpDate: selectedOutcomeMeta.closes ? null : nextFollowUpDate,
        notes: outcomeNotes.trim()
      });
      if (onToast) onToast(`Logged "${selectedOutcome}" for ${outcomeTarget.name}.`);
      setOutcomeTarget(null);
      if (onRefresh) await onRefresh();
    } catch (err) {
      if (onToast) onToast(err.message || 'Unable to log outcome.', true);
    } finally {
      setSavingOutcome(false);
    }
  };

  return (
    <section className="my-day-page" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div className="page-head" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2>My Day</h2>
          <p>Your due-today and overdue follow-ups, sorted by due date then enquiry date.</p>
        </div>
        <div className="controls" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {isAdmin && (
            <div className="followup-lang-toggle" role="group" aria-label="My Day scope">
              <button
                type="button"
                className={`followup-lang-btn ${scopeMode === 'mine' ? 'active' : ''}`}
                onClick={() => setScopeMode('mine')}
              >
                My Follow-ups
              </button>
              <button
                type="button"
                className={`followup-lang-btn ${scopeMode === 'all' ? 'active' : ''}`}
                onClick={() => setScopeMode('all')}
              >
                All Team
              </button>
            </div>
          )}
          <button type="button" className="btn" onClick={onRefresh} disabled={loading}>
            <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={16} /></span>
            Refresh
          </button>
        </div>
      </div>

      {/* Compact KPI strip */}
      <div className="compact-kpi-strip" role="region" aria-label="My Day follow-up summary">
        <div className="compact-kpi-chip" style={{ borderColor: '#fecaca', background: '#fef2f2', cursor: 'default' }}>
          <div className="ck-meta">
            <div className="ck-label" style={{ color: '#991b1b' }}>Overdue</div>
            <div className="ck-val" style={{ color: '#b91c1c' }}>{loading ? '—' : kpis.overdueFollowUps}</div>
            <div className="ck-sub">Call first</div>
          </div>
          <span className="ck-ico" style={{ background: '#fee2e2', color: '#dc2626' }}><Icon name="alert" size={16} /></span>
        </div>
        <div className="compact-kpi-chip" style={{ borderColor: '#fde68a', background: '#fffbeb', cursor: 'default' }}>
          <div className="ck-meta">
            <div className="ck-label" style={{ color: '#92400e' }}>Due Today</div>
            <div className="ck-val" style={{ color: '#b45309' }}>{loading ? '—' : kpis.dueTodayFollowUps}</div>
            <div className="ck-sub">Scheduled today</div>
          </div>
          <span className="ck-ico" style={{ background: '#fef3c7', color: '#d97706' }}><Icon name="clock" size={16} /></span>
        </div>
        <div className="compact-kpi-chip" style={{ borderColor: '#bfdbfe', background: '#eff6ff', cursor: 'default' }}>
          <div className="ck-meta">
            <div className="ck-label" style={{ color: '#1e40af' }}>Total Queue</div>
            <div className="ck-val" style={{ color: '#1d4ed8' }}>{loading ? '—' : queueRows.length}</div>
            <div className="ck-sub">Overdue + Due today</div>
          </div>
          <span className="ck-ico" style={{ background: '#dbeafe', color: '#2563eb' }}><Icon name="inbox" size={16} /></span>
        </div>
      </div>

      {/* Follow-up Queue */}
      <div className="card section" style={{ padding: '14px' }}>
        {loading && queueRows.length === 0 ? (
          <div style={{ display: 'grid', gap: '10px' }}>
            <div className="skel" style={{ height: '68px' }} />
            <div className="skel" style={{ height: '68px' }} />
            <div className="skel" style={{ height: '68px' }} />
          </div>
        ) : queueRows.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: '#64748b' }}>
            <b style={{ display: 'block', color: '#0f172a', fontSize: '1.05rem', marginBottom: '6px' }}>All caught up for today</b>
            <span>No overdue or due-today follow-ups remain in this queue.</span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {queueRows.map((lead) => {
              const fuDate = parseDate(lead.followUpDate);
              const diff = fuDate ? dayDiff(today, sod(fuDate)) : 0;
              const isOverdue = diff < 0;
              const ns = normalizeStatus(lead.status);
              const latestRemark = getLatestRemarkText(lead);
              const waMsg = buildEnquiryFollowUpMessage(lead, { lang: followUpLang, latestRemark });
              const waUrl = getWhatsAppUrl(lead.phone, waMsg);
              const telUrl = getTelUrl(lead.phone);

              return (
                <div
                  key={lead.id}
                  style={{
                    border: `1px solid ${isOverdue ? '#fecaca' : '#e2e8f0'}`,
                    borderLeft: `4px solid ${isOverdue ? '#dc2626' : '#f59e0b'}`,
                    borderRadius: '10px',
                    padding: '12px 14px',
                    background: '#fff',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px'
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => onOpenEdit && onOpenEdit(lead.id)}
                        style={{ background: 'none', border: 0, padding: 0, color: '#0f172a', fontWeight: 800, fontSize: '0.96rem', cursor: 'pointer', textAlign: 'left' }}
                      >
                        {lead.name || 'Unnamed Lead'}
                      </button>
                      <span className={`pill s-${slug(ns)}`}>{ns}</span>
                      <span
                        className="pill"
                        style={{
                          background: isOverdue ? '#fee2e2' : '#fef3c7',
                          color: isOverdue ? '#b91c1c' : '#92400e',
                          fontWeight: 700,
                          fontSize: '0.73rem'
                        }}
                      >
                        {isOverdue ? `${Math.abs(diff)}d Overdue · ${fmtDate(fuDate)}` : `Due Today · ${fmtDate(fuDate)}`}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.84rem', color: '#475569', marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      <span><b>Course:</b> {lead.course || 'Not set'}</span>
                      <span><b>Phone:</b> {lead.phone || 'Not set'}</span>
                      <span><b>Enquiry:</b> {fmtDate(lead.inquiryDate || lead.createdAt)}</span>
                      {isAdmin && scopeMode === 'all' && (
                        <span><b>Counselor:</b> {canonicalCounselorName(lead.assignedTo) || 'Unassigned'}</span>
                      )}
                    </div>
                    {latestRemark && (
                      <div style={{ fontSize: '0.79rem', color: '#64748b', marginTop: '4px' }}>
                        Latest note: {latestRemark}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {telUrl && (
                      <a href={telUrl} className="btn sm" style={{ minHeight: '40px', textDecoration: 'none' }}>
                        <Icon name="phone" size={15} /> Call
                      </a>
                    )}
                    {waUrl && (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn sm"
                        style={{ minHeight: '40px', background: '#16a34a', borderColor: '#16a34a', color: '#fff', textDecoration: 'none' }}
                      >
                        <Icon name="whatsapp" size={15} /> WhatsApp
                      </a>
                    )}
                    <button
                      type="button"
                      className="btn sm primary"
                      style={{ minHeight: '40px' }}
                      onClick={() => openOutcomeLogger(lead)}
                    >
                      <Icon name="check" size={15} /> Log Outcome
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* One-Tap Outcome Logging Modal */}
      <Modal
        isOpen={!!outcomeTarget}
        onClose={() => !savingOutcome && setOutcomeTarget(null)}
        title={outcomeTarget ? `Log Call Outcome — ${outcomeTarget.name}` : 'Log Call Outcome'}
        size="md"
      >
        <form id="outcome-log-form" onSubmit={handleSaveOutcome} className="modal-body" style={{ display: 'grid', gap: '14px' }}>
          <div>
            <label className="label" style={{ display: 'block', marginBottom: '6px', fontWeight: 700 }}>
              1. Select Call Outcome <em>*</em>
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '8px' }}>
              {OUTCOMES.map((o) => {
                const active = selectedOutcome === o.id;
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => setSelectedOutcome(o.id)}
                    style={{
                      minHeight: '42px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: `2px solid ${active ? o.tone : '#cbd5e1'}`,
                      background: active ? o.bg : '#fff',
                      color: active ? o.tone : '#334155',
                      fontWeight: active ? 800 : 600,
                      fontSize: '0.84rem',
                      cursor: 'pointer'
                    }}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            <small style={{ display: 'block', marginTop: '6px', color: '#64748b' }}>
              {selectedOutcomeMeta.nextStatusHint}
            </small>
          </div>

          {!selectedOutcomeMeta.closes && (
            <div>
              <label className="label" style={{ display: 'block', marginBottom: '6px', fontWeight: 700 }}>
                2. Next Follow-up Date <em>*</em>
              </label>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                {[
                  ['tomorrow', 'Tomorrow'],
                  ['3days', 'In 3 Days'],
                  ['1week', 'In 1 Week'],
                  ['custom', 'Custom Date']
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`btn sm ${quickPreset === key ? 'primary' : ''}`}
                    style={{ minHeight: '40px' }}
                    onClick={() => applyPreset(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input
                type="date"
                className="input"
                value={nextFollowUpDate}
                min={outcomeTarget?.inquiryDate ? String(outcomeTarget.inquiryDate).slice(0, 10) : undefined}
                onChange={(e) => {
                  setQuickPreset('custom');
                  setNextFollowUpDate(e.target.value);
                }}
                required
              />
            </div>
          )}

          <div>
            <label className="label" htmlFor="outcome-notes" style={{ display: 'block', marginBottom: '6px', fontWeight: 700 }}>
              Call Note (Optional)
            </label>
            <textarea
              id="outcome-notes"
              className="textarea"
              rows={2}
              placeholder="e.g. Parent asked for ADCA weekend lab demo..."
              value={outcomeNotes}
              onChange={(e) => setOutcomeNotes(e.target.value)}
            />
          </div>
        </form>
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button type="button" className="btn" disabled={savingOutcome} onClick={() => setOutcomeTarget(null)}>
            Cancel
          </button>
          <button type="submit" form="outcome-log-form" className="btn primary" disabled={savingOutcome}>
            {savingOutcome ? 'Saving…' : 'Save Outcome & Update Lead'}
          </button>
        </div>
      </Modal>
    </section>
  );
}
