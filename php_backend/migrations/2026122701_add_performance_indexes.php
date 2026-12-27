<?php
/**
 * Performance Migration (2026-12-27)
 * Additive-only missing indexes for dashboard aggregations, fee ledger, and attendance.
 * Checks INFORMATION_SCHEMA.STATISTICS before creating each index (fully idempotent).
 * No DROP, no column changes, no data modified.
 */
return function (PDO $pdo) {
    $hasTable = function (string $table) use ($pdo): bool {
        $stmt = $pdo->prepare("SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1");
        $stmt->execute([$table]);
        return (bool)$stmt->fetchColumn();
    };

    $hasIndex = function (string $table, string $indexName) use ($pdo): bool {
        $stmt = $pdo->prepare("SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1");
        $stmt->execute([$table, $indexName]);
        return (bool)$stmt->fetchColumn();
    };

    $hasColumn = function (string $table, string $col) use ($pdo): bool {
        $stmt = $pdo->prepare("SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1");
        $stmt->execute([$table, $col]);
        return (bool)$stmt->fetchColumn();
    };

    $ensureIndex = function (string $table, string $indexName, array $columns) use ($pdo, $hasTable, $hasIndex, $hasColumn) {
        if (!$hasTable($table)) return;
        if ($hasIndex($table, $indexName)) return;
        foreach ($columns as $col) {
            if (!$hasColumn($table, $col)) return;
        }
        $quoted = implode(', ', array_map(fn($c) => "`{$c}`", $columns));
        try {
            $pdo->exec("CREATE INDEX `{$indexName}` ON `{$table}` ({$quoted})");
        } catch (Throwable $e) {
            error_log("Index creation skipped for {$table}.{$indexName}: " . $e->getMessage());
        }
    };

    // fees
    $ensureIndex('fees', 'idx_fees_student_id', ['student_id']);
    $ensureIndex('fees', 'idx_fees_enrollment_id', ['enrollment_id']);
    $ensureIndex('fees', 'idx_fees_enquiry_id', ['enquiry_id']);
    $ensureIndex('fees', 'idx_fees_payment_date', ['payment_date']);

    // enrollments
    $ensureIndex('enrollments', 'idx_enrollments_student_status', ['student_id', 'status']);
    $ensureIndex('enrollments', 'idx_enrollments_batch_id', ['batch_id']);
    $ensureIndex('enrollments', 'idx_enrollments_course_id', ['course_id']);
    $ensureIndex('enrollments', 'idx_enrollments_doa', ['doa']);

    // students
    $ensureIndex('students', 'idx_students_status', ['status']);
    $ensureIndex('students', 'idx_students_created_at', ['created_at']);

    // enquiries
    $ensureIndex('enquiries', 'idx_enquiries_active_status', ['is_deleted', 'status']);
    $ensureIndex('enquiries', 'idx_enquiries_follow_up_date', ['follow_up_date']);
    $ensureIndex('enquiries', 'idx_enquiries_assigned_to', ['assigned_to']);
    $ensureIndex('enquiries', 'idx_enquiries_inquiry_date', ['inquiry_date']);

    // student_attendance
    $ensureIndex('student_attendance', 'idx_stu_att_date_batch', ['date', 'batch_id']);
    $ensureIndex('student_attendance', 'idx_stu_att_student_date', ['student_id', 'date']);
};
