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

## 2026-12-19 — Phase 4 (Finance Clarity)
- **Migrations added (additive-only, non-destructive, idempotent):**
  - `php_backend/migrations/2026121903_phase4_finance_clarity.php` — creates `receipt_sequences`, adds soft-cancel audit columns (`is_deleted`, `cancelled_at`, `cancelled_by`, `cancelled_reason`) on `fees`, adds `payment_amount` and `payment_status` on `admission_applications`, and adds `label` on `student_installments`. Zero historical amounts, dates, or statuses changed.
- **Data rows affected in production:** **0** (opening-installment migration & receipt gap audit are dry-run only).
- **Files created:**
  - `php_backend/migrations/2026121903_phase4_finance_clarity.php`
  - `php_backend/scripts/phase4_finance_dryrun.php` (CLI-only dry-run default; audits receipt gaps/cancelled receipts and plans single `'Opening balance'` installments for active students with `balance > 0` and 0 existing installments; requires `--apply --backup-confirmed`)
  - `migrations/phase4_finance_audit.sql` (read-only phpMyAdmin audit queries)
- **Files modified:**
  - `php_backend/controllers/ReceiptController.php` & `php_backend/index.php` — replaced raw `fees.id` receipt numbers with sequential per-year `receipt_sequences` counter (`SELECT ... FOR UPDATE`), seeded from existing max number per year; added `GET /api/receipts/audit`.
  - `php_backend/controllers/FeeController.php` — replaced hard `DELETE FROM fees` with soft-cancel (`status = 'Cancelled'`, `is_deleted = 1`, `cancelled_at`, `cancelled_by`, `cancelled_reason`) so receipts stay auditable.
  - `php_backend/controllers/AdmissionApplicationController.php` — stores & returns `payment_amount` and `payment_status`; on approval links/closes matching open enquiries by `application_ref` OR last 10 phone digits with a permanent remark (never deletes) and marks `payment_status = 'Verified'` when initial payment is recorded; converted paired enquiry hard-delete in `deleteAdminAdmission` to soft-delete.
  - `frontend/src/pages/OnlineAdmissionsPage.jsx` — Payment & UTR column now displays Amount, Payment Mode, UTR, and Payment Status chip.
  - `frontend/src/utils/kpis.js` — added `computeActiveStudentDuesBuckets()` (guarantees 100% of active students map into exactly one bucket: `overdue`, `dueToday`, `dueIn7Days`, `upcoming`, `noDueDateSet`, `settled`) and added `monthPendingOnlyExpenses` + `monthFutureDatedExpenses` in `computeMonthlyFinanceKpis()`.
  - `frontend/src/components/DailyFeeDuePanel.jsx`, `frontend/src/pages/DashboardPage.jsx`, `frontend/src/components/PaymentsSection.jsx` — renders reconciled Active Student Dues Bucket coverage line (`sum/activeStudents`).
  - `frontend/src/pages/ExpensesPage.jsx` — shows 3-way split (`paid`, `pend`, `future`) and labels monthly surplus/deficit strictly as `(Actuals)`.
  - `frontend/src/services/api.js` — added `getReceiptSequenceAudit()`.

## 2026-12-19 — Phase 5 (Attendance & Batches)
- **Migrations added (additive-only, non-destructive, idempotent):**
  - `php_backend/migrations/2026121904_phase5_attendance_batches.php` — adds nullable `marked_by`, `marked_at` on `student_attendance`; adds nullable `batch_level`, `is_deleted`, `archived_at`, `archived_by` on `institute_batches`; widens `institute_batches.status` only if it is an `ENUM` missing `'Draft'` / `'Inactive'`. Zero historical rows modified or deleted.
- **Data rows affected in production:** **0** (cleanup/audit pack is dry-run only; zero duplicate students merged automatically; zero batches deleted).
- **Files created:**
  - `php_backend/migrations/2026121904_phase5_attendance_batches.php`
  - `php_backend/scripts/phase5_attendance_batches_dryrun.php` (CLI-only dry-run default; audits placeholder batches, empty ongoing rosters, single-student batches, teacher load, unassigned-faculty active students, phone/name+phone duplicate candidates report-only with NO auto-merge, unlinked/`General Batch` attendance rows, and missing/invalid mobile numbers; `--apply --backup-confirmed` only moves eligible placeholder batches with 0 roster & 0 attendance history to `status='Draft'`)
  - `migrations/phase5_audit.sql` (read-only phpMyAdmin audit queries + commented rollback template)
  - `frontend/src/utils/batchNaming.js` (`BATCH_LEVELS`, `BATCH_STATUSES`, `composeBatchName`, `isPlaceholderBatchName`, `getBatchStatusMeta`, `groupUnmarkedBatchesByTeacher`, `formatMarkedTimestamp`, `validateOptionalEmail`)
- **Files modified:**
  - `php_backend/controllers/StudentAttendanceController.php` & `php_backend/index.php` — stores & returns `marked_by` and `marked_at` on save/update; excludes `draft`/`inactive`/`is_deleted=1` batches from active rosters; `getStudentAttendanceSummary()` returns `percentage: null` when 0 rows exist (`"Not marked"`); `getConsecutiveAbsentAlerts()` returns `markedStudentsCount` and `activeStudentsCount`; added `GET /api/student-attendance/unmarked-batches?date=YYYY-MM-DD` (teacher-scoped for teachers, grouped by teacher for admins, includes `absentToday` counselor follow-up list).
  - `frontend/src/services/api.js` — added `getUnmarkedBatches(date)`.
  - `frontend/src/pages/StudentAttendancePage.jsx` — teachers default to their own batches & today with `✓/○` marked indicators in batch picker; displays `Last saved by ... at ... IST`; admin panels for **Unmarked Batches Today (by Teacher)** and **Absent Today — Counselor Follow-up** (Call/WhatsApp); Monthly Summary displays `"Not marked"` when `percentage == null` / 0 sessions; calls `onAttendanceSaved` to refresh dashboard & topbar counts live.
  - `frontend/src/components/AbsentAlertsPanel.jsx` — displays honest `"Attendance marking incomplete"` / `"No 5+ consecutive absent days in marked attendance"` notice instead of hiding silently.
  - `frontend/src/App.jsx` & `frontend/src/components/Topbar.jsx` — wired admin `unmarkedBatchesCount` alert inside Topbar bell (completing deferred Phase 3 notification item) and refreshed dashboard/unmarked count on attendance save.
  - `php_backend/controllers/BatchController.php` — ensures `batch_level`, `is_deleted`, `archived_at`, `archived_by`; filters `COALESCE(is_deleted, 0) = 0`; exposes `empty_roster` and `attendance_count`; returns `canonicalCourses` from `courses` table; validates batch statuses (`Upcoming`/`Ongoing`/`Completed`/`Draft`/`Inactive`/`Cancelled`); converts `deleteBatch()` from hard `DELETE` to soft-archive (`status='Inactive'`, preserving rows with history and setting `is_deleted=1` only when zero attendance/enrollments exist).
  - `frontend/src/pages/BatchesPage.jsx` — added `Draft`, `Inactive`, and `Empty Roster (Ongoing)` KPI filter chips + dropdown options; `Empty Roster` & `Draft Candidate` badges across routine, flat, custom, and card views; structured naming form (`Course from Master` + `Level` + `Timing` auto-composing `Course · Level · Timing`, with legacy-name preserve toggle on edit); updated archive modal copy (`Move Batch to Inactive?`).
  - `php_backend/controllers/StudentController.php` — enforces valid 10-digit Indian mobile (rejecting placeholders) and optional valid email on `createStudent()` and `updateStudent()` (when phone/email keys are sent); requires faculty assignment on new active course enrollments (historical records untouched); expanded `findPossibleDuplicateStudents()` to detect `same_name_phone`, `same_phone`, and `same_name` (deduplicated, report-only, `autoMerge: false`).
  - `frontend/src/components/StudentMergeModal.jsx` — added match-reason filter chips (`All`, `Name + Phone`, `Same Phone`, `Same Name`), match-reason badges, and explicit manual-approval notice.
  - `frontend/src/components/StudentsSection.jsx` — validates phone (`validateIndianMobile().ok`), optional email (`validateOptionalEmail()`), and required faculty on new enrollments; labels `Phone *`, `Email (Optional)`, `Faculty / Teacher *`; added **Unassigned Faculty** audit filter button on Students Database.

## 2026-12-19 — Phase 6 (UI/UX Polish)
- **Migrations added (additive-only, non-destructive, idempotent):**
  - `php_backend/migrations/2026121905_phase6_polish_schema.php` — adds `priority VARCHAR(20) NOT NULL DEFAULT 'Medium'` on `staff_tasks`, `view_count INT UNSIGNED NOT NULL DEFAULT 0` on `blog_posts`, and nullable `cta VARCHAR(255) DEFAULT NULL` on `social_media_planner`. Zero tables/columns dropped, zero rows deleted.
- **Data rows affected in production:** **0**.
- **Floating `Rs. 60,000` badge investigation:**
  - Full search across `frontend/src/**/*.{jsx,js,css}`, `frontend/index.html`, and `php_backend/**/*.php` found **zero** hardcoded `60,000` / `60000` / `60k` / `Rs. 60,000` badge (all `60000` occurrences are 60-second polling intervals). The only global floating widget is `DailyReminder.jsx` (follow-up counts only, no rupee figure).
- **Files created:**
  - `frontend/src/utils/constants.js` — single constants & display formatting module (`LEAD_STATUSES`, `STUDENT_STATUSES`, `BATCH_STATUSES`, `TASK_STATUSES`, `TASK_PRIORITIES`, `CONTENT_STATUSES`, `CONTENT_PLATFORMS`, `STATUS_CHIP_META`, `PRIORITY_CHIP_META`, `getStatusChipMeta`, `getPriorityChipMeta`, `formatDisplayDate` → `DD MMM YYYY`, `formatDisplayTime12h` → 12-hr AM/PM, `formatDisplayDateTime`, `formatPaginationLabel`, `normalizeTerminology`).
  - `php_backend/migrations/2026121905_phase6_polish_schema.php`
- **Files modified:**
  - `frontend/src/components/PageSkeleton.jsx` — exported reusable `KpiStripSkeleton` and `TableSkeleton` alongside `PageSkeleton`.
  - `frontend/src/utils/helpers.js` — aligned `fmtDate()`, `fmtDay()`, and `fmtDateTime()` to strict `DD MMM YYYY` with zero-padded day & year and 12-hour AM/PM time.
  - `php_backend/controllers/BlogController.php` & `php_backend/index.php` — increments `view_count` safely on public article detail reads, adds `POST /api/public/blogs/{slug}/view`, and returns `view_count` + attributed `leads_count` (from `enquiries` mentioning blog slug) in `getAdminBlogs()`.
  - `frontend/src/pages/BlogManagerPage.jsx` — displays **Total Views**, **Blog Leads**, and **Views / Leads** table column, uses `formatDisplayDate()` and `TableSkeleton`.
  - `php_backend/controllers/TaskController.php` & `frontend/src/pages/TasksPage.jsx` — added `priority` (`Low`/`Medium`/`High`/`Urgent`) to schema, API, form, filter, and task cards; added `TableSkeleton` and guided empty state.
  - `php_backend/controllers/SocialPlannerController.php` & `frontend/src/pages/SocialPlannerPage.jsx` — fixed API field mismatch (`caption` ↔ `caption_text`, `scheduled_at` ↔ `scheduled_date` + `scheduled_time`, `cta`), added `Idea` stage, Owner (`assigned_to`) filter/field, **7-Day Week Plan** view alongside Cards & Table, `KpiStripSkeleton`/`TableSkeleton`, guided empty state, and accessible `<label htmlFor>`.
  - `frontend/src/pages/CalendarPage.jsx` & `frontend/src/App.jsx` — connected Calendar to **Follow-ups**, **Fee Dues**, **Tasks**, and **Batch Start Dates** with toggleable layer pills, unified `DD MMM YYYY` / 12-hr AM/PM timestamps, skeletons, and guided empty state with quick-jump actions.
  - `frontend/src/pages/StudentPortalPage.jsx` — switched to unified `formatDisplayDate` / `formatDisplayTime12h`.
  - `frontend/src/components/NewEnquiryForm.jsx` & `frontend/src/components/EditLeadModal.jsx` — standardized visible `"Inquiry"` labels to `"Enquiry"` (keeping API keys untouched).
  - `frontend/src/components/EnquiriesTable.jsx` & `frontend/src/pages/BatchesPage.jsx` — clearer pagination copy (`"Showing 1–20 of 153 leads"`, `"Showing 1–15 of 81 batches"`).
  - `frontend/src/responsive-fixes.css` — added keyboard `:focus-visible` outlines, sticky first column on horizontally scrollable desktop tables, comfortable row density, and `>= 40px` mobile tap targets across counselor/planner screens.

## 2026-12-19 — Phase 7 (Final Verification & Handover)
- **Migrations added:** None (all 5 additive migrations from Phases 2–6 are in `php_backend/migrations/2026121901..05_*.php`).
- **Audit & restore pack created:** `migrations/phase7_reconciliation_and_restore.sql` (read-only table row-count snapshot vs Phase 0 baseline, enquiries sum, 1899 date check, NTC/PTC/NPTC check, net actuals income/expense check, receipt sequences, blog view counts, and step-by-step Hostinger temporary-DB backup restore test runbook).
- **Final bug fix closed:**
  - `php_backend/controllers/FeeController.php` — `normalizeFee()` now exposes `status`, `isDeleted`, `cancelledAt`, `cancelledBy`, and `cancelledReason`.
  - `frontend/src/utils/kpis.js` — added `isFeeCancelled()` and `isExpenseDeleted()`, and filtered soft-cancelled fees & soft-deleted expenses out of `computeMonthlyFinanceKpis()` so cancelled receipts never inflate monthly income or net cashflow.
- **Verification summary:**
  - Unit & reconciliation suites: `P1=0`, `P2=0`, `P3=0`, `P4=0`, `P5=0`, `P6=0`, `P7=0` (Node v24).
  - PHP balanced-delimiter check: `OK` on all 23 modified/new PHP files across Phases 1–7.
  - Production build: `vite build` `BUILD=0` (`650 modules transformed`, `2.38s`, `dist/assets/index-BrLXghBM.js` `927.50 kB`).
  - `php_backend/config.php` and `uploads/`: confirmed untouched in `git status`.
- **Live browser follow-up fix (React Error #310 on Dashboard & Payments):**
  - Root cause: `frontend/src/components/DailyFeeDuePanel.jsx` called `useMemo()` (`reconciledBuckets`) after early `if (loading) return` / `if (error) return` statements, crashing React with minified error #310 ("Rendered more hooks than during the previous render") as soon as reminders loaded.
  - Fix: moved `reconciledBuckets` `useMemo()` above all conditional early returns and guarded `!data`. Audited all other Dashboard components (`DashboardPage`, `EnquiryDashboard`, `AbsentAlertsPanel`) — zero remaining hook-order violations; rebuilt bundle cleanly (`BUILD=0`, `dist/assets/index-CiTBwPyy.js`).
- **Intentionally deferred / NOT done:**
  - AI Operations Assistant (`<AiAssistantDrawer />`) kept unmounted/deferred on disk until requested post-handover.
  - Production data cleanup scripts (`phase2_cleanup_dryrun.php`, `phase4_finance_dryrun.php`, `phase5_attendance_batches_dryrun.php`) were NOT executed against production — waiting for confirmed Hostinger backup filename + Sahil's row-level approval.
  - No destructive migrations (`DROP TABLE`, `DROP COLUMN`, in-place renames), no hard deletes, no auto-merging of duplicate students, and NTC/PTC/NPTC kept strictly separate.
  - Live PHP 8/MySQL execution, Hostinger restore test on a copy DB, and visual browser walkthrough / `Rs. 60,000` live DOM check must be performed on Hostinger because `php`, `mysql`, and sandboxed Chrome are unavailable in this local environment.

## 2026-12-21 — Phase 8 Final Fix (Blocks A–H)
- **Migration added (additive-only, non-destructive, idempotent):**
  - `php_backend/migrations/2026122101_phase8_roles_rbac_audit.php` — adds `portal_users.{can_teach, must_change_password, password_changed_at, last_login_at}`; seeds `can_teach = 1` for existing teachers/faculty and Sahil; creates `portal_roles`, `user_roles`, and `portal_audit_logs`; seeds `portal_settings` with `rbac_enforce = '0'` (safe shadow rollout), `counselor_own_leads_only = '0'`, and `session_timeout_minutes = '45'`. No `DROP`, no column renames, no data deleted.
- **Dry-run / SQL review packs added (read-only SELECTs + commented transaction templates; NOT executed against production):**
  - `migrations/phase8_block_c_adca_draft.sql` — locates ADCA test content (`"Test 1"`, `"Please update URL handling..."`) with commented `publish_status = 'draft'` template.
  - `migrations/phase8_block_d_fee_reconciliation.sql` — reconciles `Rs. 3,94,000` vs `Rs. 18,500`, hidden `fee_completed = 1` with `balance > 0`, and stale Online Admissions pending `>= 3` days (surfaces **Saima**).
  - `migrations/phase8_block_e_course_catalog.sql` — canonical course audit and commented mapping/alias template (**keeps NTC, PTC, and NPTC strictly separate**).
  - `migrations/phase8_block_f_cleanup_dryrun.sql` — dry-run checks and commented templates for the 3 expense categories + `"Electircity"` typo, `"Test"` lead soft-delete, placeholder batches → `Draft`, and read-only surfacing of **Vinay** and **Saima**.
- **Code fixes by block:**
  - **Block A (Student Attendance API & Unmarked Batches):**
    - `frontend/src/services/api.js` — replaced generic `"backend is running and allows this origin"` message on same-origin `fetch()` errors with plain-English messages (offline, timeout, same-origin server unreachable, HTTP 401/403/500), added `isNetworkError`/`408`, and added `getAuditLogs()`.
    - `php_backend/controllers/StudentAttendanceController.php` — added `static` fast-path guards on `ensureStudentAttendanceTable()` and `ensureStudentAttendanceSources()` to avoid repeated DDL metadata locks/updates; updated `attendanceRosterContainsStudent()` to check normalized `enrollments.batch_id` and `student_batch_assignments` before legacy text tokens; fixed `getUnmarkedBatchesToday()` to guard optional `is_deleted`, skip future-dated batches, ignore stale legacy `student_count` integer, and return `isSunday`.
    - `frontend/src/pages/StudentAttendancePage.jsx` — preserves marked values on save failure and displays an inline plain-English error banner with **Retry Save**.
  - **Block B (Faculty / Counselor Assignment & `can_teach`):**
    - `php_backend/controllers/BatchController.php` — `getBatchFilterOptions()` filters to active users (`is_active = 1`) with `can_teach = 1` or teacher/faculty role or Sahil.
    - `frontend/src/components/StudentsSection.jsx`, `frontend/src/pages/BatchesPage.jsx`, `frontend/src/App.jsx` — `facultyOptions` and `counselorList` exclude inactive users (e.g., Palak Malhotra) while including Admin users who teach (Sahil) and preserving legacy inactive labels only on already-assigned historical records.
  - **Block C (ADCA Test Content Guard):**
    - `frontend/src/pages/CourseContentPage.jsx` — added pre-publish confirmation checklist warning on modal Save and 1-click Publish toggle flagging `"test"`, `"dummy"`, `"placeholder"`, `"lorem ipsum"`, `"todo"`, `"update url"`, and `"coming soon"`.
  - **Block D (Fee Dues & Online Admissions):**
    - `php_backend/controllers/AdmissionApplicationController.php` — `approveAdminAdmission()` requires `paymentAmount > 0` (unless `allowZeroPayment`) and `utrNumber` for non-cash modes (unless `allowMissingUtr`).
    - `frontend/src/components/Topbar.jsx` — stale pending Online Admissions alert threshold set to `>= 3` days and displays applicant names (e.g., Saima).
  - **Block F (UI/UX Polish & Label Consistency):**
    - `frontend/src/utils/permissions.js` — `My Day` set as default landing tab for both `admin` and `counselor`; added `social_media` → `social-planner` and `accountant` → `payments`.
    - `frontend/src/components/Sidebar.jsx` & `frontend/src/components/Topbar.jsx` — removed `99+` badge cap to display exact counts.
    - `frontend/src/components/EnquiryDashboard.jsx` — Recent Leads status badge now uses `normalizeStatus(e.status)` so `"New Enquiry"` matches Enquiries table.
    - `frontend/src/components/EnquiriesTable.jsx` — standardized column header label & `data-label` to `"Enquiry Date"`.
    - `frontend/src/index.css` — fixed mobile enquiry cards so **Status**, **Counselor**, and **Follow-up Date** are always visible without opening the record (previously hidden via `display: none !important`).
    - `frontend/src/pages/DashboardPage.jsx` — added `extraLoading` guard on Staff Present Today card and clarified batch heading to `Faculty & Active/Upcoming Batches (X of Y total)`.
  - **Block H (Multi-Role RBAC, Audit Log & Session Security):**
    - `php_backend/helpers/AuditLogger.php` — added `logPortalAudit`, `getUserRolesList`, `isRbacEnforced`, `userHasAnyRole`, `requireRoleForAction`, and `listAuditLogs`.
    - `php_backend/controllers/UserController.php`, `php_backend/controllers/AuthController.php`, `php_backend/index.php` — multi-role (`admin`, `counselor`, `teacher`, `social_media`, `accountant`, `viewer`), `canTeach`, `mustChangePassword`, auto-ensured `last_login_at` updated on login, Admin-only `GET /audit-logs`, and audit log entries for `user_login`, `user_created`, `user_deactivated`, and `user_role_changed`.
    - `frontend/src/pages/UserManagementPage.jsx` — added `canTeach`, multi-role checkboxes, `mustChangePassword`, and new role options.
    - `frontend/src/App.jsx` — added 45-minute inactivity auto-logout (`mousedown`, `keydown`, `touchstart`, `scroll`).
- **Intentionally deferred / NOT done:**
  - `rbac_enforce` remains `'0'` (shadow rollout) until Sahil tests one user per role on Hostinger.
  - All Phase 8 SQL dry-run packs (`phase8_block_{c,d,e,f}_*.sql`) await verified Hostinger MySQL backup and Sahil's row-level approval; Vinay duplicate enquiry and Saima admission remain untouched.
  - `<AiAssistantDrawer />` remains unmounted/deferred on disk.

## 2026-12-24 — Online Admission Cash Approval (Part A) & Faculty Assignment / Login Scoping (Part B)
- **No migrations added, no existing DB records modified or deleted.** `php_backend/config.php` and `uploads/` untouched.
- **Part A — Online Admission Approval (Cash / UPI / Bank Transfer / Card):**
  - `frontend/src/pages/OnlineAdmissionsPage.jsx` — added editable **Payment Mode** (`Cash`, `UPI`, `Bank Transfer`, `Card`; defaults to `Cash` for `"Pay at Campus"` and `UPI` when UTR exists), editable **UTR / Transaction Reference** (required only when `Payment Mode !== 'Cash'` and `Initial Fee > 0`), **Total Course Fee (₹) \*** (required `> 0`), **Initial Fee Received Now (₹, Optional — `0` allowed, `<= Total Course Fee`)**, and inline field errors.
  - `php_backend/controllers/AdmissionApplicationController.php` — added `normalizeAdmissionPaymentMode()`, aligned server-side validation identically with UI rules, saved chosen `payment_mode`, `payment_amount`, `utr_number`, and `review_notes` onto both `admission_applications` and `fees` / `receipt_details`, returned `paymentReceiptId`, forwarded `$body` from `updateAdminAdmission()`, and logged `admission_approved` in `portal_audit_logs`.
  - `frontend/src/components/PaymentsSection.jsx` & `frontend/src/components/StudentFeeLedgerModal.jsx` — receipts and statements now display **Payment Mode** and show **UTR / Transaction ID** whenever present.
- **Part B — Faculty Assignment & Strict Faculty Login Isolation:**
  - `frontend/src/pages/OnlineAdmissionsPage.jsx` — added **Assign Faculty** dropdown (active `can_teach` users incl. Admin Sahil, excluding inactive users) and course/timing-prioritized **Assign Batch** dropdown inside Atomic Approval Setup.
  - `php_backend/controllers/EnrollmentController.php` & `php_backend/controllers/CsvImportController.php` — updated faculty validation to include active `can_teach = 1` users and Admin Sahil (fixes HTTP 400 rejecting Sahil on `PUT /enrollments/{id}/schedule-assignment`); added `portal_audit_logs` entries for faculty/batch/status edits.
  - `frontend/src/components/StudentsSection.jsx` & `frontend/src/pages/DashboardPage.jsx` — added clickable **Faculty Not Assigned** / **Batch Not Assigned** filters & counts on Enrollments, a Dashboard alert banner for unassigned active enrollments, and a confirmation guard on the New Enrollment form when saving an Active enrollment without faculty/batch.
  - `php_backend/index.php`, `php_backend/controllers/BatchController.php`, `php_backend/controllers/EnrollmentController.php`, `php_backend/controllers/StudentController.php`, `php_backend/controllers/StudentAttendanceController.php` — enforced backend teacher scoping (`teacher`/`faculty` accounts see only their own batches, enrollments, students, and attendance rosters, with fee fields stripped and HTTP `403` on `/fees`, `/installments`, `/receipts`, `/enquiries`, `/admissions`, `/students/{id}/fee-ledger`, `/search-students`, and other teachers' `/batches/{id}/students`).
  - `frontend/src/pages/StudentAttendancePage.jsx` — displays **My Batches Today** heading for Faculty/Teacher logins.

## 2026-12-27 — Dashboard Timeout & Slow Fee Ledger Fix
- **Additive migration added (no `DROP`, no schema redesign, no business data changed):**
  - `php_backend/migrations/2026122701_add_performance_indexes.php` — idempotently adds missing indexes (`fees.{student_id, enrollment_id, enquiry_id, payment_date}`, `enrollments.{student_id+status, batch_id, course_id, doa}`, `students.{status, created_at}`, `enquiries.{is_deleted+status, follow_up_date, assigned_to, inquiry_date}`, `student_attendance.{date+batch_id, student_id+date}`).
- **Removed per-request lock & DDL storm:**
  - `php_backend/migrations.php` — added file-fingerprint stamp fast path so normal HTTP requests skip `CREATE TABLE IF NOT EXISTS schema_migrations`, global `GET_LOCK`, and SHA-256 disk/DB loops once migrations match.
  - `php_backend/controllers/FeeController.php`, `ExpenseController.php`, `CourseContentController.php`, `StudentController.php` — added `static` + stamp-file guards and replaced blind `ALTER TABLE` loops with column-existence checks; removed full-table regex `normalizeMisalignedStudentIds()` from hot `GET /students` reads.
- **Fast SQL-aggregated dashboard summary & short server-side cache:**
  - `php_backend/controllers/DashboardController.php` & `php_backend/index.php` — added `GET /api/dashboard/summary?month=YYYY-MM&course=...` using SQL `SUM`/`COUNT`/`GROUP BY` with a 90s file cache invalidated automatically on `POST`/`PUT`/`PATCH`/`DELETE` writes to `fees`, `expenses`, `admissions`, `students`, `enrollments`, `enquiries`, `student-attendance`, `attendance`, `tasks`, `batches`, and `installments`.
- **Optimized Student Fee Ledger (`GET /students/{id}/fee-ledger`):**
  - `php_backend/controllers/StudentController.php` — replaced non-sargable `LOWER(TRIM(student_id))` predicates with index-friendly direct equality, removed the correlated `courses` subquery, and removed the silent `UPDATE enrollments` inside the `GET` read loop.
- **Frontend deduplication & error-state fixes:**
  - `frontend/src/services/api.js`, `frontend/src/App.jsx`, `frontend/src/pages/DashboardPage.jsx` — dashboard loads fast `dashboard/summary` KPI cards first; removed 4 duplicate background fetches (`tasks`, `admissions`, `feeDues`, `absentAlerts`); prevented the 800ms warmup from double-calling loaded/in-flight domains; deduplicated error messages so timeout sentences appear once; stopped wiping state to `[]` on failed requests; finance cards now display an inline `Unable to load` + `Retry` state instead of fake `₹0` / `₹-2,77,572`.

## 2026-12-27 — Issue 1: Admin-Only Void Receipt & Audit View
- **Backend (no hard deletes; preserves receipt numbers forever):**
  - `php_backend/index.php` — added `POST /fees/{id}/void` and restricted both `POST /fees/{id}/void` and `DELETE /fees/{id}` strictly to `admin` role (`HTTP 403` for all other roles).
  - `php_backend/controllers/FeeController.php` — enforced mandatory reason (`>= 3` chars), wrapped voiding in a DB transaction, preserved `receipt_number`, recalculated `students.balance`, `enrollments.balance` (reopening `fee_completed` when `balance > 0`), reopened matching `student_installments`, logged `payment_voided` in `portal_audit_logs`, invalidated dashboard summary cache, and excluded cancelled/voided rows from `getDailyDueFeeReminders()`.
  - `php_backend/controllers/ReceiptController.php` — refused to issue or re-issue a receipt number for a voided payment (`HTTP 409`).
  - `php_backend/controllers/StudentController.php` & `EnrollmentController.php` — excluded voided payments from `getStudents()`, `getEnrollments()`, and active `getStudentFeeLedger()` totals while exposing them separately in `voidedPayments` for the audit view.
- **Frontend:**
  - Created `frontend/src/components/VoidReceiptModal.jsx` (confirmation dialog with mandatory reason and quick preset chips).
  - `frontend/src/services/api.js` — added `voidFee(id, reason)` and passed `{ reason }` in `deleteFee(id, reason)`.
  - `frontend/src/components/PaymentsSection.jsx` — fixed `isAdminUser` strict check, replaced `"Delete"` with Admin-only `"Void receipt"`, excluded voided receipts from KPIs/totals/charts/history/CSV, and added Admin-only **`Voided Receipts (Audit View)`** tab.
  - `frontend/src/components/StudentFeeLedgerModal.jsx`, `StudentsSection.jsx`, `App.jsx` — added Admin-only `"Void receipt"` action per payment row, inline **`Voided Receipts — Audit Trail`** section, and instant balance/KPI refresh after voiding.

## 2026-12-27 — Issue 2: Mobile Overflow Fix (Student Edit, Fee Ledger & Record Payment)
- **Root cause:** `StudentsSection.jsx` Student Edit row used inline `gridColumn: "span 2"` inside `minmax(170px, 1fr)` (forcing `350px+` min width on 360px/390px screens), while `index.css` forced `td.mobile-edit-row form` into a 2-column grid.
- **Fixes (desktop layout unchanged):**
  - `frontend/src/components/StudentsSection.jsx` — moved inline styles to `.student-edit-form`, `.student-edit-header`, `.student-edit-grid`, `.student-edit-full`, and `.student-edit-actions`; converted Address & Remarks to wrapping `<textarea>` fields.
  - `frontend/src/index.css` — changed mobile `td.mobile-edit-row form` to single-column `minmax(0, 1fr)` with `box-sizing: border-box` and `overflow-wrap: anywhere`.
  - `frontend/src/responsive-fixes.css` — on `<= 768px`, Student Edit renders as a full-viewport (`100dvh`, `z-index: 10010`) sheet with pinned header + Close button, scrollable 1-column body, and sticky **Cancel / Save Student Profile** footer above the mobile bottom nav; added `min-width: 0; overflow-wrap: anywhere` and sticky footer clearance guards on **Fee Ledger** and **Record Payment** forms.

## 2026-12-27 — Issue 3: Exclude Dropped/Completed/Inactive Students from Absent Alerts & Attendance Reporting
- **Root cause:** `getConsecutiveAbsentAlerts()` used `LEFT JOIN enrollments` (instead of `INNER JOIN` on active enrollments), so students whose enrollments were Dropped/Completed/Inactive while `students.status` stayed `Active` (e.g., Kanishk Tyagi) still matched the 5-day absent list. `absentToday`, `getStudentAttendanceSummary()`, and `DashboardController` today's counts also lacked active student + active enrollment filtering.
- **Fixes (historical `student_attendance` rows untouched):**
  - `php_backend/controllers/StudentAttendanceController.php` — changed `getConsecutiveAbsentAlerts()` to `INNER JOIN enrollments` (active only); added active student + active enrollment filters to `getStudentAttendanceSummary()` and `absentToday`.
  - `php_backend/controllers/DashboardController.php` — added active student + active enrollment filters to today's attendance aggregates.

## 2026-12-27 — Issue 4: Canonical Installment-Aware Fee Dues & FIFO Payment Matching
- **Root causes fixed:** `computeFeePendingKpis()` ignored `student_installments` & due dates; `getDailyDueFeeReminders()` had `$paidThisMonth && $balance > 0` forcing paid monthly-plan students into `Overdue` and double-counted students with schedules; `createFee()` did not FIFO-match partial/monthly payments to the oldest unpaid installment; registration/enrolment fees weren't separated from tuition installments.
- **Changes:**
  - Created `php_backend/helpers/FeeDuesCalculator.php` — single canonical engine (`extractTuitionAmountFromFee`, `allocatePaymentToInstallmentsFifo`, `computeStudentInstallmentDues`, `computeCanonicalStudentDues`).
    - Due/Overdue = ONLY unpaid/partially-paid installments with `due_date <= today` (IST). Future installments are strictly `Upcoming`.
    - Paid registration/enrolment fees excluded from tuition installment allocation.
    - Payments allocate to explicit `installmentId` or oldest unpaid installment first (FIFO), supporting partial payments.
    - Active students with `balance > 0` and 0 installment rows go into separate **`Schedule not set`** bucket; Dropped/Completed/Inactive excluded from active dues and reported separately.
  - `php_backend/controllers/FeeController.php` — wired `createFee()` to FIFO allocation and `getDailyDueFeeReminders()` to `computeCanonicalStudentDues()` (removed legacy double-counting DOA cycle body).
  - `php_backend/controllers/DashboardController.php` — wired `feePendingCount` / `feePendingTotal` / `scheduleNotSetCount` / `feeNotSetCount` to `computeCanonicalStudentDues()`.
  - `frontend/src/components/DailyFeeDuePanel.jsx` — added **`Schedule not set`** chip & tab, exact `totalDueAmount` (`₹`) sum, and excluded non-active count summary.

## 2026-12-27 — Final Fixes Block A: Missing `fees.status` Column (`SQLSTATE[42S22] 1054`), Raw SQL Error Sanitization & Toast Deduplication
- **Root cause:** `2026121903_phase4_finance_clarity.php` added `is_deleted`, `cancelled_at`, `cancelled_by`, `cancelled_reason` on `fees` but omitted `status`; `deleteFee()` skipped adding `status` because `is_deleted` already existed; `PaymentsSection::handleConfirmVoid` + `App.jsx::handleDeletePayment` fired duplicate error toasts.
- **Fixes (additive-only; prior applied migrations untouched):**
  - Created `php_backend/migrations/2026122702_add_fees_status_and_void_columns.php` — idempotently adds `fees.status VARCHAR(30) NOT NULL DEFAULT 'Paid'` and ensures `is_deleted`, `cancelled_at`, `cancelled_by`, `cancelled_reason` exist (existing active rows stay `'Paid'`, rows with `is_deleted = 1` become `'Cancelled'`).
  - `php_backend/controllers/FeeController.php` — ensures `status` + all void columns individually in `ensureFeesTable()` & `deleteFee()`, logs SQL errors server-side, returns clean user-facing messages.
  - `php_backend/index.php` & `frontend/src/services/api.js` — never expose raw `SQLSTATE` / `Unknown column` errors in UI; log server/console-side and show clean retry messages.
  - `frontend/src/hooks/useToast.js` & `frontend/src/components/PaymentsSection.jsx` — deduplicated identical visible error toasts globally and stopped double-toasting inside `handleConfirmVoid`.

## 2026-12-27 — Final Fixes Block B: Active-Batch Enforcement in Absent Alerts & Attendance Reporting
- **Changes (no student statuses or historical attendance rows altered):**
  - `php_backend/controllers/StudentAttendanceController.php` & `DashboardController.php` — tightened `getConsecutiveAbsentAlerts()`, `getStudentAttendanceSummary()`, `absentToday`, and Dashboard today's counts to require Active student + Active enrollment + Active batch (`is_deleted = 0`, status in `ongoing`/`upcoming`/`active`).
  - Confirmed `getStudentAttendance()` uses no JOINs (`SELECT sa.* FROM student_attendance sa`) and `getStudentAttendanceRoster()` joins only PKs — Aadil's two consecutive rows are genuine separate course enrollments (not a JOIN duplicate).

## 2026-12-27 — Final Fixes Block C: Manual Slip Record Payment System & Cheque Removal
- **Schema (additive-only, idempotent):**
  - Created `php_backend/migrations/2026122703_add_payment_category_balances.php` — adds `payment_category_balances` table (`fee_id`, `student_id`, `enrollment_id`, `category`, `total_amount`, `paid_amount`, `balance_amount`, `balance_due_date`, `status` ENUM `'Paid','Pending','Overdue','Voided'`) plus nullable `fees.balance_due_date` and `fees.category_breakdown`.
- **Backend money & validation rules:**
  - `php_backend/controllers/FeeController.php` — added `ensurePaymentCategoryBalancesTable()`; enforced no future payment dates, rejected `Cheque` mode (normalized `Bank Transfer` → `Bank`), required `transactionId` for `UPI`/`Bank`, validated 7 exact categories (`Course Fee`, `Registration Fee`, `ID Card`, `Notebook`, `Study Material`, `Late Fee`, `Examination Fee`), required advance confirmation if `paidNow > total`, required `balanceDueDate` when `balanceRemaining > 0`, persisted `category_breakdown` + `balance_due_date` + `payment_category_balances`, and updated `students.balance`, `enrollments.balance`, `fee_completed`, and FIFO installments **only** for `Course Fee` `paidNow` (voiding marks matching category balances `Voided` and recalculates strictly using `Course Fee` paid amounts).
  - `php_backend/helpers/FeeDuesCalculator.php` — updated `extractTuitionAmountFromFee()` to read `category_breakdown` first (`Course Fee` only); wired unpaid active `payment_category_balances` rows into `computeCanonicalStudentDues()` bucketed strictly by `balance_due_date` (`Upcoming` before date, `Due Today` on date, `Overdue` after; `Course Fee` skipped when structured installments exist to prevent double-counting).
  - `php_backend/controllers/AdmissionApplicationController.php` — removed `Cheque` normalization output (maps legacy cheque strings to `Bank`) and removed `cheque` line item from generated admission receipts.
- **Frontend:**
  - `frontend/src/utils/helpers.js` — exported `SLIP_CATEGORIES` (7 exact categories) and set `FEE_MODES = ['Cash', 'UPI', 'Bank']`.
  - `frontend/src/components/ManualSlipPaymentForm.jsx` — implemented ordered 8-step Manual Slip form, advance warning + confirmation checkbox, conditional `Balance Due Date`, `Cash | UPI | Bank` mode buttons, conditional required `UTR / Reference`, sticky `Save Payment and Generate Receipt` button above mobile bottom nav, and `printManualSlipReceipt()`.
  - `frontend/src/components/PaymentsSection.jsx` — mounted `<ManualSlipPaymentForm />` inside `Record Payment`, routed `Collect` / ledger prefills into `localSlipPrefill`, used `printManualSlipReceipt()` for manual slips, and removed `Cheque` columns/headers from receipt print, CSV export, and mode breakdown.
  - `frontend/src/components/StudentFeeLedgerModal.jsx` — routed manual slip printing to `printManualSlipReceipt()` and removed `Cheque` column from legacy receipts.
  - `frontend/src/responsive-fixes.css` — added sticky `.manual-slip-footer` clearance above the mobile bottom nav and `overflow-x: clip` guards for `360px`/`390px` screens.
- **Verification:** `check_php_balance.py` `OK` on all 4 PHP files; `test_block_c_manual_slip.mjs` `BLOCK_C_TESTS_PASSED` (Cases 1–3, future-date ban, advance confirmation, no `Cheque`); `npm run build` `BUILD=0` (`2.02s`).

## 2026-12-27 — Final Fixes Block D: Unified Canonical Fee Dues Across Dashboard, DailyFeeDuePanel & Payments
- **Root cause:** `DashboardController.php` and `DailyFeeDuePanel.jsx` already used `computeCanonicalStudentDues($pdo)` (`due_date <= today` only; `Schedule not set` separated), while `PaymentsSection.jsx` (`Outstanding Dues (Active)` card + modal) and `DashboardPage.jsx` fallback lines still used raw `computeFeePendingKpis()`, mixing future installments and unscheduled balances into Due Now.
- **Changes:**
  - `frontend/src/utils/kpis.js` — updated `computeActiveStudentDuesBuckets()` to check canonical reminder buckets (`overdue`, `dueToday`, `dueSoon`, `upcoming`) and `scheduleNotSet` BEFORE falling back to `student.balance <= 0`, ensuring unpaid non-Course-Fee manual slip balances (e.g., `ID Card`, `Examination Fee`) are never misclassified as `settled`.
  - `frontend/src/components/DailyFeeDuePanel.jsx` — added optional `onDataLoaded` callback to share the single canonical `/fees/daily-due-reminders` payload with `PaymentsSection` without duplicate API calls.
  - `frontend/src/components/PaymentsSection.jsx` — wired `Fee Due Now (Active)` KPI chip and **Outstanding Dues Breakdown** modal directly to canonical `computeCanonicalStudentDues` data with separate **`Due Now` | `Upcoming` | `Schedule not set`** tabs, installment/category slot + due date labels, unique row keys, and separate excluded Non-Active count & total (Dropped/Completed untouched).
  - `frontend/src/pages/DashboardPage.jsx` — aligned Active Students & Fee Collection KPI sub-labels to prefer `summaryData.students.feePendingCount` / `feePendingTotal` (`due now`) and display `scheduleNotSetCount` separately.
- **Verification:** `test_block_d_fee_dues.mjs` `BLOCK_D_TESTS_PASSED` (active bucket sum reconciled `4/4`, dropped excluded, unpaid `ID Card` due today counted in `dueToday`, future installment in `upcoming`, unscheduled in `noDueDateSet`); `npm run build` `BUILD=0`.

## 2026-12-27 — Login Screen Redesign (Navy + Gold Premium Institute Look)
- **Design-only change:** Zero modifications to `AuthController.php`, user accounts, passwords, roles, sessions, landing pages, or database data.
- **Files modified:**
  - `frontend/src/components/Login.jsx` — implemented Navy + Gold hero card using existing `logo.png` inside a gold badge, `"Welcome back"`, exact 30-day IST motivational quote rotation (`DAILY_MOTIVATION_MESSAGES`, Day 27 verified), `"Email or Mobile Number"`, `"Password"` with show/hide eye (`tabIndex={-1}` so Tab order is email → password → remember me → login), Caps Lock warning, `"Remember me"` (stores identifier only, never password), `"Forgot password?"` inline admin notice, gold gradient `"Login to Dashboard"` button with loading spinner + double-submit guard, sanitized single English error message (`"Invalid email/mobile or password. Please try again."`), and institute footer.
  - `frontend/src/index.css` — added `.login`, `.login-card`, `.login-hero`, `.login-logo-badge`, `.login-form-body`, `.login-submit-btn`, responsive `<= 420px` styles matching portal sidebar navy (`#081A33` → `#123A6D`) and gold (`#F6C453` → `#F59E0B`).
- **Verification:** `LOGIN_CHECKS_PASSED` (30 messages, Day 27 exact); `npm run build` `BUILD=0` (`2.89s`); headless Chrome screenshots visually verified at `360px`, `390px`, and `1440px` desktop with zero overflow.

## 2026-12-27 — Record Payment (Manual Slip) Layout & Student Search Fix
- **Design/layout & search-display only:** Zero changes to money logic, categories, balances, dues calculation, or existing payment data.
- **Root causes fixed:**
  - Global `table { min-width: 980px; }` in `index.css` forced the 3-column category `<table>` wider than mobile/card width, clipping the `Paid Now` column off the right edge.
  - `.form-card { overflow-x: hidden !important }` clipped the dropdown overlay, and numbered field prefixes (`1.`, `2.`, `3.`) appeared behind/over the dropdown.
  - Search dropdown only showed `name (STUxxxx)` and matched only name/ID/phone.
- **Changes:**
  - `frontend/src/components/ManualSlipPaymentForm.jsx` — upgraded student search to one row per active enrollment showing **name + ID**, **course + batch timing**, **`Father: ...`** (`Father: Not recorded` if missing), **mobile ending (`•••• 1234`)**, and **balance due**; matches name, ID, mobile, father's name, and course; max 10 rows; full keyboard navigation (`↑`/`↓`/`Enter`/`Escape`); click-outside close; selected summary card with full mobile and **`Change`** button. Replaced `<table>` with responsive CSS Grid `.slip-cat-grid` (stacked mobile rows `< 540px` with `>= 44px` side-by-side `Total` & `Paid Now` inputs); removed stray step numbers; normal single-page vertical flow.
  - `frontend/src/responsive-fixes.css` — added `.slip-*` styles, `overflow: visible` on `.form-card.manual-slip-form` so the dropdown floats cleanly above fields, static normal-flow footer with generous bottom clearance above mobile bottom nav and Windows taskbar.
