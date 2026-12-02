<?php

return function($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `calendar_events` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `event_type` VARCHAR(30) NOT NULL,
        `title` VARCHAR(255) NOT NULL,
        `description` TEXT NULL,
        `event_date` DATE NOT NULL,
        `start_time` TIME NULL,
        `end_time` TIME NULL,
        `location` VARCHAR(255) NULL,
        `created_by_id` BIGINT UNSIGNED NULL,
        `created_by_name` VARCHAR(190) NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_calendar_event_date` (`event_date`),
        KEY `idx_calendar_event_type` (`event_type`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $pdo->exec("CREATE TABLE IF NOT EXISTS `calendar_event_updates` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `event_id` BIGINT UNSIGNED NULL,
        `event_title` VARCHAR(255) NOT NULL,
        `event_date` DATE NOT NULL,
        `event_type` VARCHAR(30) NOT NULL,
        `action` VARCHAR(10) NOT NULL,
        `summary` VARCHAR(500) NOT NULL,
        `changed_by_id` BIGINT UNSIGNED NULL,
        `changed_by_name` VARCHAR(190) NULL,
        `changed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_calendar_update_time` (`changed_at`),
        KEY `idx_calendar_update_event` (`event_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
};
