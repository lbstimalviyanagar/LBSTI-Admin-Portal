<?php

date_default_timezone_set('Asia/Kolkata');

require_once __DIR__ . '/StudentController.php';
require_once __DIR__ . '/BatchController.php';

function ensureStudentAttendanceTable($pdo) {
    static $checked = false;
    if ($checked) return;

    // Fast path: if table + required columns already exist, skip DDL locks on hot requests
    try {
        $columnRows = $pdo->query("SHOW COLUMNS FROM `student_attendance`")->fetchAll(PDO::FETCH_ASSOC);
        if (!empty($columnRows)) {
            $existingCols = array_map('strtolower', array_column($columnRows, "Field"));
            $needed = ['batch_id', 'batch_name', 'recorded_by', 'marked_by', 'marked_at', 'course'];
            $missing = array_diff($needed, $existingCols);
            if (empty($missing)) {
                $checked = true;
                return;
            }
        }
    } catch (PDOException $e) {
        // Table does not exist yet — proceed to create below
    }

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
        `marked_by` VARCHAR(190) DEFAULT NULL,
        `marked_at` DATETIME DEFAULT NULL,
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
        "recorded_by" => "VARCHAR(190) DEFAULT 'Admin'",
        "marked_by" => "VARCHAR(190) DEFAULT NULL",
        "marked_at" => "DATETIME DEFAULT NULL"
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
    $checked = true;
}

function ensureStudentAttendanceSources($pdo) {
    static $sourcesChecked = false;
    if ($sourcesChecked) return;
    $sourcesChecked = true;
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureBatchesTable($pdo);

    // Only run legacy numeric student_id normalization when legacy rows actually exist
    try {
        $hasLegacy = (int)$pdo->query("SELECT COUNT(*) FROM student_attendance WHERE student_id REGEXP '^[0-9]+$' LIMIT 1")->fetchColumn();
        if ($hasLegacy > 0) {
            $pdo->exec("
                UPDATE student_attendance sa
                INNER JOIN students legacy_student ON CAST(legacy_student.id AS CHAR) = sa.student_id
                SET sa.student_id = legacy_student.student_id
                WHERE sa.student_id REGEXP '^[0-9]+$'
                  AND NOT EXISTS (
                      SELECT 1
                      FROM students current_student
                      WHERE current_student.student_id = sa.student_id
                  )
            ");
        }
    } catch (PDOException $e) {
        error_log("Unambiguous legacy attendance ID migration failed: " . $e->getMessage());
    }
}

function attendanceRosterContainsStudent($pdo, $roster, $student, $batchId = null) {
    $sidExact = trim((string)($student["student_id"] ?? ""));
    $dbId = (int)($student["id"] ?? 0);

    // Check normalized enrollment & batch assignment tables first (Block A fix)
    if ($batchId !== null && (int)$batchId > 0) {
        try {
            $enrChk = $pdo->prepare("SELECT 1 FROM enrollments WHERE student_id = ? AND batch_id = ? LIMIT 1");
            $enrChk->execute([$sidExact, (int)$batchId]);
            if ($enrChk->fetchColumn()) return true;
        } catch (Exception $e) {}
        if ($dbId > 0) {
            try {
                $sbaChk = $pdo->prepare("SELECT 1 FROM student_batch_assignments WHERE student_record_id = ? AND batch_id = ? LIMIT 1");
                $sbaChk->execute([$dbId, (int)$batchId]);
                if ($sbaChk->fetchColumn()) return true;
            } catch (Exception $e) {}
        }
    }

    $tokens = array_filter(array_map(function($value) {
        return strtolower(trim($value));
    }, preg_split('/[\r\n,]+/', (string)$roster)));
    $studentId = strtolower($sidExact);
    $studentDbId = (string)$dbId;
    $name = strtolower(trim($student["name"] ?? ""));

    foreach ($tokens as $token) {
        if ($token === $studentId || ($studentDbId !== "0" && $token === $studentDbId)) return true;
    }

    if ($name !== "") {
        $stmt = $pdo->prepare("SELECT COUNT(*) FROM students WHERE LOWER(TRIM(name)) = ?");
        $stmt->execute([$name]);
        if ((int)$stmt->fetchColumn() === 1 && in_array($name, $tokens, true)) return true;
    }

    return false;
}

function getStudentAttendanceRoster($pdo, $user = null) {
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);
    try {
        $role = strtolower(trim((string)($user['role'] ?? '')));
        $roles = array_map('strtolower', is_array($user['roles'] ?? null) ? $user['roles'] : [$role]);
        $isTeacherScoped = $role !== 'admin'
            && !in_array('admin', $roles, true)
            && !in_array('counselor', $roles, true)
            && !in_array('accountant', $roles, true)
            && (in_array('teacher', $roles, true) || in_array('faculty', $roles, true));
        $teacherUid = $isTeacherScoped ? (int)($user['sub'] ?? 0) : 0;

        $includeAll = !$isTeacherScoped && isset($_GET['include_all']) && $_GET['include_all'] === '1';
        $stuWhere = $includeAll ? "WHERE 1=1" : "WHERE LOWER(TRIM(COALESCE(status, 'Active'))) = 'active'";
        $enrWhere = $includeAll ? "WHERE 1=1" : "WHERE LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active' AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'";
        $batchWhere = $includeAll ? "WHERE COALESCE(b.is_deleted, 0) = 0" : "WHERE COALESCE(b.is_deleted, 0) = 0 AND LOWER(TRIM(COALESCE(b.status, 'Ongoing'))) NOT IN ('completed', 'cancelled', 'closed', 'archived', 'draft', 'inactive')";

        if ($isTeacherScoped) {
            $bStmt = $pdo->prepare("
                SELECT b.id, b.batch_name, b.batch_time, b.course_name, b.topic, b.students, b.status,
                       b.instructor_id, COALESCE(NULLIF(u.full_name, ''), u.username) AS instructor_name
                FROM institute_batches b
                LEFT JOIN portal_users u ON u.id = b.instructor_id
                {$batchWhere} AND b.instructor_id = ?
                ORDER BY b.date DESC, b.batch_time ASC, b.id ASC
            ");
            $bStmt->execute([$teacherUid]);
            $batches = $bStmt->fetchAll(PDO::FETCH_ASSOC);

            $eStmt = $pdo->prepare("
                SELECT e.id AS enrollment_record_id, e.enrollment_id, e.student_id, e.course, e.status, e.batch_id,
                       COALESCE(a.faculty_id, b.instructor_id) AS faculty_id,
                       COALESCE(NULLIF(u.full_name, ''), u.username, NULLIF(bu.full_name, ''), bu.username) AS faculty_name,
                       COALESCE(a.batch_time, b.batch_time) AS batch_time,
                       COALESCE(b.batch_name, b.topic) AS batch_name
                FROM enrollments e
                INNER JOIN students s ON s.student_id = e.student_id
                LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
                LEFT JOIN portal_users u ON u.id = a.faculty_id
                LEFT JOIN institute_batches b ON b.id = e.batch_id
                LEFT JOIN portal_users bu ON bu.id = b.instructor_id
                {$enrWhere} AND COALESCE(a.faculty_id, b.instructor_id) = ?
                ORDER BY e.doa DESC, e.id DESC
            ");
            $eStmt->execute([$teacherUid]);
            $enrollments = $eStmt->fetchAll(PDO::FETCH_ASSOC);

            $sStmt = $pdo->prepare("
                SELECT DISTINCT s.id, s.student_id, s.name, s.phone, s.email, s.status
                FROM students s
                LEFT JOIN enrollments e ON LOWER(TRIM(e.student_id)) = LOWER(TRIM(s.student_id))
                LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
                LEFT JOIN institute_batches b ON b.id = e.batch_id
                LEFT JOIN student_batch_assignments sba ON sba.student_record_id = s.id
                LEFT JOIN institute_batches sb ON sb.id = sba.batch_id
                WHERE LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
                  AND (a.faculty_id = ? OR b.instructor_id = ? OR sb.instructor_id = ?)
                ORDER BY s.name ASC
            ");
            $sStmt->execute([$teacherUid, $teacherUid, $teacherUid]);
            $students = $sStmt->fetchAll(PDO::FETCH_ASSOC);
        } else {
            $students = $pdo->query("
                SELECT id, student_id, name, phone, email, status
                FROM students
                {$stuWhere}
                ORDER BY name ASC
            ")->fetchAll(PDO::FETCH_ASSOC);

            $batches = $pdo->query("
                SELECT b.id, b.batch_name, b.batch_time, b.course_name, b.topic, b.students, b.status,
                       b.instructor_id, COALESCE(NULLIF(u.full_name, ''), u.username) AS instructor_name
                FROM institute_batches b
                LEFT JOIN portal_users u ON u.id = b.instructor_id
                {$batchWhere}
                ORDER BY b.date DESC, b.batch_time ASC, b.id ASC
            ")->fetchAll(PDO::FETCH_ASSOC);

            $enrollments = $pdo->query("
                SELECT e.id AS enrollment_record_id, e.enrollment_id, e.student_id, e.course, e.status, e.batch_id,
                       COALESCE(a.faculty_id, b.instructor_id) AS faculty_id,
                       COALESCE(NULLIF(u.full_name, ''), u.username, NULLIF(bu.full_name, ''), bu.username) AS faculty_name,
                       COALESCE(a.batch_time, b.batch_time) AS batch_time,
                       COALESCE(b.batch_name, b.topic) AS batch_name
                FROM enrollments e
                INNER JOIN students s ON s.student_id = e.student_id
                LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
                LEFT JOIN portal_users u ON u.id = a.faculty_id
                LEFT JOIN institute_batches b ON b.id = e.batch_id
                LEFT JOIN portal_users bu ON bu.id = b.instructor_id
                {$enrWhere}
                ORDER BY e.doa DESC, e.id DESC
            ")->fetchAll(PDO::FETCH_ASSOC);
        }

        $hasCanTeach = false;
        try {
            $ctChk = $pdo->query("SHOW COLUMNS FROM `portal_users` LIKE 'can_teach'");
            $hasCanTeach = $ctChk && $ctChk->rowCount() > 0;
        } catch (Exception $e) {}
        $facCond = $hasCanTeach
            ? "is_active = 1 AND (COALESCE(can_teach, 0) = 1 OR LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%')"
            : "is_active = 1 AND (LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%')";
        if ($isTeacherScoped) {
            $fStmt = $pdo->prepare("SELECT id, username, COALESCE(NULLIF(TRIM(full_name), ''), username) AS name, role FROM portal_users WHERE id = ? AND is_active = 1");
            $fStmt->execute([$teacherUid]);
            $faculty = $fStmt->fetchAll(PDO::FETCH_ASSOC);
        } else {
            $faculty = $pdo->query("
                SELECT id, username, COALESCE(NULLIF(TRIM(full_name), ''), username) AS name, role
                FROM portal_users
                WHERE {$facCond}
                ORDER BY full_name ASC, username ASC
            ")->fetchAll(PDO::FETCH_ASSOC);
        }

        echo json_encode([
            "students" => $students,
            "batches" => $batches,
            "enrollments" => $enrollments,
            "faculty" => $faculty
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
    $recordedBy = !empty($user['name']) ? $user['name'] : (!empty($user['fullName']) ? $user['fullName'] : (!empty($user['username']) ? $user['username'] : 'Admin'));
    $markedAt = date('Y-m-d H:i:s');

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
            (student_id, batch_id, batch_name, student_name, course, batch_time, date, status, remarks, recorded_by, marked_by, marked_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            ON DUPLICATE KEY UPDATE
                batch_name = VALUES(batch_name),
                student_name = VALUES(student_name),
                course = VALUES(course),
                batch_time = VALUES(batch_time),
                status = VALUES(status),
                remarks = VALUES(remarks),
                recorded_by = VALUES(recorded_by),
                marked_by = VALUES(marked_by),
                marked_at = VALUES(marked_at),
                updated_at = NOW()";
    $stmt = $pdo->prepare($sql);
    $studentStmt = $pdo->prepare("SELECT id, student_id, name, status FROM students WHERE student_id = ?");
    $batchStmt = $pdo->prepare("SELECT id, batch_name, batch_time, course_name, topic, students FROM institute_batches WHERE id = ?");
    $existingRecordStmt = $pdo->prepare("SELECT id FROM student_attendance WHERE student_id = ? AND date = ? AND batch_id <=> ? LIMIT 1");
    $updateUnbatchedStmt = $pdo->prepare("
        UPDATE student_attendance
        SET batch_name = ?, student_name = ?, course = ?, batch_time = ?, status = ?, remarks = ?, recorded_by = ?, marked_by = ?, marked_at = ?, updated_at = NOW()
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
                if (!attendanceRosterContainsStudent($pdo, $batch["students"] ?? "", $student, $batch["id"])) {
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
                $recordedBy,
                $recordedBy,
                $markedAt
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
                        $recordedBy,
                        $markedAt,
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
        "markedBy" => $recordedBy,
        "markedAt" => $markedAt,
        "errors" => $errors,
        "message" => $message
    ]);
}

function updateStudentAttendance($pdo, $id, $body, $user = null) {
    ensureStudentAttendanceTable($pdo);
    $id = (int)$id;
    if (!$id) {
        http_response_code(400);
        echo json_encode(["message" => "Invalid attendance record ID."]);
        return;
    }

    $fields = [];
    $params = [];
    $markedBy = !empty($user['name']) ? $user['name'] : (!empty($user['fullName']) ? $user['fullName'] : (!empty($user['username']) ? $user['username'] : null));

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

    if ($markedBy !== null) {
        $fields[] = "marked_by = ?";
        $params[] = $markedBy;
    }
    $fields[] = "marked_at = NOW()";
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
    date_default_timezone_set('Asia/Kolkata');
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);
    try {
        $month = $_GET['month'] ?? date('Y-m');
        $course = $_GET['course'] ?? null;
        $batchTime = $_GET['batch_time'] ?? null;
        $faculty = $_GET['faculty'] ?? null;

        $conditions = ["DATE_FORMAT(sa.date, '%Y-%m') = ?"];
        $params = [$month];

        if (!empty($course) && strtolower($course) !== 'all') {
            $conditions[] = "LOWER(TRIM(sa.course)) = LOWER(TRIM(?))";
            $params[] = $course;
        }
        if (!empty($batchTime) && strtolower($batchTime) !== 'all') {
            $conditions[] = "LOWER(TRIM(sa.batch_time)) = LOWER(TRIM(?))";
            $params[] = $batchTime;
        }
        if (!empty($faculty) && strtolower($faculty) !== 'all') {
            $conditions[] = "(
                LOWER(TRIM(COALESCE(sa.recorded_by, ''))) LIKE LOWER(CONCAT('%', TRIM(?), '%'))
                OR LOWER(TRIM(COALESCE(bu.full_name, ''))) LIKE LOWER(CONCAT('%', TRIM(?), '%'))
                OR LOWER(TRIM(COALESCE(bu.username, ''))) LIKE LOWER(CONCAT('%', TRIM(?), '%'))
                OR EXISTS (
                    SELECT 1 FROM enrollments e
                    LEFT JOIN enrollment_schedule_assignments esa ON esa.enrollment_record_id = e.id
                    LEFT JOIN portal_users eu ON eu.id = esa.faculty_id
                    WHERE e.student_id = sa.student_id
                      AND (COALESCE(sa.course, '') = '' OR LOWER(TRIM(e.course)) = LOWER(TRIM(sa.course)))
                      AND (
                          LOWER(TRIM(COALESCE(eu.full_name, ''))) LIKE LOWER(CONCAT('%', TRIM(?), '%'))
                          OR LOWER(TRIM(COALESCE(eu.username, ''))) LIKE LOWER(CONCAT('%', TRIM(?), '%'))
                      )
                )
            )";
            $params[] = $faculty;
            $params[] = $faculty;
            $params[] = $faculty;
            $params[] = $faculty;
            $params[] = $faculty;
        }

        $whereClause = "WHERE " . implode(" AND ", $conditions) . "
            AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
            AND EXISTS (
                SELECT 1 FROM enrollments ae
                LEFT JOIN institute_batches ab ON ab.id = ae.batch_id
                WHERE ae.student_id = sa.student_id
                  AND LOWER(TRIM(COALESCE(ae.status, 'Active'))) = 'active'
                  AND (ae.batch_id IS NULL OR (COALESCE(ab.is_deleted, 0) = 0 AND LOWER(TRIM(COALESCE(ab.status, 'Ongoing'))) IN ('ongoing', 'upcoming', 'active')))
            )";
        $fromJoin = "
            FROM student_attendance sa
            INNER JOIN students s ON s.student_id = sa.student_id
            LEFT JOIN institute_batches ib ON ib.id = sa.batch_id
            LEFT JOIN portal_users bu ON bu.id = ib.instructor_id
        ";

        $stmt = $pdo->prepare("
            SELECT 
                COUNT(*) as total_records,
                SUM(CASE WHEN sa.status = 'Present' THEN 1 ELSE 0 END) as present_count,
                SUM(CASE WHEN sa.status = 'Absent' THEN 1 ELSE 0 END) as absent_count,
                SUM(CASE WHEN sa.status = 'Leave' THEN 1 ELSE 0 END) as leave_count,
                COUNT(DISTINCT sa.date) as distinct_dates,
                COUNT(DISTINCT sa.student_id) as distinct_students
            {$fromJoin}
            {$whereClause}
        ");
        $stmt->execute($params);
        $stats = $stmt->fetch(PDO::FETCH_ASSOC);

        $total = (int)($stats['total_records'] ?? 0);
        $present = (int)($stats['present_count'] ?? 0);
        $absent = (int)($stats['absent_count'] ?? 0);
        $leave = (int)($stats['leave_count'] ?? 0);
        $pct = $total > 0 ? round(($present / $total) * 100, 1) : null;

        $studentStmt = $pdo->prepare("
            SELECT
                sa.student_id,
                sa.student_name,
                sa.course,
                sa.batch_id,
                sa.batch_name,
                COUNT(*) AS total_classes,
                SUM(CASE WHEN sa.status = 'Present' THEN 1 ELSE 0 END) AS present_count,
                SUM(CASE WHEN sa.status = 'Absent' THEN 1 ELSE 0 END) AS absent_count,
                SUM(CASE WHEN sa.status = 'Leave' THEN 1 ELSE 0 END) AS leave_count,
                ROUND(100 * SUM(CASE WHEN sa.status = 'Present' THEN 1 ELSE 0 END) / COUNT(*), 1) AS percentage
            {$fromJoin}
            {$whereClause}
            GROUP BY sa.student_id, sa.student_name, sa.course, sa.batch_id, sa.batch_name
            ORDER BY sa.student_name ASC, sa.course ASC, sa.batch_name ASC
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



function getConsecutiveAbsentAlerts($pdo, $minDays = 5, $returnArray = false) {
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);
    $minDays = max(2, (int)($_GET['min_days'] ?? $minDays));

    try {
        $stuStmt = $pdo->query("
            SELECT s.id, s.student_id, s.name, s.phone, s.email, s.status,
                   e.course,
                   COALESCE(a.batch_time, b.batch_time) AS batch_time,
                   COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, NULLIF(TRIM(bu.full_name), ''), bu.username) AS faculty_name
            FROM students s
            INNER JOIN enrollments e ON e.student_id = s.student_id AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
            LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
            LEFT JOIN portal_users u ON u.id = a.faculty_id
            LEFT JOIN institute_batches b ON b.id = e.batch_id
            LEFT JOIN portal_users bu ON bu.id = b.instructor_id
            WHERE LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
              AND (e.batch_id IS NULL OR (COALESCE(b.is_deleted, 0) = 0 AND LOWER(TRIM(COALESCE(b.status, 'Ongoing'))) IN ('ongoing', 'upcoming', 'active')))
            GROUP BY s.student_id
        ");
        $activeStudents = [];
        while ($row = $stuStmt->fetch(PDO::FETCH_ASSOC)) {
            $activeStudents[$row['student_id']] = $row;
        }

        $attStmt = $pdo->query("
            SELECT student_id, date, status, course, batch_time
            FROM student_attendance
            ORDER BY student_id ASC, date DESC, id DESC
        ");
        $byStudent = [];
        while ($row = $attStmt->fetch(PDO::FETCH_ASSOC)) {
            $sid = $row['student_id'];
            if (!isset($activeStudents[$sid])) continue;
            $byStudent[$sid][] = $row;
        }

        $alerts = [];
        foreach ($byStudent as $sid => $records) {
            $streak = 0;
            $lastAbsentDate = null;
            $lastPresentDate = null;
            $seenDates = [];
            foreach ($records as $rec) {
                $d = $rec['date'];
                if (isset($seenDates[$d])) continue;
                $seenDates[$d] = true;
                if ($rec['status'] === 'Absent') {
                    if ($streak === 0) $lastAbsentDate = $d;
                    $streak++;
                } else {
                    if ($rec['status'] === 'Present' && $lastPresentDate === null) {
                        $lastPresentDate = $d;
                    }
                    break;
                }
            }

            if ($streak >= $minDays) {
                $stu = $activeStudents[$sid];
                $name = $stu['name'];
                $course = $stu['course'] ?: ($records[0]['course'] ?? 'your course');
                $waMsg = "Hello {$name}, we noticed you have been absent from your {$course} classes at LBSTI Malviya Nagar for {$streak} consecutive days (last absent: {$lastAbsentDate}). Please contact your faculty or institute office so you don't miss important topics.";
                $alerts[] = [
                    "studentRecordId" => (int)$stu['id'],
                    "studentId" => $sid,
                    "studentName" => $name,
                    "phone" => $stu['phone'] ?? '',
                    "email" => $stu['email'] ?? '',
                    "course" => $course,
                    "batchTime" => $stu['batch_time'] ?: ($records[0]['batch_time'] ?? ''),
                    "facultyName" => $stu['faculty_name'] ?? '',
                    "consecutiveAbsentDays" => $streak,
                    "lastAbsentDate" => $lastAbsentDate,
                    "lastPresentDate" => $lastPresentDate,
                    "whatsappMessage" => $waMsg
                ];
            }
        }

        usort($alerts, function($a, $b) {
            return $b['consecutiveAbsentDays'] <=> $a['consecutiveAbsentDays'];
        });

        $result = [
            "minDays" => $minDays,
            "count" => count($alerts),
            "markedStudentsCount" => count($byStudent),
            "activeStudentsCount" => count($activeStudents),
            "alerts" => $alerts
        ];
        if ($returnArray) return $result;
        echo json_encode($result);
    } catch (PDOException $e) {
        if ($returnArray) throw $e;
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function sendAbsentAlertNotification($pdo, $body) {
    $name = trim($body['studentName'] ?? 'Student');
    $email = trim($body['email'] ?? '');
    $phone = trim($body['phone'] ?? '');
    $course = trim($body['course'] ?? 'Course');
    $days = (int)($body['consecutiveAbsentDays'] ?? 5);
    $customMessage = trim($body['message'] ?? '');

    $msg = $customMessage ?: "Dear {$name}, you have been absent for {$days} consecutive days in your {$course} batch at LBSTI Malviya Nagar. Please resume classes or contact the office if you need assistance.";
    $results = ["email" => "skipped", "whatsapp_api" => "skipped"];

    if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $subject = "Attendance Alert: {$days} Days Continuous Absence - LBSTI Malviya Nagar";
        $headers = "MIME-Version: 1.0\r\nContent-type:text/html;charset=UTF-8\r\nFrom: LBSTI Malviya Nagar <notifications@lbstimn.com>\r\n";
        $html = "<div style='font-family:sans-serif;max-width:560px;padding:20px;border:1px solid #e2e8f0;border-radius:10px;'>"
              . "<h3 style='color:#b91c1c;margin-top:0;'>LBSTI Attendance Alert</h3>"
              . "<p>" . nl2br(htmlspecialchars($msg)) . "</p>"
              . "<p style='color:#64748b;font-size:12px;'>Lal Bahadur Shastri Training Institute, Malviya Nagar, New Delhi</p>"
              . "</div>";
        $sent = @mail($email, $subject, $html, $headers);
        $results["email"] = $sent ? "sent" : "logged";
    }

    $webhookUrl = getenv("WHATSAPP_WEBHOOK_URL") ?: (defined('WHATSAPP_WEBHOOK_URL') ? WHATSAPP_WEBHOOK_URL : null);
    $waToken = getenv("WHATSAPP_API_TOKEN") ?: (defined('WHATSAPP_API_TOKEN') ? WHATSAPP_API_TOKEN : null);
    $cleanPhone = preg_replace('/[^0-9]/', '', $phone);
    if (strlen($cleanPhone) === 10) $cleanPhone = '91' . $cleanPhone;
    if ($webhookUrl && $cleanPhone) {
        $ch = curl_init($webhookUrl);
        $payload = json_encode([
            "messaging_product" => "whatsapp",
            "to" => $cleanPhone,
            "type" => "text",
            "text" => ["body" => $msg]
        ]);
        $hdrs = ["Content-Type: application/json"];
        if ($waToken) $hdrs[] = "Authorization: Bearer {$waToken}";
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
        curl_setopt($ch, CURLOPT_HTTPHEADER, $hdrs);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, 6);
        $resp = @curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        $results["whatsapp_api"] = ($code >= 200 && $code < 300) ? "sent" : "failed";
    }

    echo json_encode([
        "ok" => true,
        "message" => "Attendance alert processed for {$name}.",
        "channels" => $results
    ]);
}

function getUnmarkedBatchesToday($pdo, $user = null) {
    date_default_timezone_set('Asia/Kolkata');
    ensureStudentAttendanceTable($pdo);
    ensureStudentAttendanceSources($pdo);

    $date = trim((string)($_GET['date'] ?? date('Y-m-d')));
    $dateObj = DateTime::createFromFormat('!Y-m-d', $date);
    if (!$dateObj || $dateObj->format('Y-m-d') !== $date) {
        $date = date('Y-m-d');
    }

    $role = strtolower(trim((string)($user['role'] ?? '')));
    $canTeach = (int)($user['can_teach'] ?? 0) === 1;
    $isTeacherScoped = in_array($role, ['teacher', 'faculty'], true) && $role !== 'admin';
    $userSub = isset($user['sub']) ? (int)$user['sub'] : (isset($user['id']) ? (int)$user['id'] : 0);

    try {
        // Guard optional Phase 5 columns in case migration hasn't run yet on Hostinger
        $hasBatchIsDeleted = false;
        try {
            $chk = $pdo->query("SHOW COLUMNS FROM `institute_batches` LIKE 'is_deleted'");
            $hasBatchIsDeleted = $chk && $chk->rowCount() > 0;
        } catch (Exception $e) {}

        $batchParams = [];
        $batchWhere = $hasBatchIsDeleted
            ? "WHERE COALESCE(b.is_deleted, 0) = 0 AND LOWER(TRIM(COALESCE(b.status, 'Ongoing'))) = 'ongoing'"
            : "WHERE LOWER(TRIM(COALESCE(b.status, 'Ongoing'))) = 'ongoing'";
        if ($isTeacherScoped && $userSub > 0) {
            $batchWhere .= " AND b.instructor_id = ?";
            $batchParams[] = $userSub;
        }
        $batchStmt = $pdo->prepare("
            SELECT b.id, b.batch_code, b.batch_name, b.course_name, b.topic, b.batch_time, b.status, b.`date`,
                   b.instructor_id, b.student_count, b.students,
                   COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, 'Unassigned') AS instructor_name
            FROM institute_batches b
            LEFT JOIN portal_users u ON u.id = b.instructor_id
            {$batchWhere}
            ORDER BY b.batch_time ASC, b.id ASC
        ");
        $batchStmt->execute($batchParams);
        $ongoingBatches = $batchStmt->fetchAll(PDO::FETCH_ASSOC);

        // Count active roster students linked via enrollments & student_batch_assignments
        $rosterByBatch = [];
        try {
            $enrStmt = $pdo->query("
                SELECT e.batch_id, COUNT(DISTINCT s.student_id) AS cnt
                FROM enrollments e
                JOIN students s ON s.student_id = e.student_id
                WHERE e.batch_id IS NOT NULL
                  AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
                  AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
                GROUP BY e.batch_id
            ");
            while ($r = $enrStmt->fetch(PDO::FETCH_ASSOC)) {
                $rosterByBatch[(int)$r['batch_id']] = (int)$r['cnt'];
            }
        } catch (Exception $e) {}

        try {
            $sbaStmt = $pdo->query("
                SELECT sba.batch_id, COUNT(DISTINCT s.student_id) AS cnt
                FROM student_batch_assignments sba
                JOIN students s ON s.id = sba.student_record_id
                WHERE sba.batch_id IS NOT NULL
                  AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
                GROUP BY sba.batch_id
            ");
            while ($r = $sbaStmt->fetch(PDO::FETCH_ASSOC)) {
                $bid = (int)$r['batch_id'];
                $rosterByBatch[$bid] = max($rosterByBatch[$bid] ?? 0, (int)$r['cnt']);
            }
        } catch (Exception $e) {}

        // Attendance marks for selected date grouped by batch_id
        $attStmt = $pdo->prepare("
            SELECT batch_id,
                   COUNT(*) AS marked_count,
                   SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) AS present_count,
                   SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) AS absent_count,
                   SUM(CASE WHEN status = 'Leave' THEN 1 ELSE 0 END) AS leave_count,
                   MAX(COALESCE(marked_by, recorded_by)) AS marked_by,
                   MAX(COALESCE(marked_at, updated_at)) AS marked_at
            FROM student_attendance
            WHERE `date` = ? AND batch_id IS NOT NULL
            GROUP BY batch_id
        ");
        $attStmt->execute([$date]);
        $marksByBatch = [];
        while ($row = $attStmt->fetch(PDO::FETCH_ASSOC)) {
            $marksByBatch[(int)$row['batch_id']] = $row;
        }

        $unmarkedBatches = [];
        $markedBatches = [];
        $unmarkedEmptyRosterCount = 0;
        $byTeacherMap = [];

        foreach ($ongoingBatches as $b) {
            $bid = (int)$b['id'];
            // Skip batches whose start date is strictly in the future (not running yet today)
            $startDate = trim((string)($b['date'] ?? ''));
            if ($startDate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate) && $startDate > $date) {
                continue;
            }
            $rawStudents = trim((string)($b['students'] ?? ''));
            $textCount = $rawStudents !== ''
                ? count(array_filter(array_map('trim', preg_split('/[\r\n,]+/', $rawStudents))))
                : 0;
            // Use verified roster sources ONLY (enrollments / student_batch_assignments / text tokens)
            // Ignore stale legacy student_count integer so empty batches don't falsely inflate "67 of 67".
            $rosterCount = max($rosterByBatch[$bid] ?? 0, $textCount);
            $mark = $marksByBatch[$bid] ?? null;
            $markedCount = $mark ? (int)$mark['marked_count'] : 0;

            $entry = [
                "id" => $bid,
                "batch_code" => $b['batch_code'] ?? '',
                "batch_name" => $b['batch_name'] ?: ($b['topic'] ?: $b['course_name']),
                "course_name" => $b['course_name'] ?? '',
                "batch_time" => $b['batch_time'] ?? '',
                "instructor_id" => $b['instructor_id'] !== null ? (int)$b['instructor_id'] : null,
                "instructor_name" => $b['instructor_name'] ?: 'Unassigned',
                "roster_count" => $rosterCount,
                "empty_roster" => $rosterCount === 0,
                "marked_count" => $markedCount,
                "marked_by" => $mark ? ($mark['marked_by'] ?? null) : null,
                "marked_at" => $mark ? ($mark['marked_at'] ?? null) : null
            ];

            if ($markedCount > 0) {
                $markedBatches[] = $entry;
            } elseif ($rosterCount === 0) {
                $unmarkedEmptyRosterCount++;
            } else {
                $unmarkedBatches[] = $entry;
                $tKey = ($entry['instructor_id'] !== null ? "id:{$entry['instructor_id']}" : "name:" . strtolower($entry['instructor_name']));
                if (!isset($byTeacherMap[$tKey])) {
                    $byTeacherMap[$tKey] = [
                        "teacherId" => $entry['instructor_id'],
                        "teacherName" => $entry['instructor_name'],
                        "unmarkedCount" => 0,
                        "batches" => []
                    ];
                }
                $byTeacherMap[$tKey]['batches'][] = $entry;
                $byTeacherMap[$tKey]['unmarkedCount']++;
            }
        }

        $byTeacher = array_values($byTeacherMap);
        usort($byTeacher, function($a, $b) {
            if ($b['unmarkedCount'] !== $a['unmarkedCount']) {
                return $b['unmarkedCount'] <=> $a['unmarkedCount'];
            }
            return strcasecmp($a['teacherName'], $b['teacherName']);
        });

        // Absent students list for counselor follow-up on this date
        $absentParams = [$date];
        $absentExtraWhere = "";
        if ($isTeacherScoped && $userSub > 0) {
            $absentExtraWhere = " AND ib.instructor_id = ?";
            $absentParams[] = $userSub;
        }
        $absentStmt = $pdo->prepare("
            SELECT sa.id, sa.student_id, sa.student_name, sa.course, sa.batch_id, sa.batch_name, sa.batch_time,
                   sa.remarks, COALESCE(sa.marked_by, sa.recorded_by) AS marked_by, COALESCE(sa.marked_at, sa.updated_at) AS marked_at,
                   s.phone, s.guardian_name,
                   COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, 'Unassigned') AS instructor_name
            FROM student_attendance sa
            INNER JOIN students s ON s.student_id = sa.student_id
            LEFT JOIN institute_batches ib ON ib.id = sa.batch_id
            LEFT JOIN portal_users u ON u.id = ib.instructor_id
            WHERE sa.`date` = ? AND sa.status = 'Absent'
              AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
              AND EXISTS (
                  SELECT 1 FROM enrollments ae
                  LEFT JOIN institute_batches ab ON ab.id = ae.batch_id
                  WHERE ae.student_id = sa.student_id
                    AND LOWER(TRIM(COALESCE(ae.status, 'Active'))) = 'active'
                    AND (ae.batch_id IS NULL OR (COALESCE(ab.is_deleted, 0) = 0 AND LOWER(TRIM(COALESCE(ab.status, 'Ongoing'))) IN ('ongoing', 'upcoming', 'active')))
              ) {$absentExtraWhere}
            ORDER BY sa.student_name ASC
        ");
        $absentStmt->execute($absentParams);
        $absentToday = $absentStmt->fetchAll(PDO::FETCH_ASSOC);

        // Check if Sunday (no regular Mon-Sat batches unless marked or explicitly scheduled)
        $isSunday = (int)$dateObj->format('N') === 7;

        echo json_encode([
            "date" => $date,
            "isSunday" => $isSunday,
            "totalOngoingWithRoster" => count($markedBatches) + count($unmarkedBatches),
            "markedBatchCount" => count($markedBatches),
            "unmarkedBatchCount" => count($unmarkedBatches),
            "unmarkedEmptyRosterCount" => $unmarkedEmptyRosterCount,
            "byTeacher" => $byTeacher,
            "unmarkedBatches" => $unmarkedBatches,
            "markedBatches" => $markedBatches,
            "absentToday" => $absentToday
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}
