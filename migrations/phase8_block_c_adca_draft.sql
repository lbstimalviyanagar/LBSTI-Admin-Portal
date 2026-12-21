-- =====================================================================
-- LBSTIMN Admin Portal — Phase 8 Block C: ADCA Test Content -> Draft
-- Never deletes rows! Moves developer/test modules to publish_status='draft'.
-- =====================================================================

-- 1. Inspect matching ADCA test / placeholder rows BEFORE updating (READ-ONLY)
SELECT cc.id, c.name AS course_name, cc.module_title, cc.topic_title,
       cc.publish_status, cc.description
FROM course_content cc
JOIN courses c ON c.id = cc.course_id
WHERE LOWER(COALESCE(cc.module_title, '')) LIKE '%test%'
   OR LOWER(COALESCE(cc.topic_title, '')) LIKE '%test%'
   OR LOWER(COALESCE(cc.description, '')) LIKE '%update url%'
   OR LOWER(COALESCE(cc.description, '')) LIKE '%placeholder%';

-- 2. Apply ONLY after Hostinger backup & reviewing the exact IDs above:
-- START TRANSACTION;
-- UPDATE course_content
-- SET publish_status = 'draft', updated_at = NOW()
-- WHERE id IN (/* replace with exact approved IDs above */);
-- -- Verify with Query #1 that publish_status = 'draft', then COMMIT; (or ROLLBACK;)

-- 3. Rollback template:
-- UPDATE course_content SET publish_status = 'published', updated_at = NOW() WHERE id IN (/* same IDs */);
