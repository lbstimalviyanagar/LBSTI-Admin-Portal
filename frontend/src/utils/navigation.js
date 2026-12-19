import { hasMenuAccess } from './permissions';

export const SIDEBAR_GROUPS_STORAGE_KEY = 'lbsti_sidebar_groups';

export function buildNavGroups(user) {
  const role = String(user?.role || '').toLowerCase();
  const isAdmin = role === 'admin';
  const isNotStudent = role !== 'student';

  return [
    {
      id: 'admissions-crm',
      label: 'Admissions & CRM',
      items: [
        {
          id: 'my-day',
          label: 'My Day',
          tab: 'my-day',
          activeTabs: ['my-day'],
          icon: 'clock',
          badgeKey: 'overdueEnquiries',
          badgeTone: 'danger',
          allowed: hasMenuAccess(user, 'enquiries')
        },
        {
          id: 'enquiries',
          label: 'Enquiries',
          tab: 'table',
          activeTabs: ['new', 'table'],
          icon: 'inbox',
          allowed: hasMenuAccess(user, 'enquiries')
        },
        {
          id: 'online-admissions',
          label: 'Online Admissions',
          tab: 'online-admissions',
          activeTabs: ['online-admissions'],
          icon: 'userCheck',
          badgeKey: 'pendingAdmissions',
          badgeTone: 'warning',
          allowed: hasMenuAccess(user, 'students') || hasMenuAccess(user, 'enquiries')
        }
      ]
    },
    {
      id: 'academics',
      label: 'Academics',
      items: [
        {
          id: 'students',
          label: 'Students',
          tab: 'students',
          activeTabs: ['students'],
          icon: 'users',
          allowed: hasMenuAccess(user, 'students')
        },
        {
          id: 'batches',
          label: 'Batches',
          tab: 'batches',
          activeTabs: ['batches'],
          icon: 'dashboard',
          allowed: hasMenuAccess(user, 'batches')
        },
        {
          id: 'student-attendance',
          label: 'Student Attendance',
          tab: 'student-attendance',
          activeTabs: ['student-attendance'],
          icon: 'clipboard',
          allowed: hasMenuAccess(user, 'student_attendance')
        },
        {
          id: 'course-content',
          label: 'Course Content',
          tab: 'course-content',
          activeTabs: ['course-content'],
          icon: 'book',
          allowed: hasMenuAccess(user, 'course_content')
        }
      ]
    },
    {
      id: 'finance',
      label: 'Finance',
      items: [
        {
          id: 'payments',
          label: 'Payments',
          tab: 'payments',
          activeTabs: ['payments'],
          icon: 'fee',
          allowed: hasMenuAccess(user, 'payments')
        },
        {
          id: 'expenses',
          label: 'Expenses',
          tab: 'expenses',
          activeTabs: ['expenses'],
          icon: 'receipt',
          allowed: isAdmin
        }
      ]
    },
    {
      id: 'website-growth',
      label: 'Website & Growth',
      items: [
        {
          id: 'blog-manager',
          label: 'Website Blog',
          tab: 'blog-manager',
          activeTabs: ['blog-manager'],
          icon: 'document',
          allowed: isNotStudent
        },
        {
          id: 'social-planner',
          label: 'Content Planner',
          tab: 'social-planner',
          activeTabs: ['social-planner'],
          icon: 'share',
          allowed: hasMenuAccess(user, 'social_planner')
        }
      ]
    },
    {
      id: 'operations',
      label: 'Operations',
      items: [
        {
          id: 'attendance',
          label: 'Staff Attendance',
          tab: 'attendance',
          activeTabs: ['attendance'],
          icon: 'clock',
          allowed: hasMenuAccess(user, 'attendance')
        },
        {
          id: 'tasks',
          label: 'Tasks',
          tab: 'tasks',
          activeTabs: ['tasks'],
          icon: 'check',
          badgeKey: 'dueTasks',
          badgeTone: 'info',
          allowed: hasMenuAccess(user, 'tasks')
        },
        {
          id: 'calendar',
          label: 'Calendar & Events',
          tab: 'calendar',
          activeTabs: ['calendar'],
          icon: 'calendar',
          allowed: isNotStudent
        },
        {
          id: 'users',
          label: 'Users',
          tab: 'users',
          activeTabs: ['users'],
          icon: 'shieldCheck',
          allowed: isAdmin
        }
      ]
    }
  ];
}

export function getVisibleNavGroups(user) {
  return buildNavGroups(user)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.allowed)
    }))
    .filter((group) => group.items.length > 0);
}

export function getGroupIdForTab(tab, groups) {
  for (const group of groups) {
    if (group.items.some((item) => item.activeTabs.includes(tab))) {
      return group.id;
    }
  }
  return null;
}

export function getTabBreadcrumb(tab, user) {
  const role = String(user?.role || '').toLowerCase();
  if (tab === 'dashboard') {
    return {
      groupLabel: role === 'student' ? 'Portal' : 'Overview',
      pageLabel: role === 'student' ? 'My Student Portal' : 'Master Dashboard'
    };
  }
  if (tab === 'new') {
    return {
      groupLabel: 'Admissions & CRM',
      pageLabel: 'New Enquiry'
    };
  }
  const allGroups = buildNavGroups(user);
  for (const group of allGroups) {
    const found = group.items.find((item) => item.activeTabs.includes(tab));
    if (found) {
      return {
        groupLabel: group.label,
        pageLabel: found.label
      };
    }
  }
  return {
    groupLabel: 'Admin Portal',
    pageLabel: 'Dashboard'
  };
}
