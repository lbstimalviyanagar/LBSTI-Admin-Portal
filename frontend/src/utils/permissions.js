/**
 * Evaluates whether a user can access a menu item based on their role and explicit permissions.
 */
export function hasMenuAccess(user, menuId) {
  if (!user) return false;
  
  // Super-admin always has access to all menus
  const role = String(user.role || '').toLowerCase();
  if (role === 'admin') return true;

  // Student accounts use their own-record portal instead of staff menus.
  if (role === 'student') return false;

  // An explicitly empty permission list must deny all staff menus.
  if (user.menuPermissionsConfigured === true || (Array.isArray(user.menuPermissions) && user.menuPermissions.length > 0)) {
    if (!Array.isArray(user.menuPermissions)) return false;
    return user.menuPermissions.includes(menuId);
  }

  // Base role defaults if not explicitly configured:
  if (role === 'teacher' || role === 'faculty') {
    return ['attendance', 'student_attendance', 'batches', 'tasks', 'course_content'].includes(menuId);
  }

  // Default counselor / receptionist access — lead management only (NO finance access)
  if (['counselor', 'receptionist', 'user', 'staff'].includes(role)) {
    return [
      'enquiries',
      'students',
      'student_attendance',
      'attendance',
      'tasks',
      'batches',
      'course_content',
      'social_planner'
    ].includes(menuId);
  }

  return false;
}

export function getDefaultTabForUser(user) {
  if (!user) return 'dashboard';
  const role = String(user.role || '').toLowerCase().trim();
  if (role === 'student') return 'dashboard';

  // Block F: My Day is the default landing page for Admin & Counselor
  if (role === 'admin') return 'my-day';

  if (role === 'teacher' || role === 'faculty') {
    if (hasMenuAccess(user, 'student_attendance')) return 'student-attendance';
    const teacherFallbacks = [
      ['attendance', 'attendance'],
      ['batches', 'batches'],
      ['tasks', 'tasks'],
      ['course_content', 'course-content']
    ];
    const match = teacherFallbacks.find(([perm]) => hasMenuAccess(user, perm));
    return match ? match[1] : 'dashboard';
  }

  if (role === 'social_media') return 'social-planner';
  if (role === 'accountant') return 'payments';

  // Counselor / Staff / Other
  if (hasMenuAccess(user, 'enquiries')) return 'my-day';
  const staffFallbacks = [
    ['payments', 'payments'],
    ['students', 'students'],
    ['student_attendance', 'student-attendance'],
    ['batches', 'batches'],
    ['tasks', 'tasks'],
    ['attendance', 'attendance'],
    ['course_content', 'course-content'],
    ['social_planner', 'social-planner']
  ];
  const match = staffFallbacks.find(([perm]) => hasMenuAccess(user, perm));
  return match ? match[1] : 'dashboard';
}

export const AVAILABLE_MENUS = [
  { id: 'enquiries', label: 'Enquiries', description: 'Leads, calls, and conversions' },
  { id: 'payments', label: 'Payments', description: 'Fee receipts and payment logs' },
  { id: 'students', label: 'Students', description: 'Enrolled students database' },
  { id: 'student_attendance', label: 'Student Attendance', description: 'Student & batch daily attendance' },
  { id: 'course_content', label: 'Course Content', description: 'Syllabus, modules, and study notes' },
  { id: 'social_planner', label: 'Content Planner', description: 'Social media calendar and campaigns' },
  { id: 'attendance', label: 'Staff Attendance', description: 'Daily clock-in and staff tracking' },
  { id: 'tasks', label: 'Tasks', description: 'Staff task assignments' },
  { id: 'batches', label: 'Batches', description: 'Daily batch schedules' }
];
