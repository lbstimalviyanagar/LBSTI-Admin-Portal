import React, { useState, useEffect, useMemo, useRef } from 'react';
import Icon from './Icons';
import { getVisibleNavGroups } from '../utils/navigation';

export default function GlobalQuickSearch({
  isOpen,
  onClose,
  user,
  students = [],
  enquiries = [],
  onOpenStudentLedger,
  onOpenEditEnquiry,
  onNavigateTab
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  const navPages = useMemo(() => {
    const groups = getVisibleNavGroups(user);
    const pages = [{ type: 'page', id: 'page-dashboard', label: 'Master Dashboard', group: 'Overview', tab: 'dashboard', icon: 'dashboard' }];
    groups.forEach((g) => {
      g.items.forEach((it) => {
        pages.push({
          type: 'page',
          id: `page-${it.id}`,
          label: it.label,
          group: g.label,
          tab: it.tab,
          icon: it.icon || 'table'
        });
      });
    });
    return pages;
  }, [user]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = [];

    if (q) {
      // 1. Students (opens Fee Ledger)
      const matchedStudents = (students || [])
        .filter((s) =>
          String(s.name || '').toLowerCase().includes(q) ||
          String(s.studentId || '').toLowerCase().includes(q) ||
          String(s.phone || '').toLowerCase().includes(q) ||
          String(s.altPhone || '').toLowerCase().includes(q)
        )
        .slice(0, 6);
      matchedStudents.forEach((s) => {
        out.push({
          type: 'student',
          id: `stu-${s.id || s.studentId}`,
          label: s.name,
          sub: `${s.studentId || ''} • ${s.phone || 'No phone'}${s.feeCompleted ? ' • ✓ Fee Completed' : ''}`,
          student: s
        });
      });

      // 2. Enquiries (opens Edit Lead)
      const matchedEnquiries = (enquiries || [])
        .filter((e) =>
          String(e.name || '').toLowerCase().includes(q) ||
          String(e.phone || '').toLowerCase().includes(q) ||
          String(e.course || '').toLowerCase().includes(q)
        )
        .slice(0, 5);
      matchedEnquiries.forEach((e) => {
        out.push({
          type: 'enquiry',
          id: `enq-${e.id}`,
          label: e.name,
          sub: `${e.course || 'Enquiry'} • ${e.phone || ''} • ${e.status || 'New'}`,
          enquiry: e
        });
      });

      // 3. Matching Navigation Pages
      navPages
        .filter((p) => p.label.toLowerCase().includes(q) || p.group.toLowerCase().includes(q))
        .slice(0, 5)
        .forEach((p) => out.push(p));
    } else {
      navPages.slice(0, 8).forEach((p) => out.push(p));
    }

    return out;
  }, [query, students, enquiries, navPages]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, results.length]);

  const handleSelectItem = (item) => {
    if (!item) return;
    onClose();
    if (item.type === 'student' && onOpenStudentLedger) {
      onOpenStudentLedger(item.student);
    } else if (item.type === 'enquiry' && onOpenEditEnquiry) {
      onOpenEditEnquiry(item.enquiry.id);
    } else if (item.type === 'page' && onNavigateTab) {
      onNavigateTab(item.tab);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop cmd-palette-backdrop"
      style={{ zIndex: 1400, alignItems: 'flex-start', paddingTop: 'min(10vh, 72px)' }}
      onMouseDown={(e) => {
        if (e.target.classList.contains('modal-backdrop')) onClose();
      }}
    >
      <div
        className="modal cmd-palette-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Global Quick Search"
        style={{
          maxWidth: '620px',
          width: 'calc(100vw - 24px)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '12px 16px',
          borderBottom: '1px solid var(--line)'
        }}>
          <Icon name="search" size={18} style={{ color: '#64748b', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((prev) => (results.length ? (prev + 1) % results.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((prev) => (results.length ? (prev - 1 + results.length) % results.length : 0));
              } else if (e.key === 'Enter' && results[activeIndex]) {
                e.preventDefault();
                handleSelectItem(results[activeIndex]);
              }
            }}
            placeholder="Search student name, phone, STU ID, enquiry, or page..."
            style={{
              flex: 1,
              border: 'none',
              outline: 'none',
              fontSize: '0.96rem',
              background: 'transparent',
              color: '#0f172a',
              minWidth: 0
            }}
          />
          <kbd style={{
            fontSize: '0.72rem',
            padding: '2px 7px',
            borderRadius: '5px',
            background: '#f1f5f9',
            border: '1px solid #cbd5e1',
            color: '#475569'
          }}>
            ESC
          </kbd>
        </div>

        <div style={{ maxHeight: '380px', overflowY: 'auto', padding: '8px' }}>
          {results.length === 0 ? (
            <div style={{ padding: '26px 14px', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
              No students, enquiries, or pages found matching &quot;{query}&quot;
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === activeIndex;
              const badgeLabel =
                item.type === 'student' ? 'Student Ledger' :
                item.type === 'enquiry' ? 'Enquiry Lead' :
                item.group;
              const badgeColor =
                item.type === 'student' ? { bg: '#dcfce7', fg: '#15803d' } :
                item.type === 'enquiry' ? { bg: '#fef3c7', fg: '#92400e' } :
                { bg: '#eff6ff', fg: '#1d4ed8' };
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectItem(item)}
                  onMouseEnter={() => setActiveIndex(idx)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: 'none',
                    background: isSelected ? '#eff6ff' : 'transparent',
                    cursor: 'pointer',
                    textAlign: 'left'
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.9rem' }}>
                      {item.label}
                    </div>
                    {item.sub && (
                      <div style={{ fontSize: '0.77rem', color: '#64748b', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.sub}
                      </div>
                    )}
                  </div>
                  <span style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '999px',
                    background: badgeColor.bg,
                    color: badgeColor.fg,
                    flexShrink: 0
                  }}>
                    {badgeLabel}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
