<?php

return function($pdo) {
    require_once __DIR__ . '/../controllers/CourseContentController.php';
    ensureCourseContentTables($pdo);

    $canonicalCourse = $pdo->prepare("
        SELECT id FROM courses
        WHERE LOWER(TRIM(name)) = 'cco (3 months)'
          AND LOWER(TRIM(COALESCE(code, ''))) = 'cco'
          AND is_active = 1
        LIMIT 1
    ");
    $canonicalCourse->execute();
    if (!$canonicalCourse->fetchColumn()) return;

    $duplicateCourse = $pdo->prepare("
        SELECT id FROM courses
        WHERE LOWER(TRIM(name)) = 'cco'
          AND LOWER(TRIM(COALESCE(code, ''))) = 'cco'
          AND is_active = 1
        LIMIT 1
    ");
    $duplicateCourse->execute();
    $duplicateId = $duplicateCourse->fetchColumn();
    if ($duplicateId !== false) {
        $archive = $pdo->prepare("UPDATE courses SET is_active = 0 WHERE id = ?");
        $archive->execute([(int)$duplicateId]);
    }
};
