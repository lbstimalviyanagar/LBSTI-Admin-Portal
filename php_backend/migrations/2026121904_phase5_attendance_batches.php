<?php

/**
 * Phase 5 — Additive Attendance & Batches Migration
 *
 * Strictly non-destructive:
 * - Adds nullable marked_by and marked_at columns on student_attendance (keeps recorded_by/created_at/updated_at intact).
 * - Adds nullable batch_level, is_deleted, archived_at, archived_by on institute_batches.
 * - Widens institute_batches.status ONLY if it is an ENUM missing 'Draft' or 'Inactive' (never removes any value).
 * - Zero historical rows are modified, deleted, or merged.
 */
return function($pdo) {
    // 1. student_attendance: marked_by, marked_at
    $attCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `student_attendance`") as $col) {
            $attCols[strtolower((string)$col['Field'])] = $col;
        }
    } catch (Exception $e) {}

    if (!empty($attCols)) {
        if (!isset($attCols['marked_by'])) {
            $pdo->exec("ALTER TABLE `student_attendance` ADD COLUMN `marked_by` VARCHAR(190) DEFAULT NULL AFTER `recorded_by`");
        }
        if (!isset($attCols['marked_at'])) {
            $pdo->exec("ALTER TABLE `student_attendance` ADD COLUMN `marked_at` DATETIME DEFAULT NULL AFTER `marked_by`");
        }
    }

    // 2. institute_batches: batch_level, is_deleted, archived_at, archived_by
    $batchCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `institute_batches`") as $col) {
            $batchCols[strtolower((string)$col['Field'])] = $col;
        }
    } catch (Exception $e) {}

    if (!empty($batchCols)) {
        if (!isset($batchCols['batch_level'])) {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `batch_level` VARCHAR(60) DEFAULT NULL AFTER `course_name`");
        }
        if (!isset($batchCols['is_deleted'])) {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0");
        }
        if (!isset($batchCols['archived_at'])) {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `archived_at` DATETIME DEFAULT NULL");
        }
        if (!isset($batchCols['archived_by'])) {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `archived_by` VARCHAR(190) DEFAULT NULL");
        }

        // Only widen ENUM status if missing Draft/Inactive (VARCHAR accepts them already)
        if (isset($batchCols['status'])) {
            $typeStr = (string)($batchCols['status']['Type'] ?? '');
            if (stripos($typeStr, 'enum(') === 0) {
                preg_match_all("/'([^']+)'/", $typeStr, $matches);
                $values = $matches[1] ?? [];
                $changed = false;
                foreach (['Draft', 'Inactive'] as $needed) {
                    $exists = false;
                    foreach ($values as $v) {
                        if (strcasecmp($v, $needed) === 0) {
                            $exists = true;
                            break;
                        }
                    }
                    if (!$exists) {
                        $values[] = $needed;
                        $changed = true;
                    }
                }
                if ($changed && !empty($values)) {
                    $quoted = array_map(function($v) {
                        return "'" . str_replace("'", "''", $v) . "'";
                    }, $values);
                    $defaultVal = $batchCols['status']['Default'] ?? 'Upcoming';
                    $pdo->exec("ALTER TABLE `institute_batches` MODIFY COLUMN `status` ENUM(" . implode(',', $quoted) . ") DEFAULT " . $pdo->quote($defaultVal));
                }
            }
        }
    }
};
