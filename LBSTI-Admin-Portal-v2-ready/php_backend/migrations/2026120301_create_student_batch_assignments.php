<?php

return function($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `student_batch_assignments` (
        `student_record_id` BIGINT UNSIGNED NOT NULL,
        `batch_id` BIGINT UNSIGNED DEFAULT NULL,
        `updated_by` BIGINT UNSIGNED DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`student_record_id`),
        KEY `idx_student_batch_assignment_batch` (`batch_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
};
