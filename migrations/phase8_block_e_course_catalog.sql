-- =====================================================================
-- LBSTIMN Admin Portal — Phase 8 Block E: Canonical Course Catalog Audit
-- Strictly READ-ONLY. Never deletes rows; NEVER merges NTC, PTC, or NPTC!
-- =====================================================================

-- 1. All courses in master table with usage counts across modules
SELECT c.id, c.name, c.is_active, c.canonical_course_id,
       (SELECT COUNT(*) FROM enquiries eq WHERE COALESCE(eq.is_deleted, 0) = 0 AND LOWER(TRIM(eq.course)) = LOWER(TRIM(c.name))) AS enquiry_cnt,
       (SELECT COUNT(*) FROM enrollments en WHERE LOWER(TRIM(en.course)) = LOWER(TRIM(c.name))) AS enrollment_cnt,
       (SELECT COUNT(*) FROM institute_batches ib WHERE COALESCE(ib.is_deleted, 0) = 0 AND LOWER(TRIM(ib.course_name)) = LOWER(TRIM(c.name))) AS batch_cnt,
       (SELECT COUNT(*) FROM course_content cc WHERE cc.course_id = c.id) AS module_cnt
FROM courses c
ORDER BY c.is_active DESC, c.name ASC;

-- 2. Confirm NTC, PTC, and NPTC remain three distinct active rows
SELECT id, name, code, duration, is_active, canonical_course_id
FROM courses
WHERE UPPER(TRIM(name)) IN ('NTC', 'PTC', 'NPTC')
   OR LOWER(name) LIKE '%nursery%'
   OR LOWER(name) LIKE '%primary training%'
ORDER BY name ASC;

-- 3. Known duplicate/placeholder candidates to review before marking canonical_course_id / is_active = 0
SELECT id, name, is_active, canonical_course_id
FROM courses
WHERE LOWER(name) LIKE '%adca%'
   OR LOWER(name) LIKE '%ui/ux%'
   OR LOWER(name) LIKE '%ui ux%'
   OR LOWER(name) LIKE '%not confirmed%'
   OR name LIKE '%/%'
ORDER BY name ASC;

-- 4. Distinct course strings used in Enquiries / Enrollments NOT matching any active canonical course
SELECT DISTINCT 'enquiry' AS source, TRIM(course) AS course_name
FROM enquiries
WHERE COALESCE(is_deleted, 0) = 0
  AND TRIM(COALESCE(course, '')) <> ''
  AND LOWER(TRIM(course)) NOT IN (SELECT LOWER(TRIM(name)) FROM courses WHERE is_active = 1)
UNION
SELECT DISTINCT 'enrollment' AS source, TRIM(course) AS course_name
FROM enrollments
WHERE TRIM(COALESCE(course, '')) <> ''
  AND LOWER(TRIM(course)) NOT IN (SELECT LOWER(TRIM(name)) FROM courses WHERE is_active = 1)
ORDER BY course_name ASC;

-- =====================================================================
-- COMMENTED TEMPLATE (RUN ONLY AFTER SAHIL APPROVES EACH VARIANT PAIR):
-- START TRANSACTION;
-- UPDATE courses SET canonical_course_id = /* canon_id */, is_active = 0, merged_note = 'Merged variant -> canonical' WHERE id = /* variant_id */;
-- INSERT IGNORE INTO course_aliases (alias_name, canonical_course_id) VALUES ('/* old name */', /* canon_id */);
-- COMMIT;
-- =====================================================================
