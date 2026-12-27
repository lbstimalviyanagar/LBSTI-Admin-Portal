<?php
/**
 * Block C Migration (2026-12-27)
 * Manual Slip Payment Category Balances & Balance Due Date.
 * Strictly additive & idempotent — zero existing rows changed or deleted.
 */
return function (PDO $pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `payment_category_balances` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `fee_id` INT(11) NOT NULL,
        `student_id` VARCHAR(50) NOT NULL,
        `enrollment_id` VARCHAR(50) DEFAULT NULL,
        `category` VARCHAR(60) NOT NULL,
        `total_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        `paid_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        `balance_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        `balance_due_date` DATE DEFAULT NULL,
        `status` ENUM('Paid','Pending','Overdue','Voided') NOT NULL DEFAULT 'Paid',
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_pcb_student_status` (`student_id`, `status`),
        KEY `idx_pcb_due_status` (`balance_due_date`, `status`),
        KEY `idx_pcb_fee_id` (`fee_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $feeCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `fees`")->fetchAll(PDO::FETCH_ASSOC) as $c) {
            $feeCols[] = strtolower((string)$c['Field']);
        }
    } catch (Throwable $e) {}
    if (!empty($feeCols)) {
        if (!in_array('balance_due_date', $feeCols, true)) {
            $pdo->exec("ALTER TABLE `fees` ADD COLUMN `balance_due_date` DATE DEFAULT NULL");
        }
        if (!in_array('category_breakdown', $feeCols, true)) {
            $pdo->exec("ALTER TABLE `fees` ADD COLUMN `category_breakdown` TEXT DEFAULT NULL");
        }
    }
};
