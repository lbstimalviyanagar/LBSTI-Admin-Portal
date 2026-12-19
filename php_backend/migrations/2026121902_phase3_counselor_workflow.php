<?php

/**
 * Phase 3 — Additive Counselor Workflow Migration
 *
 * Strictly non-destructive:
 * - Creates portal_settings (configurable lead auto-assignment: single vs round_robin)
 * - Creates lead_outcomes (immutable call/follow-up outcome history)
 * - Adds portal_users.last_login_at (nullable)
 */
return function($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `portal_settings` (
        `setting_key` VARCHAR(100) NOT NULL,
        `setting_value` TEXT DEFAULT NULL,
        `updated_by` VARCHAR(190) DEFAULT NULL,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`setting_key`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $seed = $pdo->prepare("INSERT IGNORE INTO `portal_settings` (`setting_key`, `setting_value`, `updated_by`) VALUES (?, ?, 'system')");
    $seed->execute(['lead_assignment_mode', 'single']);
    $seed->execute(['lead_default_assignee', 'Sahil Choudhary']);
    $seed->execute(['lead_round_robin_index', '0']);

    $pdo->exec("CREATE TABLE IF NOT EXISTS `lead_outcomes` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `enquiry_id` BIGINT UNSIGNED NOT NULL,
        `outcome` VARCHAR(80) NOT NULL,
        `previous_status` VARCHAR(80) DEFAULT NULL,
        `new_status` VARCHAR(80) DEFAULT NULL,
        `previous_follow_up_date` DATE DEFAULT NULL,
        `next_follow_up_date` DATE DEFAULT NULL,
        `notes` TEXT DEFAULT NULL,
        `logged_by_id` BIGINT UNSIGNED DEFAULT NULL,
        `logged_by_name` VARCHAR(190) NOT NULL DEFAULT 'Staff',
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_lead_outcomes_enquiry` (`enquiry_id`, `created_at`),
        KEY `idx_lead_outcomes_created` (`created_at`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $userCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `portal_users`") as $col) {
            $userCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}

    if (!empty($userCols) && !in_array('last_login_at', $userCols, true)) {
        $pdo->exec("ALTER TABLE `portal_users` ADD COLUMN `last_login_at` DATETIME DEFAULT NULL");
    }
};
