<?php

date_default_timezone_set('Asia/Kolkata');

require_once __DIR__ . '/StudentController.php';
require_once __DIR__ . '/BatchController.php';

function ensureStudentAttendanceTable($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `student_attendance` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `student_id` VARCHAR(50) NOT NULL,
        `batch_id` BIGINT UNSIGNED DEFAULT NULL,
        `batch_name` VARCHAR(255) DEFAULT NULL,
        `student_name` VARCHAR(255) NOT NULL,
        `course` VARCHAR(255) DEFAULT NULL,
        `batch_time` VARCHAR(100) DEFAULT NULL,
        `date` DATE NOT NULL,
        `status` ENUM('Present', 'Absent', 'Leave') NOT NULL DEFAULT 'Present',
        `remarks` TEXT DEFAULT NULL,
        `recorded_by` VARCHAR(190) DEFAULT 'Admin',
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        UNIQUE KEY `uq_student_date_batch` (`student_id`, `date`, `batch_id`),
        KEY `idx_attendance_date` (`date`),
        KEY `idx_attendance_course` (`course`),
        KEY `idx_attendance_student` (`student_id`, `date`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $columnRows = $pdo->query("SHOW COLUMNS FROM `student_attendance`")->fetchAll(PDO::FETCH_ASSOC);
    $columnTypes = [];
    foreach ($columnRows as $column) {
        $columnTypes[$column["Field"]] = strtolower($column["Type"]);
    }

    if (!isset($columnTypes["course"]) && isset($columnTypes["course_name"])) {
        $pdo->exec("ALTER TABLE `student_attendance` CHANGE COLUMN `course_name` `course` VARCHAR(255) DEFAULT NULL");
    }
    if (isset($columnTypes["student_id"]) && strpos($columnTypes["student_id"], "char") === false) {
        $pdo->exec("ALTER TABLE `student_attendance` MODIFY COLUMN `student_id` VARCHAR(50) NOT NULL");
    }

    $columnRows = $pdo->query("SHOW COLUMNS FROM `student_attendance`")->fetchAll(PDO::FETCH_ASSOC);
    $existingColumns = array_column($columnRows, "Field");
    foreach ([
        "batch_id" => "BIGINT UNSIGNED DEFAULT NULL",
        "batch_name" => "VARCHAR(255) DEFAULT NULL",
        "recorded_by" => "VARCHAR(190) DEFAULT 'Admin'"
    ] as $column => $definition) {
        if (!in_array($column, $existingColumns, true)) {
            $pdo->exec("ALTER TABLE `student_attendance` ADD COLUMN `$column` $definition");
        }
    }

    $indexes = $pdo->query("SHOW INDEX FROM `student_attendance`")->fetchAll(PDO::FETCH_ASSOC);
    $uniqueColumns = [];
    foreach ($indexes as $index) {
        if (($index["Key_name"] ?? "") === "uq_student_date_batch") {
            $uniqueColumns[(int)$index["Seq_in_index"]] = $index["Column_name"];
        }
    }
    ksort($uniqueColumns);
    if (array_values($uniqueColumns) !== ["student_id", "date", "batch_id"]) {
        if (!empty($uniqueColumns)) {
            $pdo->exec("ALTER TABLE `student_attendance` DROP INDEX `uq_student_date_batch`");
        }
        $pdo->exec("ALTER TABLE `student_attendance` ADD UNIQUE KEY `uq_student_date_batch` (`student_id`, `date`, `batch_id`)");
    }
}

function ensureStudentAttendanceSources($pdo) {
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureBatchesTable($pdo);

    $migratedStudentIds = 0;
    try {
        $migratedStudentIds = $pdo->exec("
            UPDATE student_attendance sa
            INNER JOIN students s ON CAST(sa.student_id AS UNSIGNED) = s.id
            SET sa.student_id = s.student_id
            WHERE sa.student_id REGEXP '^[0-9]+$'
        ");
    } catch (Exception $e) {
        error_log("Student attendance ID migration failed: " . $e->getMessage());
    }

    if ($migratedStudentIds < 1) return;

    try {
        $legacyRows = $pdo->query("
            SELECT sa.id, sa.student_id, sa.course, sa.batch_time, s.id AS database_id, s.name
            FROM student_attendance sa
            INNER JOIN students s ON s.student_id = sa.student_id
            WHERE sa.batch_id IS NULL
        ")->fetchAll(PDO::FETCH_ASSOC);
        $batches = $pdo->query("
            SELECT id, batch_name, batch_time, course_name, topic, students
            FROM institute_batches
        ")->fetchAll(PDO::FETCH_ASSOC);
        $updateBatch = $pdo->prepare("UPDATE student_attendance SET batch_id = ?, batch_name = ? WHERE id = ? AND batch_id IS NULL");

        foreach ($legacyRows as $row) {
            $matches = array_values(array_filter($batches, function($batch) use ($pdo, $row) {
                $sameTime = strtolower(trim((string)$batch["batch_time"])) === strtolower(trim((string)$row["batch_time"]));
                $rowCourse = strtolower(trim((string)$row["course"]));
                $sameCourse = $rowCourse === "" || strtolower(trim((string)$batch["course_name"])) === $rowCourse;
                return $sameTime && $sameCourse && attendanceRosterContainsStudent($pdo, $batch["students"] ?? "", [
                    "id" => $row["database_id"],
                    "student_id" => $row["student_id"],
                    "name" => $row["name"]
                ]);
            }));

            if (count($matches) === 1) {
                $batch = $matches[0];
                $batchName = trim($batch["batch_name"] ?: ($batch["topic"] ?: $batch["course_name"]));
                $updateBatch->execute([$batch["id"], $batchName, $row["id"]]);
            }
        }
    } catch (Exception $e) {
        error_log("Student attendance batch migration failed: " . $e->getMessage());
    }
}

function attendanceRosterContainsStudent($pdo, $roster, $student) {
    $tokens = array_filter(array_map(function($value) {
        return strtolower(trim($value));
    }, preg_split('/[\r\n,]+/', (string)$roster)));
    $studentId = strtolower(trim($student["student_id"] ?? ""));
    $studentDbId = (string)($student["id"] ?? "");
    $name = strtolower(trim($student["name"] ?? ""));

    foreach ($tokens as $token) {
        if ($token === $studentId || $token === $studentDbId) return true;
    }

    if ($name !== "") {
        $stmt = $pdo->prepare("SELECT COUNT(*) FROM students WHERE LOWER(TRIM(name)) = ?");
        $stmt->execute([$name]);
        if ((int)$stmt->fetchColumn() === 1 && in_array($name, $tokens, true)) return true;
    }

    return false;
}

function getStudentAttendanceRoster($pdo) {
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);
    try {
        $students = $pdo->query("
            SELECT id, student_id, name, phone, status
            FROM students
            ORDER BY name ASC
        ")->fetchAll(PDO::FETCH_ASSOC);
        $batches = $pdo->query("
            SELECT id, batch_name, batch_time, course_name, topic, students, status
            FROM institute_batches
            ORDER BY date DESC, batch_time ASC, id ASC
        ")->fetchAll(PDO::FETCH_ASSOC);
        $enrollments = $pdo->query("
            SELECT student_id, course, status
            FROM enrollments
            ORDER BY doa DESC, id DESC
        ")->fetchAll(PDO::FETCH_ASSOC);

        echo json_encode([
            "students" => $students,
            "batches" => $batches,
            "enrollments" => $enrollments
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getStudentAttendance($pdo) {
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);
    try {
        $date = $_GET['date'] ?? null;
        $course = $_GET['course'] ?? null;
        $batchTime = $_GET['batch_time'] ?? null;
        $studentId = $_GET['student_id'] ?? null;
        $status = $_GET['status'] ?? null;
        $q = $_GET['q'] ?? null;

        $conditions = [];
        $params = [];

        if (!empty($date) && strtolower($date) !== 'all') {
            $conditions[] = "sa.`date` = ?";
            $params[] = $date;
        }

        if (!empty($course) && strtolower($course) !== 'all') {
            $conditions[] = "LOWER(TRIM(sa.course)) = LOWER(TRIM(?))";
            $params[] = $course;
        }

        if (!empty($batchTime) && strtolower($batchTime) !== 'all') {
            $conditions[] = "LOWER(TRIM(sa.batch_time)) = LOWER(TRIM(?))";
            $params[] = $batchTime;
        }

        if (!empty($studentId) && strtolower($studentId) !== 'all') {
            $conditions[] = "sa.student_id = ?";
            $params[] = $studentId;
        }

        if (!empty($status) && strtolower($status) !== 'all') {
            $conditions[] = "sa.status = ?";
            $params[] = ucfirst(strtolower($status));
        }

        if (!empty($q)) {
            $like = "%" . trim($q) . "%";
            $conditions[] = "(sa.student_name LIKE ? OR sa.student_id LIKE ? OR sa.course LIKE ? OR sa.batch_time LIKE ? OR sa.remarks LIKE ?)";
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
        }

        $whereClause = !empty($conditions) ? "WHERE " . implode(" AND ", $conditions) : "";

        $stmt = $pdo->prepare("SELECT sa.* FROM student_attendance sa {$whereClause} ORDER BY sa.`date` DESC, sa.student_name ASC");
        $stmt->execute($params);
        echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function recordStudentAttendance($pdo, $body, $user = null) {
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);
    $recordedBy = !empty($user['name']) ? $user['name'] : (!empty($user['username']) ? $user['username'] : 'Admin');

    // Support both single record and batch of records
    $records = [];
    if (isset($body[0]) && is_array($body[0])) {
        $records = $body;
    } elseif (isset($body['records']) && is_array($body['records'])) {
        $records = $body['records'];
    } elseif (isset($body['studentId']) || isset($body['student_id'])) {
        $records = [$body];
    }

    if (empty($records)) {
        http_response_code(400);
        echo json_encode(["message" => "No attendance records provided."]);
        return;
    }

    $saved = 0;
    $errors = [];

    $sql = "INSERT INTO student_attendance
            (student_id, batch_id, batch_name, student_name, course, batch_time, date, status, remarks, recorded_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            ON DUPLICATE KEY UPDATE
                batch_name = VALUES(batch_name),
                student_name = VALUES(student_name),
                course = VALUES(course),
                batch_time = VALUES(batch_time),
                status = VALUES(status),
                remarks = VALUES(remarks),
                recorded_by = VALUES(recorded_by),
                updated_at = NOW()";
    $stmt = $pdo->prepare($sql);
    $studentStmt = $pdo->prepare("SELECT id, student_id, name, status FROM students WHERE student_id = ?");
    $batchStmt = $pdo->prepare("SELECT id, batch_name, batch_time, course_name, topic, students FROM institute_batches WHERE id = ?");
    $existingRecordStmt = $pdo->prepare("SELECT id FROM student_attendance WHERE student_id = ? AND date = ? AND batch_id <=> ? LIMIT 1");
    $updateUnbatchedStmt = $pdo->prepare("
        UPDATE student_attendance
        SET batch_name = ?, student_name = ?, course = ?, batch_time = ?, status = ?, remarks = ?, recorded_by = ?, updated_at = NOW()
        WHERE id = ?
    ");

    foreach ($records as $r) {
        $sId = trim($r['student_id'] ?? $r['studentId'] ?? '');
        $date = trim($r['date'] ?? date('Y-m-d'));
        $rawBatchId = $r['batch_id'] ?? $r['batchId'] ?? null;
        $batchId = ($rawBatchId === null || trim((string)$rawBatchId) === '')
            ? null
            : filter_var($rawBatchId, FILTER_VALIDATE_INT);
        $status = ucfirst(strtolower(trim($r['status'] ?? 'Present')));
        if (!in_array($status, ['Present', 'Absent', 'Leave'], true)) {
            $errors[] = "Invalid attendance status for {$sId}.";
            continue;
        }
        $remarks = trim($r['remarks'] ?? '');

        if (!$sId || !$date || $batchId === false || ($batchId !== null && $batchId < 1)) {
            $errors[] = "Student ID and date are required; batch ID must be valid when provided.";
            continue;
        }

        try {
            $studentStmt->execute([$sId]);
            $student = $studentStmt->fetch(PDO::FETCH_ASSOC);
            if (!$student) {
                $errors[] = "Student {$sId} was not found.";
                continue;
            }
            if (strtolower(trim($student["status"] ?? "Active")) === "inactive") {
                $errors[] = "Student {$sId} is inactive and cannot be marked present.";
                continue;
            }

            $dateValue = DateTime::createFromFormat('!Y-m-d', $date);
            if (!$dateValue || $dateValue->format('Y-m-d') !== $date) {
                $errors[] = "Invalid attendance date for student {$sId}.";
                continue;
            }

            $batch = null;
            if ($batchId !== null) {
                $batchStmt->execute([$batchId]);
                $batch = $batchStmt->fetch(PDO::FETCH_ASSOC);
                if (!$batch) {
                    $errors[] = "Student {$sId} is not assigned to batch {$batchId}.";
                    continue;
                }
                if (!attendanceRosterContainsStudent($pdo, $batch["students"] ?? "", $student)) {
                    $existingRecordStmt->execute([$student["student_id"], $date, $batch["id"]]);
                    if (!$existingRecordStmt->fetchColumn()) {
                        $errors[] = "Student {$sId} is not assigned to batch {$batchId}.";
                        continue;
                    }
                }
            }

            $batchName = $batch
                ? trim($batch["batch_name"] ?: ($batch["topic"] ?: $batch["course_name"]))
                : trim($r['batch_name'] ?? '');
            $course = $batch ? ($batch["course_name"] ?: null) : (trim($r['course'] ?? $r['course_name'] ?? '') ?: null);
            $batchTime = $batch ? ($batch["batch_time"] ?: null) : (trim($r['batch_time'] ?? '') ?: null);
            $values = [
                $student["student_id"],
                $batch["id"] ?? null,
                $batchName ?: null,
                $student["name"],
                $course,
                $batchTime,
                $date,
                $status,
                $remarks ?: null,
                $recordedBy
            ];
            if ($batchId === null) {
                $existingRecordStmt->execute([$student["student_id"], $date, null]);
                $existingRecordId = $existingRecordStmt->fetchColumn();
                if ($existingRecordId) {
                    $updateUnbatchedStmt->execute([
                        $batchName ?: null,
                        $student["name"],
                        $course,
                        $batchTime,
                        $status,
                        $remarks ?: null,
                        $recordedBy,
                        $existingRecordId
                    ]);
                } else {
                    $stmt->execute($values);
                }
            } else {
                $stmt->execute($values);
            }
            $saved++;
        } catch (PDOException $e) {
            $errors[] = "Error for {$sId}: " . $e->getMessage();
        }
    }

    if ($saved === 0 && !empty($errors)) {
        http_response_code(400);
    }

    $message = $saved > 0
        ? "Successfully saved attendance for {$saved} student(s)."
        : (!empty($errors) ? $errors[0] : "No attendance records were saved.");

    echo json_encode([
        "ok" => $saved > 0,
        "savedCount" => $saved,
        "errors" => $errors,
        "message" => $message
    ]);
}

function updateStudentAttendance($pdo, $id, $body) {
    ensureStudentAttendanceTable($pdo);
    $id = (int)$id;
    if (!$id) {
        http_response_code(400);
        echo json_encode(["message" => "Invalid attendance record ID."]);
        return;
    }

    $fields = [];
    $params = [];

    if (isset($body['status'])) {
        $st = ucfirst(strtolower(trim($body['status'])));
        if (in_array($st, ['Present', 'Absent', 'Leave'])) {
            $fields[] = "status = ?";
            $params[] = $st;
        }
    }
    if (isset($body['remarks'])) {
        $fields[] = "remarks = ?";
        $params[] = trim($body['remarks']);
    }

    if (empty($fields)) {
        http_response_code(400);
        echo json_encode(["message" => "No fields to update."]);
        return;
    }

    $fields[] = "updated_at = NOW()";
    $params[] = $id;

    try {
        $sql = "UPDATE student_attendance SET " . implode(", ", $fields) . " WHERE id = ?";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);

        $fetchStmt = $pdo->prepare("SELECT * FROM student_attendance WHERE id = ?");
        $fetchStmt->execute([$id]);
        echo json_encode($fetchStmt->fetch(PDO::FETCH_ASSOC));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getStudentAttendanceHistory($pdo) {
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);
    $studentId = trim($_GET['student_id'] ?? $_GET['studentId'] ?? '');
    if (!$studentId) {
        http_response_code(400);
        echo json_encode(["message" => "Student ID is required."]);
        return;
    }

    try {
        $stmt = $pdo->prepare("SELECT * FROM student_attendance WHERE student_id = ? ORDER BY date DESC, id DESC");
        $stmt->execute([$studentId]);
        $history = $stmt->fetchAll(PDO::FETCH_ASSOC);

        $totalSessions = count($history);
        $presentCount = 0;
        $absentCount = 0;
        $leaveCount = 0;

        foreach ($history as $h) {
            if ($h['status'] === 'Present') $presentCount++;
            elseif ($h['status'] === 'Absent') $absentCount++;
            elseif ($h['status'] === 'Leave') $leaveCount++;
        }

        $percentage = $totalSessions > 0 ? round(($presentCount / $totalSessions) * 100, 1) : 0.0;

        echo json_encode([
            "studentId" => $studentId,
            "totalSessions" => $totalSessions,
            "presentCount" => $presentCount,
            "absentCount" => $absentCount,
            "leaveCount" => $leaveCount,
            "percentage" => $percentage,
            "stats" => [
                "total" => $totalSessions,
                "present" => $presentCount,
                "absent" => $absentCount,
                "leave" => $leaveCount,
                "percentage" => $percentage
            ],
            "history" => $history
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getStudentAttendanceSummary($pdo) {
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);
    try {
        $month = $_GET['month'] ?? date('Y-m');
        $course = $_GET['course'] ?? null;

        $conditions = ["DATE_FORMAT(date, '%Y-%m') = ?"];
        $params = [$month];

        if (!empty($course) && strtolower($course) !== 'all') {
            $conditions[] = "LOWER(TRIM(course)) = LOWER(TRIM(?))";
            $params[] = $course;
        }

        $whereClause = "WHERE " . implode(" AND ", $conditions);

        $stmt = $pdo->prepare("
            SELECT 
                COUNT(*) as total_records,
                SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) as present_count,
                SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) as absent_count,
                SUM(CASE WHEN status = 'Leave' THEN 1 ELSE 0 END) as leave_count,
                COUNT(DISTINCT date) as distinct_dates,
                COUNT(DISTINCT student_id) as distinct_students
            FROM student_attendance
            {$whereClause}
        ");
        $stmt->execute($params);
        $stats = $stmt->fetch(PDO::FETCH_ASSOC);

        $total = (int)($stats['total_records'] ?? 0);
        $present = (int)($stats['present_count'] ?? 0);
        $absent = (int)($stats['absent_count'] ?? 0);
        $leave = (int)($stats['leave_count'] ?? 0);
        $pct = $total > 0 ? round(($present / $total) * 100, 1) : 0.0;

        $studentStmt = $pdo->prepare("
            SELECT
                student_id,
                student_name,
                course,
                batch_id,
                batch_name,
                COUNT(*) AS total_classes,
                SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) AS present_count,
                SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) AS absent_count,
                SUM(CASE WHEN status = 'Leave' THEN 1 ELSE 0 END) AS leave_count,
                ROUND(100 * SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) / COUNT(*), 1) AS percentage
            FROM student_attendance
            {$whereClause}
            GROUP BY student_id, student_name, course, batch_id, batch_name
            ORDER BY student_name ASC, course ASC, batch_name ASC
        ");
        $studentStmt->execute($params);

        echo json_encode([
            "month" => $month,
            "stats" => [
                "totalSessions" => $total,
                "presentCount" => $present,
                "absentCount" => $absent,
                "leaveCount" => $leave,
                "distinctDates" => (int)($stats['distinct_dates'] ?? 0),
                "distinctStudents" => (int)($stats['distinct_students'] ?? 0),
                "percentage" => $pct
            ],
            "students" => $studentStmt->fetchAll(PDO::FETCH_ASSOC)
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

