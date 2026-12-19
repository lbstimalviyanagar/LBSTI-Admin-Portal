-- =====================================================================
-- LBSTIMN Admin Portal — Phase 7 Final Reconciliation & Restore Runbook
-- Strictly READ-ONLY SQL checks for Hostinger phpMyAdmin.
-- Run against production (or restored staging copy) after deploying Phases 1-6.
-- =====================================================================

-- 1. Row-Count Snapshot vs Phase 0 Audit Baseline (19 Dec 2026)
-- Expected Phase 0 approximate baseline:
--   enquiries: ~181 | students: ~1,151 | institute_batches: ~81
--   fees: ~494      | expenses: ~69      | portal_users: ~8
SELECT 'enquiries (all)' AS table_name, COUNT(*) AS row_count FROM enquiries
UNION ALL SELECT 'enquiries (active/non-deleted)', COUNT(*) FROM enquiries WHERE COALESCE(is_deleted, 0) = 0
UNION ALL SELECT 'enquiries (soft-deleted)', COUNT(*) FROM enquiries WHERE COALESCE(is_deleted, 0) = 1
UNION ALL SELECT 'students', COUNT(*) FROM students
UNION ALL SELECT 'enrollments', COUNT(*) FROM enrollments
UNION ALL SELECT 'institute_batches (all)', COUNT(*) FROM institute_batches
UNION ALL SELECT 'institute_batches (non-deleted)', COUNT(*) FROM institute_batches WHERE COALESCE(is_deleted, 0) = 0
UNION ALL SELECT 'student_attendance', COUNT(*) FROM student_attendance
UNION ALL SELECT 'fees (all incl. cancelled)', COUNT(*) FROM fees
UNION ALL SELECT 'fees (active non-cancelled)', COUNT(*) FROM fees WHERE COALESCE(is_deleted, 0) = 0 AND LOWER(COALESCE(status, 'Paid')) <> 'cancelled'
UNION ALL SELECT 'fees (cancelled)', COUNT(*) FROM fees WHERE COALESCE(is_deleted, 0) = 1 OR LOWER(COALESCE(status, '')) = 'cancelled'
UNION ALL SELECT 'student_installments', COUNT(*) FROM student_installments
UNION ALL SELECT 'expenses (all)', COUNT(*) FROM expenses
UNION ALL SELECT 'expenses (non-deleted)', COUNT(*) FROM expenses WHERE COALESCE(is_deleted, 0) = 0
UNION ALL SELECT 'admission_applications', COUNT(*) FROM admission_applications
UNION ALL SELECT 'portal_users', COUNT(*) FROM portal_users
UNION ALL SELECT 'courses', COUNT(*) FROM courses
UNION ALL SELECT 'course_content', COUNT(*) FROM course_content
UNION ALL SELECT 'blog_posts', COUNT(*) FROM blog_posts
UNION ALL SELECT 'social_media_planner', COUNT(*) FROM social_media_planner
UNION ALL SELECT 'staff_tasks', COUNT(*) FROM staff_tasks
UNION ALL SELECT 'calendar_events', COUNT(*) FROM calendar_events;

-- 2. Enquiries Status Breakdown (must sum to active/non-deleted total)
SELECT COALESCE(NULLIF(TRIM(status), ''), '(blank)') AS status_label, COUNT(*) AS cnt
FROM enquiries
WHERE COALESCE(is_deleted, 0) = 0
GROUP BY status_label
ORDER BY cnt DESC;

-- 3. Verify NO year-1899 or 0000-00-00 dates remain stored in enquiries
SELECT id, name, inquiry_date, follow_up_date
FROM enquiries
WHERE (inquiry_date IS NOT NULL AND YEAR(inquiry_date) <= 1900)
   OR (follow_up_date IS NOT NULL AND YEAR(follow_up_date) <= 1900);

-- 4. Verify NTC, PTC, and NPTC remain three distinct courses
SELECT id, name, is_active, canonical_course_id
FROM courses
WHERE UPPER(TRIM(name)) IN ('NTC', 'PTC', 'NPTC')
   OR UPPER(name) LIKE '%NURSERY%'
   OR UPPER(name) LIKE '%PRIMARY TRAINING%'
ORDER BY name ASC;

-- 5. Current-month actual income (excluding soft-cancelled receipts)
SELECT DATE_FORMAT(payment_date, '%Y-%m') AS month_key,
       COUNT(*) AS active_receipt_count,
       ROUND(SUM(amount), 2) AS actual_income
FROM fees
WHERE COALESCE(is_deleted, 0) = 0
  AND LOWER(COALESCE(status, 'Paid')) <> 'cancelled'
  AND DATE_FORMAT(payment_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
GROUP BY month_key;

-- 6. Current-month expenses split: Paid actuals vs Pending vs Future-dated
SELECT CASE
         WHEN COALESCE(is_deleted, 0) = 1 THEN 'Soft-deleted'
         WHEN expense_date > CURDATE() THEN 'Future-dated (Upcoming)'
         WHEN LOWER(COALESCE(payment_status, 'Paid')) = 'paid' THEN 'Paid Actual'
         ELSE 'Pending (Due)'
       END AS bucket,
       COUNT(*) AS row_count,
       ROUND(SUM(amount), 2) AS total_amount
FROM expenses
WHERE DATE_FORMAT(expense_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
GROUP BY bucket;

-- 7. Receipt sequences & cancelled receipts check
SELECT receipt_year, last_number, updated_at FROM receipt_sequences ORDER BY receipt_year DESC;

-- 8. Unmarked ongoing batches today & blog view stats
SELECT status, COUNT(*) AS batch_count FROM institute_batches WHERE COALESCE(is_deleted, 0) = 0 GROUP BY status;
SELECT id, slug, status, COALESCE(view_count, 0) AS view_count FROM blog_posts ORDER BY view_count DESC LIMIT 20;

-- =====================================================================
-- HOSTINGER BACKUP RESTORE TEST RUNBOOK (NEVER RESTORE OVER LIVE PROD!)
-- 1. hPanel -> Databases -> MySQL Databases -> create a temporary database
--    named e.g. `u123456789_lbsti_restore_test` (separate user/password).
-- 2. Open phpMyAdmin for `u123456789_lbsti_restore_test` -> Import tab ->
--    upload your Phase 0 `.sql` / `.sql.gz` backup export and run Import.
-- 3. Run Query #1 above on BOTH the live DB and `u123456789_lbsti_restore_test`.
-- 4. Confirm row counts match (except intentional additive rows/soft-deletes
--    documented in CHANGELOG.md) and spot-check 3 recent fees, students, and
--    enquiries in the restore copy.
-- 5. Record backup filename, size, SHA-256/checksum, and restore test date.
-- 6. Drop ONLY the temporary `u123456789_lbsti_restore_test` database once done.
-- =====================================================================
