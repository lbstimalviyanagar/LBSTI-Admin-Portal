<?php

/**
 * Phase 4 — Additive Finance Clarity Migration
 *
 * Strictly non-destructive:
 * - Creates receipt_sequences (sequential per-year counter for gap-free receipts)
 * - Adds soft-cancel / audit columns on fees (status, is_deleted, cancelled_at, cancelled_by, cancelled_reason)
 * - Adds payment_amount & payment_status on admission_applications
 * - Adds installment label column on student_installments ('Opening balance' etc.)
 * - NO historical payment amounts, dates, or statuses are altered.
 */
return function($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `receipt_sequences` (
        `receipt_year` SMALLINT UNSIGNED NOT NULL,
        `last_number` INT UNSIGNED NOT NULL DEFAULT 0,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`receipt_year`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    // Add soft-cancel columns on fees
    $feeCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `fees`") as $col) {
            $feeCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}
    if (!empty($feeCols)) {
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
    }

    // Add payment_amount & payment_status on admission_applications
    $admCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `admission_applications`") as $col) {
            $admCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}
    if (!empty($admCols)) {
        if (!in_array('payment_amount', $admCols, true)) {
            $pdo->exec("ALTER TABLE `admission_applications` ADD COLUMN `payment_amount` DECIMAL(12,2) DEFAULT NULL AFTER `payment_mode`");
        }
        if (!in_array('payment_status', $admCols, true)) {
            $pdo->exec("ALTER TABLE `admission_applications` ADD COLUMN `payment_status` VARCHAR(30) NOT NULL DEFAULT 'Pending' AFTER `utr_number`");
        }
    }

    // Add label column on student_installments
    $instCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `student_installments`") as $col) {
            $instCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}
    if (!empty($instCols)) {
        if (!in_array('label', $instCols, true)) {
            $pdo->exec("ALTER TABLE `student_installments` ADD COLUMN `label` VARCHAR(120) DEFAULT NULL");
        }
    }
};
