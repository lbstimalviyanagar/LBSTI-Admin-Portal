-- =====================================================================
-- LBSTIMN Admin Portal — Phase 8 Block D: Fee Dues Reconciliation Audit
-- Strictly READ-ONLY queries explaining Rs. 3,94,000 vs Rs. 18,500
-- and checking Online Admissions pending > 3 days (e.g. Saima, 8 Dec).
-- =====================================================================

-- 1. Active students with balance > 0 vs Completed/Dropped/Inactive with balance > 0
SELECT
  LOWER(TRIM(COALESCE(s.status, 'Active'))) AS student_status,
  COUNT(*) AS student_count,
  ROUND(SUM(GREATEST(COALESCE(s.balance, 0), 0)), 2) AS total_balance
FROM students s
WHERE COALESCE(s.balance, 0) > 0
GROUP BY student_status
ORDER BY total_balance DESC;

-- 2. Detailed list of ALL students with balance > 0 (compare old 30-student list vs active-only definition)
SELECT s.id, s.student_id, s.name, s.phone, s.status AS student_status,
       GROUP_CONCAT(DISTINCT CONCAT(e.course, ' [', COALESCE(e.status,'Active'), '] fee_done=', COALESCE(e.fee_completed,0)) SEPARATOR ' | ') AS enrollments,
       s.total_fees, s.balance,
       (SELECT COUNT(*) FROM student_installments si WHERE si.student_id = s.student_id) AS installment_rows
FROM students s
LEFT JOIN enrollments e ON e.student_id = s.student_id
WHERE COALESCE(s.balance, 0) > 0
GROUP BY s.id, s.student_id, s.name, s.phone, s.status, s.total_fees, s.balance
ORDER BY s.balance DESC;

-- 3. Active enrollments flagged fee_completed = 1 while balance > 0 (hidden from reminders!)
SELECT e.enrollment_id, e.student_id, s.name, e.course, e.status, e.fee_completed, s.balance
FROM enrollments e
JOIN students s ON s.student_id = e.student_id
WHERE COALESCE(e.fee_completed, 0) = 1
  AND COALESCE(s.balance, 0) > 0
ORDER BY s.balance DESC;

-- 4. Online Admissions pending > 3 days (surfaces Saima and any missing amount/UTR)
SELECT id, application_ref, student_name, phone, course_name, status,
       payment_amount, payment_mode, utr_number, payment_status, created_at,
       DATEDIFF(CURDATE(), DATE(created_at)) AS days_pending
FROM admission_applications
WHERE LOWER(TRIM(COALESCE(status, ''))) = 'pending approval'
  AND DATEDIFF(CURDATE(), DATE(created_at)) >= 3
ORDER BY created_at ASC;
