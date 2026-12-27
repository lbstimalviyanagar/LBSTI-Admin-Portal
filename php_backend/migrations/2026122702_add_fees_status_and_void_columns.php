<?php
/**
 * Block A Fix Migration (2026-12-27)
 * Fixes missing `fees.status` column (SQLSTATE[42S22] 1054 Unknown column 'status').
 * Additive & idempotent:
 * - Adds `fees.status` VARCHAR(30) NOT NULL DEFAULT 'Paid' if missing.
 * - Ensures `is_deleted`, `cancelled_at`, `cancelled_by`, `cancelled_reason` exist on `fees`.
 * - Sets status='Cancelled' ONLY for rows already marked is_deleted=1; all other existing rows stay 'Paid'.
 * - Zero amounts, dates, or receipt numbers are changed.
 */
return function (PDO $pdo) {
    $feeCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `fees`")->fetchAll(PDO::FETCH_ASSOC) as $col) {
            $feeCols[] = strtolower((string)$col['Field']);
        }
    } catch (Throwable $e) {
        return;
    }

    if (empty($feeCols)) {
        return;
    }

    if (!in_array('status', $feeCols, true)) {
        $pdo->exec("ALTER TABLE `fees` ADD COLUMN `status` VARCHAR(30) NOT NULL DEFAULT 'Paid'");
    }
    if (!in_array('is_deleted', $feeCols, true)) {
        $pdo->exec("ALTER TABLE `fees` ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!in_array('cancelled_at', $feeCols, true)) {
        $pdo->exec("ALTER TABLE `fees` ADD COLUMN `cancelled_at` DATETIME DEFAULT NULL");
    }
    if (!in_array('cancelled_by', $feeCols, true)) {
        $pdo->exec("ALTER TABLE `fees` ADD COLUMN `cancelled_by` VARCHAR(190) DEFAULT NULL");
    }
    if (!in_array('cancelled_reason', $feeCols, true)) {
        $pdo->exec("ALTER TABLE `fees` ADD COLUMN `cancelled_reason` VARCHAR(255) DEFAULT NULL");
    }

    // Backfill only null/blank status safely (never changes amounts or dates)
    try {
        $pdo->exec("UPDATE `fees` SET `status` = 'Cancelled' WHERE COALESCE(`is_deleted`, 0) = 1 AND (`status` IS NULL OR TRIM(`status`) = '' OR LOWER(`status`) = 'paid')");
        $pdo->exec("UPDATE `fees` SET `status` = 'Paid' WHERE COALESCE(`is_deleted`, 0) = 0 AND (`status` IS NULL OR TRIM(`status`) = '')");
    } catch (Throwable $e) {
        error_log('Backfill fees.status warning: ' . $e->getMessage());
    }
};
