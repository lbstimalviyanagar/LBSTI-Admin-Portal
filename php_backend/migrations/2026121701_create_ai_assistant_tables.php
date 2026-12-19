<?php

return function($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `ai_chat_history` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `user_id` BIGINT UNSIGNED NOT NULL,
        `session_id` VARCHAR(64) NOT NULL,
        `role` ENUM('user', 'assistant', 'tool') NOT NULL,
        `message` TEXT NOT NULL,
        `tool_calls_json` LONGTEXT NULL DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_ai_chat_user_created` (`user_id`, `created_at`),
        KEY `idx_ai_chat_session` (`session_id`, `id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $pdo->exec("CREATE TABLE IF NOT EXISTS `ai_scheduled_jobs` (
        `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        `title` VARCHAR(160) NOT NULL,
        `instruction` TEXT NOT NULL,
        `tool_name` VARCHAR(80) NOT NULL,
        `params_json` LONGTEXT NULL DEFAULT NULL,
        `schedule_type` ENUM('once', 'daily', 'weekly', 'monthly') NOT NULL,
        `run_time` TIME NOT NULL,
        `day_of_week` TINYINT NULL DEFAULT NULL,
        `day_of_month` TINYINT NULL DEFAULT NULL,
        `next_run_at` DATETIME NOT NULL,
        `last_run_at` DATETIME NULL DEFAULT NULL,
        `require_approval` TINYINT(1) NOT NULL DEFAULT 0,
        `status` ENUM('active', 'paused', 'completed') NOT NULL DEFAULT 'active',
        `created_by` BIGINT UNSIGNED NULL DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_ai_jobs_due` (`status`, `next_run_at`),
        KEY `idx_ai_jobs_created_by` (`created_by`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $pdo->exec("CREATE TABLE IF NOT EXISTS `ai_action_logs` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `job_id` INT UNSIGNED NULL DEFAULT NULL,
        `trigger_source` ENUM('chat', 'cron') NOT NULL,
        `tool_name` VARCHAR(80) NOT NULL,
        `payload_json` LONGTEXT NULL DEFAULT NULL,
        `result_summary` TEXT NULL DEFAULT NULL,
        `status` ENUM('pending_approval', 'executed', 'rejected', 'failed') NOT NULL DEFAULT 'executed',
        `approved_by` VARCHAR(80) NULL DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `executed_at` DATETIME NULL DEFAULT NULL,
        PRIMARY KEY (`id`),
        KEY `idx_ai_logs_status` (`status`, `created_at`),
        KEY `idx_ai_logs_job` (`job_id`, `created_at`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
};
