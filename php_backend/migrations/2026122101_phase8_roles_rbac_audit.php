<?php

/**
 * Phase 8 — Additive Migration: can_teach Flag, Multi-Role RBAC, Audit Log & Password Policy
 *
 * Strictly non-destructive & rollout-safe:
 * - Adds portal_users.{can_teach, must_change_password, password_changed_at}.
 * - Seeds can_teach = 1 for existing teachers/faculty and Sahil (Admin who teaches).
 * - Creates portal_roles, user_roles (many-to-many), and portal_audit_logs.
 * - Seeds portal_settings keys:
 *     rbac_enforce = '0' (SAFE ROLLOUT: no existing user loses access until verified!)
 *     counselor_own_leads_only = '0' (default: counselors see all leads)
 * - ZERO drops, ZERO deletes, ZERO changes to existing student/fee/lead records.
 */
return function($pdo) {
    // 1. Add columns on portal_users
    $userCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `portal_users`") as $col) {
            $userCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}

    if (!empty($userCols)) {
        if (!in_array('can_teach', $userCols, true)) {
            $pdo->exec("ALTER TABLE `portal_users` ADD COLUMN `can_teach` TINYINT(1) NOT NULL DEFAULT 0");
            // Default ON for existing teachers/faculty and Sahil Choudhary
            try {
                $pdo->exec("
                    UPDATE `portal_users`
                    SET `can_teach` = 1
                    WHERE LOWER(TRIM(COALESCE(`role`, ''))) IN ('teacher', 'faculty')
                       OR LOWER(COALESCE(`full_name`, '')) LIKE '%sahil%'
                       OR LOWER(COALESCE(`username`, '')) LIKE '%sahil%'
                ");
            } catch (Exception $e) {}
        }
        if (!in_array('must_change_password', $userCols, true)) {
            $pdo->exec("ALTER TABLE `portal_users` ADD COLUMN `must_change_password` TINYINT(1) NOT NULL DEFAULT 0");
        }
        if (!in_array('password_changed_at', $userCols, true)) {
            $pdo->exec("ALTER TABLE `portal_users` ADD COLUMN `password_changed_at` DATETIME DEFAULT NULL");
        }
        if (!in_array('last_login_at', $userCols, true)) {
            $pdo->exec("ALTER TABLE `portal_users` ADD COLUMN `last_login_at` DATETIME DEFAULT NULL");
        }
    }

    // 2. portal_roles & user_roles (supports multiple roles per user, e.g. Counselor + Social Media)
    $pdo->exec("CREATE TABLE IF NOT EXISTS `portal_roles` (
        `role_key` VARCHAR(40) NOT NULL,
        `display_name` VARCHAR(80) NOT NULL,
        `description` VARCHAR(255) DEFAULT NULL,
        `is_system` TINYINT(1) NOT NULL DEFAULT 1,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`role_key`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $rolesSeed = [
        ['admin', 'Admin', 'Full access to all modules, publishing, users, and audit logs.'],
        ['counselor', 'Counselor', 'Leads, admissions, call outcomes, and read-only fee due reminders (no payment entry or delete).'],
        ['teacher', 'Faculty / Teacher', 'Own batches, own students, today-only attendance marking, draft course content.'],
        ['social_media', 'Social Media', 'Full Content Planner access and Blog drafts only (Admin publishes).'],
        ['accountant', 'Accountant', 'Payments and Expenses only (ready for future hire).'],
        ['viewer', 'Viewer', 'Read-only access across permitted views.']
    ];
    $insRole = $pdo->prepare("INSERT IGNORE INTO `portal_roles` (`role_key`, `display_name`, `description`) VALUES (?, ?, ?)");
    foreach ($rolesSeed as $r) {
        $insRole->execute($r);
    }

    $pdo->exec("CREATE TABLE IF NOT EXISTS `user_roles` (
        `user_id` BIGINT UNSIGNED NOT NULL,
        `role_key` VARCHAR(40) NOT NULL,
        `assigned_by` VARCHAR(190) DEFAULT 'System',
        `assigned_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`user_id`, `role_key`),
        KEY `idx_ur_role` (`role_key`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    // Backfill user_roles from existing portal_users.role (idempotent INSERT IGNORE)
    try {
        $users = $pdo->query("SELECT id, role FROM `portal_users`")->fetchAll(PDO::FETCH_ASSOC);
        $insUR = $pdo->prepare("INSERT IGNORE INTO `user_roles` (`user_id`, `role_key`, `assigned_by`) VALUES (?, ?, 'Migration')");
        foreach ($users as $u) {
            $r = strtolower(trim((string)($u['role'] ?? 'counselor')));
            if ($r === 'faculty') $r = 'teacher';
            if ($r === 'staff' || $r === 'user' || $r === 'receptionist' || $r === '') $r = 'counselor';
            if (!in_array($r, ['admin', 'counselor', 'teacher', 'social_media', 'accountant', 'viewer', 'student'], true)) {
                $r = 'viewer';
            }
            $insUR->execute([(int)$u['id'], $r]);
        }
    } catch (Exception $e) {}

    // 3. Immutable audit log for sensitive actions
    $pdo->exec("CREATE TABLE IF NOT EXISTS `portal_audit_logs` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `actor_id` BIGINT UNSIGNED DEFAULT NULL,
        `actor_name` VARCHAR(190) DEFAULT NULL,
        `actor_role` VARCHAR(60) DEFAULT NULL,
        `action` VARCHAR(80) NOT NULL,
        `entity_type` VARCHAR(60) NOT NULL,
        `entity_id` VARCHAR(80) DEFAULT NULL,
        `summary` VARCHAR(255) DEFAULT NULL,
        `old_value_json` LONGTEXT DEFAULT NULL,
        `new_value_json` LONGTEXT DEFAULT NULL,
        `ip_address` VARCHAR(64) DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_audit_entity` (`entity_type`, `entity_id`),
        KEY `idx_audit_action` (`action`),
        KEY `idx_audit_created` (`created_at`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    // 4. Safe rollout settings (never lock out existing users on deploy)
    $pdo->exec("CREATE TABLE IF NOT EXISTS `portal_settings` (
        `setting_key` VARCHAR(100) NOT NULL,
        `setting_value` TEXT DEFAULT NULL,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`setting_key`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $insSetting = $pdo->prepare("INSERT IGNORE INTO `portal_settings` (`setting_key`, `setting_value`) VALUES (?, ?)");
    $insSetting->execute(['rbac_enforce', '0']);
    $insSetting->execute(['counselor_own_leads_only', '0']);
    $insSetting->execute(['session_timeout_minutes', '45']);
};
