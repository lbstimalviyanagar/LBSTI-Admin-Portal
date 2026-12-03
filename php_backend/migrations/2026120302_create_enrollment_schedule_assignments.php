<?php

return function($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `enrollment_schedule_assignments` (
        `enrollment_record_id` BIGINT UNSIGNED NOT NULL,
        `faculty_id` BIGINT UNSIGNED NOT NULL,
        `batch_time` VARCHAR(100) NOT NULL,
        `updated_by` BIGINT UNSIGNED DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`enrollment_record_id`),
        KEY `idx_enrollment_schedule_faculty` (`faculty_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
};
