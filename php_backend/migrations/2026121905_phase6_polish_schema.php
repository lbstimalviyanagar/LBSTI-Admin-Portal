<?php

/**
 * Phase 6 — UI/UX Polish Additive Schema Migration
 *
 * Strictly non-destructive:
 * - Adds priority VARCHAR(20) NOT NULL DEFAULT 'Medium' on staff_tasks.
 * - Adds view_count INT UNSIGNED NOT NULL DEFAULT 0 on blog_posts.
 * - Adds nullable cta VARCHAR(255) DEFAULT NULL on social_media_planner (keeps all existing columns/data intact).
 * - Zero tables/columns dropped, zero rows deleted.
 */
return function($pdo) {
    // 1. staff_tasks.priority
    $taskCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `staff_tasks`") as $col) {
            $taskCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}
    if (!empty($taskCols) && !in_array('priority', $taskCols, true)) {
        $pdo->exec("ALTER TABLE `staff_tasks` ADD COLUMN `priority` VARCHAR(20) NOT NULL DEFAULT 'Medium' AFTER `status`");
    }

    // 2. blog_posts.view_count
    $blogCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `blog_posts`") as $col) {
            $blogCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}
    if (!empty($blogCols) && !in_array('view_count', $blogCols, true)) {
        $pdo->exec("ALTER TABLE `blog_posts` ADD COLUMN `view_count` INT UNSIGNED NOT NULL DEFAULT 0");
    }

    // 3. social_media_planner.cta
    $socialCols = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM `social_media_planner`") as $col) {
            $socialCols[] = strtolower((string)$col['Field']);
        }
    } catch (Exception $e) {}
    if (!empty($socialCols) && !in_array('cta', $socialCols, true)) {
        $pdo->exec("ALTER TABLE `social_media_planner` ADD COLUMN `cta` VARCHAR(255) DEFAULT NULL AFTER `hashtags`");
    }
};
