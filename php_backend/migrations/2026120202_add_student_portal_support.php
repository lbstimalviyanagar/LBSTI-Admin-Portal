<?php

return function($pdo) {
    $columns = $pdo->query("SHOW COLUMNS FROM `portal_users`")->fetchAll(PDO::FETCH_COLUMN);
    if (!in_array('menu_permissions', $columns, true)) {
        $pdo->exec("ALTER TABLE `portal_users`
            ADD COLUMN `menu_permissions` TEXT DEFAULT NULL AFTER `role`");
    }
    if (!in_array('is_active', $columns, true)) {
        $pdo->exec("ALTER TABLE `portal_users`
            ADD COLUMN `is_active` TINYINT(1) NOT NULL DEFAULT 1");
    }

    $pdo->exec("CREATE TABLE IF NOT EXISTS `student_portal_links` (
        `portal_user_id` BIGINT UNSIGNED NOT NULL,
        `student_id` VARCHAR(50) NOT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`portal_user_id`),
        UNIQUE KEY `uq_student_portal_student_id` (`student_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
};
