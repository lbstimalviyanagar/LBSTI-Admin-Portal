-- =====================================================================
-- LBSTIMN Admin Portal — Phase 8 Block F: Dry-Run Data Cleanup Pack
-- Strictly READ-ONLY inspection queries + commented transaction templates.
-- NO changes to Vinay duplicate enquiry or Saima admission (decisions are Sahil's).
-- =====================================================================

-- 1. Three known wrong expense categories (+ "Electircity" typo)
SELECT id, expense_date, paid_to, category, amount, description, payment_status
FROM expenses
WHERE (LOWER(COALESCE(description, '')) LIKE '%electricity bill library%' AND amount = 5650)
   OR (LOWER(COALESCE(description, '')) LIKE '%house rent%' AND amount = 10000)
   OR (LOWER(COALESCE(description, '')) LIKE '%rachna salary%' AND amount = 13000)
   OR LOWER(COALESCE(paid_to, '')) LIKE '%electircity%';

-- 2. "Test" lead candidate for soft-delete (never hard-delete!)
SELECT id, name, phone, course, status, inquiry_date, assigned_to, is_deleted
FROM enquiries
WHERE LOWER(TRIM(COALESCE(name, ''))) IN ('test', 'test lead', 'demo')
   OR LOWER(COALESCE(name, '')) LIKE '%test lead%';

-- 3. Vinay duplicate enquiry check (SURFACE ONLY — DO NOT MODIFY!)
SELECT id, name, phone, course, status, inquiry_date, follow_up_date, assigned_to
FROM enquiries
WHERE COALESCE(is_deleted, 0) = 0
  AND LOWER(COALESCE(name, '')) LIKE '%vinay%'
ORDER BY inquiry_date DESC;

-- 4. Saima online admission check (SURFACE ONLY — DO NOT MODIFY!)
SELECT id, application_ref, student_name, phone, course, status, payment_amount, utr_number, created_at
FROM admission_applications
WHERE LOWER(COALESCE(student_name, '')) LIKE '%saima%';

-- 5. Placeholder batches ("We can start new batch", 0 students) -> Draft
SELECT id, batch_code, batch_name, topic, status, student_count
FROM institute_batches
WHERE COALESCE(is_deleted, 0) = 0
  AND (LOWER(COALESCE(batch_name, '')) LIKE '%we can start new batch%'
       OR LOWER(COALESCE(topic, '')) LIKE '%we can start new batch%');

-- =====================================================================
-- COMMENTED TEMPLATES (RUN ONLY AFTER BACKUP & SAHIL'S APPROVAL):
-- START TRANSACTION;
--   UPDATE expenses SET category = 'Electricity Bills', paid_to = REPLACE(paid_to, 'Electircity', 'Electricity') WHERE id = /* library bill id */;
--   UPDATE expenses SET category = 'Office Rent' WHERE id = /* house rent id */;
--   UPDATE expenses SET category = 'Employee Salaries' WHERE id = /* rachna salary id */;
--   UPDATE enquiries SET is_deleted = 1, deleted_at = NOW(), deleted_by = 'Sahil' WHERE id IN (/* approved test lead id */);
--   UPDATE institute_batches SET status = 'Draft', updated_at = NOW() WHERE id IN (/* approved placeholder batch ids */);
-- COMMIT;
-- =====================================================================
