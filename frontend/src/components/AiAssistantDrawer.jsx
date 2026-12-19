import React, { useState, useEffect, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom';
import api from '../services/api';
import Icon from './Icons';

const STARTER_CHIPS = [
  {
    label: 'Morning Briefing',
    prompt: "Give me today's LBSTI Morning Briefing: pending enquiries, overdue/due-today fees, 5-day absent students, today's batches, and open tasks."
  },
  {
    label: '5-Day Absentees',
    prompt: 'Show all active students who have been absent for 5 or more consecutive days.'
  },
  {
    label: 'Fees Due (10th/20th)',
    prompt: 'Show students with pending or overdue fees under the 10th and 20th due cycles.'
  },
  {
    label: 'Pending Enquiries',
    prompt: 'List pending enquiries that need follow-up right now, prioritizing overdue follow-ups.'
  },
  {
    label: 'Schedule Daily Briefing',
    prompt: 'Schedule a daily Morning Operations Briefing job at 08:30 AM IST using the get_morning_briefing tool.'
  }
];

function formatIstDateTime(val) {
  if (!val) return '—';
  const s = String(val).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
  if (!m) return s;
  const [, yr, mo, dy, hh, mm] = m;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hNum = parseInt(hh, 10);
  const ampm = hNum >= 12 ? 'PM' : 'AM';
  const h12 = hNum % 12 || 12;
  return `${parseInt(dy, 10)} ${months[parseInt(mo, 10) - 1] || mo} ${yr}, ${h12}:${mm} ${ampm} IST`;
}

function renderInlineMarkdown(text, keyPrefix = 'in') {
  const str = String(text || '');
  const tokens = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s)]+)/g;
  let lastIndex = 0;
  let match;
  let idx = 0;

  while ((match = pattern.exec(str)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(str.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(<strong key={`${keyPrefix}-b-${idx++}`}>{raw.slice(2, -2)}</strong>);
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code key={`${keyPrefix}-c-${idx++}`} className="ai-inline-code">
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith('[') && raw.includes('](')) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(raw);
      if (m) {
        tokens.push(
          <a
            key={`${keyPrefix}-m-${idx++}`}
            href={m[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="ai-md-link"
          >
            {m[1]}
          </a>
        );
      } else {
        tokens.push(raw);
      }
    } else if (raw.startsWith('http://') || raw.startsWith('https://')) {
      tokens.push(
        <a
          key={`${keyPrefix}-a-${idx++}`}
          href={raw}
          target="_blank"
          rel="noopener noreferrer"
          className="ai-md-link"
        >
          {raw.includes('wa.me/') ? 'Open WhatsApp Link' : raw}
        </a>
      );
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < str.length) {
    tokens.push(str.slice(lastIndex));
  }
  return tokens;
}

function MarkdownMessage({ text }) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\s*\|[\s\-:|]+\|\s*$/.test(lines[i + 1])) {
      const parseCells = (rowStr) =>
        rowStr.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const headers = parseCells(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseCells(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="ai-md-table-wrap">
          <table className="ai-md-table">
            <thead>
              <tr>
                {headers.map((h, hi) => <th key={hi}>{renderInlineMarkdown(h, `th-${i}-${hi}`)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => <td key={ci}>{renderInlineMarkdown(r[ci] || '', `td-${i}-${ri}-${ci}`)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const Tag = level === 1 ? 'h4' : 'h5';
      blocks.push(
        <Tag key={`h-${i}`} className="ai-md-heading">
          {renderInlineMarkdown(headingMatch[2], `h-${i}`)}
        </Tag>
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="ai-md-list">
          {items.map((it, idx) => <li key={idx}>{renderInlineMarkdown(it, `ul-${i}-${idx}`)}</li>)}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="ai-md-list">
          {items.map((it, idx) => <li key={idx}>{renderInlineMarkdown(it, `ol-${i}-${idx}`)}</li>)}
        </ol>
      );
      continue;
    }

    // Paragraph lines
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('|')
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="ai-md-para">
        {renderInlineMarkdown(paraLines.join(' '), `p-${i}`)}
      </p>
    );
  }

  return <div className="ai-md">{blocks}</div>;
}

function ApprovalCard({ item, busyId, onApprove, onReject }) {
  const logId = Number(item.log_id || item.id);
  const status = item.status || 'pending_approval';
  const preview = item.preview || {};
  const prepared = item.prepared || {};
  const execRes = item.execution_result || {};
  const waUrl = execRes.wa_url || preview.wa_url || prepared.wa_url;
  const isBusy = busyId === logId;

  return (
    <div className={`ai-approval-card status-${status}`}>
      <div className="ai-approval-head">
        <div>
          <span className="ai-tier-pill">Tier 2 Guardrail</span>
          <h5>{preview.title || item.tool_name}</h5>
          {preview.subtitle && <div className="ai-approval-sub">{preview.subtitle}</div>}
        </div>
        <span className={`ai-status-badge ${status}`}>
          {status === 'pending_approval'
            ? 'Pending Approval'
            : status === 'executed'
              ? 'Executed'
              : status === 'rejected'
                ? 'Rejected'
                : status}
        </span>
      </div>

      {Array.isArray(preview.fields) && preview.fields.length > 0 && (
        <div className="ai-approval-fields">
          {preview.fields.map((f, idx) => (
            <div key={idx} className="ai-approval-field">
              <span className="lbl">{f.label}:</span>
              <span className="val">{f.value}</span>
            </div>
          ))}
        </div>
      )}

      {item.result_summary && status !== 'pending_approval' && (
        <div className="ai-approval-result">{item.result_summary}</div>
      )}

      <div className="ai-approval-actions">
        {status === 'pending_approval' ? (
          <>
            <button
              type="button"
              className="btn sm success"
              disabled={isBusy}
              onClick={() => onApprove(logId)}
            >
              <Icon name="check" size={14} />
              {isBusy ? 'Executing…' : 'Approve & Execute'}
            </button>
            <button
              type="button"
              className="btn sm danger"
              disabled={isBusy}
              onClick={() => onReject(logId)}
            >
              <Icon name="x" size={14} />
              Reject
            </button>
          </>
        ) : (
          waUrl && status === 'executed' && (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn sm"
              style={{ background: '#16a34a', borderColor: '#16a34a', color: '#fff', textDecoration: 'none' }}
            >
              <Icon name="whatsapp" size={14} />
              Open WhatsApp
            </a>
          )
        )}
      </div>
    </div>
  );
}

export default function AiAssistantDrawer({ user, onToast, onDataMutated }) {
  const role = String(user?.role || '').toLowerCase().trim();
  const isAuthorized = role === 'admin' || role === 'manager';

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('assistant'); // 'assistant' | 'jobs'
  const [sessionId, setSessionId] = useState('');
  const [messages, setMessages] = useState([]);
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [busyLogId, setBusyLogId] = useState(null);

  const [jobs, setJobs] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [busyJobId, setBusyJobId] = useState(null);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const [confirmDeleteJobId, setConfirmDeleteJobId] = useState(null);

  const feedRef = useRef(null);
  const inputRef = useRef(null);
  const scrollTimerRef = useRef(null);
  const messagesCountRef = useRef(0);
  messagesCountRef.current = messages.length;

  useEffect(() => () => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  }, []);

  const scrollToBottom = useCallback(() => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      if (feedRef.current) {
        feedRef.current.scrollTop = feedRef.current.scrollHeight;
      }
    }, 40);
  }, []);

  const scrollToTop = useCallback(() => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    if (feedRef.current) {
      feedRef.current.scrollTop = 0;
    }
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      if (feedRef.current) {
        feedRef.current.scrollTop = 0;
      }
    }, 40);
  }, []);

  const loadHistory = useCallback(async (explicitSessionId = '') => {
    if (!isAuthorized) return;
    setLoadingHistory(true);
    try {
      const res = await api.aiGetHistory(explicitSessionId);
      if (res?.session_id) setSessionId(res.session_id);
      const nextMessages = Array.isArray(res?.messages) ? res.messages : [];
      setMessages(nextMessages);
      setPendingApprovals(Array.isArray(res?.pending_approvals) ? res.pending_approvals : []);
      if (nextMessages.length > 0) {
        scrollToBottom();
      } else {
        scrollToTop();
      }
    } catch (err) {
      // Non-fatal on initial background badge check
    } finally {
      setLoadingHistory(false);
    }
  }, [isAuthorized, scrollToBottom, scrollToTop]);

  const loadJobs = useCallback(async () => {
    if (!isAuthorized) return;
    setLoadingJobs(true);
    try {
      const res = await api.aiGetJobs();
      setJobs(Array.isArray(res?.jobs) ? res.jobs : []);
      setLogs(Array.isArray(res?.logs) ? res.logs : []);
    } catch (err) {
      if (onToast) onToast(err.message || 'Unable to load scheduled AI jobs.', true);
    } finally {
      setLoadingJobs(false);
    }
  }, [isAuthorized, onToast]);

  // Background check on mount for pending approval badge count
  useEffect(() => {
    if (!isAuthorized) return;
    loadHistory('');
  }, [isAuthorized, loadHistory]);

  // Load jobs when switching to Scheduled Jobs tab or opening drawer
  useEffect(() => {
    if (!open || !isAuthorized) return;
    if (activeTab === 'jobs') {
      loadJobs();
    } else if (messagesCountRef.current > 0) {
      scrollToBottom();
    } else {
      scrollToTop();
    }
  }, [open, activeTab, isAuthorized, loadJobs, scrollToBottom, scrollToTop]);

  // Body scroll lock & Escape handler when drawer is open
  useEffect(() => {
    if (!open) return undefined;
    const prevOverflow = document.body.style.overflow || '';
    document.body.style.overflow = 'hidden';

    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!isAuthorized) return null;

  const pendingCount = pendingApprovals.length;

  const sendMessage = async (textOverride = null) => {
    const text = String(textOverride !== null ? textOverride : inputText).trim();
    if (!text || sending) return;

    if (textOverride === null) setInputText('');
    const optimisticUser = {
      id: `tmp-u-${Date.now()}`,
      role: 'user',
      message: text,
      created_at: new Date().toISOString()
    };
    setMessages(prev => [...prev, optimisticUser]);
    setSending(true);
    scrollToBottom();

    try {
      const res = await api.aiChat(text, sessionId);
      if (res?.session_id) setSessionId(res.session_id);

      const newPending = Array.isArray(res?.pending_approvals) ? res.pending_approvals : [];
      const assistantMsg = {
        id: `tmp-a-${Date.now()}`,
        role: 'assistant',
        message: res?.reply || 'Done.',
        tool_results: Array.isArray(res?.tool_results) ? res.tool_results : [],
        pending_approvals: newPending,
        created_at: new Date().toISOString()
      };
      setMessages(prev => [...prev, assistantMsg]);

      if (newPending.length > 0) {
        setPendingApprovals(prev => {
          const seen = new Set(prev.map(p => Number(p.log_id || p.id)));
          const merged = [...prev];
          newPending.forEach(item => {
            const id = Number(item.log_id || item.id);
            if (!seen.has(id)) {
              seen.add(id);
              merged.unshift(item);
            }
          });
          return merged;
        });
      }

      if (Array.isArray(res?.tool_results) && res.tool_results.some(t => t.tool_name === 'create_internal_task' || t.tool_name === 'schedule_ai_job')) {
        if (onDataMutated) onDataMutated();
      }
      if (Array.isArray(res?.tool_results) && res.tool_results.some(t => t.tool_name === 'schedule_ai_job' || t.tool_name === 'toggle_scheduled_job')) {
        loadJobs();
      }
      scrollToBottom();
    } catch (err) {
      setMessages(prev => [
        ...prev,
        {
          id: `tmp-err-${Date.now()}`,
          role: 'assistant',
          message: `⚠️ ${err.message || 'Unable to process AI request.'}`,
          created_at: new Date().toISOString()
        }
      ]);
      if (onToast) onToast(err.message || 'AI Assistant request failed.', true);
      scrollToBottom();
    } finally {
      setSending(false);
    }
  };

  const handleApproveLog = async (logId) => {
    setBusyLogId(logId);
    try {
      const res = await api.aiApproveLog(logId);
      const updatedLog = res?.log || { id: logId, log_id: logId, status: 'executed', result_summary: res?.message, execution_result: res?.execution_result };
      setPendingApprovals(prev => prev.filter(p => Number(p.log_id || p.id) !== logId));
      setMessages(prev => prev.map(m => ({
        ...m,
        pending_approvals: Array.isArray(m.pending_approvals)
          ? m.pending_approvals.map(p => Number(p.log_id || p.id) === logId ? { ...p, ...updatedLog, status: 'executed' } : p)
          : m.pending_approvals
      })));
      setLogs(prev => prev.map(l => Number(l.id) === logId ? { ...l, ...updatedLog, status: 'executed' } : l));
      if (onToast) onToast(res?.message || 'Approved and executed.');
      if (onDataMutated) onDataMutated();
    } catch (err) {
      if (onToast) onToast(err.message || 'Approval failed.', true);
    } finally {
      setBusyLogId(null);
    }
  };

  const handleRejectLog = async (logId) => {
    setBusyLogId(logId);
    try {
      const res = await api.aiRejectLog(logId, 'Rejected from AI Drawer');
      const updatedLog = res?.log || { id: logId, log_id: logId, status: 'rejected', result_summary: res?.message };
      setPendingApprovals(prev => prev.filter(p => Number(p.log_id || p.id) !== logId));
      setMessages(prev => prev.map(m => ({
        ...m,
        pending_approvals: Array.isArray(m.pending_approvals)
          ? m.pending_approvals.map(p => Number(p.log_id || p.id) === logId ? { ...p, ...updatedLog, status: 'rejected' } : p)
          : m.pending_approvals
      })));
      setLogs(prev => prev.map(l => Number(l.id) === logId ? { ...l, ...updatedLog, status: 'rejected' } : l));
      if (onToast) onToast(res?.message || 'Action rejected.');
    } catch (err) {
      if (onToast) onToast(err.message || 'Rejection failed.', true);
    } finally {
      setBusyLogId(null);
    }
  };

  const handleToggleJob = async (job) => {
    const nextStatus = job.status === 'active' ? 'paused' : 'active';
    setBusyJobId(job.id);
    try {
      const res = await api.aiToggleJob(job.id, nextStatus);
      setJobs(prev => prev.map(j => j.id === job.id ? { ...j, status: res?.status || nextStatus, next_run_at: res?.next_run_at || j.next_run_at } : j));
      if (onToast) onToast(res?.summary_text || `Job ${nextStatus}.`);
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to update job.', true);
    } finally {
      setBusyJobId(null);
    }
  };

  const handleRunJobNow = async (job) => {
    setBusyJobId(job.id);
    try {
      const res = await api.aiRunJobNow(job.id);
      if (onToast) onToast(res?.message || 'Job executed.', !res?.ok);
      await loadJobs();
      await loadHistory(sessionId);
      if (res?.ok && onDataMutated) onDataMutated();
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to run job.', true);
    } finally {
      setBusyJobId(null);
    }
  };

  const handleDeleteJob = async (jobId) => {
    setBusyJobId(jobId);
    try {
      await api.aiDeleteJob(jobId);
      setJobs(prev => prev.filter(j => j.id !== jobId));
      setConfirmDeleteJobId(null);
      if (onToast) onToast('Scheduled job deleted.');
    } catch (err) {
      if (onToast) onToast(err.message || 'Failed to delete job.', true);
    } finally {
      setBusyJobId(null);
    }
  };

  const startNewSession = () => {
    setSessionId(`ai_${Date.now().toString(36)}`);
    setMessages([]);
    scrollToTop();
    if (inputRef.current) inputRef.current.focus();
  };

  // Show pending approvals in a dedicated queue if they weren't just rendered in the active chat turn (e.g. from Cron overnight)
  const inlinePendingIds = new Set();
  messages.forEach(m => {
    (m.pending_approvals || []).forEach(p => {
      if (p.status === 'pending_approval') inlinePendingIds.add(Number(p.log_id || p.id));
    });
  });
  const unshownPendingApprovals = pendingApprovals.filter(p => !inlinePendingIds.has(Number(p.log_id || p.id)));

  const drawerPortal = open && typeof document !== 'undefined'
    ? ReactDOM.createPortal(
        <div
          className="ai-drawer-backdrop"
          onClick={() => setOpen(false)}
          role="presentation"
        >
          <aside
            className="ai-drawer-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Personal AI Operations Assistant"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <header className="ai-drawer-head">
              <div className="ai-drawer-title-wrap">
                <span className="ai-drawer-ico">
                  <Icon name="sparkles" size={18} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <h3>AI Operations Assistant</h3>
                  <p>LBSTI Malviya Nagar · Parameterized &amp; Guarded</p>
                </div>
              </div>
              <div className="ai-drawer-head-actions">
                {activeTab === 'assistant' && messages.length > 0 && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={startNewSession}
                    title="Start fresh conversation"
                    style={{ background: 'rgba(255,255,255,0.12)', borderColor: 'rgba(255,255,255,0.22)', color: '#fff' }}
                  >
                    New Chat
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn ai-drawer-close"
                  aria-label="Close AI Assistant"
                  onClick={() => setOpen(false)}
                >
                  <Icon name="x" size={18} />
                </button>
              </div>
            </header>

            {/* 2 Tabs */}
            <div className="ai-drawer-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'assistant'}
                className={`ai-drawer-tab ${activeTab === 'assistant' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('assistant')}
              >
                <Icon name="sparkles" size={15} />
                <span>Assistant</span>
                {pendingCount > 0 && <span className="ai-tab-badge">{pendingCount}</span>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'jobs'}
                className={`ai-drawer-tab ${activeTab === 'jobs' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('jobs')}
              >
                <Icon name="clock" size={15} />
                <span>Scheduled Jobs</span>
                {jobs.length > 0 && <span className="ai-tab-count">{jobs.filter(j => j.status === 'active').length}</span>}
              </button>
            </div>

            {/* Body (flex: 1 1 auto; min-height: 0; overflow-y: auto) */}
            {activeTab === 'assistant' ? (
              <>
                <div className="ai-drawer-body" ref={feedRef}>
                  {/* Starter Chips */}
                  <div className="ai-chips-bar" aria-label="Quick operational prompts">
                    {STARTER_CHIPS.map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        className="ai-starter-chip"
                        disabled={sending}
                        onClick={() => sendMessage(chip.prompt)}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  {/* Overnight / Background Pending Approvals */}
                  {unshownPendingApprovals.length > 0 && (
                    <div className="ai-pending-queue">
                      <div className="ai-queue-label">
                        Awaiting Your Approval ({unshownPendingApprovals.length})
                      </div>
                      {unshownPendingApprovals.map((item) => (
                        <ApprovalCard
                          key={`q-${item.log_id || item.id}`}
                          item={item}
                          busyId={busyLogId}
                          onApprove={handleApproveLog}
                          onReject={handleRejectLog}
                        />
                      ))}
                    </div>
                  )}

                  {/* Chat Feed */}
                  {loadingHistory && messages.length === 0 ? (
                    <div className="ai-empty-state">
                      <div className="skel" style={{ height: '72px', width: '100%' }} />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="ai-empty-state">
                      <div className="ai-empty-ico">
                        <Icon name="sparkles" size={22} />
                      </div>
                      <b>Ask about live LBSTI operations</b>
                      <p>
                        Check enquiries, 10th/20th fee dues, 5-day absentees, today&apos;s batches, create internal tasks,
                        schedule automated briefings, or draft WhatsApp / Blog / Batch actions for 1-tap approval.
                      </p>
                    </div>
                  ) : (
                    <div className="ai-chat-feed">
                      {messages.map((m, idx) => (
                        <div key={m.id || idx} className={`ai-msg ai-msg-${m.role}`}>
                          <div className="ai-msg-bubble">
                            {m.role === 'user' ? (
                              <div className="ai-user-text">{m.message}</div>
                            ) : (
                              <>
                                {Array.isArray(m.tool_results) && m.tool_results.length > 0 && (
                                  <div className="ai-tool-pills">
                                    {m.tool_results.map((tr, ti) => (
                                      <span key={ti} className={`ai-tool-pill ${tr.status || 'executed'}`}>
                                        {tr.tool_name}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <MarkdownMessage text={m.message} />
                              </>
                            )}
                          </div>

                          {Array.isArray(m.pending_approvals) && m.pending_approvals.length > 0 && (
                            <div className="ai-inline-approvals">
                              {m.pending_approvals.map((item) => (
                                <ApprovalCard
                                  key={`m-${m.id}-ap-${item.log_id || item.id}`}
                                  item={item}
                                  busyId={busyLogId}
                                  onApprove={handleApproveLog}
                                  onReject={handleRejectLog}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      ))}

                      {sending && (
                        <div className="ai-msg ai-msg-assistant">
                          <div className="ai-msg-bubble ai-typing">
                            <span className="spinner-dot" /> Querying LBSTI operations &amp; thinking…
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Footer Composer */}
                <form
                  className="ai-drawer-composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendMessage();
                  }}
                >
                  <textarea
                    ref={inputRef}
                    className="textarea ai-composer-input"
                    rows={2}
                    placeholder="Ask about fee dues, absentees, enquiries, or WhatsApp drafts…"
                    value={inputText}
                    disabled={sending}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        sendMessage();
                      }
                    }}
                  />
                  <button
                    type="submit"
                    className="btn primary ai-send-btn"
                    disabled={sending || !inputText.trim()}
                    aria-label="Send message"
                  >
                    <Icon name="send" size={16} />
                    <span>{sending ? 'Sending' : 'Send'}</span>
                  </button>
                </form>
              </>
            ) : (
              /* Scheduled Jobs Tab */
              <div className="ai-drawer-body">
                <div className="ai-jobs-toolbar">
                  <div>
                    <b>Autonomous Cron Jobs</b>
                    <span>Runs via Hostinger Cron in IST (Asia/Kolkata)</span>
                  </div>
                  <button type="button" className="btn sm" onClick={loadJobs} disabled={loadingJobs}>
                    <Icon name="refresh" size={14} className={loadingJobs ? 'spin' : ''} />
                    Refresh
                  </button>
                </div>

                {loadingJobs && jobs.length === 0 ? (
                  <div className="skel" style={{ height: '90px' }} />
                ) : jobs.length === 0 ? (
                  <div className="ai-empty-state">
                    <div className="ai-empty-ico">
                      <Icon name="clock" size={22} />
                    </div>
                    <b>No scheduled AI jobs yet</b>
                    <p>
                      Use the &quot;Schedule Daily Briefing&quot; chip in the Assistant tab to set up automated
                      morning briefings or fee/attendance checks.
                    </p>
                  </div>
                ) : (
                  <div className="ai-jobs-list">
                    {jobs.map((job) => {
                      const isBusy = busyJobId === job.id;
                      return (
                        <div key={job.id} className={`ai-job-card status-${job.status}`}>
                          <div className="ai-job-top">
                            <div style={{ minWidth: 0 }}>
                              <div className="ai-job-title-row">
                                <b>{job.title}</b>
                                <span className={`ai-status-badge ${job.status}`}>{job.status}</span>
                              </div>
                              <div className="ai-job-meta">
                                <span className="ai-tool-pill executed">{job.tool_name}</span>
                                <span>
                                  {job.schedule_type} @ {String(job.run_time || '').slice(0, 5)} IST
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="ai-job-times">
                            <div><b>Next Run:</b> {formatIstDateTime(job.next_run_at)}</div>
                            <div><b>Last Run:</b> {job.last_run_at ? formatIstDateTime(job.last_run_at) : 'Never'}</div>
                            {job.last_run_summary && (
                              <div className="ai-job-last-summary">{job.last_run_summary}</div>
                            )}
                          </div>

                          <div className="ai-job-actions">
                            {job.status !== 'completed' && (
                              <button
                                type="button"
                                className="btn sm"
                                disabled={isBusy}
                                onClick={() => handleToggleJob(job)}
                              >
                                <Icon name={job.status === 'active' ? 'pause' : 'play'} size={13} />
                                {job.status === 'active' ? 'Pause' : 'Resume'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn sm primary"
                              disabled={isBusy}
                              onClick={() => handleRunJobNow(job)}
                            >
                              <Icon name="play" size={13} />
                              {isBusy ? 'Running…' : 'Run Now'}
                            </button>
                            {confirmDeleteJobId === job.id ? (
                              <>
                                <button
                                  type="button"
                                  className="btn sm danger-solid"
                                  disabled={isBusy}
                                  onClick={() => handleDeleteJob(job.id)}
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  className="btn sm"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteJobId(null)}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="btn sm danger"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteJobId(job.id)}
                              >
                                <Icon name="trash" size={13} />
                                Delete
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Collapsible Recent Automation Logs */}
                <div className="ai-logs-section">
                  <button
                    type="button"
                    className="ai-logs-toggle"
                    aria-expanded={logsExpanded}
                    onClick={() => setLogsExpanded(v => !v)}
                  >
                    <span>Recent Automation Logs ({logs.length})</span>
                    <Icon name={logsExpanded ? 'chevU' : 'chevD'} size={16} />
                  </button>

                  {logsExpanded && (
                    <div className="ai-logs-list">
                      {logs.length === 0 ? (
                        <div className="ai-logs-empty">No automation logs recorded yet.</div>
                      ) : logs.map((log) => (
                        <div key={log.id} className="ai-log-item">
                          <div className="ai-log-head">
                            <span className="ai-log-tool">{log.tool_name}</span>
                            <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                              <span className="ai-source-pill">{log.trigger_source}</span>
                              <span className={`ai-status-badge ${log.status}`}>{log.status}</span>
                            </div>
                          </div>
                          <div className="ai-log-time">{formatIstDateTime(log.created_at)}</div>
                          {log.result_summary && <div className="ai-log-summary">{log.result_summary}</div>}
                          {log.status === 'pending_approval' && (
                            <div className="ai-approval-actions" style={{ marginTop: '8px' }}>
                              <button
                                type="button"
                                className="btn sm success"
                                disabled={busyLogId === log.id}
                                onClick={() => handleApproveLog(log.id)}
                              >
                                Approve &amp; Execute
                              </button>
                              <button
                                type="button"
                                className="btn sm danger"
                                disabled={busyLogId === log.id}
                                onClick={() => handleRejectLog(log.id)}
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </aside>
        </div>,
        document.body
      )
    : null;

  return (
    <>
      <button
        type="button"
        className="ai-fab"
        aria-label="Open Personal AI Operations Assistant"
        onClick={() => setOpen(true)}
      >
        <Icon name="sparkles" size={18} />
        <span className="ai-fab-label">AI Assistant</span>
        {pendingCount > 0 && (
          <span className="ai-fab-badge" aria-label={`${pendingCount} pending approvals`}>
            {pendingCount > 99 ? '99+' : pendingCount}
          </span>
        )}
      </button>
      {drawerPortal}
    </>
  );
}
