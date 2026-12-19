import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import api from '../services/api';
import Icon from '../components/Icons';
import ConfirmDialog from '../components/ConfirmDialog';
import Modal from '../components/Modal';
import { TableSkeleton } from '../components/PageSkeleton';
import { formatDisplayDate } from '../utils/constants';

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

const BLOG_LAYOUTS = [
  { value: 'standard', label: 'Standard Editorial Article' },
  { value: 'guide-sidebar', label: 'Step-by-Step Guide Layout' },
  { value: 'comparison-wide', label: 'Wide Comparison Matrix' },
  { value: 'tutorial-steps', label: 'Practical Lab Tutorial' }
];

const BLOG_THEMES = [
  { value: 'lbsti-navy', label: 'LBSTI Navy & Gold', headerBg: '#0b1f3a', accentBg: '#d97706', softBg: '#eff6ff', accentText: '#1d4ed8' },
  { value: 'emerald-career', label: 'Emerald Career', headerBg: '#064e3b', accentBg: '#10b981', softBg: '#ecfdf5', accentText: '#047857' },
  { value: 'indigo-tech', label: 'Indigo Tech & AI', headerBg: '#1e1b4b', accentBg: '#3b82f6', softBg: '#eef2ff', accentText: '#4338ca' },
  { value: 'amber-accounting', label: 'Amber Accounting & GST', headerBg: '#78350f', accentBg: '#f59e0b', softBg: '#fffbeb', accentText: '#b45309' }
];

function wrapCanvasLines(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

async function generateLbstiCoverBlob({ title, category, excerpt, themePreset }) {
  const theme = BLOG_THEMES.find((t) => t.value === themePreset) || BLOG_THEMES[0];
  const width = 1200;
  const height = 420;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Rich navy/gold diagonal background gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#07142c');
  grad.addColorStop(0.55, theme.headerBg || '#0b1f3a');
  grad.addColorStop(1, '#17366e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Decorative geometric accents
  ctx.fillStyle = 'rgba(251, 191, 36, 0.10)';
  ctx.beginPath();
  ctx.arc(1055, 95, 165, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.beginPath();
  ctx.arc(980, 345, 115, 0, Math.PI * 2);
  ctx.fill();

  // Gold top accent stripe
  const goldGrad = ctx.createLinearGradient(0, 0, width, 0);
  goldGrad.addColorStop(0, '#f59e0b');
  goldGrad.addColorStop(1, '#fbbf24');
  ctx.fillStyle = goldGrad;
  ctx.fillRect(0, 0, width, 8);

  // Category Pill
  const catText = `${String(category || 'Career Guide').toUpperCase()}  •  LBSTI MALVIYA NAGAR`;
  ctx.font = '700 18px "Manrope", "Segoe UI", sans-serif';
  const pillW = Math.min(540, ctx.measureText(catText).width + 44);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.18)';
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(64, 52, pillW, 42, 21);
  } else {
    ctx.rect(64, 52, pillW, 42);
  }
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fde68a';
  ctx.fillText(catText, 86, 79);

  // Headline
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 44px "Manrope", "Segoe UI", sans-serif';
  const headLines = wrapCanvasLines(ctx, title || 'Career & Practical Skill Guide', 1020, 2);
  headLines.forEach((ln, idx) => {
    ctx.fillText(ln, 64, 155 + idx * 56);
  });

  // Excerpt subline
  const subStartY = 165 + headLines.length * 56;
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 22px "Manrope", "Segoe UI", sans-serif';
  const subLines = wrapCanvasLines(
    ctx,
    excerpt || 'Practical 1:1 lab training insights from Lal Bahadur Shastri Training Institute, South Delhi.',
    1000,
    2
  );
  subLines.forEach((ln, idx) => {
    ctx.fillText(ln, 64, subStartY + idx * 32);
  });

  // Bottom footer bar
  ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.fillRect(64, 344, 1072, 1.5);
  ctx.fillStyle = '#93c5fd';
  ctx.font = '700 18px "Manrope", "Segoe UI", sans-serif';
  ctx.fillText('Lal Bahadur Shastri Training Institute (Est. 1990)  •  lbstimn.com/blog/', 64, 382);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 18px "Manrope", "Segoe UI", sans-serif';
  ctx.fillText('South Delhi Career Guide', 915, 382);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve({ blob, dataUrl: canvas.toDataURL('image/png') });
      else reject(new Error('Failed to generate Canvas image.'));
    }, 'image/png', 0.92);
  });
}

function slugifyTitle(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180);
}

function formatDateTime(value) {
  return formatDisplayDate(value, '—');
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

export default function BlogManagerPage({ user, onToast, quickAction = null, onConsumeQuickAction = null }) {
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
  const [uploadingCover, setUploadingCover] = useState(false);
  const [generatingCover, setGeneratingCover] = useState(false);
  const [inlineImgModal, setInlineImgModal] = useState({ open: false, url: '', alt: '', caption: '', uploading: false });
  const [togglingId, setTogglingId] = useState(null);
  const contentRef = useRef(null);
  const coverUploadInputRef = useRef(null);
  const inlineImgInputRef = useRef(null);

  const [formData, setFormData] = useState({
    id: null,
    title: '',
    slug: '',
    category: 'Career Guide',
    author_name: defaultAuthor,
    tags: '',
    cover_image_url: '',
    cover_alt: '',
    layout_type: 'standard',
    theme_preset: 'lbsti-navy',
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
    const totalViews = posts.reduce((s, p) => s + Number(p.view_count || 0), 0);
    const totalLeads = posts.reduce((s, p) => s + Number(p.leads_count || 0), 0);
    return { total: posts.length, published, draft, totalViews, totalLeads };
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
      cover_alt: '',
      layout_type: 'standard',
      theme_preset: 'lbsti-navy',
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
      cover_alt: post.cover_alt || '',
      layout_type: post.layout_type || 'standard',
      theme_preset: post.theme_preset || 'lbsti-navy',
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

  useEffect(() => {
    if (quickAction?.type === 'blog') {
      openCreateModal();
      if (onConsumeQuickAction) onConsumeQuickAction();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction]);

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

  const insertHtmlAtCursor = (snippetOrBuilder) => {
    const el = contentRef.current;
    const rawStart = el ? el.selectionStart : null;
    const rawEnd = el ? el.selectionEnd : null;
    let nextCursor = null;

    setFormData((prev) => {
      const current = prev.content || '';
      const start = rawStart !== null && rawStart !== undefined ? Math.min(rawStart, current.length) : current.length;
      const end = rawEnd !== null && rawEnd !== undefined ? Math.min(rawEnd, current.length) : current.length;
      const inserted = typeof snippetOrBuilder === 'function'
        ? snippetOrBuilder(current.slice(start, end))
        : snippetOrBuilder;
      nextCursor = start + inserted.length;
      return {
        ...prev,
        content: current.slice(0, start) + inserted + current.slice(end)
      };
    });

    if (el) {
      requestAnimationFrame(() => {
        el.focus();
        if (nextCursor !== null) {
          const safePos = Math.min(nextCursor, el.value.length);
          el.setSelectionRange(safePos, safePos);
        }
      });
    }
  };

  const handleCoverFileUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      if (onToast) onToast('Cover image must be 3 MB or less (JPG, PNG, or WebP).', true);
      return;
    }
    setUploadingCover(true);
    try {
      const res = await api.uploadBlogImage(file, file.name);
      if (res?.url) {
        setCoverPreviewError(false);
        setFormData((prev) => ({
          ...prev,
          cover_image_url: res.url,
          cover_alt: prev.cover_alt || `${prev.title || 'LBSTI article'} cover banner`
        }));
        if (onToast) onToast('Cover image uploaded and linked.');
      }
    } catch (err) {
      if (onToast) onToast(err?.message || 'Failed to upload cover image.', true);
    } finally {
      setUploadingCover(false);
    }
  };

  const handleAutoGenerateCover = async () => {
    if (!formData.title.trim()) {
      if (onToast) onToast('Enter an Article Title first to generate a custom LBSTI cover banner.', true);
      return;
    }
    setGeneratingCover(true);
    try {
      const { blob, dataUrl } = await generateLbstiCoverBlob({
        title: formData.title,
        category: formData.category,
        excerpt: formData.excerpt,
        themePreset: formData.theme_preset
      });
      const slugPart = slugifyTitle(formData.slug || formData.title) || 'article';
      let finalUrl = dataUrl;
      try {
        const uploaded = await api.uploadBlogImage(blob, `lbsti-${slugPart}-cover.png`);
        if (uploaded?.url) finalUrl = uploaded.url;
      } catch {
        // Fallback to PNG data URL if local offline dev server does not run PHP
      }
      setCoverPreviewError(false);
      setFormData((prev) => ({
        ...prev,
        cover_image_url: finalUrl,
        cover_alt: prev.cover_alt || `${prev.title} — Lal Bahadur Shastri Training Institute guide`
      }));
      if (onToast) onToast('1200×420 LBSTI navy/gold cover banner generated.');
    } catch (err) {
      if (onToast) onToast(err?.message || 'Unable to generate cover banner.', true);
    } finally {
      setGeneratingCover(false);
    }
  };

  const handleInlineImageUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      if (onToast) onToast('Image must be 3 MB or less (JPG, PNG, or WebP).', true);
      return;
    }
    setInlineImgModal((prev) => ({ ...prev, uploading: true }));
    try {
      const res = await api.uploadBlogImage(file, file.name);
      if (res?.url) {
        setInlineImgModal((prev) => ({
          ...prev,
          url: res.url,
          alt: prev.alt || file.name.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' '),
          uploading: false
        }));
        if (onToast) onToast('Inline image uploaded.');
      }
    } catch (err) {
      setInlineImgModal((prev) => ({ ...prev, uploading: false }));
      if (onToast) onToast(err?.message || 'Failed to upload inline image.', true);
    }
  };

  const handleConfirmInlineImage = (e) => {
    e.preventDefault();
    const imgUrl = inlineImgModal.url.trim();
    const imgAlt = inlineImgModal.alt.trim();
    const caption = inlineImgModal.caption.trim();
    if (!imgUrl) {
      if (onToast) onToast('Please upload an image or paste an image URL.', true);
      return;
    }
    if (!imgAlt) {
      if (onToast) onToast('SEO Alt Text is required for accessibility and Google Image search.', true);
      return;
    }
    const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const figHtml = `\n<figure class="blog-figure">\n  <img src="${escAttr(imgUrl)}" alt="${escAttr(imgAlt)}" loading="lazy" />\n${caption ? `  <figcaption>${escAttr(caption)}</figcaption>\n` : ''}</figure>\n`;
    insertHtmlAtCursor(figHtml);
    setInlineImgModal({ open: false, url: '', alt: '', caption: '', uploading: false });
  };

  const insertFormatting = (tagType) => {
    insertHtmlAtCursor((selected) => {
      if (tagType === 'h3') {
        return `<h3>${selected || 'Section Heading'}</h3>`;
      }
      if (tagType === 'strong') {
        return `<strong>${selected || 'Bold text'}</strong>`;
      }
      if (tagType === 'p') {
        return `<p>${selected || 'Write your paragraph here.'}</p>`;
      }
      if (tagType === 'ul') {
        if (selected.trim()) {
          const items = selected
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => `  <li>${line}</li>`)
            .join('\n');
          return `<ul>\n${items}\n</ul>`;
        }
        return `<ul>\n  <li>First key point</li>\n  <li>Second key point</li>\n</ul>`;
      }
      if (tagType === 'checklist') {
        return `\n<ul class="blog-checklist" data-checklist="true">\n  <li><label><input type="checkbox" /> <span>Verify eligibility &amp; career path goals</span></label></li>\n  <li><label><input type="checkbox" /> <span>Attend free 1:1 practical lab demo at LBSTI Malviya Nagar</span></label></li>\n  <li><label><input type="checkbox" /> <span>Review complete syllabus &amp; installment schedule</span></label></li>\n</ul>\n`;
      }
      if (tagType === 'callout') {
        return `\n<div class="blog-callout">\n  <h4>LBSTI Faculty Tip</h4>\n  <p>${selected || 'Practice each exercise in a real 1:1 computer lab to retain shortcuts and build interview speed.'}</p>\n</div>\n`;
      }
      if (tagType === 'code') {
        return `\n<div class="blog-code-block">\n  <div class="blog-code-head">\n    <span>Formula / Command Example</span>\n    <button type="button" class="blog-code-copy">Copy</button>\n  </div>\n  <pre><code>${selected || '=VLOOKUP(A2, Sheet2!A:D, 3, FALSE)'}</code></pre>\n</div>\n`;
      }
      if (tagType === 'faq') {
        return `\n<div class="blog-faqs">\n  <details class="cd-details">\n    <summary>Is practical 1:1 lab training included in this course?</summary>\n    <div class="cd-details-body">Yes! Every LBSTI student gets an individual workstation with step-by-step mentor guidance at Malviya Nagar campus.</div>\n  </details>\n</div>\n`;
      }
      if (tagType === 'quiz') {
        return `\n<div class="blog-quiz-box" data-answer="1">\n  <div class="blog-quiz-q">Quick Quiz: Which shortcut opens Company Selection in Tally Prime?</div>\n  <div class="blog-quiz-options">\n    <button type="button" class="blog-quiz-opt" data-opt="0">Ctrl + S</button>\n    <button type="button" class="blog-quiz-opt" data-opt="1">Alt + F3</button>\n    <button type="button" class="blog-quiz-opt" data-opt="2">F12</button>\n  </div>\n  <div class="blog-quiz-feedback"></div>\n</div>\n`;
      }
      if (tagType === 'table') {
        return `\n<div class="blog-table-wrap">\n  <table class="blog-table">\n    <thead>\n      <tr><th>Feature</th><th>Track A</th><th>Track B</th></tr>\n    </thead>\n    <tbody>\n      <tr><td>Duration</td><td>6 Months</td><td>12 Months</td></tr>\n      <tr><td>Core Focus</td><td>Accounting &amp; GST</td><td>Full-Stack &amp; Analytics</td></tr>\n      <tr><td>1:1 Lab Practice</td><td>Included</td><td>Included</td></tr>\n    </tbody>\n  </table>\n</div>\n`;
      }
      return selected;
    });
  };

  const handlePreviewInteraction = (e) => {
    const checkbox = e.target.closest?.('.blog-checklist input[type="checkbox"]');
    if (checkbox) {
      const li = checkbox.closest('li');
      if (li) li.classList.toggle('is-checked', checkbox.checked);
      return;
    }
    const copyBtn = e.target.closest?.('.blog-code-copy');
    if (copyBtn) {
      const block = copyBtn.closest('.blog-code-block');
      const code = block?.querySelector('pre code')?.textContent || '';
      if (code && navigator.clipboard) {
        navigator.clipboard.writeText(code).catch(() => {});
        const prevText = copyBtn.textContent;
        copyBtn.textContent = 'Copied!';
        setTimeout(() => { copyBtn.textContent = prevText; }, 1400);
      }
      return;
    }
    const quizBtn = e.target.closest?.('.blog-quiz-opt');
    if (quizBtn) {
      const box = quizBtn.closest('.blog-quiz-box');
      if (!box) return;
      const correctIdx = String(box.getAttribute('data-answer') ?? '0');
      const chosenIdx = String(quizBtn.getAttribute('data-opt') ?? '');
      box.querySelectorAll('.blog-quiz-opt').forEach((btn) => {
        btn.classList.remove('is-correct', 'is-wrong');
        if (String(btn.getAttribute('data-opt')) === correctIdx) btn.classList.add('is-correct');
      });
      const fb = box.querySelector('.blog-quiz-feedback');
      if (chosenIdx === correctIdx) {
        quizBtn.classList.add('is-correct');
        if (fb) fb.textContent = 'Correct! Great job.';
      } else {
        quizBtn.classList.add('is-wrong');
        if (fb) fb.textContent = 'Not quite — the highlighted green answer is correct.';
      }
    }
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
      cover_alt: formData.cover_alt.trim(),
      layout_type: formData.layout_type || 'standard',
      theme_preset: formData.theme_preset || 'lbsti-navy',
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

      {/* Compact 1-Row KPI Strip */}
      <div className="compact-kpi-strip" role="region" aria-label="Blog summary">
        <button
          type="button"
          className="compact-kpi-chip"
          onClick={() => setStatusFilter('All')}
          style={statusFilter === 'All' ? { borderColor: '#2563eb', background: '#eff6ff' } : undefined}
        >
          <div className="ck-meta">
            <div className="ck-label">Total Articles</div>
            <div className="ck-val">{computedCounts.total}</div>
            <div className="ck-sub">Career guides &amp; updates</div>
          </div>
          <span className="ck-ico"><Icon name="document" size={16} /></span>
        </button>

        <button
          type="button"
          className="compact-kpi-chip"
          onClick={() => setStatusFilter('Published')}
          style={statusFilter === 'Published' ? { borderColor: '#16a34a', background: '#f0fdf4' } : undefined}
        >
          <div className="ck-meta">
            <div className="ck-label">Published (Live)</div>
            <div className="ck-val" style={{ color: '#16a34a' }}>{computedCounts.published}</div>
            <div className="ck-sub">Visible on lbstimn.com/blog/</div>
          </div>
          <span className="ck-ico" style={{ background: '#f0fdf4', color: '#16a34a' }}><Icon name="check" size={16} /></span>
        </button>

        <button
          type="button"
          className="compact-kpi-chip"
          onClick={() => setStatusFilter('Draft')}
          style={statusFilter === 'Draft' ? { borderColor: '#d97706', background: '#fffbeb' } : undefined}
        >
          <div className="ck-meta">
            <div className="ck-label">Drafts</div>
            <div className="ck-val" style={{ color: '#d97706' }}>{computedCounts.draft}</div>
            <div className="ck-sub">In progress</div>
          </div>
          <span className="ck-ico" style={{ background: '#fffbeb', color: '#d97706' }}><Icon name="edit" size={16} /></span>
        </button>

        <div className="compact-kpi-chip" style={{ cursor: 'default' }}>
          <div className="ck-meta">
            <div className="ck-label">Total Views</div>
            <div className="ck-val" style={{ color: '#1d4ed8' }}>{loading ? '—' : Number(computedCounts.totalViews || 0).toLocaleString('en-IN')}</div>
            <div className="ck-sub">Public article reads</div>
          </div>
          <span className="ck-ico" style={{ background: '#eff6ff', color: '#1d4ed8' }}><Icon name="eye" size={16} /></span>
        </div>

        <div className="compact-kpi-chip" style={{ cursor: 'default' }}>
          <div className="ck-meta">
            <div className="ck-label">Blog Leads</div>
            <div className="ck-val" style={{ color: '#0f766e' }}>{loading ? '—' : Number(computedCounts.totalLeads || 0).toLocaleString('en-IN')}</div>
            <div className="ck-sub">Attributed enquiries</div>
          </div>
          <span className="ck-ico" style={{ background: '#f0fdfa', color: '#0f766e' }}><Icon name="users" size={16} /></span>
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
          <TableSkeleton rows={6} cols={6} />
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
                  <th style={{ padding: '0.85rem 1rem', textAlign: 'right' }}>Views / Leads</th>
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

                      <td data-label="Views / Leads" style={{ padding: '0.9rem 1rem', fontSize: '0.84rem', color: '#334155', whiteSpace: 'nowrap', textAlign: 'right', verticalAlign: 'middle' }}>
                        <b>{Number(post.view_count || 0).toLocaleString('en-IN')}</b> views
                        <div style={{ fontSize: '0.73rem', color: '#0f766e' }}>{Number(post.leads_count || 0)} lead{Number(post.leads_count || 0) === 1 ? '' : 's'}</div>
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
      <Modal
        isOpen={Boolean(showModal)}
        onClose={() => { if (!saving) closeModal(); }}
        disableClose={saving}
        maxWidth="880px"
        zIndex={9999}
        ariaLabelledBy="blog-modal-title"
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

                {/* Category, Author, Status, Schedule (Compact 2-Col Grid) */}
                <div className="compact-form-grid">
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
                      Schedule Publish Date &amp; Time
                    </label>
                    <input
                      id="blog-publish-at-input"
                      type="datetime-local"
                      className="input"
                      value={formData.published_at}
                      onChange={(e) => setFormData({ ...formData, published_at: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="label" htmlFor="blog-layout-select">
                      Post Layout Preset
                    </label>
                    <select
                      id="blog-layout-select"
                      className="select"
                      value={formData.layout_type}
                      onChange={(e) => setFormData({ ...formData, layout_type: e.target.value })}
                    >
                      {BLOG_LAYOUTS.map((l) => (
                        <option key={l.value} value={l.value}>{l.label}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="label" htmlFor="blog-theme-select">
                      Color Theme Preset
                    </label>
                    <select
                      id="blog-theme-select"
                      className="select"
                      value={formData.theme_preset}
                      onChange={(e) => setFormData({ ...formData, theme_preset: e.target.value })}
                    >
                      {BLOG_THEMES.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                  </div>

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
                      placeholder="ADCA, Tally Prime, Malviya Nagar"
                    />
                  </div>

                  <div>
                    <label className="label" htmlFor="blog-cover-alt-input">
                      Cover SEO Alt Text
                    </label>
                    <input
                      id="blog-cover-alt-input"
                      type="text"
                      className="input"
                      maxLength={255}
                      value={formData.cover_alt}
                      onChange={(e) => setFormData({ ...formData, cover_alt: e.target.value })}
                      placeholder="e.g. Students practicing ADCA vs DIT at LBSTI lab"
                    />
                  </div>
                </div>

                {/* Cover Image Upload + Auto-Generate Banner + URL */}
                <div>
                  <label className="label" htmlFor="blog-cover-input">
                    Cover Banner (Upload JPG/PNG/WebP &le; 3 MB, Auto-Generate, or Paste URL)
                  </label>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      id="blog-cover-input"
                      type="url"
                      className="input"
                      style={{ flex: '1 1 240px', minWidth: 0 }}
                      value={formData.cover_image_url}
                      onChange={(e) => {
                        setCoverPreviewError(false);
                        setFormData({ ...formData, cover_image_url: e.target.value });
                      }}
                      placeholder="https://admin.lbstimn.com/uploads/blog/..."
                    />
                    <input
                      ref={coverUploadInputRef}
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                      style={{ display: 'none' }}
                      onChange={handleCoverFileUpload}
                    />
                    <button
                      type="button"
                      className="btn sm"
                      disabled={uploadingCover}
                      onClick={() => coverUploadInputRef.current?.click()}
                    >
                      <Icon name="upload" size={14} />
                      <span>{uploadingCover ? 'Uploading...' : 'Upload Cover'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn sm primary"
                      disabled={generatingCover}
                      onClick={handleAutoGenerateCover}
                      title="Generate 1200×420 LBSTI navy/gold PNG cover banner from title & category"
                    >
                      <Icon name="sparkles" size={14} />
                      <span>{generatingCover ? 'Generating...' : 'Auto-Generate Cover'}</span>
                    </button>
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
                      gap: '0.85rem',
                      flexWrap: 'wrap'
                    }}
                  >
                    {!coverPreviewError ? (
                      <img
                        src={formData.cover_image_url}
                        alt={formData.cover_alt || formData.title || 'Cover preview'}
                        style={{
                          width: '180px',
                          height: '63px',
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
                    <div style={{ fontSize: '0.8rem', color: '#475569', flex: 1, minWidth: '160px' }}>
                      <div><strong>Cover live preview</strong> (1200×420 ratio)</div>
                      <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>
                        Alt: {formData.cover_alt || formData.title || 'Not set'}
                      </div>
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
                          gap: '0.35rem',
                          flexWrap: 'wrap',
                          padding: '0.5rem 0.6rem',
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderBottom: 'none',
                          borderRadius: '8px 8px 0 0'
                        }}
                      >
                        <button type="button" className="btn sm" onClick={() => insertFormatting('h3')} title="Insert Heading <h3>">+ H3</button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('strong')} title="Bold text"><strong>B</strong> Bold</button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('ul')} title="Bullet list">• List</button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('p')} title="Paragraph">¶ Paragraph</button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => setInlineImgModal({ open: true, url: '', alt: '', caption: '', uploading: false })}
                          title="Insert Image with required SEO Alt Text"
                        >
                          + Image (SEO)
                        </button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('checklist')} title="Insert Interactive Checklist">+ Checklist</button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('callout')} title="Insert Highlighted Callout">+ Callout</button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('code')} title="Insert Copyable Code/Formula">+ Copyable Code</button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('faq')} title="Insert Expandable FAQ">+ FAQ</button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('quiz')} title="Insert Interactive Quick Quiz">+ Quick Quiz</button>
                        <button type="button" className="btn sm" onClick={() => insertFormatting('table')} title="Insert Comparison Table">+ Comparison Table</button>
                      </div>
                      <textarea
                        ref={contentRef}
                        id="blog-content-input"
                        className="input"
                        rows={10}
                        required
                        value={formData.content}
                        onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                        placeholder="<p>Write your article content using clean HTML or insert checklists, callouts, quizzes, and comparison tables...</p>"
                        style={{
                          borderRadius: '0 0 8px 8px',
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                          fontSize: '0.86rem',
                          lineHeight: 1.55
                        }}
                      />
                    </>
                  ) : (
                    <div style={{ display: 'grid', gap: '14px' }}>
                      {/* 1. Listing Card Preview */}
                      <div style={{ border: '1px solid #cbd5e1', borderRadius: '12px', padding: '12px', background: '#f8fafc' }}>
                        <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#475569', marginBottom: '8px' }}>
                          1. Blog Listing Card Preview (lbstimn.com/blog/)
                        </div>
                        <div style={{ maxWidth: '380px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px', display: 'grid', gap: '10px' }}>
                          {formData.cover_image_url.trim() && (
                            <img
                              src={formData.cover_image_url}
                              alt={formData.cover_alt || formData.title || 'Article cover'}
                              style={{ width: '100%', height: '130px', objectFit: 'cover', borderRadius: '10px', border: '1px solid #e2e8f0' }}
                            />
                          )}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem' }}>
                            <span style={{ padding: '2px 8px', borderRadius: '999px', fontWeight: 700, background: '#eff6ff', color: '#1d4ed8' }}>
                              {formData.category}
                            </span>
                            <span style={{ color: '#64748b', fontWeight: 700 }}>
                              {Math.max(2, Math.round(String(formData.content || '').replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length / 180))} min read
                            </span>
                          </div>
                          <div style={{ fontWeight: 800, fontSize: '1rem', color: '#0f172a', lineHeight: 1.3 }}>
                            {formData.title || 'Untitled Article'}
                          </div>
                          <div style={{ fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5 }}>
                            {formData.excerpt || 'Concise summary appears here on the blog index card.'}
                          </div>
                          <div style={{ fontSize: '0.76rem', color: '#475569', borderTop: '1px solid #f1f5f9', paddingTop: '8px', display: 'flex', justifyContent: 'space-between' }}>
                            <span>By <strong>{formData.author_name || defaultAuthor}</strong></span>
                            <span style={{ color: '#1d4ed8', fontWeight: 700 }}>Read More →</span>
                          </div>
                        </div>
                      </div>

                      {/* 2. Full Interactive Article Preview */}
                      <div
                        className={`blog-preview-shell blog-theme-${formData.theme_preset || 'lbsti-navy'} blog-layout-${formData.layout_type || 'standard'}`}
                        style={{
                          border: '1px solid #e2e8f0',
                          borderRadius: '12px',
                          padding: '16px',
                          background: '#ffffff'
                        }}
                      >
                        <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#475569', marginBottom: '10px' }}>
                          2. Full Interactive Article Preview ({BLOG_LAYOUTS.find((l) => l.value === formData.layout_type)?.label || 'Standard'} · {BLOG_THEMES.find((t) => t.value === formData.theme_preset)?.label || 'LBSTI Navy'})
                        </div>
                        <div style={{ marginBottom: '0.5rem', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span style={{ padding: '2px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, background: 'var(--blog-accent-soft, #eff6ff)', color: 'var(--blog-accent, #1d4ed8)' }}>
                            {formData.category}
                          </span>
                        </div>
                        <h2 style={{ margin: '0 0 0.4rem', fontSize: '1.35rem', color: '#0f172a' }}>
                          {formData.title || 'Untitled Article'}
                        </h2>
                        <div style={{ fontSize: '0.8rem', color: '#64748b', marginBottom: '0.85rem', paddingBottom: '0.65rem', borderBottom: '1px solid #f1f5f9' }}>
                          By <strong>{formData.author_name || defaultAuthor}</strong>
                        </div>
                        {formData.cover_image_url.trim() && (
                          <div style={{ marginBottom: '1rem' }}>
                            <img
                              src={formData.cover_image_url}
                              alt={formData.cover_alt || formData.title || 'Article cover'}
                              style={{ width: '100%', maxHeight: '220px', objectFit: 'cover', borderRadius: '10px', display: 'block' }}
                            />
                          </div>
                        )}
                        {formData.content.trim() ? (
                          <div
                            className="blog-preview-body"
                            onClick={handlePreviewInteraction}
                            style={{ color: '#334155', fontSize: '0.94rem', lineHeight: 1.7 }}
                            dangerouslySetInnerHTML={{ __html: sanitizePreviewHtml(formData.content) }}
                          />
                        ) : (
                          <p style={{ color: '#94a3b8', fontStyle: 'italic' }}>
                            Nothing to preview yet. Switch to "Write HTML" to add content.
                          </p>
                        )}
                      </div>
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
      </Modal>

      {/* Inline Image (+ Image with required SEO Alt Text) Modal */}
      <Modal
        isOpen={Boolean(inlineImgModal.open)}
        onClose={() => { if (!inlineImgModal.uploading) setInlineImgModal({ open: false, url: '', alt: '', caption: '', uploading: false }); }}
        disableClose={inlineImgModal.uploading}
        maxWidth="480px"
        zIndex={10010}
        ariaLabel="Insert Article Image"
      >
        <div className="modal-head">
          <h3>Insert Image with SEO Alt Text</h3>
          <button
            type="button"
            className="btn close-btn"
            disabled={inlineImgModal.uploading}
            onClick={() => setInlineImgModal({ open: false, url: '', alt: '', caption: '', uploading: false })}
          >
            ×
          </button>
        </div>
        <form onSubmit={handleConfirmInlineImage}>
          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <label className="label">Image URL or Upload File (&le; 3 MB)</label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <input
                  type="url"
                  className="input"
                  style={{ flex: 1, minWidth: '180px' }}
                  required
                  value={inlineImgModal.url}
                  onChange={(e) => setInlineImgModal((prev) => ({ ...prev, url: e.target.value }))}
                  placeholder="https://admin.lbstimn.com/uploads/blog/..."
                />
                <input
                  ref={inlineImgInputRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                  style={{ display: 'none' }}
                  onChange={handleInlineImageUpload}
                />
                <button
                  type="button"
                  className="btn sm"
                  disabled={inlineImgModal.uploading}
                  onClick={() => inlineImgInputRef.current?.click()}
                >
                  <Icon name="upload" size={14} />
                  <span>{inlineImgModal.uploading ? 'Uploading...' : 'Upload'}</span>
                </button>
              </div>
            </div>
            <div>
              <label className="label">SEO Alt Text * (required)</label>
              <input
                type="text"
                className="input"
                required
                maxLength={255}
                value={inlineImgModal.alt}
                onChange={(e) => setInlineImgModal((prev) => ({ ...prev, alt: e.target.value }))}
                placeholder="Describe what the image shows for Google SEO & screen readers"
              />
            </div>
            <div>
              <label className="label">Optional Caption</label>
              <input
                type="text"
                className="input"
                maxLength={255}
                value={inlineImgModal.caption}
                onChange={(e) => setInlineImgModal((prev) => ({ ...prev, caption: e.target.value }))}
                placeholder="e.g. LBSTI 1:1 Tally Prime Practical Session"
              />
            </div>
          </div>
          <div className="modal-footer">
            <button
              type="button"
              className="btn"
              disabled={inlineImgModal.uploading}
              onClick={() => setInlineImgModal({ open: false, url: '', alt: '', caption: '', uploading: false })}
            >
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={inlineImgModal.uploading}>
              Insert Image
            </button>
          </div>
        </form>
      </Modal>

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
