import React, { useMemo } from 'react';
import Icon from './Icons';
import { hasMenuAccess } from '../utils/permissions';

export default function MobileBottomNav({
  user,
  tab,
  setTab,
  mobileNavOpen,
  onToggleMore,
  onCloseMore,
  overdueEnquiriesCount = 0,
  pendingAdmissionsCount = 0,
  dueTasksCount = 0
}) {
  const role = String(user?.role || '').toLowerCase();

  const primaryItems = useMemo(() => {
    if (!user || role === 'student') return [];

    const slots = [];

    // Slot 1: Enquiries (or fallback to Dashboard / Online Admissions)
    if (hasMenuAccess(user, 'enquiries')) {
      slots.push({
        id: 'enquiries',
        label: 'Enquiries',
        tab: 'table',
        activeTabs: ['new', 'table'],
        icon: 'inbox',
        dotCount: overdueEnquiriesCount
      });
    } else {
      slots.push({
        id: 'dashboard',
        label: 'Home',
        tab: 'dashboard',
        activeTabs: ['dashboard'],
        icon: 'dashboard',
        dotCount: 0
      });
    }

    // Slot 2: Students (fallback to Batches or Tasks)
    if (hasMenuAccess(user, 'students')) {
      slots.push({
        id: 'students',
        label: 'Students',
        tab: 'students',
        activeTabs: ['students'],
        icon: 'users',
        dotCount: 0
      });
    } else if (hasMenuAccess(user, 'batches')) {
      slots.push({
        id: 'batches',
        label: 'Batches',
        tab: 'batches',
        activeTabs: ['batches'],
        icon: 'dashboard',
        dotCount: 0
      });
    } else if (hasMenuAccess(user, 'tasks')) {
      slots.push({
        id: 'tasks',
        label: 'Tasks',
        tab: 'tasks',
        activeTabs: ['tasks'],
        icon: 'check',
        dotCount: dueTasksCount
      });
    }

    // Slot 3: Attendance (Student Attendance preferred, else Staff Attendance)
    if (hasMenuAccess(user, 'student_attendance')) {
      slots.push({
        id: 'student-attendance',
        label: 'Attendance',
        tab: 'student-attendance',
        activeTabs: ['student-attendance'],
        icon: 'clipboard',
        dotCount: 0
      });
    } else if (hasMenuAccess(user, 'attendance')) {
      slots.push({
        id: 'attendance',
        label: 'Attendance',
        tab: 'attendance',
        activeTabs: ['attendance'],
        icon: 'clock',
        dotCount: 0
      });
    }

    // Slot 4: Payments (swap with Batches or Tasks if user lacks Payments permission)
    if (hasMenuAccess(user, 'payments')) {
      slots.push({
        id: 'payments',
        label: 'Payments',
        tab: 'payments',
        activeTabs: ['payments'],
        icon: 'fee',
        dotCount: 0
      });
    } else if (hasMenuAccess(user, 'batches') && !slots.some((s) => s.id === 'batches')) {
      slots.push({
        id: 'batches',
        label: 'Batches',
        tab: 'batches',
        activeTabs: ['batches'],
        icon: 'dashboard',
        dotCount: 0
      });
    } else if (hasMenuAccess(user, 'tasks') && !slots.some((s) => s.id === 'tasks')) {
      slots.push({
        id: 'tasks',
        label: 'Tasks',
        tab: 'tasks',
        activeTabs: ['tasks'],
        icon: 'check',
        dotCount: dueTasksCount
      });
    } else if (hasMenuAccess(user, 'course_content')) {
      slots.push({
        id: 'course-content',
        label: 'Courses',
        tab: 'course-content',
        activeTabs: ['course-content'],
        icon: 'book',
        dotCount: 0
      });
    }

    return slots.slice(0, 4);
  }, [user, role, overdueEnquiriesCount, dueTasksCount]);

  if (!user || role === 'student' || primaryItems.length === 0) {
    return null;
  }

  const visibleTabs = new Set(primaryItems.flatMap((i) => i.activeTabs));
  const isMoreActive = mobileNavOpen || !visibleTabs.has(tab);
  const moreHasAlerts =
    pendingAdmissionsCount > 0 ||
    (!primaryItems.some((i) => i.id === 'tasks') && dueTasksCount > 0);

  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile Bottom Navigation">
      {primaryItems.map((item) => {
        const active = !mobileNavOpen && item.activeTabs.includes(tab);
        return (
          <button
            key={item.id}
            type="button"
            className={`mbn-item ${active ? 'is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => {
              if (onCloseMore) onCloseMore();
              setTab(item.tab);
            }}
          >
            <span className="mbn-ic">
              <Icon name={item.icon} size={20} />
              {item.dotCount > 0 && (
                <span className="mbn-dot" aria-label={`${item.dotCount} alerts`} />
              )}
            </span>
            <span className="mbn-label">{item.label}</span>
          </button>
        );
      })}

      <button
        type="button"
        className={`mbn-item ${isMoreActive ? 'is-active' : ''}`}
        aria-expanded={mobileNavOpen}
        aria-label="Open grouped menu drawer"
        onClick={onToggleMore}
      >
        <span className="mbn-ic">
          <Icon name="menu" size={20} />
          {moreHasAlerts && <span className="mbn-dot mbn-dot-warn" aria-hidden="true" />}
        </span>
        <span className="mbn-label">More</span>
      </button>
    </nav>
  );
}
