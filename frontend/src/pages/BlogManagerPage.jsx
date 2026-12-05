import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import api from '../services/api';
import Icon from '../components/Icons';
import ConfirmDialog from '../components/ConfirmDialog';

const BLOG_CATEGORIES = [
  'Career Guide',
  'IT & Programming',
  'Accounting & GST',
  'Data Analytics & AI',
  'Spoken English',
  'Beauty & Vocational',
  'Institute Updates'
];

const CATEGORY_COLORS = {
  'Career Guide': { color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
  'IT & Programming': { color: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe' },
  'Accounting & GST': { color: '#0f766e', bg: '#f0fdfa', border: '#99f6e4' },
  'Data Analytics & AI': { color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' },
  'Spoken English': { color: '#be185d', bg: '#fdf2f8', border: '#fbcfe8' },
  'Beauty & Vocational': { color: '#c2410c', bg: '#fff7ed', border: '#fed7aa' },
  'Institute Updates': { color: '#334155', bg: '#f1f5f9', border: '#cbd5e1' }
};

const LIVE_BLOG_BASE_URL = 'https://lbstimn.com/blog/';

function slugifyTitle(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180);
}

function formatDateTime(value) {
  if (!value) return '—';
  const normalized = String(value).trim().replace(' ', 'T');
  const dt = new Date(normalized);
  if (Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function toDateTimeLocalInput(value) {
  if (!value) return '';
  const str = String(value).trim().replace(' ', 'T');
  const match = str.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/);
  if (match) return match[1];
  const dt = new Date(str);
  if (Number.isNaN(dt.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function isScheduledPost(post) {
  if (!post || post.status !== 'Published' || !post.published_at) return false;
  const dt = new Date(String(post.published_at).trim().replace(' ', 'T'));
  if (Number.isNaN(dt.getTime())) return false;
  return dt.getTime() > Date.now();
}

function sanitizePreviewHtml(rawHtml) {
  return String(rawHtml || '')
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

export default function BlogManagerPage({ user, onToast }) {
  const defaultAuthor = useMemo(
    () => (user?.name || user?.fullName || user?.username || 'LBSTI Academic Team').trim(),
    [user]
  );

  const [posts, setPosts] = useState([]);
  const [counts, setCounts] = useState({ total: 0, published: 0, draft: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  // Create / Edit modal state
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [slugEditedManually, setSlugEditedManually] = useState(false);
  const [editorTab, setEditorTab] = useState('write'); // 'write' | 'preview'
  const [coverPreviewError, setCoverPreviewError] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const contentRef = useRef(null);

  const [formData, setFormData] = useState({
    id: null,
    title: '',
    slug: '',
    category: 'Career Guide',
    author_name: defaultAuthor,
    tags: '',
    cover_image_url: '',
    excerpt: '',
    content: '',
    status: 'Draft',
    published_at: ''
  });

  // Delete confirm dialog state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadBlogs = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await api.getBlogs();
      const list = Array.isArray(res?.posts) ? res.posts : [];
      setPosts(list);
      setCounts(
        res?.counts || {
          total: list.length,
          published: list.filter((p) => p.status === 'Published').length,
          draft: list.filter((p) => p.status !== 'Published').length
        }
      );
    } catch (err) {
      const msg = err?.message || 'Failed to load website blog articles.';
      setLoadError(msg);
      if (onToast) onToast(msg, true);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadBlogs();
  }, [loadBlogs]);

  const computedCounts = useMemo(() => {
    if (posts.length === 0 && counts.total === 0) return counts;
    const published = posts.filter((p) => p.status === 'Published').length;
    const draft = posts.filter((p) => p.status !== 'Published').length;
    return { total: posts.length, published, draft };
  }, [posts, counts]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posts.filter((post) => {
      if (statusFilter !== 'All' && post.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = [
        post.title,
        post.slug,
        post.category,
        post.author_name,
        post.tags,
        post.excerpt
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [posts, statusFilter, searchQuery]);

  const openCreateModal = () => {
    setFormData({
      id: null,
      title: '',
      slug: '',
      category: 'Career Guide',
      author_name: defaultAuthor,
      tags: '',
      cover_image_url: '',
      excerpt: '',
      content: '',
      status: 'Published',
      published_at: ''
    });
    setSlugEditedManually(false);
    setEditorTab('write');
    setCoverPreviewError(false);
    setShowModal(true);
  };

  const openEditModal = (post) => {
    setFormData({
      id: post.id,
      title: post.title || '',
      slug: post.slug || '',
      category: post.category || 'Career Guide',
      author_name: post.author_name || defaultAuthor,
      tags: post.tags || '',
      cover_image_url: post.cover_image_url || '',
      excerpt: (post.excerpt || '').slice(0, 300),
      content: post.content || '',
      status: post.status === 'Published' ? 'Published' : 'Draft',
      published_at: toDateTimeLocalInput(post.published_at)
    });
    setSlugEditedManually(true);
    setEditorTab('write');
    setCoverPreviewError(false);
    setShowModal(true);
  };

  const closeModal = () => {
    if (saving) return;
    setShowModal(false);
  };

  const handleTitleChange = (val) => {
    setFormData((prev) => ({
      ...prev,
      title: val,
      slug: !slugEditedManually ? slugifyTitle(val) : prev.slug
    }));
  };

  const handleSlugChange = (val) => {
    setSlugEditedManually(true);
    setFormData((prev) => ({
      ...prev,
      slug: slugifyTitle(val)
    }));
  };

  const insertFormatting = (tagType) => {
    const el = contentRef.current;
    const current = formData.content || '';
    if (!el) {
      const fallbackSnippets = {
        h3: '\n<h3>Section Heading</h3>\n',
        strong: '<strong>Important text</strong>',
        ul: '\n<ul>\n  <li>Key point one</li>\n  <li>Key point two</li>\n</ul>\n',
        p: '\n<p>Write your paragraph here.</p>\n'
      };
      setFormData((prev) => ({ ...prev, content: current + (fallbackSnippets[tagType] || '') }));
      return;
    }

    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const selected = current.slice(start, end);

    let replacement = '';
    if (tagType === 'h3') {
      replacement = `<h3>${selected || 'Section Heading'}</h3>`;
    } else if (tagType === 'strong') {
      replacement = `<strong>${selected || 'Bold text'}</strong>`;
    } else if (tagType === 'p') {
      replacement = `<p>${selected || 'Write your paragraph here.'}</p>`;
    } else if (tagType === 'ul') {
      if (selected.trim()) {
        const items = selected
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => `  <li>${line}</li>`)
          .join('\n');
        replacement = `<ul>\n${items}\n</ul>`;
      } else {
        replacement = `<ul>\n  <li>First key point</li>\n  <li>Second key point</li>\n</ul>`;
      }
    }

    const nextValue = current.slice(0, start) + replacement + current.slice(end);
    setFormData((prev) => ({ ...prev, content: nextValue }));

    requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + replacement.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  };

  const handleSaveArticle = async (e) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      if (onToast) onToast('Article title is required.', true);
      return;
    }
    if (!formData.content.trim()) {
      if (onToast) onToast('Article content is required.', true);
      return;
    }

    setSaving(true);
    const payload = {
      title: formData.title.trim(),
      slug: (formData.slug || slugifyTitle(formData.title)).trim(),
      category: formData.category || 'Career Guide',
      author_name: formData.author_name.trim() || defaultAuthor,
      tags: formData.tags.trim(),
      cover_image_url: formData.cover_image_url.trim(),
      excerpt: formData.excerpt.trim().slice(0, 300),
      content: formData.content.trim(),
      status: formData.status,
      published_at: formData.published_at ? formData.published_at.replace('T', ' ') : ''
    };

    const scheduledInFuture =
      payload.status === 'Published' &&
      formData.published_at &&
      new Date(formData.published_at).getTime() > Date.now();

    try {
      if (formData.id) {
        await api.updateBlog(formData.id, payload);
        if (onToast) {
          onToast(
            scheduledInFuture
              ? `Article updated & scheduled to go live on ${formatDateTime(payload.published_at)}.`
              : 'Article updated successfully.'
          );
        }
      } else {
        await api.createBlog(payload);
        if (onToast) {
          onToast(
            scheduledInFuture
              ? `Article scheduled to auto-publish on ${formatDateTime(payload.published_at)}!`
              : payload.status === 'Published'
                ? 'Article published live to lbstimn.com/blog/!'
                : 'Article saved as Draft.'
          );
        }
      }
      setShowModal(false);
      await loadBlogs();
    } catch (err) {
      if (onToast) onToast(err?.message || 'Failed to save article.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickToggleStatus = async (post) => {
    if (togglingId) return;
    const nextStatus = post.status === 'Published' ? 'Draft' : 'Published';
    setTogglingId(post.id);
    try {
      const res = await api.updateBlog(post.id, { status: nextStatus });
      const updated = res?.post;
      setPosts((prev) =>
        prev.map((item) =>
          String(item.id) === String(post.id)
            ? (updated || { ...item, status: nextStatus })
            : item
        )
      );
      if (onToast) {
        onToast(
          nextStatus === 'Published'
            ? `"${post.title}" is now live on lbstimn.com/blog/.`
            : `"${post.title}" moved to Drafts.`
        );
      }
    } catch (err) {
      if (onToast) onToast(err?.message || 'Failed to update article status.', true);
    } finally {
      setTogglingId(null);
    }
  };

  const confirmDeleteArticle = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await api.deleteBlog(deleteTarget.id);
      if (onToast) onToast(`Deleted "${deleteTarget.title}".`);
      setDeleteTarget(null);
      await loadBlogs();
    } catch (err) {
      if (onToast) onToast(err?.message || 'Failed to delete article.', true);
    } finally {
      setDeleting(false);
    }
  };

  const previewSlug = formData.slug || slugifyTitle(formData.title) || 'your-article-slug';

  return (
    <div className="blog-manager-page" style={{ paddingBottom: '3rem' }}>
      {/* Page Header */}
      <div className="page-head" style={{ marginBottom: '1.25rem' }}>
        <div>
          <h2>Website Blog Manager</h2>
          <p>
            Publish, edit, and manage career guides and institute updates live on{' '}
            <a
              href={LIVE_BLOG_BASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#2563eb', fontWeight: 600 }}
            >
              lbstimn.com/blog/
            </a>
            .
          </p>
        </div>
        <div className="controls">
          <a
            href={LIVE_BLOG_BASE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn"
            style={{ textDecoration: 'none' }}
          >
            View Live Blog ↗
          </a>
          <button
            className="btn"
            type="button"
            onClick={loadBlogs}
            disabled={loading}
            title="Refresh articles"
          >
            <span className={`ic ${loading ? 'spin' : ''}`}>
              <Icon name="refresh" size={16} />
            </span>
            Refresh
          </button>
          <button
            className="btn primary"
            type="button"
            onClick={openCreateModal}
          >
            <span className="ic">
              <Icon name="plus" size={16} />
            </span>
            + New Article
          </button>
        </div>
      </div>

      {/* Top KPI Strip */}
      <div
        className="stats"
        style={{
          marginBottom: '1.25rem',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))'
        }}
      >
        <div className="card stat">
          <div className="stat-top">
            <span className="stat-ico">
              <Icon name="document" size={20} />
            </span>
            <span className="stat-label">Total Articles</span>
          </div>
          <div className="stat-val">{computedCounts.total}</div>
          <div className="stat-sub">All career guides &amp; updates</div>
        </div>

        <div className="card stat">
          <div className="stat-top">
            <span className="stat-ico" style={{ color: '#16a34a' }}>
              <Icon name="check" size={20} />
            </span>
            <span className="stat-label">Published (Live)</span>
          </div>
          <div className="stat-val" style={{ color: '#16a34a' }}>
            {computedCounts.published}
          </div>
          <div className="stat-sub">Visible on lbstimn.com/blog/</div>
        </div>

        <div className="card stat">
          <div className="stat-top">
            <span className="stat-ico" style={{ color: '#d97706' }}>
              <Icon name="edit" size={20} />
            </span>
            <span className="stat-label">Drafts</span>
          </div>
          <div className="stat-val" style={{ color: '#d97706' }}>
            {computedCounts.draft}
          </div>
          <div className="stat-sub">Unpublished articles in progress</div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="card section" style={{ margin: '0 0 1.25rem 0', padding: '1rem 1.25rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.85rem'
          }}
        >
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', flex: 1 }}>
            <div className="search" style={{ maxWidth: '380px' }}>
              <span className="si">
                <Icon name="search" size={16} />
              </span>
              <input
                type="search"
                className="input"
                placeholder="Search title, slug, category, tags, author..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {['All', 'Published', 'Draft'].map((st) => {
                const count =
                  st === 'All'
                    ? computedCounts.total
                    : st === 'Published'
                      ? computedCounts.published
                      : computedCounts.draft;
                const active = statusFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    className={`btn sm ${active ? 'primary' : ''}`}
                    onClick={() => setStatusFilter(st)}
                  >
                    {st} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ fontSize: '0.84rem', color: '#64748b' }}>
            Showing <strong>{filteredPosts.length}</strong> of <strong>{posts.length}</strong> articles
          </div>
        </div>
      </div>

      {/* Articles Table */}
      <div className="card section" style={{ margin: 0, padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '3.5rem', textAlign: 'center', color: '#64748b' }}>
            <div className="spinner" style={{ margin: '0 auto 0.65rem' }} />
            <span>Loading blog articles...</span>
          </div>
        ) : loadError ? (
          <div role="alert" style={{ padding: '2.5rem', textAlign: 'center', color: '#b91c1c' }}>
            <p style={{ marginBottom: '0.75rem' }}>{loadError}</p>
            <button type="button" className="btn" onClick={loadBlogs}>
              Retry
            </button>
          </div>
        ) : filteredPosts.length === 0 ? (
          <div style={{ padding: '3.5rem', textAlign: 'center', color: '#64748b' }}>
            <p style={{ marginBottom: '0.85rem' }}>
              {posts.length === 0
                ? 'No blog articles yet. Click "+ New Article" to publish your first guide.'
                : 'No articles match the current search or status filter.'}
            </p>
            {posts.length > 0 ? (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('All');
                }}
              >
                Reset Filters
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={openCreateModal}>
                + New Article
              </button>
            )}
          </div>
        ) : (
          <div className="table-container">
            <table className="table mobile-card-stack blog-manager-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr
                  style={{
                    background: '#f8fafc',
                    borderBottom: '1.5px solid #e2e8f0',
                    textAlign: 'left',
                    fontSize: '0.82rem',
                    color: '#475569'
                  }}
                >
                  <th style={{ padding: '0.85rem 1rem' }}>Title &amp; Slug</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Category</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Author</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Status</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Updated</th>
                  <th style={{ padding: '0.85rem 1rem', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredPosts.map((post) => {
                  const catStyle = CATEGORY_COLORS[post.category] || CATEGORY_COLORS['Institute Updates'];
                  const isPublished = post.status === 'Published';
                  const isScheduled = isScheduledPost(post);
                  const liveUrl = `${LIVE_BLOG_BASE_URL}${encodeURIComponent(post.slug)}/`;

                  return (
                    <tr key={post.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td
                        data-label="Title & Slug"
                        data-card-primary
                        style={{
                          padding: '0.9rem 1rem',
                          whiteSpace: 'normal',
                          wordBreak: 'break-word',
                          overflowWrap: 'anywhere',
                          verticalAlign: 'middle'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.7rem' }}>
                          {post.cover_image_url && (
                            <img
                              src={post.cover_image_url}
                              alt=""
                              style={{
                                width: '48px',
                                height: '36px',
                                objectFit: 'cover',
                                borderRadius: '6px',
                                border: '1px solid #e2e8f0',
                                flexShrink: 0
                              }}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <b
                              style={{
                                color: '#0f172a',
                                display: 'block',
                                lineHeight: 1.38,
                                whiteSpace: 'normal',
                                overflowWrap: 'anywhere'
                              }}
                            >
                              {post.title}
                            </b>
                            <div
                              style={{
                                fontSize: '0.76rem',
                                color: '#64748b',
                                marginTop: '4px',
                                lineHeight: 1.35,
                                whiteSpace: 'normal',
                                wordBreak: 'break-word',
                                overflowWrap: 'anywhere'
                              }}
                            >
                              /blog/{post.slug}/
                            </div>
                          </div>
                        </div>
                      </td>

                      <td data-label="Category" style={{ padding: '0.9rem 1rem', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '3px 10px',
                            borderRadius: '999px',
                            fontSize: '0.76rem',
                            fontWeight: 700,
                            color: catStyle.color,
                            backgroundColor: catStyle.bg,
                            border: `1px solid ${catStyle.border}`,
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {post.category || 'Career Guide'}
                        </span>
                      </td>

                      <td data-label="Author" style={{ padding: '0.9rem 1rem', fontSize: '0.86rem', color: '#334155', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                        {post.author_name || 'LBSTI Academic Team'}
                      </td>

                      <td data-label="Status" style={{ padding: '0.9rem 1rem', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '3px 11px',
                            borderRadius: '999px',
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            color: isScheduled ? '#1d4ed8' : isPublished ? '#15803d' : '#b45309',
                            backgroundColor: isScheduled ? '#eff6ff' : isPublished ? '#f0fdf4' : '#fffbeb',
                            border: `1px solid ${isScheduled ? '#bfdbfe' : isPublished ? '#bbf7d0' : '#fde68a'}`
                          }}
                        >
                          <span
                            style={{
                              width: '6px',
                              height: '6px',
                              borderRadius: '50%',
                              background: isScheduled ? '#2563eb' : isPublished ? '#16a34a' : '#d97706'
                            }}
                          />
                          {isScheduled ? 'Scheduled' : isPublished ? 'Published' : 'Draft'}
                        </span>
                        {isScheduled && post.published_at && (
                          <div style={{ fontSize: '0.72rem', color: '#1e40af', marginTop: '3px' }}>
                            Go live: {formatDateTime(post.published_at)}
                          </div>
                        )}
                      </td>

                      <td data-label="Updated" style={{ padding: '0.9rem 1rem', fontSize: '0.84rem', color: '#475569', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>
                        {formatDateTime(post.updated_at || post.published_at || post.created_at)}
                      </td>

                      <td data-label="Actions" data-card-actions style={{ padding: '0.9rem 1rem', textAlign: 'right', verticalAlign: 'middle' }}>
                        <div style={{ display: 'inline-flex', gap: '0.4rem', flexWrap: 'nowrap', justifyContent: 'flex-end', alignItems: 'center' }}>
                          <button
                            type="button"
                            className="btn sm"
                            disabled={togglingId === post.id}
                            onClick={() => handleQuickToggleStatus(post)}
                            title={isPublished ? 'Move to Draft' : 'Publish Live'}
                            style={{
                              color: isPublished ? '#b45309' : '#15803d',
                              borderColor: isPublished ? '#fde68a' : '#bbf7d0',
                              background: isPublished ? '#fffbeb' : '#f0fdf4'
                            }}
                          >
                            {togglingId === post.id
                              ? 'Updating...'
                              : isPublished
                                ? 'Unpublish'
                                : 'Publish'}
                          </button>

                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => openEditModal(post)}
                            title="Edit article"
                          >
                            <span className="ic">
                              <Icon name="edit" size={13} />
                            </span>
                            Edit
                          </button>

                          {isPublished ? (
                            <a
                              href={liveUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn sm"
                              style={{ textDecoration: 'none', color: '#1d4ed8' }}
                              title={`Open ${liveUrl}`}
                            >
                              View Live ↗
                            </a>
                          ) : (
                            <button
                              type="button"
                              className="btn sm"
                              disabled
                              title="Publish this article first to view it live"
                              style={{ opacity: 0.5, cursor: 'not-allowed' }}
                            >
                              View Live ↗
                            </button>
                          )}

                          <button
                            type="button"
                            className="btn sm"
                            style={{ color: '#b91c1c' }}
                            onClick={() => setDeleteTarget(post)}
                            title="Delete article"
                          >
                            <span className="ic">
                              <Icon name="trash" size={13} />
                            </span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Article Modal */}
      {showModal && (
        <div className="modal-backdrop" onClick={closeModal}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="blog-modal-title"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '860px', width: '100%' }}
          >
            <div className="modal-head">
              <div>
                <h3 id="blog-modal-title">
                  {formData.id ? 'Edit Website Blog Article' : 'Publish New Website Article'}
                </h3>
                <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>
                  Live URL preview:{' '}
                  <code style={{ background: '#f1f5f9', padding: '1px 6px', borderRadius: '4px', color: '#0f172a' }}>
                    lbstimn.com/blog/{previewSlug}/
                  </code>
                </div>
              </div>
              <button type="button" className="btn close-btn" onClick={closeModal} aria-label="Close">
                ×
              </button>
            </div>

            <form onSubmit={handleSaveArticle}>
              <div className="modal-body">
                {/* Title */}
                <div>
                  <label className="label" htmlFor="blog-title-input">
                    Article Title *
                  </label>
                  <input
                    id="blog-title-input"
                    type="text"
                    className="input"
                    required
                    value={formData.title}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    placeholder="e.g. ADCA vs DIT: Which Computer Diploma Should You Choose?"
                  />
                </div>

                {/* Editable Slug */}
                <div>
                  <label className="label" htmlFor="blog-slug-input">
                    URL Slug
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.84rem', color: '#64748b', whiteSpace: 'nowrap' }}>
                      lbstimn.com/blog/
                    </span>
                    <input
                      id="blog-slug-input"
                      type="text"
                      className="input"
                      style={{ flex: 1, minWidth: '200px' }}
                      value={formData.slug}
                      onChange={(e) => handleSlugChange(e.target.value)}
                      placeholder="auto-generated-from-title"
                    />
                    <span style={{ fontSize: '0.84rem', color: '#64748b' }}>/</span>
                  </div>
                </div>

                {/* Category, Author, Status */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                  <div>
                    <label className="label" htmlFor="blog-category-select">
                      Category *
                    </label>
                    <select
                      id="blog-category-select"
                      className="select"
                      value={formData.category}
                      onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                    >
                      {BLOG_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="label" htmlFor="blog-author-input">
                      Author Name
                    </label>
                    <input
                      id="blog-author-input"
                      type="text"
                      className="input"
                      value={formData.author_name}
                      onChange={(e) => setFormData({ ...formData, author_name: e.target.value })}
                      placeholder="LBSTI Academic Team"
                    />
                  </div>

                  <div>
                    <label className="label" htmlFor="blog-status-select">
                      Status
                    </label>
                    <select
                      id="blog-status-select"
                      className="select"
                      value={formData.status}
                      onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    >
                      <option value="Published">Published (Live / Scheduled)</option>
                      <option value="Draft">Draft (Hidden from Website)</option>
                    </select>
                  </div>

                  <div>
                    <label className="label" htmlFor="blog-publish-at-input">
                      Publish Date &amp; Time (Schedule for Later)
                    </label>
                    <input
                      id="blog-publish-at-input"
                      type="datetime-local"
                      className="input"
                      value={formData.published_at}
                      onChange={(e) => setFormData({ ...formData, published_at: e.target.value })}
                    />
                    <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '3px' }}>
                      Optional: choose a future date/time with Status = Published to auto-publish automatically.
                    </div>
                  </div>
                </div>

                {/* Tags & Cover Image URL */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.75rem' }}>
                  <div>
                    <label className="label" htmlFor="blog-tags-input">
                      Tags (comma-separated)
                    </label>
                    <input
                      id="blog-tags-input"
                      type="text"
                      className="input"
                      value={formData.tags}
                      onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
                      placeholder="ADCA, Tally Prime, Career Guide, Malviya Nagar"
                    />
                  </div>

                  <div>
                    <label className="label" htmlFor="blog-cover-input">
                      Cover Image URL (Optional)
                    </label>
                    <input
                      id="blog-cover-input"
                      type="url"
                      className="input"
                      value={formData.cover_image_url}
                      onChange={(e) => {
                        setCoverPreviewError(false);
                        setFormData({ ...formData, cover_image_url: e.target.value });
                      }}
                      placeholder="https://lbstimn.com/images/blog-cover.jpg"
                    />
                  </div>
                </div>

                {/* Cover Image Live Preview */}
                {formData.cover_image_url.trim() !== '' && (
                  <div
                    style={{
                      padding: '0.65rem',
                      border: '1px solid #e2e8f0',
                      borderRadius: '8px',
                      background: '#f8fafc',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.85rem'
                    }}
                  >
                    {!coverPreviewError ? (
                      <img
                        src={formData.cover_image_url}
                        alt="Cover preview"
                        style={{
                          width: '120px',
                          height: '72px',
                          objectFit: 'cover',
                          borderRadius: '6px',
                          border: '1px solid #cbd5e1'
                        }}
                        onError={() => setCoverPreviewError(true)}
                      />
                    ) : (
                      <div style={{ fontSize: '0.82rem', color: '#b91c1c' }}>
                        Could not load image preview from this URL.
                      </div>
                    )}
                    <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
                      Cover image live preview
                    </div>
                  </div>
                )}

                {/* Short Excerpt */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label className="label" htmlFor="blog-excerpt-input">
                      Short Excerpt
                    </label>
                    <span
                      style={{
                        fontSize: '0.76rem',
                        color: formData.excerpt.length >= 285 ? '#b45309' : '#64748b',
                        fontWeight: 600
                      }}
                    >
                      {formData.excerpt.length} / 300 chars
                    </span>
                  </div>
                  <textarea
                    id="blog-excerpt-input"
                    className="input"
                    rows={2}
                    maxLength={300}
                    value={formData.excerpt}
                    onChange={(e) => setFormData({ ...formData, excerpt: e.target.value.slice(0, 300) })}
                    placeholder="Concise 1-2 sentence summary displayed on the blog listing card..."
                  />
                </div>

                {/* Article Content Editor with Toolbar & Live Preview Tab */}
                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '0.5rem',
                      marginBottom: '6px'
                    }}
                  >
                    <label className="label" htmlFor="blog-content-input" style={{ marginBottom: 0 }}>
                      Article Content *
                    </label>
                    <div style={{ display: 'flex', gap: '0.35rem' }}>
                      <button
                        type="button"
                        className={`btn sm ${editorTab === 'write' ? 'primary' : ''}`}
                        onClick={() => setEditorTab('write')}
                      >
                        Write HTML
                      </button>
                      <button
                        type="button"
                        className={`btn sm ${editorTab === 'preview' ? 'primary' : ''}`}
                        onClick={() => setEditorTab('preview')}
                      >
                        <span className="ic">
                          <Icon name="eye" size={13} />
                        </span>
                        Live Preview
                      </button>
                    </div>
                  </div>

                  {editorTab === 'write' ? (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          gap: '0.4rem',
                          flexWrap: 'wrap',
                          padding: '0.45rem 0.6rem',
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderBottom: 'none',
                          borderRadius: '8px 8px 0 0'
                        }}
                      >
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => insertFormatting('h3')}
                          title="Insert Heading <h3>"
                        >
                          + Heading &lt;h3&gt;
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => insertFormatting('strong')}
                          title="Wrap selection in <strong>"
                        >
                          <strong>B</strong> Bold &lt;strong&gt;
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => insertFormatting('ul')}
                          title="Insert Bullet List <ul><li>"
                        >
                          • Bullet List &lt;ul&gt;
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => insertFormatting('p')}
                          title="Insert Paragraph <p>"
                        >
                          ¶ Paragraph &lt;p&gt;
                        </button>
                      </div>
                      <textarea
                        ref={contentRef}
                        id="blog-content-input"
                        className="input"
                        rows={10}
                        required
                        value={formData.content}
                        onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                        placeholder="<p>Write your article content using clean HTML paragraphs, &lt;h3&gt; headings, and &lt;ul&gt;&lt;li&gt; lists...</p>"
                        style={{
                          borderRadius: '0 0 8px 8px',
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                          fontSize: '0.86rem',
                          lineHeight: 1.55
                        }}
                      />
                    </>
                  ) : (
                    <div
                      style={{
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        padding: '1.25rem',
                        background: '#ffffff',
                        minHeight: '240px',
                        maxHeight: '360px',
                        overflowY: 'auto'
                      }}
                    >
                      <div style={{ marginBottom: '0.75rem' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 10px',
                            borderRadius: '999px',
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            background: '#eff6ff',
                            color: '#1d4ed8'
                          }}
                        >
                          {formData.category}
                        </span>
                      </div>
                      <h2 style={{ margin: '0 0 0.4rem', fontSize: '1.35rem', color: '#0f172a' }}>
                        {formData.title || 'Untitled Article'}
                      </h2>
                      <div style={{ fontSize: '0.8rem', color: '#64748b', marginBottom: '1rem', paddingBottom: '0.65rem', borderBottom: '1px solid #f1f5f9' }}>
                        By <strong>{formData.author_name || defaultAuthor}</strong>
                      </div>
                      {formData.content.trim() ? (
                        <div
                          className="blog-preview-body"
                          style={{ color: '#334155', fontSize: '0.94rem', lineHeight: 1.7 }}
                          dangerouslySetInnerHTML={{ __html: sanitizePreviewHtml(formData.content) }}
                        />
                      ) : (
                        <p style={{ color: '#94a3b8', fontStyle: 'italic' }}>
                          Nothing to preview yet. Switch to "Write HTML" to add content.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn" onClick={closeModal} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn primary" disabled={saving}>
                  {saving
                    ? 'Saving...'
                    : formData.id
                      ? 'Save Changes'
                      : formData.status === 'Published'
                        ? 'Publish Article'
                        : 'Save Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        title="Delete Blog Article"
        message={
          deleteTarget
            ? `Are you sure you want to permanently delete "${deleteTarget.title}"? This will immediately remove it from lbstimn.com/blog/ if published.`
            : ''
        }
        confirmText={deleting ? 'Deleting...' : 'Delete Article'}
        danger
        onConfirm={confirmDeleteArticle}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
