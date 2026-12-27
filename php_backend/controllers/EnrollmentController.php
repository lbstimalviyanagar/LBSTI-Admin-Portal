<?php

require_once __DIR__ . '/../helpers/StudentIdentity.php';
require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
function normalizeEnrollmentStatus($status) {
    $value = trim((string)($status ?? ""));
    if ($value === "") return "Active";
    $canonicalStatuses = [
        "active" => "Active",
        "completed" => "Completed",
        "dropped" => "Dropped",
        "archived" => "Archived"
    ];
    $key = strtolower($value);
    return $canonicalStatuses[$key] ?? $value;
}

function normalizeEnrollment($row) {
    $facultyId = isset($row["assigned_faculty_id"]) ? (int)$row["assigned_faculty_id"] : 0;
    $courseId = !empty($row["resolved_course_id"])
        ? (int)$row["resolved_course_id"]
        : (!empty($row["course_id"]) ? (int)$row["course_id"] : null);
    $courseCode = !empty($row["resolved_course_code"])
        ? $row["resolved_course_code"]
        : ($courseId ? "CRS-" . str_pad((string)$courseId, 4, "0", STR_PAD_LEFT) : null);
    return [
        "id" => (int)$row["id"],
        "enrollmentId" => $row["enrollment_id"],
        "studentId" => $row["student_id"],
        "doa" => $row["doa"],
        "course" => $row["course"],
        "courseId" => $courseId,
        "courseCode" => $courseCode,
        "status" => normalizeEnrollmentStatus($row["status"] ?? null),
        "balance" => isset($row["balance"]) ? (float)$row["balance"] : 0,
        "feeDue" => isset($row["fee_due"]) ? (float)$row["fee_due"] : 0,
        "feeCompleted" => !empty($row["fee_completed"]) && (int)$row["fee_completed"] === 1,
        "feeCompletedAt" => $row["fee_completed_at"] ?? null,
        "feeCompletedBy" => $row["fee_completed_by"] ?? null,
        "feeCompletedNote" => $row["fee_completed_note"] ?? null,
        "totalPaid" => isset($row["total_paid"]) ? (float)$row["total_paid"] : 0.0,
        "paymentCount" => isset($row["payment_count"]) ? (int)$row["payment_count"] : 0,
        "createdAt" => $row["created_at"],
        "updatedAt" => $row["updated_at"],
        "studentName" => $row["student_name"] ?? "",
        "assignedFacultyId" => $facultyId > 0 ? $facultyId : null,
        "assignedFacultyName" => $row["assigned_faculty_name"] ?? null,
        "assignedFacultyCode" => $facultyId > 0 ? "STF-" . str_pad((string)$facultyId, 5, "0", STR_PAD_LEFT) : null,
        "assignedBatchTime" => $row["assigned_batch_time"] ?? ($row["batch_time"] ?? null),
        "batchRecordId" => !empty($row["batch_id"]) ? (int)$row["batch_id"] : null,
        "batchCode" => $row["batch_code"] ?? null
    ];
}

function getActiveTeachingFacultyCondition($pdo) {
    $hasCanTeach = false;
    try {
        $ctChk = $pdo->query("SHOW COLUMNS FROM `portal_users` LIKE 'can_teach'");
        $hasCanTeach = $ctChk && $ctChk->rowCount() > 0;
    } catch (Exception $e) {}
    return $hasCanTeach
        ? "is_active = 1 AND (COALESCE(can_teach, 0) = 1 OR LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%')"
        : "is_active = 1 AND (LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%')";
}

function isTeacherScopedEnrollmentUser($user) {
    if (!is_array($user)) return false;
    $role = strtolower(trim((string)($user['role'] ?? '')));
    if ($role === 'admin') return false;
    $roles = array_map('strtolower', is_array($user['roles'] ?? null) ? $user['roles'] : [$role]);
    if (in_array('admin', $roles, true) || in_array('counselor', $roles, true) || in_array('accountant', $roles, true)) {
        return false;
    }
    return in_array('teacher', $roles, true) || in_array('faculty', $roles, true);
}

function getEnrollments($pdo, $user = null) {
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureEnrollmentFeeCompletedColumns($pdo);
    require_once __DIR__ . '/BatchController.php';
    ensureBatchesTable($pdo);
    require_once __DIR__ . '/CourseContentController.php';
    ensureCourseContentTables($pdo);
    require_once __DIR__ . '/FeeController.php';
    ensureFeesTable($pdo);
    $isTeacherScoped = isTeacherScopedEnrollmentUser($user);
    $teacherUid = $isTeacherScoped ? (int)($user['sub'] ?? 0) : 0;
    $sql = "
        SELECT e.*, s.name AS student_name, s.id AS student_record_id,
               COALESCE(c.id, cn.id) AS resolved_course_id,
               COALESCE(c.code, cn.code) AS resolved_course_code,
               COALESCE(a.faculty_id, b.instructor_id) AS assigned_faculty_id,
               COALESCE(a.batch_time, b.batch_time) AS assigned_batch_time,
               COALESCE(NULLIF(u.full_name, ''), u.username, NULLIF(bu.full_name, ''), bu.username) AS assigned_faculty_name,
               b.batch_code, b.batch_time
        FROM enrollments e
        LEFT JOIN students s ON s.student_id = e.student_id
        LEFT JOIN courses c ON c.id = e.course_id
        LEFT JOIN courses cn ON e.course_id IS NULL AND cn.id = (
            SELECT c2.id FROM courses c2
            WHERE LOWER(TRIM(c2.name)) = LOWER(TRIM(e.course))
            ORDER BY c2.is_active DESC, c2.id ASC
            LIMIT 1
        )
        LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
        LEFT JOIN portal_users u ON u.id = a.faculty_id
        LEFT JOIN institute_batches b ON b.id = e.batch_id
        LEFT JOIN portal_users bu ON bu.id = b.instructor_id
        " . ($isTeacherScoped ? "WHERE COALESCE(a.faculty_id, b.instructor_id) = ?" : "") . "
        ORDER BY e.id DESC
    ";
    if ($isTeacherScoped) {
        $stmt = $pdo->prepare($sql);
        $stmt->execute([$teacherUid]);
    } else {
        $stmt = $pdo->query($sql);
    }
    $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

    $enrCountBySid = [];
    $sidByRecordId = [];
    foreach ($rows as $r) {
        $sidKey = strtolower(trim((string)($r["student_id"] ?? "")));
        if ($sidKey !== "") {
            $enrCountBySid[$sidKey] = ($enrCountBySid[$sidKey] ?? 0) + 1;
            if (!empty($r["student_record_id"])) {
                $sidByRecordId[(string)$r["student_record_id"]] = $sidKey;
            }
        }
    }

    $feesByEnrId = [];
    $feesBySidCourse = [];
    $feesBySidAll = [];
    try {
        $feeRows = $pdo->query("SELECT student_id, enquiry_id, enrollment_id, course, amount FROM fees WHERE COALESCE(is_deleted, 0) = 0 AND (status IS NULL OR LOWER(status) <> 'cancelled')")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($feeRows as $f) {
            $amt = (float)($f["amount"] ?? 0);
            $fEnrId = strtolower(trim((string)($f["enrollment_id"] ?? "")));
            $fSid = strtolower(trim((string)($f["student_id"] ?? "")));
            if ($fSid === "" && !empty($f["enquiry_id"])) {
                $fSid = $sidByRecordId[(string)$f["enquiry_id"]] ?? "";
            }
            $fCourse = strtolower(trim((string)($f["course"] ?? "")));

            if ($fEnrId !== "" && $fEnrId !== "bulk") {
                if (!isset($feesByEnrId[$fEnrId])) $feesByEnrId[$fEnrId] = ["total" => 0.0, "count" => 0];
                $feesByEnrId[$fEnrId]["total"] += $amt;
                $feesByEnrId[$fEnrId]["count"]++;
            } elseif ($fSid !== "" && $fCourse !== "" && strpos($fCourse, "bulk payment") === false) {
                $scKey = $fSid . "||" . $fCourse;
                if (!isset($feesBySidCourse[$scKey])) $feesBySidCourse[$scKey] = ["total" => 0.0, "count" => 0];
                $feesBySidCourse[$scKey]["total"] += $amt;
                $feesBySidCourse[$scKey]["count"]++;
            } elseif ($fSid !== "") {
                if (!isset($feesBySidAll[$fSid])) $feesBySidAll[$fSid] = ["total" => 0.0, "count" => 0];
                $feesBySidAll[$fSid]["total"] += $amt;
                $feesBySidAll[$fSid]["count"]++;
            }
        }
    } catch (Exception $e) {}

    $data = [];
    foreach ($rows as $row) {
        $enrKey = strtolower(trim((string)($row["enrollment_id"] ?? "")));
        $sidKey = strtolower(trim((string)($row["student_id"] ?? "")));
        $courseKey = strtolower(trim((string)($row["course"] ?? "")));
        $scKey = $sidKey . "||" . $courseKey;

        $totalPaid = 0.0;
        $paymentCount = 0;
        if (isset($feesByEnrId[$enrKey])) {
            $totalPaid += $feesByEnrId[$enrKey]["total"];
            $paymentCount += $feesByEnrId[$enrKey]["count"];
        }
        if (isset($feesBySidCourse[$scKey])) {
            $totalPaid += $feesBySidCourse[$scKey]["total"];
            $paymentCount += $feesBySidCourse[$scKey]["count"];
        }
        if (($enrCountBySid[$sidKey] ?? 0) === 1 && isset($feesBySidAll[$sidKey])) {
            $totalPaid += $feesBySidAll[$sidKey]["total"];
            $paymentCount += $feesBySidAll[$sidKey]["count"];
        }

        $row["total_paid"] = round($totalPaid, 2);
        $row["payment_count"] = $paymentCount;
        $norm = normalizeEnrollment($row);
        if ($isTeacherScoped) {
            unset(
                $norm["balance"],
                $norm["feeDue"],
                $norm["feeCompleted"],
                $norm["feeCompletedAt"],
                $norm["feeCompletedBy"],
                $norm["feeCompletedNote"],
                $norm["totalPaid"],
                $norm["paymentCount"]
            );
        }
        $data[] = $norm;
    }
    echo json_encode($data);
}

function importEnrollmentScheduleAssignments($pdo, $body, $user) {
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    require_once __DIR__ . '/BatchController.php';
    ensureBatchesTable($pdo);

    $assignments = $body["assignments"] ?? [];
    if (!is_array($assignments) || empty($assignments)) {
        http_response_code(400);
        echo json_encode(["message" => "No enrollment schedule rows were provided."]);
        return;
    }
    if (count($assignments) > 1000) {
        http_response_code(400);
        echo json_encode(["message" => "Import is limited to 1,000 rows at a time."]);
        return;
    }

    $facCond = getActiveTeachingFacultyCondition($pdo);
    $facultyRows = $pdo->query("
        SELECT id, full_name, username
        FROM portal_users
        WHERE {$facCond}
    ")->fetchAll(PDO::FETCH_ASSOC);
    $facultyByName = [];
    foreach ($facultyRows as $faculty) {
        foreach ([$faculty["full_name"] ?? "", $faculty["username"] ?? ""] as $name) {
            $key = strtolower(trim((string)$name));
            if ($key !== "") $facultyByName[$key][(int)$faculty["id"]] = (int)$faculty["id"];
        }
    }

    $rowEnrollmentIds = [];
    foreach ($assignments as $assignment) {
        if (is_array($assignment)) {
            $enrollmentId = trim((string)($assignment["enrollmentId"] ?? ""));
            if ($enrollmentId !== "") {
                $normalizedEnrollmentId = strtolower($enrollmentId);
                $rowEnrollmentIds[$normalizedEnrollmentId] = ($rowEnrollmentIds[$normalizedEnrollmentId] ?? 0) + 1;
            }
        }
    }

    $findEnrollment = $pdo->prepare("
        SELECT id, course FROM enrollments
        WHERE LOWER(TRIM(enrollment_id)) = LOWER(?)
        LIMIT 1
    ");
    $linkEnrollmentBatch = $pdo->prepare("
        UPDATE enrollments
        SET batch_id = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND batch_id IS NULL
    ");
    $saveAssignment = $pdo->prepare("
        INSERT INTO enrollment_schedule_assignments (enrollment_record_id, faculty_id, batch_time, updated_by)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            faculty_id = VALUES(faculty_id),
            batch_time = VALUES(batch_time),
            updated_by = VALUES(updated_by),
            updated_at = CURRENT_TIMESTAMP
    ");

    $updatedBy = !empty($user["sub"]) ? (int)$user["sub"] : null;
    $success = 0;
    $skipped = 0;
    $pdo->beginTransaction();
    try {
        foreach ($assignments as $assignment) {
            if (!is_array($assignment)) {
                $skipped++;
                continue;
            }

            $enrollmentId = trim((string)($assignment["enrollmentId"] ?? ""));
            $facultyName = trim((string)($assignment["facultyName"] ?? ""));
            $batchTime = trim((string)($assignment["batchTime"] ?? ""));
            if ($enrollmentId === "" || $facultyName === "" || $batchTime === ""
                || strlen($enrollmentId) > 50 || strlen($batchTime) > 100
                || ($rowEnrollmentIds[strtolower($enrollmentId)] ?? 0) !== 1) {
                $skipped++;
                continue;
            }

            $facultyMatches = array_values($facultyByName[strtolower($facultyName)] ?? []);
            if (count($facultyMatches) !== 1) {
                $skipped++;
                continue;
            }

            $findEnrollment->execute([$enrollmentId]);
            $enrollment = $findEnrollment->fetch(PDO::FETCH_ASSOC);
            if (!$enrollment) {
                $skipped++;
                continue;
            }

            $enrollmentRecordId = (int)$enrollment["id"];
            $saveAssignment->execute([$enrollmentRecordId, $facultyMatches[0], $batchTime, $updatedBy]);
            $batchId = findEnrollmentBatchId($pdo, $enrollment["course"], $facultyMatches[0], $batchTime);
            if ($batchId !== null) {
                $linkEnrollmentBatch->execute([$batchId, $enrollmentRecordId]);
            }
            $success++;
        }
        $pdo->commit();
    } catch (Exception $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }

    echo json_encode([
        "successCount" => $success,
        "skippedCount" => $skipped,
        "message" => "Imported schedule assignments for {$success} enrollments; skipped {$skipped} unmatched or invalid rows."
    ]);
}

function updateEnrollmentScheduleAssignment($pdo, $id, $body, $user) {
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    require_once __DIR__ . '/BatchController.php';
    ensureBatchesTable($pdo);

    $enrollmentRecordId = filter_var($id, FILTER_VALIDATE_INT, ["options" => ["min_range" => 1]]);
    $facultyId = filter_var($body["facultyId"] ?? null, FILTER_VALIDATE_INT, ["options" => ["min_range" => 1]]);
    $batchTime = trim((string)($body["batchTime"] ?? ""));
    if ($enrollmentRecordId === false || $facultyId === false || $batchTime === "" || strlen($batchTime) > 100) {
        http_response_code(400);
        echo json_encode(["message" => "A valid enrollment, faculty member, and batch time are required."]);
        return;
    }

    $enrollmentStmt = $pdo->prepare("
        SELECT e.id, e.enrollment_id, e.course, e.batch_id,
               COALESCE(a.faculty_id, b.instructor_id) AS old_faculty_id,
               COALESCE(a.batch_time, b.batch_time) AS old_batch_time
        FROM enrollments e
        LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
        LEFT JOIN institute_batches b ON b.id = e.batch_id
        WHERE e.id = ?
        LIMIT 1
    ");
    $enrollmentStmt->execute([$enrollmentRecordId]);
    $enrollment = $enrollmentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$enrollment) {
        http_response_code(404);
        echo json_encode(["message" => "Enrollment not found."]);
        return;
    }

    $facCond = getActiveTeachingFacultyCondition($pdo);
    $facultyStmt = $pdo->prepare("
        SELECT id FROM portal_users
        WHERE id = ? AND {$facCond}
        LIMIT 1
    ");
    $facultyStmt->execute([$facultyId]);
    if (!$facultyStmt->fetchColumn()) {
        http_response_code(400);
        echo json_encode(["message" => "Select an active faculty member."]);
        return;
    }

    $updatedBy = !empty($user["sub"]) ? (int)$user["sub"] : null;
    $resolvedBatchId = syncEnrollmentToBatch($pdo, [
        'enrollmentRecordId' => $enrollmentRecordId,
        'course' => $enrollment["course"],
        'facultyId' => $facultyId,
        'batchTime' => $batchTime,
        'batchId' => $body["batchId"] ?? null,
        'batchStatus' => $body["batchStatus"] ?? '',
        'batchStartDate' => $body["batchStartDate"] ?? '',
        'updatedBy' => $updatedBy,
        'forceUpdateBatchLink' => true
    ]);
    $auditHelper = __DIR__ . '/../helpers/AuditLogger.php';
    if (file_exists($auditHelper)) {
        require_once $auditHelper;
        if (function_exists('logPortalAudit')) {
            logPortalAudit($pdo, 'enrollment_assignment_changed', 'enrollment', (string)$enrollmentRecordId, $user, [
                'facultyId' => $enrollment['old_faculty_id'] !== null ? (int)$enrollment['old_faculty_id'] : null,
                'batchId' => $enrollment['batch_id'] !== null ? (int)$enrollment['batch_id'] : null,
                'batchTime' => $enrollment['old_batch_time'] ?? null
            ], [
                'facultyId' => (int)$facultyId,
                'batchId' => $resolvedBatchId !== null ? (int)$resolvedBatchId : null,
                'batchTime' => $batchTime
            ]);
        }
    }
    echo json_encode([
        "message" => "Enrollment faculty, timing, and batch updated.",
        "batchId" => $resolvedBatchId
    ]);
}

function createEnrollment($pdo, $body) {
    $enrollmentId = trim((string)($body["enrollmentId"] ?? ""));
    $studentId = trim((string)($body["studentId"] ?? ""));
    if (!$enrollmentId || !$studentId) {
        http_response_code(400);
        die(json_encode(["message" => "Enrollment ID and Student ID required."]));
    }

    $studentStmt = $pdo->prepare("SELECT id, status FROM students WHERE student_id = ? LIMIT 1");
    $studentStmt->execute([$studentId]);
    $student = $studentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$student) {
        http_response_code(400);
        die(json_encode(["message" => "The selected student record does not exist."]));
    }
    if (strtolower(trim((string)($student["status"] ?? "active"))) !== "active") {
        http_response_code(409);
        die(json_encode(["message" => "New enrollments cannot be assigned to an inactive student."]));
    }
    
    $stmt = $pdo->prepare("SELECT id FROM enrollments WHERE enrollment_id = ?");
    $stmt->execute([$enrollmentId]);
    if ($stmt->fetch()) {
        http_response_code(409);
        die(json_encode(["message" => "Enrollment ID already exists."]));
    }

    $courseCheckVal = trim((string)($body["course"] ?? ""));
    $reqBatchCheck = !empty($body["batchId"]) ? (int)$body["batchId"] : (!empty($body["batchRecordId"]) ? (int)$body["batchRecordId"] : 0);
    if ($courseCheckVal !== "") {
        $dupCourseStmt = $pdo->prepare("
            SELECT enrollment_id FROM enrollments
            WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
              AND LOWER(TRIM(course)) = LOWER(TRIM(?))
              AND LOWER(TRIM(COALESCE(status, 'Active'))) NOT IN ('dropped', 'archived')
            LIMIT 1
        ");
        $dupCourseStmt->execute([$studentId, $courseCheckVal]);
        if ($dupCourseStmt->fetchColumn()) {
            http_response_code(409);
            die(json_encode(["message" => "Student {$studentId} already has an active enrollment in {$courseCheckVal}."]));
        }
    }
    if ($reqBatchCheck > 0) {
        $dupBatchStmt = $pdo->prepare("
            SELECT enrollment_id FROM enrollments
            WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
              AND batch_id = ?
              AND LOWER(TRIM(COALESCE(status, 'Active'))) NOT IN ('dropped', 'archived')
            LIMIT 1
        ");
        $dupBatchStmt->execute([$studentId, $reqBatchCheck]);
        if ($dupBatchStmt->fetchColumn()) {
            http_response_code(409);
            die(json_encode(["message" => "Student {$studentId} is already enrolled in this active batch."]));
        }
    }
    
    try {
        $now = date("Y-m-d H:i:s");
        $doaVal = ($body["doa"] ?? "") !== "" ? $body["doa"] : null;
        $courseVal = trim((string)($body["course"] ?? ""));
        $resolverPath = __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
        if (file_exists($resolverPath)) {
            require_once $resolverPath;
        }
        $resolvedCourse = function_exists('resolveCourseRecord')
            ? resolveCourseRecord($pdo, $courseVal, $body['courseId'] ?? null)
            : null;
        $resolvedCourseId = $resolvedCourse ? (int)$resolvedCourse['id'] : null;
        if ($courseVal === '' && $resolvedCourse) {
            $courseVal = $resolvedCourse['name'];
        }
        $stmt = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, course_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
        $stmt->execute([$enrollmentId, $studentId, $doaVal, $courseVal, $resolvedCourseId, $body["status"] ?? "Active", $now, $now]);

        $id = (int)$pdo->lastInsertId();
        if (function_exists('syncEnrollmentToBatch')) {
            syncEnrollmentToBatch($pdo, [
                'enrollmentRecordId' => $id,
                'course' => $courseVal,
                'facultyId' => $body['facultyId'] ?? ($body['assignedFacultyId'] ?? null),
                'batchTime' => $body['batchTime'] ?? ($body['assignedBatchTime'] ?? ''),
                'batchId' => $body['batchId'] ?? ($body['batchRecordId'] ?? null),
                'batchStatus' => $body['batchStatus'] ?? '',
                'batchStartDate' => $body['batchStartDate'] ?? ($doaVal ?: ''),
                'doa' => $doaVal ?: '',
                'forceUpdateBatchLink' => true
            ]);
        }
    } catch (Throwable $e) {
        error_log('createEnrollment failed: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode(["error" => true, "message" => "Unable to create enrollment: " . $e->getMessage()]);
        return;
    }

    $stmt = $pdo->prepare("
        SELECT e.*, s.name as student_name,
               COALESCE(c.id, cn.id) AS resolved_course_id,
               COALESCE(c.code, cn.code) AS resolved_course_code,
               COALESCE(a.faculty_id, b.instructor_id) AS assigned_faculty_id,
               COALESCE(a.batch_time, b.batch_time) AS assigned_batch_time,
               COALESCE(NULLIF(u.full_name, ''), u.username, NULLIF(bu.full_name, ''), bu.username) AS assigned_faculty_name,
               b.batch_code, b.batch_time
        FROM enrollments e
        LEFT JOIN students s ON s.student_id = e.student_id
        LEFT JOIN courses c ON c.id = e.course_id
        LEFT JOIN courses cn ON e.course_id IS NULL AND cn.id = (
            SELECT c2.id FROM courses c2
            WHERE LOWER(TRIM(c2.name)) = LOWER(TRIM(e.course))
            ORDER BY c2.is_active DESC, c2.id ASC
            LIMIT 1
        )
        LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
        LEFT JOIN portal_users u ON u.id = a.faculty_id
        LEFT JOIN institute_batches b ON b.id = e.batch_id
        LEFT JOIN portal_users bu ON bu.id = b.instructor_id
        WHERE e.id = ?
    ");
    $stmt->execute([$id]);
    http_response_code(201);
    echo json_encode(normalizeEnrollment($stmt->fetch()));
}

function updateEnrollment($pdo, $id, $body, $user = null) {
    $currentStmt = $pdo->prepare("
        SELECT e.enrollment_id, e.student_id, e.batch_id, e.status,
               COALESCE(a.faculty_id, b.instructor_id) AS old_faculty_id,
               COALESCE(a.batch_time, b.batch_time) AS old_batch_time
        FROM enrollments e
        LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
        LEFT JOIN institute_batches b ON b.id = e.batch_id
        WHERE e.id = ?
        LIMIT 1
    ");
    $currentStmt->execute([(int)$id]);
    $current = $currentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$current) {
        http_response_code(404);
        echo json_encode(["message" => "Enrollment not found."]);
        return;
    }

    foreach (["enrollmentId" => "enrollment_id", "studentId" => "student_id"] as $jsonKey => $dbKey) {
        if (array_key_exists($jsonKey, $body)
            && trim((string)$body[$jsonKey]) !== (string)$current[$dbKey]) {
            http_response_code(409);
            echo json_encode(["message" => "Enrollment ID and Student ID cannot be changed because historical payment and attendance records may reference them."]);
            return;
        }
    }

    $updates = [];
    $params = [];
    $now = date("Y-m-d H:i:s");
    
    $fields = ["doa" => "doa", "course" => "course", "status" => "status"];
    foreach ($fields as $jsonKey => $dbKey) {
        if (array_key_exists($jsonKey, $body)) {
            $updates[] = "$dbKey = ?";
            $params[] = $jsonKey === "doa" && $body[$jsonKey] === "" ? null : $body[$jsonKey];
        }
    }
    try {
        if (array_key_exists('courseId', $body) || array_key_exists('course', $body)) {
            $resolverPath = __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
            if (file_exists($resolverPath)) {
                require_once $resolverPath;
            }
            $rc = function_exists('resolveCourseRecord')
                ? resolveCourseRecord($pdo, $body['course'] ?? '', $body['courseId'] ?? null)
                : null;
            if ($rc) {
                $updates[] = "course_id = ?";
                $params[] = (int)$rc['id'];
                if (!array_key_exists('course', $body)) {
                    $updates[] = "course = ?";
                    $params[] = $rc['name'];
                }
            } elseif (array_key_exists('courseId', $body) && ($body['courseId'] === null || $body['courseId'] === '')) {
                $updates[] = "course_id = NULL";
            }
        }

        if (count($updates) > 0) {
            $updates[] = "updated_at = ?";
            $params[] = $now;
            $params[] = $id;
            $sql = "UPDATE enrollments SET " . implode(", ", $updates) . " WHERE id = ?";
            $stmt = $pdo->prepare($sql);
            $stmt->execute($params);
        }

        $explicitNullBatch = (array_key_exists('batchId', $body) && ($body['batchId'] === null || $body['batchId'] === ''))
            || (array_key_exists('batchRecordId', $body) && ($body['batchRecordId'] === null || $body['batchRecordId'] === ''));

        if ($explicitNullBatch && empty($body['facultyId']) && empty($body['batchTime'])) {
            $prevBidStmt = $pdo->prepare("SELECT batch_id FROM enrollments WHERE id = ? LIMIT 1");
            $prevBidStmt->execute([(int)$id]);
            $prevBid = $prevBidStmt->fetchColumn();
            $pdo->prepare("UPDATE enrollments SET batch_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?")->execute([(int)$id]);
            if ($prevBid) {
                require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
                if (function_exists('recalculateBatchRosterCount')) {
                    recalculateBatchRosterCount($pdo, (int)$prevBid);
                }
            }
        } elseif (
            array_key_exists('batchId', $body) ||
            array_key_exists('batchRecordId', $body) ||
            array_key_exists('facultyId', $body) ||
            array_key_exists('assignedFacultyId', $body) ||
            array_key_exists('batchTime', $body) ||
            array_key_exists('assignedBatchTime', $body)
        ) {
            if (function_exists('syncEnrollmentToBatch')) {
                syncEnrollmentToBatch($pdo, [
                    'enrollmentRecordId' => (int)$id,
                    'course' => $body['course'] ?? null,
                    'facultyId' => $body['facultyId'] ?? ($body['assignedFacultyId'] ?? null),
                    'batchTime' => $body['batchTime'] ?? ($body['assignedBatchTime'] ?? ''),
                    'batchId' => $body['batchId'] ?? ($body['batchRecordId'] ?? null),
                    'batchStatus' => $body['batchStatus'] ?? '',
                    'batchStartDate' => $body['batchStartDate'] ?? '',
                    'forceUpdateBatchLink' => true
                ]);
            }
        }
    } catch (Throwable $e) {
        error_log('updateEnrollment failed: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode(["error" => true, "message" => "Unable to update enrollment: " . $e->getMessage()]);
        return;
    }
    
    $stmt = $pdo->prepare("
        SELECT e.*, s.name as student_name,
               COALESCE(c.id, cn.id) AS resolved_course_id,
               COALESCE(c.code, cn.code) AS resolved_course_code,
               COALESCE(a.faculty_id, b.instructor_id) AS assigned_faculty_id,
               COALESCE(a.batch_time, b.batch_time) AS assigned_batch_time,
               COALESCE(NULLIF(u.full_name, ''), u.username, NULLIF(bu.full_name, ''), bu.username) AS assigned_faculty_name,
               b.batch_code, b.batch_time
        FROM enrollments e
        LEFT JOIN students s ON s.student_id = e.student_id
        LEFT JOIN courses c ON c.id = e.course_id
        LEFT JOIN courses cn ON e.course_id IS NULL AND cn.id = (
            SELECT c2.id FROM courses c2
            WHERE LOWER(TRIM(c2.name)) = LOWER(TRIM(e.course))
            ORDER BY c2.is_active DESC, c2.id ASC
            LIMIT 1
        )
        LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
        LEFT JOIN portal_users u ON u.id = a.faculty_id
        LEFT JOIN institute_batches b ON b.id = e.batch_id
        LEFT JOIN portal_users bu ON bu.id = b.instructor_id
        WHERE e.id = ?
    ");
    $stmt->execute([$id]);
    $updated = $stmt->fetch();
    if (!$updated) {
        http_response_code(404);
        echo json_encode(["message" => "Enrollment not found."]);
        return;
    }
    $auditHelper = __DIR__ . '/../helpers/AuditLogger.php';
    if (file_exists($auditHelper)) {
        require_once $auditHelper;
        if (function_exists('logPortalAudit')) {
            $oldFac = $current['old_faculty_id'] !== null ? (int)$current['old_faculty_id'] : null;
            $newFac = isset($updated['assigned_faculty_id']) && $updated['assigned_faculty_id'] !== null ? (int)$updated['assigned_faculty_id'] : null;
            $oldBid = $current['batch_id'] !== null ? (int)$current['batch_id'] : null;
            $newBid = isset($updated['batch_id']) && $updated['batch_id'] !== null ? (int)$updated['batch_id'] : null;
            $oldSt = $current['status'] ?? null;
            $newSt = $updated['status'] ?? null;
            if ($oldFac !== $newFac || $oldBid !== $newBid || $oldSt !== $newSt) {
                logPortalAudit($pdo, 'enrollment_updated', 'enrollment', (string)$id, $user, [
                    'facultyId' => $oldFac,
                    'batchId' => $oldBid,
                    'batchTime' => $current['old_batch_time'] ?? null,
                    'status' => $oldSt
                ], [
                    'facultyId' => $newFac,
                    'batchId' => $newBid,
                    'batchTime' => $updated['assigned_batch_time'] ?? null,
                    'status' => $newSt
                ]);
            }
        }
    }
    echo json_encode(normalizeEnrollment($updated));
}

function deleteEnrollment($pdo, $id) {
    $stmt = $pdo->prepare("UPDATE enrollments SET status = 'Archived', updated_at = NOW() WHERE id = ?");
    $stmt->execute([$id]);
    if ($stmt->rowCount() === 0) {
        $exists = $pdo->prepare("SELECT id FROM enrollments WHERE id = ?");
        $exists->execute([$id]);
        if (!$exists->fetchColumn()) {
            http_response_code(404);
            echo json_encode(["message" => "Enrollment not found."]);
            return;
        }
    }
    echo json_encode(["message" => "Enrollment archived. Historical records were preserved."]);
}

function bulkCreateEnrollments($pdo, $body) {
    $enrollments = $body["enrollments"] ?? [];
    if (!is_array($enrollments) || empty($enrollments)) {
        http_response_code(400);
        die(json_encode(["message" => "No valid data provided."]));
    }
    $success = 0;
    $skipped = 0;
    $errors = [];
    $now = date("Y-m-d H:i:s");
    $existingEnrollment = $pdo->prepare("SELECT id FROM enrollments WHERE enrollment_id = ? LIMIT 1");
    $studentExists = $pdo->prepare("SELECT id, status FROM students WHERE student_id = ? LIMIT 1");
    $insertEnrollment = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    $pdo->beginTransaction();
    foreach ($enrollments as $en) {
        if (!is_array($en) || empty($en["enrollmentId"]) || empty($en["studentId"])) {
            $skipped++;
            $errors[] = "An enrollment row is missing an Enrollment ID or Student ID.";
            continue;
        }
        try {
            $enrollmentId = trim((string)$en["enrollmentId"]);
            $studentId = trim((string)$en["studentId"]);
            $existingEnrollment->execute([$enrollmentId]);
            $studentExists->execute([$studentId]);
            $student = $studentExists->fetch(PDO::FETCH_ASSOC);
            if ($enrollmentId === "" || $studentId === "" || $existingEnrollment->fetchColumn() !== false
                || !$student || strtolower(trim((string)($student["status"] ?? "active"))) !== "active") {
                $skipped++;
                continue;
            }
            $doa = $en["doa"] ?? "";
            $insertEnrollment->execute([$enrollmentId, $studentId, $doa !== "" ? $doa : null, $en["course"] ?? "", $en["status"] ?? "Active", $now, $now]);
            $success++;
        } catch (Exception $e) {
            error_log("Enrollment import failed: " . $e->getMessage());
            $skipped++;
            $errors[] = "Unable to import enrollment {$enrollmentId}; existing records were not modified.";
        }
    }
    $pdo->commit();
    echo json_encode([
        "message" => "Imported {$success} enrollments; skipped {$skipped}.",
        "successCount" => $success,
        "skippedCount" => $skipped,
        "errors" => $errors
    ]);
}

