import React, { useState, useEffect, useMemo } from 'react';
import Icon from './Icons';
import { ORG } from '../utils/helpers';
import {
  SIDEBAR_GROUPS_STORAGE_KEY,
  getVisibleNavGroups,
  getGroupIdForTab
} from '../utils/navigation';

function readStoredGroups(groups) {
  const defaults = {};
  groups.forEach((g) => {
    defaults[g.id] = true;
  });
  try {
    const raw = localStorage.getItem(SIDEBAR_GROUPS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return { ...defaults, ...parsed };
    }
  } catch {
    // ignore storage errors
  }
  return defaults;
}

export default function Sidebar({
  user,
  tab,
  setTab,
  onLogout,
  collapsed,
  setCollapsed,
  mobileNavOpen = false,
  onNavClick,
  pendingAdmissionsCount = 0,
  overdueEnquiriesCount = 0,
  overdueFollowUpsBreakdown = null,
  dueTasksCount = 0
}) {
  const role = String(user?.role || '').toLowerCase();
  const effectiveCollapsed = collapsed && !mobileNavOpen;

  const visibleGroups = useMemo(() => getVisibleNavGroups(user), [user]);

  const [openGroups, setOpenGroups] = useState(() => readStoredGroups(visibleGroups));
  const [railTooltip, setRailTooltip] = useState(null);

  // Always auto-expand whichever group contains the currently active tab
  useEffect(() => {
    const activeGroupId = getGroupIdForTab(tab, visibleGroups);
    if (!activeGroupId) return;
    setOpenGroups((prev) => {
      if (prev[activeGroupId] === true) return prev;
      const next = { ...prev, [activeGroupId]: true };
      try {
        localStorage.setItem(SIDEBAR_GROUPS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [tab, visibleGroups]);

  // Clear floating rail tooltip when expanding sidebar
  useEffect(() => {
    if (!effectiveCollapsed) {
      setRailTooltip(null);
    }
  }, [effectiveCollapsed]);

  const toggleGroup = (groupId) => {
    setOpenGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        localStorage.setItem(SIDEBAR_GROUPS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const badgeCounts = {
    overdueEnquiries: overdueEnquiriesCount,
    pendingAdmissions: pendingAdmissionsCount,
    dueTasks: dueTasksCount
  };

  const handleLogoClick = () => {
    setTab('dashboard');
    if (onNavClick) onNavClick();
  };

  const showFloatingTooltip = (e, text) => {
    if (!effectiveCollapsed || !text) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setRailTooltip({
      text,
      top: rect.top + rect.height / 2,
      left: rect.right + 10
    });
  };

  const hideFloatingTooltip = () => {
    if (railTooltip) setRailTooltip(null);
  };

  return (
    <aside className="sidebar" aria-label="Sidebar">
      {/* ============================================================ */}
      {/* 1. FIXED HEADER: Logo, Brand & Collapse Toggle              */}
      {/* ============================================================ */}
      <div className="sidebar-header">
        <div className="brand">
          <div
            className="brand-logo-container clickable-brand-logo"
            role="button"
            tabIndex={0}
            title="LBSTIMN Home / Master Dashboard"
            aria-label="LBSTIMN Home / Master Dashboard"
            onClick={handleLogoClick}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleLogoClick();
              }
            }}
          >
            <div className="logo-mark">
              {ORG.logoUrl ? <img src={ORG.logoUrl} alt={ORG.name} /> : <span>{ORG.initials}</span>}
            </div>
            {effectiveCollapsed && (
              <button
                className="sidebar-toggle-btn collapsed-btn"
                type="button"
                aria-label="Expand sidebar"
                data-tooltip-right="Expand sidebar"
                onClick={(e) => {
                  e.stopPropagation();
                  setCollapsed(false);
                }}
                onMouseEnter={(e) => showFloatingTooltip(e, 'Expand sidebar')}
                onMouseLeave={hideFloatingTooltip}
                onFocus={(e) => showFloatingTooltip(e, 'Expand sidebar')}
                onBlur={hideFloatingTooltip}
              >
                <span className="ic"><Icon name="sidebar" size={20} /></span>
              </button>
            )}
          </div>

          {!effectiveCollapsed && (
            <div
              className="brand-text clickable-brand-text"
              role="button"
              tabIndex={0}
              title="LBSTIMN Home / Master Dashboard"
              aria-label="LBSTIMN Home / Master Dashboard"
              onClick={handleLogoClick}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleLogoClick();
                }
              }}
            >
              <b>{ORG.name}</b>
              <span>{ORG.tagline}</span>
            </div>
          )}

          {!effectiveCollapsed && (
            <button
              className="sidebar-toggle-btn expanded-btn"
              type="button"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              onClick={() => setCollapsed(true)}
            >
              <span className="ic"><Icon name="sidebar" size={18} /></span>
            </button>
          )}
        </div>
      </div>

      {/* ============================================================ */}
      {/* 2. SCROLLABLE MIDDLE SECTION: 5 Collapsible Nav Groups      */}
      {/* ============================================================ */}
      <div className="sidebar-scrollable">
        <nav aria-label="Main">
          {role === 'student' && (
            <button
              className="nav-item"
              type="button"
              aria-current={tab === 'dashboard' ? 'page' : undefined}
              onClick={() => {
                setTab('dashboard');
                if (onNavClick) onNavClick();
              }}
              data-tooltip-right={effectiveCollapsed ? 'My Student Portal' : undefined}
              onMouseEnter={(e) => showFloatingTooltip(e, 'My Student Portal')}
              onMouseLeave={hideFloatingTooltip}
            >
              <span className="ic"><Icon name="users" size={20} /></span>
              <span className="label">My Student Portal</span>
            </button>
          )}

          {visibleGroups.map((group, groupIndex) => {
            const isOpen = openGroups[group.id] !== false;
            const groupBadgeTotal = group.items.reduce(
              (sum, it) => sum + (it.badgeKey ? (badgeCounts[it.badgeKey] || 0) : 0),
              0
            );

            return (
              <div
                key={group.id}
                className={`sidebar-group ${isOpen ? 'is-open' : 'is-closed'}`}
              >
                {effectiveCollapsed ? (
                  <div className="sidebar-rail-divider" aria-hidden="true" />
                ) : (
                  <button
                    type="button"
                    className={`sidebar-group-header ${groupIndex === 0 ? 'first' : ''}`}
                    aria-expanded={isOpen}
                    onClick={() => toggleGroup(group.id)}
                  >
                    <span className="sgh-label">{group.label}</span>
                    <span className="sgh-right">
                      {!isOpen && groupBadgeTotal > 0 && (
                        <span className="sgh-dot" title={`${groupBadgeTotal} pending`} />
                      )}
                      <span className={`sgh-chevron ${isOpen ? 'is-open' : ''}`}>
                        <Icon name="chevD" size={14} />
                      </span>
                    </span>
                  </button>
                )}

                <div
                  className={`sidebar-group-items ${effectiveCollapsed || isOpen ? 'is-open' : 'is-closed'}`}
                >
                  <div className="sidebar-group-inner">
                    {group.items.map((item) => {
                      const isActive = item.activeTabs.includes(tab);
                      const badgeCount = item.badgeKey ? (badgeCounts[item.badgeKey] || 0) : 0;
                      const badgeTitle = item.badgeKey === 'overdueEnquiries' && overdueFollowUpsBreakdown
                        ? `${overdueFollowUpsBreakdown.overdue} overdue + ${overdueFollowUpsBreakdown.dueToday} due today follow-ups`
                        : item.badgeKey === 'pendingAdmissions'
                          ? `${badgeCount} pending online admissions`
                          : item.badgeKey === 'dueTasks'
                            ? `${badgeCount} due tasks`
                            : `${badgeCount} pending`;
                      const tooltipText =
                        badgeCount > 0 ? `${item.label} (${badgeTitle})` : item.label;

                      return (
                        <button
                          key={item.id}
                          className="nav-item"
                          type="button"
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => {
                            setTab(item.tab);
                            if (onNavClick) onNavClick();
                          }}
                          data-tooltip-right={effectiveCollapsed ? tooltipText : undefined}
                          onMouseEnter={(e) => showFloatingTooltip(e, tooltipText)}
                          onMouseLeave={hideFloatingTooltip}
                          onFocus={(e) => showFloatingTooltip(e, tooltipText)}
                          onBlur={hideFloatingTooltip}
                        >
                          <span className="ic">
                            <Icon name={item.icon} size={19} />
                            {effectiveCollapsed && badgeCount > 0 && (
                              <span
                                className={`nav-rail-dot tone-${item.badgeTone || 'warning'}`}
                                aria-hidden="true"
                              />
                            )}
                          </span>
                          <span className="label">{item.label}</span>
                          {!effectiveCollapsed && badgeCount > 0 && (
                            <span
                              className={`nav-badge tone-${item.badgeTone || 'warning'}`}
                              title={badgeTitle}
                              aria-label={badgeTitle}
                            >
                              {badgeCount > 99 ? '99+' : badgeCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </nav>
      </div>

      {/* ============================================================ */}
      {/* 3. FIXED FOOTER: Logout Button                              */}
      {/* ============================================================ */}
      <div className="sidebar-footer">
        <button
          className="logout"
          type="button"
          onClick={onLogout}
          data-tooltip-right={effectiveCollapsed ? 'Logout' : undefined}
          onMouseEnter={(e) => showFloatingTooltip(e, 'Logout')}
          onMouseLeave={hideFloatingTooltip}
          onFocus={(e) => showFloatingTooltip(e, 'Logout')}
          onBlur={hideFloatingTooltip}
        >
          <span className="ic"><Icon name="logout" size={19} /></span>
          <span className="label">Logout</span>
        </button>
      </div>

      {/* Unclipped Fixed Rail Tooltip */}
      {effectiveCollapsed && railTooltip && (
        <div
          className="sidebar-floating-tooltip"
          style={{ top: `${railTooltip.top}px`, left: `${railTooltip.left}px` }}
          role="tooltip"
        >
          {railTooltip.text}
        </div>
      )}
    </aside>
  );
}
