<?php

function requireStudentPortalSchema($pdo) {
    $requiredColumns = [
        'students' => ['student_id', 'name', 'email', 'phone', 'status'],
        'enrollments' => ['id', 'enrollment_id', 'student_id', 'doa', 'course', 'status'],
        'student_attendance' => ['id', 'student_id', 'date', 'status', 'course', 'batch_name', 'batch_time'],
        'fees' => ['id', 'student_id', 'enrollment_id', 'course', 'amount', 'payment_date', 'mode', 'receipt_number', 'created_at']
    ];

    foreach ($requiredColumns as $table => $required) {
        try {
            $columns = $pdo->query("SHOW COLUMNS FROM `{$table}`")->fetchAll(PDO::FETCH_COLUMN);
        } catch (Throwable $e) {
            error_log("Student portal schema check failed for {$table}: " . $e->getMessage());
            http_response_code(503);
            echo json_encode(['message' => 'Student portal data is not available because a required database table is missing. Contact an administrator.']);
            return false;
        }

        $missing = array_values(array_diff($required, $columns));
        if ($missing) {
            error_log("Student portal schema is missing columns from {$table}: " . implode(', ', $missing));
            http_response_code(503);
            echo json_encode(['message' => 'Student portal data is not available because the database schema is incomplete. Contact an administrator.']);
            return false;
        }
    }

    return true;
}

function getStudentPortalData($pdo, $user) {
    $link = $pdo->prepare('SELECT student_id FROM student_portal_links WHERE portal_user_id = ?');
    $link->execute([(int)$user['sub']]);
    $studentId = $link->fetchColumn();
    if (!$studentId) {
        http_response_code(403);
        echo json_encode(['message' => 'This student account is not linked to a student record. Contact an administrator.']);
        return;
    }

    if (!requireStudentPortalSchema($pdo)) return;

    $studentStmt = $pdo->prepare("
        SELECT student_id, name, email, phone, status
        FROM students
        WHERE student_id = ?
        LIMIT 1
    ");
    $studentStmt->execute([$studentId]);
    $student = $studentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$student) {
        http_response_code(404);
        echo json_encode(['message' => 'The linked student record no longer exists. Contact an administrator.']);
        return;
    }
    if (strtolower(trim((string)($student['status'] ?? 'active'))) !== 'active') {
        http_response_code(403);
        echo json_encode(['message' => 'Student portal access is inactive. Contact an administrator.']);
        return;
    }

    $enrollmentStmt = $pdo->prepare("
        SELECT enrollment_id, course, doa, status
        FROM enrollments
        WHERE student_id = ?
        ORDER BY doa DESC, id DESC
    ");
    $enrollmentStmt->execute([$studentId]);
    $enrollments = $enrollmentStmt->fetchAll(PDO::FETCH_ASSOC);

    $attendanceStmt = $pdo->prepare("
        SELECT `date`, status, course, batch_name, batch_time
        FROM student_attendance
        WHERE student_id = ?
        ORDER BY `date` DESC, id DESC
        LIMIT 100
    ");
    $attendanceStmt->execute([$studentId]);
    $attendance = $attendanceStmt->fetchAll(PDO::FETCH_ASSOC);

    $paymentConditions = ['student_id = ?'];
    $paymentParams = [$studentId];
    $enrollmentIds = array_values(array_filter(array_map(function($enrollment) {
        return trim((string)($enrollment['enrollment_id'] ?? ''));
    }, $enrollments)));
    if ($enrollmentIds) {
        $paymentConditions[] = 'enrollment_id IN (' . implode(',', array_fill(0, count($enrollmentIds), '?')) . ')';
        $paymentParams = array_merge($paymentParams, $enrollmentIds);
    }

    $paymentStmt = $pdo->prepare("
        SELECT id, student_id, enrollment_id, course, amount, payment_date, mode, receipt_number, created_at
        FROM fees
        WHERE (" . implode(' OR ', $paymentConditions) . ")
        ORDER BY payment_date DESC, id DESC
        LIMIT 100
    ");
    $paymentStmt->execute($paymentParams);
    $payments = $paymentStmt->fetchAll(PDO::FETCH_ASSOC);

    echo json_encode([
        'student' => [
            'studentId' => $student['student_id'],
            'name' => $student['name'],
            'email' => $student['email'],
            'phone' => $student['phone'],
            'status' => $student['status']
        ],
        'enrollments' => $enrollments,
        'attendance' => $attendance,
        'payments' => $payments
    ]);
}
