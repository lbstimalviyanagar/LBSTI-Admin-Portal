# CHANGELOG — LBSTIMN Admin Portal

## 2026-12-19 — Phase 0 (Baseline & Decisions)
- **Decisions recorded:**
  - Database: MySQL on Hostinger (`php_backend/config.php` excluded from Git and FTP deploy). No separate staging DB configured in this repo.
  - NTC, PTC, and NPTC remain three distinct courses in the course master.
  - Lead auto-assignment default: Sahil Choudhary via configurable setting (Phase 3).
  - Calendar, Content Planner, and Tasks will be built out properly (Phase 6).
  - Fee Pending definition (centralized in `frontend/src/utils/kpis.js`): active student with outstanding balance `> 0`, excluding completed and dropped students.
  - `"Verification"` lead status: counted inside Active Pipeline, excluded from urgent Overdue Follow-ups across Dashboard, Enquiries, Sidebar badge, and DailyReminder.
  - Faculty utilization count: distinct active students per teacher (deduplicated across ongoing/upcoming batches), with total active seats and batch count shown alongside.
  - AI Operations Assistant deferred until after Phases 1–7 (files preserved on disk; `<AiAssistantDrawer />` mount paused in `App.jsx`).
- **Backup status:** Reminder issued to export full Hostinger MySQL backup and baseline row counts prior to deploying or starting Phase 2 (no DB writes, migrations, or destructive operations performed in Phase 1).

## 2026-12-19 — Phase 1 (Correct Numbers Everywhere — Frontend Only)
- **Migrations run:** None.
- **Data rows affected:** 0 (read/display reconciliation only; no financial amounts, dates, or statuses changed).
- **Files created:**
  - `frontend/src/utils/kpis.js` — single shared KPI definitions module with JSDoc specs for all metrics.
  - `CHANGELOG.md` — this changelog.
- **Files modified:**
  - `frontend/src/utils/helpers.js` — added `"Pending Approval"` to `STATUSES`, `OPEN_STATUSES`, `SCOL`, and `normalizeStatus()`.
  - `frontend/src/App.jsx` — Enquiries sidebar badge now uses `computeEnquiryKpis()` (`overdue + due today`, no 14-day cap) and passes overdue/due-today breakdown to `Sidebar`; deferred `<AiAssistantDrawer />` mount cleanly without deleting AI files.
  - `frontend/src/components/Sidebar.jsx` — updated Enquiries badge tooltip/title to clearly show `"X overdue + Y due today follow-ups"`.
  - `frontend/src/components/DailyReminder.jsx` — switched to `computeEnquiryKpis()` so reminder counts match Dashboard, Enquiries, and Sidebar.
  - `frontend/src/pages/DashboardPage.jsx` — wired enquiry KPIs, monthly income/expense actuals (fixed `expenseDate` camelCase mismatch and separated `Upcoming / Pending`), dynamic collection label, attendance `%` / unmarked count, `"Not marked"` state for 5-Day Absent when marking is incomplete, real active student/seat/fee-pending counts, and deduplicated faculty utilization matching `BatchesPage`.
  - `frontend/src/components/EnquiryDashboard.jsx` — wired `computeEnquiryKpis()` so Active, Pending FU, Overdue, and status breakdown (including `"Pending Approval"`) reconcile identically with Dashboard and Enquiries table.
  - `frontend/src/components/EnquiriesTable.jsx` — wired `isActiveLead`, `isPendingFollowUp`, and `isOverdueFollowUp` from `kpis.js` (null/1899 date guard + unified status rules) and `"Pending Approval"` filter option via `STATUSES`.
  - `frontend/src/pages/StudentAttendancePage.jsx` — switched attendance `%` to `present / totalEnrolled`, always displays `Unmarked` count, and shows `"Not marked"` when 0 students are marked.
  - `frontend/src/components/StudentsSection.jsx` — Status column now displays the student's real resolved status (`Active` / `Completed` / `Dropped` / `Inactive`), and `Fee Pending` filter + Fee Status cell use the shared active + `outstandingBalance > 0` definition from `kpis.js`.
  - `frontend/src/components/PaymentsSection.jsx` — Outstanding Dues KPI card now uses `computeFeePendingKpis()`, showing the exact reconciled active Fee Pending count matching Students and clearly labeling any excluded non-active student or enquiry-only balances.
  - `frontend/src/pages/ExpensesPage.jsx` — Monthly expense actuals now strictly count `Paid` expenses dated `<= today` via `computeMonthlyFinanceKpis()`, showing `Pending` and future-dated expenses separately as `Upcoming / Pending`.
  - `frontend/src/pages/BatchesPage.jsx` — reused `computeFacultyUtilization`, `getBatchRosterTokensShared`, and `getBatchSeatCountShared` from `kpis.js` so Dashboard and Batches match identically.

## 2026-12-19 — Phase 2 (Data Integrity & Validation)
- **Migrations added (additive-only, non-destructive, idempotent):**
  - `php_backend/migrations/2026121901_phase2_integrity_schema.php` — adds `enquiries.{is_deleted, deleted_at, deleted_by, course_id}`, `courses.{canonical_course_id, merged_note}`, `course_aliases` table, `publish_status` (`ENUM('draft','published') DEFAULT 'published'`) on `course_content`/`course_syllabus`/`course_notes`, and `expenses.{is_deleted, deleted_at}`. NO `DROP`, NO column renames, NO data deletion.
- **Data rows affected in production:** **0** (cleanup script & SQL pack are dry-run only; awaiting verified Hostinger MySQL backup + Sahil's approval of exact row IDs before running `--apply --backup-confirmed`).
- **Files created:**
  - `php_backend/migrations/2026121901_phase2_integrity_schema.php`
  - `php_backend/scripts/phase2_cleanup_dryrun.php` (strictly CLI-only, dry-run default; covers 1899/0000 date audit, 3 expense category fixes, Test lead soft-delete, ADCA test content → `draft`, and course variant audit preserving NTC/PTC/NPTC)
  - `php_backend/scripts/.htaccess` (denies web access)
  - `migrations/phase2_cleanup_dryrun.sql` (read-only phpMyAdmin audit queries + commented transaction template)
- **Files modified:**
  - `frontend/src/utils/helpers.js` — `localDate()`/`parseDate()` reject `0000-00-00` and `<= 1900` (fixes 1899 bug while keeping valid DOBs `1901+`); formatters return `"Not set"` for null/invalid dates; added `validateIndianMobile()` (placeholder rejection) and `validateEnquiryDates()`.
  - `php_backend/controllers/EnquiryController.php` — added Indian mobile + placeholder validation, active-lead follow-up required, `followUpDate >= inquiryDate`, cross-module duplicate phone check (`enquiries` + `admission_applications` + `students`), soft-delete `is_deleted = 1` (remarks preserved), and `COALESCE(is_deleted, 0) = 0` filters on reads/checks.
  - `frontend/src/components/NewEnquiryForm.jsx` — wired new validators, canonical `api.getCourses()` dropdown (removed hardcoded `COURSES` merge), cross-module duplicate warning banner, and fixed bug where `duplicateContact` auto-enabled `allowRepeatContact: true`.
  - `frontend/src/components/EditLeadModal.jsx` — wired new validators and canonical `api.getCourses()` dropdown (keeps current legacy course only if already saved on that record).
  - `frontend/src/components/StudentsSection.jsx` — switched Add Student course dropdown (line 1814) from hardcoded `COURSES` to canonical `courseCatalog` from `api.getCourses()`.
  - `php_backend/controllers/CourseContentController.php` — added guarded `publish_status` support; filtered `getPublicCourseDetail()` so only `'published'` modules/syllabus sync to `lbstimn.com`.
  - `frontend/src/pages/CourseContentPage.jsx` — added Draft/Published badge + 1-click toggle per module and Publish Status dropdown inside Module modal (defaults new modules to `draft`).
  - `php_backend/controllers/UserController.php` & `php_backend/index.php` — added `GET /users/{id}/assigned-records` and enforced transactional reassignment of open leads (with remark), active batches, and open tasks before deactivating any user (`HTTP 409` if omitted).
  - `frontend/src/services/api.js` & `frontend/src/pages/UserManagementPage.jsx` — added `getUserAssignedRecords()` and mandatory Reassign modal before deactivating a user with open work.

## 2026-12-19 — Phase 3 (Counselor Workflow)
- **Migrations added (additive-only, non-destructive, idempotent):**
  - `php_backend/migrations/2026121902_phase3_counselor_workflow.php` — creates `portal_settings` (seeded with `lead_assignment_mode='single'`, `lead_default_assignee='Sahil Choudhary'`, `lead_round_robin_index='0'`), creates `lead_outcomes` (immutable call outcome log), and adds nullable `portal_users.last_login_at`.
- **Data rows affected:** 0 existing records altered (only 3 initial `INSERT IGNORE` config rows in `portal_settings`).
- **Files created:**
  - `php_backend/migrations/2026121902_phase3_counselor_workflow.php`
  - `php_backend/controllers/SettingsController.php` — `resolveNextLeadAssignee()`, `GET/PATCH /settings/lead-assignment`.
  - `frontend/src/pages/MyDayPage.jsx` — daily due-today + overdue queue (sorted by due date then enquiry date) with Call, WhatsApp, and one-tap Call Outcome Logging modal (`Connected`, `Not picked`, `Switched off`, `Demo booked`, `Visit booked`, `Not interested`, `Wrong number`, quick presets Tomorrow / 3 days / 1 week / Custom).
- **Files modified:**
  - `php_backend/controllers/AuthController.php` — updates `portal_users.last_login_at` on login.
  - `php_backend/controllers/UserController.php` — returns `lastLoginAt`.
  - `php_backend/controllers/EnquiryController.php` — auto-assigns new leads via `resolveNextLeadAssignee()`, adds `GET/POST /enquiries/{id}/outcomes` (immutable history + remark + status/FU update in one transaction), and `POST /enquiries/bulk-action` (`assign`, `followup_date`, `status` with validation & remarks).
  - `php_backend/index.php` — routes `public/enquiry` through `resolveNextLeadAssignee()` (default `New Enquiry` + next-working-day follow-up), plus `settings/lead-assignment`, `enquiries/bulk-action`, and `enquiries/{id}/outcomes`.
  - `frontend/src/services/api.js` — added outcome, bulk-action, and lead-assignment settings helpers.
  - `frontend/src/utils/kpis.js` — added `unassignedActiveCount` and `computeCounselorConversionReport()`.
  - `frontend/src/utils/permissions.js` & `frontend/src/utils/navigation.js` — added **My Day** under `Admissions & CRM` (default landing for counselors), removed `'payments'` from default Counselor permissions (lead management only; no finance access by default).
  - `frontend/src/App.jsx` & `frontend/src/pages/EnquiriesPage.jsx` — mounted `MyDayPage` and passed `onToast` to `EnquiriesTable`.
  - `frontend/src/components/EnquiriesTable.jsx` — added filters (`Unassigned`, `No follow-up set`, `Due today`, `Overdue`), expanded search (`name`, `phone`, `email`, `locality`, `course`, `counselor`, `status`), row checkboxes + bulk action bar (`assign` / `followup_date` / `status`) with confirmation modal showing exact record count.
  - `frontend/src/components/StudentsSection.jsx` — added filtered **Export CSV** button (Enquiries & Payments already had filtered CSV export).
  - `frontend/src/components/Topbar.jsx` — clarified notification badge breakdown, added daily digest (`due today` + `overdue`), and admin alerts for unassigned active leads & pending online admissions older than 2 days.
  - `frontend/src/pages/UserManagementPage.jsx` — added **Lead Auto-Assignment Setting** card (single vs round-robin), **Last Login** column, `DD MMM YYYY` created dates, and finance-restricted Counselor defaults.
  - `frontend/src/pages/DashboardPage.jsx` — added **Unassigned Active Leads** alert banner and **Counselor-wise Conversion Report** alongside Lead Source Conversion.
