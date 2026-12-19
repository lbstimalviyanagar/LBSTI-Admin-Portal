-- LBSTIMN Admin Portal — Phase 2 Dry-Run Audit Queries (phpMyAdmin safe)
-- ALL active statements below are READ-ONLY SELECT queries.
-- Do NOT run any UPDATE until you have exported a full Hostinger MySQL backup
-- and reviewed the exact row IDs returned below.

-- 0. Baseline row counts for every table
SELECT table_name, table_rows
FROM information_schema.tables
WHERE table_schema = DATABASE()
ORDER BY table_name;

-- 1. Check for stored year 1899 or 0000-00-00 dates
SELECT id, name, inquiry_date, follow_up_date FROM enquiries
WHERE follow_up_date LIKE '1899-%' OR follow_up_date LIKE '0000-00-00%'
   OR inquiry_date LIKE '1899-%' OR inquiry_date LIKE '0000-00-00%';

-- 2. Preview the 3 approved expense category corrections (amounts/dates untouched)
SELECT e.id, e.title, e.amount, e.expense_date, c.name AS current_category
FROM expenses e
INNER JOIN expense_categories c ON c.id = e.category_id
WHERE (LOWER(e.title) LIKE '%electricity bill library%' AND e.amount = 5650.00)
   OR (LOWER(e.title) LIKE '%house rent%' AND e.amount = 10000.00)
   OR (LOWER(e.title) LIKE '%rachna salary%' AND e.amount = 13000.00);

-- 3. Preview candidate "Test" lead(s) for SOFT-DELETE (never hard delete)
SELECT id, name, phone, course, status, inquiry_date
FROM enquiries
WHERE COALESCE(is_deleted, 0) = 0
  AND (LOWER(TRIM(name)) IN ('test', 'test lead', 'demo test', 'dummy') OR LOWER(name) LIKE '%test lead%');

-- 4. Preview ADCA / course_content rows containing developer test text (move to 'draft')
SELECT cc.id, c.name AS course_name, cc.module_title, cc.topic_title, cc.description
FROM course_content cc
INNER JOIN courses c ON c.id = cc.course_id
WHERE LOWER(cc.module_title) REGEXP '(test|dummy|lorem|sample|asdf|placeholder)'
   OR LOWER(COALESCE(cc.topic_title, '')) REGEXP '(test|dummy|lorem|sample|asdf|placeholder)'
   OR LOWER(COALESCE(cc.description, '')) REGEXP '(lorem ipsum|dummy text|test content|asdf|developer test|placeholder)';

-- 5. Confirm NTC, PTC, and NPTC remain three distinct courses
SELECT id, name, code, is_active FROM courses
WHERE UPPER(TRIM(COALESCE(code, ''))) IN ('NTC', 'PTC', 'NPTC')
   OR name LIKE '%NTC%' OR name LIKE '%PTC%' OR name LIKE '%NPTC%';

-- 6. Distinct course strings across Enquiries, Enrollments, and Batches vs Course Master
SELECT 'enquiries' AS src, course, COUNT(*) AS cnt FROM enquiries WHERE COALESCE(is_deleted, 0) = 0 GROUP BY course
UNION ALL
SELECT 'enrollments' AS src, course, COUNT(*) AS cnt FROM enrollments GROUP BY course
UNION ALL
SELECT 'institute_batches' AS src, course_name, COUNT(*) AS cnt FROM institute_batches GROUP BY course_name;

/*
-- ============================================================================
-- COMMENTED TEMPLATE — RUN ONLY AFTER BACKUP + APPROVAL OF EXACT IDs ABOVE
-- ============================================================================
START TRANSACTION;

-- Example expense fixes (replace IDs with verified IDs from Query #2):
-- UPDATE expenses SET category_id = (SELECT id FROM expense_categories WHERE name = 'Electricity Bills' LIMIT 1) WHERE id = <ID_LIB_ELEC> AND amount = 5650.00;
-- UPDATE expenses SET category_id = (SELECT id FROM expense_categories WHERE name = 'Office Rent' LIMIT 1) WHERE id = <ID_HOUSE_RENT> AND amount = 10000.00;
-- UPDATE expenses SET category_id = (SELECT id FROM expense_categories WHERE name = 'Employee Salaries' LIMIT 1) WHERE id = <ID_RACHNA_SAL> AND amount = 13000.00;

-- Example soft delete for approved Test lead ID:
-- UPDATE enquiries SET is_deleted = 1, deleted_at = NOW(), deleted_by = 'admin' WHERE id = <TEST_LEAD_ID>;

-- Example move ADCA test content rows to draft:
-- UPDATE course_content SET publish_status = 'draft' WHERE id IN (<CONTENT_ID_1>, ...);

COMMIT;
*/
