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
