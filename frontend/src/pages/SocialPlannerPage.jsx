import React, { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../services/api';
import Icon from '../components/Icons';
import Modal from '../components/Modal';
import { KpiStripSkeleton, TableSkeleton } from '../components/PageSkeleton';
import {
  CONTENT_PLATFORMS,
  CONTENT_STATUSES,
  getStatusChipMeta,
  formatDisplayDate,
  formatDisplayTime12h
} from '../utils/constants';

function normalizePostRecord(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const scheduledDate = String(raw.scheduled_date || raw.scheduledDate || (raw.scheduled_at ? String(raw.scheduled_at).slice(0, 10) : '')).slice(0, 10);
  const scheduledTime = String(raw.scheduled_time || raw.scheduledTime || '10:00 AM').trim();
  return {
    ...raw,
    title: raw.title || '',
    platform: raw.platform || 'Instagram',
    status: raw.status || 'Idea',
    caption: raw.caption_text ?? raw.captionText ?? raw.caption ?? '',
    hashtags: raw.hashtags || '',
    cta: raw.cta || '',
    media_url: raw.media_url ?? raw.mediaUrl ?? '',
    assigned_to: raw.assigned_to ?? raw.assignedTo ?? '',
    scheduled_date: scheduledDate,
    scheduled_time: scheduledTime,
    notes: raw.notes || ''
  };
}

function getCurrentWeekDates(offsetWeeks = 0) {
  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const mondayOffset = (base.getDay() + 6) % 7;
  base.setDate(base.getDate() - mondayOffset + offsetWeeks * 7);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dayLabel = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i];
    return { iso, dayLabel, display: formatDisplayDate(iso) };
  });
}

function nextStatusFor(status) {
  const order = ['Idea', 'Draft', 'Scheduled', 'Published'];
  const idx = order.indexOf(status);
  return idx >= 0 && idx < order.length - 1 ? order[idx + 1] : 'Idea';
}

export default function SocialPlannerPage({ user, users = [], onToast }) {
  const defaultOwner = String(user?.name || user?.fullName || user?.username || '').trim();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [platformFilter, setPlatformFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [ownerFilter, setOwnerFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState('week'); // 'week' | 'grid' | 'table'
  const [weekOffset, setWeekOffset] = useState(0);

  // Modal
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    id: null,
    title: '',
    platform: 'Instagram',
    caption: '',
    hashtags: '#LBSTI #ComputerCourses #SkillDevelopment #MalviyaNagar',
    media_url: '',
    cta: 'Call / WhatsApp: 9990352721 to book a free demo class!',
    scheduled_date: new Date().toISOString().slice(0, 10),
    scheduled_time: '10:00 AM',
    status: 'Idea',
    assigned_to: defaultOwner,
    notes: ''
  });

  const loadPosts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getSocialPosts();
      const list = Array.isArray(data) ? data : (data?.data || []);
      setPosts(list.map(normalizePostRecord));
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to load content planner posts.', true);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  const ownerOptions = useMemo(() => {
    const set = new Set();
    if (defaultOwner) set.add(defaultOwner);
    (Array.isArray(users) ? users : []).forEach((u) => {
      const name = String(u?.fullName || u?.full_name || u?.username || '').trim();
      if (name) set.add(name);
    });
    posts.forEach((p) => {
      const name = String(p.assigned_to || '').trim();
      if (name) set.add(name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [users, posts, defaultOwner]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posts.filter((p) => {
      if (platformFilter !== 'All' && p.platform !== platformFilter) return false;
      if (statusFilter !== 'All' && p.status !== statusFilter) return false;
      if (ownerFilter !== 'All' && String(p.assigned_to || 'Unassigned').toLowerCase() !== ownerFilter.toLowerCase()) return false;
      if (q) {
        const hay = `${p.title} ${p.caption} ${p.hashtags} ${p.assigned_to} ${p.platform} ${p.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [posts, platformFilter, statusFilter, ownerFilter, searchQuery]);

  const weekDays = useMemo(() => getCurrentWeekDates(weekOffset), [weekOffset]);

  const openCreateModal = (dateOverride = '') => {
    setFormData({
      id: null,
      title: '',
      platform: 'Instagram',
      caption: '',
      hashtags: '#LBSTI #ComputerCourses #SkillDevelopment #MalviyaNagar',
      media_url: '',
      cta: 'Call / WhatsApp: 9990352721 to book a free demo class!',
      scheduled_date: dateOverride || new Date().toISOString().slice(0, 10),
      scheduled_time: '10:00 AM',
      status: 'Idea',
      assigned_to: defaultOwner,
      notes: ''
    });
    setShowModal(true);
  };

  const openEditModal = (post) => {
    setFormData({
      id: post.id,
      title: post.title || '',
      platform: post.platform || 'Instagram',
      caption: post.caption || '',
      hashtags: post.hashtags || '',
      media_url: post.media_url || '',
      cta: post.cta || '',
      scheduled_date: post.scheduled_date || new Date().toISOString().slice(0, 10),
      scheduled_time: post.scheduled_time || '10:00 AM',
      status: post.status || 'Idea',
      assigned_to: post.assigned_to || defaultOwner,
      notes: post.notes || ''
    });
    setShowModal(true);
  };

  const handleSavePost = async (e) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      if (onToast) onToast('Post title is required.', true);
      return;
    }
    setSaving(true);
    const payload = {
      title: formData.title.trim(),
      platform: formData.platform,
      status: formData.status,
      scheduled_date: formData.scheduled_date || new Date().toISOString().slice(0, 10),
      scheduled_time: formatDisplayTime12h(formData.scheduled_time, '10:00 AM'),
      caption_text: formData.caption.trim(),
      hashtags: formData.hashtags.trim(),
      cta: formData.cta.trim(),
      media_url: formData.media_url.trim(),
      assigned_to: formData.assigned_to.trim(),
      notes: formData.notes.trim()
    };
    try {
      if (formData.id) {
        await api.updateSocialPost(formData.id, payload);
        if (onToast) onToast('Content post updated.');
      } else {
        await api.createSocialPost(payload);
        if (onToast) onToast('Content post saved to planner.');
      }
      setShowModal(false);
      await loadPosts();
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to save post.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePost = async (id, title) => {
    if (!window.confirm(`Remove "${title}" from Content Planner?`)) return;
    try {
      await api.deleteSocialPost(id);
      if (onToast) onToast('Post removed.');
      await loadPosts();
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to remove post.', true);
    }
  };

  const handleStatusAdvance = async (post) => {
    const next = nextStatusFor(post.status);
    try {
      await api.updateSocialPost(post.id, { status: next });
      setPosts((prev) => prev.map((p) => String(p.id) === String(post.id) ? { ...p, status: next } : p));
      if (onToast) onToast(`Moved "${post.title}" to ${next}.`);
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to update status.', true);
    }
  };

  const handleQuickCopy = (post) => {
    const fullText = `${post.caption || ''}\n\n${post.cta ? `${post.cta}\n\n` : ''}${post.hashtags || ''}`.trim();
    if (!fullText) {
      if (onToast) onToast('Nothing to copy yet — add caption copy first.', true);
      return;
    }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(fullText)
        .then(() => { if (onToast) onToast('Caption, CTA & hashtags copied!'); })
        .catch(() => fallbackCopy(fullText));
    } else {
      fallbackCopy(fullText);
    }
  };

  const fallbackCopy = (text) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      if (onToast) onToast('Copied to clipboard!');
    } catch {
      if (onToast) onToast('Could not copy to clipboard.', true);
    }
    document.body.removeChild(ta);
  };

  const stats = useMemo(() => ({
    idea: posts.filter((p) => p.status === 'Idea').length,
    draft: posts.filter((p) => p.status === 'Draft').length,
    scheduled: posts.filter((p) => p.status === 'Scheduled').length,
    published: posts.filter((p) => p.status === 'Published').length
  }), [posts]);

  return (
    <div className="social-planner-page" style={{ paddingBottom: '2.5rem' }}>
      <div className="page-head" style={{ marginBottom: '1rem' }}>
        <div>
          <h2>Content Planner</h2>
          <p>Plan a full week of posts from Idea → Draft → Scheduled → Published with platform, date, and owner.</p>
        </div>
        <div className="controls">
          <button className="btn primary" type="button" onClick={() => openCreateModal()}>
            <span className="ic"><Icon name="plus" size={16} /></span>
            New Post
          </button>
          <button className="btn" type="button" onClick={loadPosts} disabled={loading}>
            <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={16} /></span>
            Refresh
          </button>
        </div>
      </div>

      {/* Compact 1-Row KPI Strip */}
      {loading ? (
        <KpiStripSkeleton count={4} />
      ) : (
        <div className="compact-kpi-strip" role="region" aria-label="Content planner status summary">
          {[
            { status: 'Idea', label: 'Ideas', val: stats.idea, sub: 'Brainstormed topics' },
            { status: 'Draft', label: 'Drafts', val: stats.draft, sub: 'Copy & creative WIP' },
            { status: 'Scheduled', label: 'Scheduled', val: stats.scheduled, sub: 'Queued to post' },
            { status: 'Published', label: 'Published', val: stats.published, sub: 'Live on channels' }
          ].map((k) => {
            const chip = getStatusChipMeta(k.status);
            const active = statusFilter === k.status;
            return (
              <button
                key={k.status}
                type="button"
                className="compact-kpi-chip"
                onClick={() => setStatusFilter(active ? 'All' : k.status)}
                style={{
                  background: active ? chip.bg : undefined,
                  borderColor: active ? chip.color : chip.border
                }}
              >
                <div className="ck-meta">
                  <div className="ck-label" style={{ color: chip.color }}>{k.label}</div>
                  <div className="ck-val" style={{ color: chip.color }}>{k.val}</div>
                  <div className="ck-sub">{k.sub}</div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Filter & View Bar */}
      <div className="card section" style={{ margin: '0 0 1rem 0', padding: '0.9rem 1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.7rem' }}>
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center', flex: 1 }}>
            <input
              type="search"
              className="input"
              aria-label="Search posts"
              placeholder="Search title, caption, owner..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ minWidth: 'min(220px, 100%)', flex: '1 1 200px', maxWidth: '300px' }}
            />
            <select className="select" aria-label="Filter by platform" value={platformFilter} onChange={(e) => setPlatformFilter(e.target.value)}>
              <option value="All">All Platforms</option>
              {CONTENT_PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select className="select" aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="All">All Statuses</option>
              {CONTENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className="select" aria-label="Filter by owner" value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)}>
              <option value="All">All Owners</option>
              <option value="Unassigned">Unassigned</option>
              {ownerOptions.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
            {[
              { id: 'week', label: 'Week Plan' },
              { id: 'grid', label: 'Cards' },
              { id: 'table', label: 'Table' }
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                className={`btn sm ${viewMode === m.id ? 'primary' : ''}`}
                onClick={() => setViewMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="card section" style={{ padding: 0 }}>
          <TableSkeleton rows={6} cols={4} />
        </div>
      )}

      {/* Guided Empty State */}
      {!loading && posts.length === 0 && (
        <div className="card section" style={{ padding: '3rem 1.25rem', textAlign: 'center' }}>
          <div className="ei" style={{ margin: '0 auto 12px' }}><Icon name="calendar" size={28} /></div>
          <h3 style={{ margin: '0 0 6px', color: '#0f172a' }}>Plan Your Week of Content</h3>
          <p style={{ margin: '0 auto 16px', maxWidth: '460px', color: '#475569', fontSize: '0.9rem' }}>
            Use Content Planner to capture post ideas, assign an owner, pick a platform (Instagram, YouTube, Facebook, LinkedIn, Website), and schedule dates before publishing.
          </p>
          <button type="button" className="btn primary" onClick={() => openCreateModal()}>
            <span className="ic"><Icon name="plus" size={16} /></span>
            Plan First Post
          </button>
        </div>
      )}

      {/* Weekly 7-Day Planner View */}
      {!loading && posts.length > 0 && viewMode === 'week' && (
        <div className="card section" style={{ padding: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '8px' }}>
            <b style={{ fontSize: '0.96rem', color: '#0f172a' }}>
              Week of {weekDays[0].display} – {weekDays[6].display}
            </b>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button type="button" className="btn sm" onClick={() => setWeekOffset((w) => w - 1)}>‹ Prev Week</button>
              <button type="button" className="btn sm" onClick={() => setWeekOffset(0)}>This Week</button>
              <button type="button" className="btn sm" onClick={() => setWeekOffset((w) => w + 1)}>Next Week ›</button>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '10px' }}>
            {weekDays.map((day) => {
              const dayPosts = filteredPosts.filter((p) => p.scheduled_date === day.iso);
              return (
                <div key={day.iso} style={{ border: '1px solid #e2e8f0', borderRadius: '10px', background: '#f8fafc', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', minHeight: '150px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <b style={{ fontSize: '0.84rem', color: '#0f172a' }}>{day.dayLabel}</b>
                      <div style={{ fontSize: '0.73rem', color: '#64748b' }}>{day.display}</div>
                    </div>
                    <button
                      type="button"
                      className="btn sm"
                      aria-label={`Add post on ${day.display}`}
                      onClick={() => openCreateModal(day.iso)}
                      style={{ padding: '2px 8px' }}
                    >
                      +
                    </button>
                  </div>
                  {dayPosts.length === 0 ? (
                    <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginTop: '6px' }}>Open slot</div>
                  ) : (
                    dayPosts.map((post) => {
                      const plat = CONTENT_PLATFORMS.find((x) => x.id === post.platform) || CONTENT_PLATFORMS[0];
                      const st = getStatusChipMeta(post.status);
                      return (
                        <button
                          key={post.id}
                          type="button"
                          onClick={() => openEditModal(post)}
                          style={{
                            textAlign: 'left',
                            background: '#fff',
                            border: `1px solid ${st.border}`,
                            borderLeft: `3px solid ${plat.color}`,
                            borderRadius: '8px',
                            padding: '7px 8px',
                            cursor: 'pointer',
                            display: 'grid',
                            gap: '3px'
                          }}
                        >
                          <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0f172a' }}>{post.title}</span>
                          <span style={{ fontSize: '0.71rem', color: '#475569' }}>
                            {plat.id} · {formatDisplayTime12h(post.scheduled_time, '10:00 AM')}
                          </span>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px', alignItems: 'center', marginTop: '2px' }}>
                            <span style={{ fontSize: '0.68rem', fontWeight: 700, background: st.bg, color: st.color, padding: '1px 6px', borderRadius: '999px' }}>{st.label}</span>
                            {post.assigned_to && <span style={{ fontSize: '0.68rem', color: '#64748b' }}>{post.assigned_to}</span>}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Cards Grid View */}
      {!loading && posts.length > 0 && viewMode === 'grid' && (
        filteredPosts.length === 0 ? (
          <div className="card section" style={{ padding: '2.5rem', textAlign: 'center', color: '#475569' }}>
            <p>No posts match the current filters.</p>
            <button className="btn" type="button" onClick={() => { setPlatformFilter('All'); setStatusFilter('All'); setOwnerFilter('All'); setSearchQuery(''); }}>Clear Filters</button>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))', gap: '1rem' }}>
            {filteredPosts.map((post) => {
              const plat = CONTENT_PLATFORMS.find((p) => p.id === post.platform) || CONTENT_PLATFORMS[0];
              const st = getStatusChipMeta(post.status);
              return (
                <div key={post.id} className="card section" style={{ margin: 0, padding: '1.1rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '10px' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '0.6rem', flexWrap: 'wrap' }}>
                      <span style={{ padding: '3px 9px', borderRadius: '6px', fontSize: '0.76rem', fontWeight: 700, color: plat.color, background: plat.bg, border: `1px solid ${plat.border}` }}>
                        {plat.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleStatusAdvance(post)}
                        title="Click to move to next stage"
                        style={{ padding: '3px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, color: st.color, background: st.bg, border: `1px solid ${st.border}`, cursor: 'pointer' }}
                      >
                        {st.label} →
                      </button>
                    </div>
                    <b style={{ fontSize: '1rem', color: '#0f172a', display: 'block', marginBottom: '4px' }}>{post.title}</b>
                    <div style={{ fontSize: '0.78rem', color: '#475569', marginBottom: '0.6rem' }}>
                      {formatDisplayDate(post.scheduled_date)} · {formatDisplayTime12h(post.scheduled_time, '10:00 AM')}
                      {post.assigned_to ? ` · Owner: ${post.assigned_to}` : ''}
                    </div>
                    {post.caption && (
                      <div style={{ padding: '0.65rem', background: '#f8fafc', borderRadius: '6px', fontSize: '0.84rem', color: '#334155', whiteSpace: 'pre-wrap', maxHeight: '120px', overflowY: 'auto', border: '1px solid #e2e8f0' }}>
                        {post.caption}
                      </div>
                    )}
                    {post.hashtags && <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '6px', wordBreak: 'break-word' }}>{post.hashtags}</div>}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '8px', borderTop: '1px solid #f1f5f9', gap: '8px' }}>
                    <button type="button" className="btn sm primary" onClick={() => handleQuickCopy(post)}>
                      <span className="ic"><Icon name="copy" size={13} /></span> Copy
                    </button>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button type="button" className="btn sm" aria-label={`Edit ${post.title}`} onClick={() => openEditModal(post)}><Icon name="edit" size={13} /></button>
                      <button type="button" className="btn sm danger" aria-label={`Delete ${post.title}`} onClick={() => handleDeletePost(post.id, post.title)}><Icon name="trash" size={13} /></button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* Table View */}
      {!loading && posts.length > 0 && viewMode === 'table' && (
        <div className="card section" style={{ margin: 0, padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap">
            <table className="table mobile-card-stack">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Platform</th>
                  <th>Owner</th>
                  <th>Scheduled</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredPosts.map((post) => {
                  const plat = CONTENT_PLATFORMS.find((p) => p.id === post.platform) || CONTENT_PLATFORMS[0];
                  const st = getStatusChipMeta(post.status);
                  return (
                    <tr key={post.id}>
                      <td data-label="Title" data-card-primary><b>{post.title}</b></td>
                      <td data-label="Platform">
                        <span style={{ padding: '3px 9px', borderRadius: '6px', fontSize: '0.76rem', fontWeight: 700, color: plat.color, background: plat.bg }}>{plat.name}</span>
                      </td>
                      <td data-label="Owner">{post.assigned_to || 'Unassigned'}</td>
                      <td data-label="Scheduled">{formatDisplayDate(post.scheduled_date)} · {formatDisplayTime12h(post.scheduled_time, '10:00 AM')}</td>
                      <td data-label="Status">
                        <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700, color: st.color, background: st.bg, border: `1px solid ${st.border}` }}>{st.label}</span>
                      </td>
                      <td data-label="Actions" data-card-actions style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '4px' }}>
                          <button type="button" className="btn sm primary" onClick={() => handleQuickCopy(post)}>Copy</button>
                          <button type="button" className="btn sm" aria-label={`Edit ${post.title}`} onClick={() => openEditModal(post)}><Icon name="edit" size={13} /></button>
                          <button type="button" className="btn sm danger" aria-label={`Delete ${post.title}`} onClick={() => handleDeletePost(post.id, post.title)}><Icon name="trash" size={13} /></button>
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

      {/* Create / Edit Post Modal */}
      <Modal isOpen={showModal} onClose={() => { if (!saving) setShowModal(false); }} disableClose={saving} maxWidth="580px" zIndex={9999} ariaLabel={formData.id ? 'Edit Content Post' : 'Plan New Content Post'}>
        <div className="modal-head">
          <h3>{formData.id ? 'Edit Content Post' : 'Plan New Content Post'}</h3>
          <button className="btn close-btn" type="button" aria-label="Close" onClick={() => setShowModal(false)}>×</button>
        </div>
        <form onSubmit={handleSavePost}>
          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <div className="fld">
              <label htmlFor="cp-title">Post Title *</label>
              <input id="cp-title" type="text" className="input" required value={formData.title} onChange={(e) => setFormData({ ...formData, title: e.target.value })} placeholder="e.g. Admissions Open for Tally Prime & GST" />
            </div>
            <div className="responsive-two-col">
              <div className="fld">
                <label htmlFor="cp-platform">Platform *</label>
                <select id="cp-platform" className="select" value={formData.platform} onChange={(e) => setFormData({ ...formData, platform: e.target.value })}>
                  {CONTENT_PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="fld">
                <label htmlFor="cp-status">Workflow Stage</label>
                <select id="cp-status" className="select" value={formData.status} onChange={(e) => setFormData({ ...formData, status: e.target.value })}>
                  {CONTENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            </div>
            <div className="responsive-two-col">
              <div className="fld">
                <label htmlFor="cp-date">Scheduled Date</label>
                <input id="cp-date" type="date" className="input" value={formData.scheduled_date} onChange={(e) => setFormData({ ...formData, scheduled_date: e.target.value })} />
              </div>
              <div className="fld">
                <label htmlFor="cp-time">Time (12-hr AM/PM)</label>
                <input id="cp-time" type="text" className="input" value={formData.scheduled_time} onChange={(e) => setFormData({ ...formData, scheduled_time: e.target.value })} placeholder="10:00 AM" />
              </div>
            </div>
            <div className="fld">
              <label htmlFor="cp-owner">Owner / Assigned To</label>
              <input id="cp-owner" list="cp-owner-list" className="input" value={formData.assigned_to} onChange={(e) => setFormData({ ...formData, assigned_to: e.target.value })} placeholder="Social media manager name" />
              <datalist id="cp-owner-list">{ownerOptions.map((o) => <option key={o} value={o} />)}</datalist>
            </div>
            <div className="fld">
              <label htmlFor="cp-caption">Caption / Post Copy</label>
              <textarea id="cp-caption" className="input" rows={4} value={formData.caption} onChange={(e) => setFormData({ ...formData, caption: e.target.value })} placeholder="Post hook, course highlights, and details..." />
            </div>
            <div className="responsive-two-col">
              <div className="fld">
                <label htmlFor="cp-cta">Call to Action (CTA)</label>
                <input id="cp-cta" type="text" className="input" value={formData.cta} onChange={(e) => setFormData({ ...formData, cta: e.target.value })} />
              </div>
              <div className="fld">
                <label htmlFor="cp-media">Creative / Media URL</label>
                <input id="cp-media" type="url" className="input" value={formData.media_url} onChange={(e) => setFormData({ ...formData, media_url: e.target.value })} placeholder="Canva or Drive link" />
              </div>
            </div>
            <div className="fld">
              <label htmlFor="cp-tags">Hashtags</label>
              <input id="cp-tags" type="text" className="input" value={formData.hashtags} onChange={(e) => setFormData({ ...formData, hashtags: e.target.value })} />
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setShowModal(false)}>Cancel</button>
            <button type="submit" className="btn primary" disabled={saving}>{saving ? 'Saving...' : 'Save Post'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
