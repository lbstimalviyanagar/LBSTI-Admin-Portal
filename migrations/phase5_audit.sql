-- =====================================================================
-- LBSTIMN Admin Portal — Phase 5 Attendance & Batches Audit Queries
-- Strictly READ-ONLY inspection queries for Hostinger phpMyAdmin.
-- NO rows are modified, deleted, or merged by running this file.
-- =====================================================================

-- 1. Placeholder batch candidates (never delete — propose moving to status = 'Draft')
SELECT id, batch_code, batch_name, course_name, topic, batch_time, status, student_count,
       (SELECT COUNT(*) FROM student_attendance sa WHERE sa.batch_id = b.id) AS attendance_rows
FROM institute_batches b
WHERE COALESCE(b.is_deleted, 0) = 0
  AND (
    LOWER(COALESCE(b.batch_name, '')) LIKE '%we can start new batch%'
    OR LOWER(COALESCE(b.topic, '')) LIKE '%we can start new batch%'
    OR LOWER(COALESCE(b.batch_name, '')) LIKE '%test batch%'
    OR LOWER(COALESCE(b.batch_name, '')) LIKE '%placeholder%'
  )
ORDER BY id ASC;

-- 2. Ongoing batches with empty roster
SELECT b.id, b.batch_code, b.batch_name, b.course_name, b.batch_time,
       COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, 'Unassigned') AS instructor_name,
       b.student_count, b.students,
       (SELECT COUNT(*) FROM enrollments e WHERE e.batch_id = b.id AND LOWER(TRIM(COALESCE(e.status,'Active'))) = 'active') AS active_enrollments
FROM institute_batches b
LEFT JOIN portal_users u ON u.id = b.instructor_id
WHERE COALESCE(b.is_deleted, 0) = 0
  AND LOWER(TRIM(COALESCE(b.status, ''))) = 'ongoing'
  AND (b.students IS NULL OR TRIM(b.students) = '')
  AND NOT EXISTS (
    SELECT 1 FROM enrollments e
    WHERE e.batch_id = b.id AND LOWER(TRIM(COALESCE(e.status,'Active'))) = 'active'
  )
ORDER BY instructor_name ASC, b.batch_time ASC;

-- 3. Active batch load per teacher
SELECT COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, 'Unassigned') AS instructor_name,
       COUNT(*) AS active_batch_count
FROM institute_batches b
LEFT JOIN portal_users u ON u.id = b.instructor_id
WHERE COALESCE(b.is_deleted, 0) = 0
  AND LOWER(TRIM(COALESCE(b.status, ''))) IN ('ongoing', 'upcoming')
GROUP BY instructor_name
ORDER BY active_batch_count DESC;

-- 4. Duplicate students by same normalized 10-digit phone (REPORT ONLY — DO NOT AUTO-MERGE)
SELECT RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), 10) AS phone10,
       COUNT(*) AS record_count,
       GROUP_CONCAT(CONCAT(student_id, ' (', name, ')') ORDER BY id ASC SEPARATOR ' | ') AS records
FROM students
WHERE LENGTH(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '')) >= 10
GROUP BY phone10
HAVING COUNT(*) > 1
ORDER BY record_count DESC, phone10 ASC;

-- 5. Active students missing any faculty assignment
SELECT s.id, s.student_id, s.name, s.phone,
       GROUP_CONCAT(DISTINCT e.course ORDER BY e.course SEPARATOR ', ') AS active_courses
FROM students s
LEFT JOIN enrollments e ON e.student_id = s.student_id AND LOWER(TRIM(COALESCE(e.status,'Active'))) = 'active'
LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
LEFT JOIN institute_batches b ON b.id = e.batch_id
WHERE LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
GROUP BY s.id, s.student_id, s.name, s.phone
HAVING SUM(CASE WHEN COALESCE(a.faculty_id, b.instructor_id, 0) > 0 THEN 1 ELSE 0 END) = 0
ORDER BY s.student_id ASC;

-- 6. Today's attendance coverage (IST)
SELECT COUNT(*) AS total_marked_rows_today,
       COUNT(DISTINCT batch_id) AS distinct_batches_marked_today,
       SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) AS present_count,
       SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) AS absent_count,
       SUM(CASE WHEN status = 'Leave' THEN 1 ELSE 0 END) AS leave_count
FROM student_attendance
WHERE `date` = CURDATE();

-- 7. Attendance rows using fallback 'General' / 'General Batch' or unlinked batch_id
SELECT COUNT(*) AS unlinked_or_general_rows
FROM student_attendance
WHERE batch_id IS NULL
   OR LOWER(TRIM(COALESCE(course, ''))) = 'general'
   OR LOWER(TRIM(COALESCE(batch_time, ''))) = 'general batch';

-- =====================================================================
-- COMMENTED TEMPLATE (DO NOT RUN WITHOUT SAHIL'S APPROVAL & BACKUP):
-- Move approved placeholder batch IDs to 'Draft' (zero hard delete):
--   START TRANSACTION;
--   UPDATE institute_batches SET status = 'Draft', updated_at = NOW() WHERE id IN (/* approved IDs */);
--   -- Verify rows, then COMMIT; or ROLLBACK;
-- Rollback template:
--   UPDATE institute_batches SET status = 'Upcoming', updated_at = NOW() WHERE id IN (/* same IDs */);
-- =====================================================================
