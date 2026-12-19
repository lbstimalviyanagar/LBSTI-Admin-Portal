<?php

/**
 * Phase 2 — Non-Destructive Additive Integrity Schema Migration
 *
 * Rules followed strictly:
 * - NO DROP TABLE / DROP COLUMN
 * - NO in-place column rename
 * - NO destructive data modification or hard deletes
 * - NTC, PTC, and NPTC remain three distinct canonical courses
 */
return function($pdo) {
    // 1. Soft-delete & canonical course reference on enquiries
    $enqCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `enquiries`") as $col) {
            $enqCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}

    if (!empty($enqCols)) {
        if (!in_array('is_deleted', $enqCols, true)) {
            $pdo->exec("ALTER TABLE `enquiries` ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0");
        }
        if (!in_array('deleted_at', $enqCols, true)) {
            $pdo->exec("ALTER TABLE `enquiries` ADD COLUMN `deleted_at` DATETIME DEFAULT NULL");
        }
        if (!in_array('deleted_by', $enqCols, true)) {
            $pdo->exec("ALTER TABLE `enquiries` ADD COLUMN `deleted_by` VARCHAR(190) DEFAULT NULL");
        }
        if (!in_array('course_id', $enqCols, true)) {
            $pdo->exec("ALTER TABLE `enquiries` ADD COLUMN `course_id` BIGINT UNSIGNED DEFAULT NULL");
        }
    }

    // 2. Canonical Course Master linkage columns (never delete variants — archive & link)
    $courseCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `courses`") as $col) {
            $courseCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}

    if (!empty($courseCols)) {
        if (!in_array('canonical_course_id', $courseCols, true)) {
            $pdo->exec("ALTER TABLE `courses` ADD COLUMN `canonical_course_id` BIGINT UNSIGNED DEFAULT NULL");
        }
        if (!in_array('merged_note', $courseCols, true)) {
            $pdo->exec("ALTER TABLE `courses` ADD COLUMN `merged_note` VARCHAR(255) DEFAULT NULL");
        }
    }

    // 3. Course variant mapping table (read by cleanup scripts; NTC/PTC/NPTC kept separate)
    $pdo->exec("CREATE TABLE IF NOT EXISTS `course_aliases` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `variant_name` VARCHAR(190) NOT NULL,
        `canonical_course_id` BIGINT UNSIGNED NOT NULL,
        `source_module` VARCHAR(80) DEFAULT 'all',
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        UNIQUE KEY `uq_course_alias_variant` (`variant_name`),
        KEY `idx_course_alias_canonical` (`canonical_course_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    // 4. Draft / Published state on Course Content, Syllabus & Notes
    // Defaults to 'published' so existing live lbstimn.com content stays intact
    // until approved ADCA test items are moved to 'draft' via dry-run script.
    foreach (['course_content', 'course_syllabus', 'course_notes'] as $tbl) {
        $cols = [];
        try {
            foreach ($pdo->query("SHOW COLUMNS FROM `{$tbl}`") as $col) {
                $cols[] = strtolower((string)$col['Field']);
            }
        } catch (Exception $e) {
            continue;
        }
        if (!empty($cols) && !in_array('publish_status', $cols, true)) {
            $pdo->exec("ALTER TABLE `{$tbl}` ADD COLUMN `publish_status` ENUM('draft','published') NOT NULL DEFAULT 'published'");
        }
    }

    // 5. Soft-delete columns on expenses (for future safe removals — no hard delete)
    $expCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `expenses`") as $col) {
            $expCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}

    if (!empty($expCols)) {
        if (!in_array('is_deleted', $expCols, true)) {
            $pdo->exec("ALTER TABLE `expenses` ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0");
        }
        if (!in_array('deleted_at', $expCols, true)) {
            $pdo->exec("ALTER TABLE `expenses` ADD COLUMN `deleted_at` DATETIME DEFAULT NULL");
        }
    }
};
