<?php

require_once __DIR__ . '/../helpers/StudentIdentity.php';
function normalizeStudent($row) {
    return [
        "id" => (int)$row["id"],
        "studentId" => $row["student_id"],
        "name" => $row["name"],
        "guardianName" => $row["guardian_name"],
        "phone" => $row["phone"],
        "email" => $row["email"],
        "remarks" => $row["remarks"],
        "status" => $row["status"] ?? "Active",
        "balance" => isset($row["balance"]) ? (float)$row["balance"] : 0,
        "totalFees" => isset($row["total_fees"]) ? (float)$row["total_fees"] : 0,
        "createdAt" => $row["created_at"],
        "updatedAt" => $row["updated_at"]
    ];
}

function formatStudentListFacultyCode($facultyId) {
    return 'STF-' . str_pad((string)(int)$facultyId, 5, '0', STR_PAD_LEFT);
}

function normalizeStudentBatch($batch) {
    if (!$batch) return null;
    $facultyId = (int)($batch['instructor_id'] ?? 0);
    return [
        "id" => (int)$batch["id"],
        "batchCode" => $batch["batch_code"] ?? null,
        "name" => $batch["batch_name"] ?: ($batch["topic"] ?: $batch["course_name"]),
        "courseName" => $batch["course_name"],
        "topic" => $batch["topic"],
        "batchTime" => $batch["batch_time"],
        "facultyId" => $facultyId > 0 ? $facultyId : null,
        "facultyCode" => $facultyId > 0 ? formatStudentListFacultyCode($facultyId) : null,
        "facultyName" => $batch["instructor_name"] ?: ($batch["instructor_username"] ?? null)
    ];
}

function studentRosterContains($roster, $student, $uniqueName) {
    $tokens = array_filter(array_map(function($value) {
        return strtolower(trim($value));
    }, preg_split('/[\r\n,]+/', (string)$roster)));
    $studentId = strtolower(trim((string)($student["student_id"] ?? "")));
    $recordId = (string)($student["id"] ?? "");
    $name = strtolower(trim((string)($student["name"] ?? "")));

    foreach ($tokens as $token) {
        if ($token === $studentId || $token === $recordId) return true;
    }

    return $uniqueName && $name !== "" && in_array($name, $tokens, true);
}

function getStudents($pdo) {
    ensureStudentsAndEnrollmentsTables($pdo);
    require_once __DIR__ . '/BatchController.php';
    ensureBatchesTable($pdo);

    $students = $pdo->query("SELECT * FROM students ORDER BY created_at DESC")->fetchAll(PDO::FETCH_ASSOC);
    $batches = $pdo->query("
        SELECT b.id, b.batch_code, b.batch_name, b.batch_time, b.instructor_id, b.course_name, b.topic, b.students,
               u.full_name AS instructor_name, u.username AS instructor_username
        FROM institute_batches b
        LEFT JOIN portal_users u ON u.id = b.instructor_id
        ORDER BY b.id ASC
    ")->fetchAll(PDO::FETCH_ASSOC);
    $assignmentRows = $pdo->query("
        SELECT student_record_id, batch_id
        FROM student_batch_assignments
    ")->fetchAll(PDO::FETCH_ASSOC);
    $identityReviewRows = $pdo->query("
        SELECT canonical_student_record_id, duplicate_student_record_id, reason
        FROM student_identity_merge_reviews
        WHERE status = 'pending'
    ")->fetchAll(PDO::FETCH_ASSOC);

    $assignments = [];
    foreach ($assignmentRows as $assignment) {
        $assignments[(string)$assignment["student_record_id"]] = $assignment["batch_id"];
    }
    $identityReviews = [];
    foreach ($identityReviewRows as $review) {
        foreach ([$review["canonical_student_record_id"], $review["duplicate_student_record_id"]] as $recordId) {
            if ($recordId !== null) {
                $identityReviews[(string)$recordId][] = $review["reason"];
            }
        }
    }

    $batchesById = [];
    foreach ($batches as $batch) {
        $batchesById[(string)$batch["id"]] = $batch;
    }

    $nameCounts = [];
    foreach ($students as $student) {
        $name = strtolower(trim((string)$student["name"]));
        if ($name !== "") $nameCounts[$name] = ($nameCounts[$name] ?? 0) + 1;
    }

    $data = [];
    foreach ($students as $student) {
        $recordId = (string)$student["id"];
        $hasExplicitAssignment = array_key_exists($recordId, $assignments);
        $matches = [];

        if ($hasExplicitAssignment) {
            $batchId = $assignments[$recordId];
            if ($batchId !== null && isset($batchesById[(string)$batchId])) {
                $matches[] = $batchesById[(string)$batchId];
            }
        } else {
            $name = strtolower(trim((string)$student["name"]));
            $uniqueName = $name !== "" && ($nameCounts[$name] ?? 0) === 1;
            foreach ($batches as $batch) {
                if (studentRosterContains($batch["students"] ?? "", $student, $uniqueName)) {
                    $matches[] = $batch;
                }
            }
        }

        $normalized = normalizeStudent($student);
        $normalized["assignedBatch"] = count($matches) === 1 ? normalizeStudentBatch($matches[0]) : null;
        $normalized["batchAssignmentConflict"] = !$hasExplicitAssignment && count($matches) > 1;
        $normalized["batchAssignmentExplicit"] = $hasExplicitAssignment;
        $normalized["identityReview"] = !empty($identityReviews[$recordId]);
        $normalized["identityReviewReason"] = implode(' ', array_unique($identityReviews[$recordId] ?? []));
        $data[] = $normalized;
    }

    echo json_encode($data);
}

function updateStudentBatchAssignment($pdo, $studentId, $body, $user) {
    ensureStudentsAndEnrollmentsTables($pdo);
    require_once __DIR__ . '/BatchController.php';
    ensureBatchesTable($pdo);

    $studentRecordId = filter_var($studentId, FILTER_VALIDATE_INT, ["options" => ["min_range" => 1]]);
    if ($studentRecordId === false) {
        http_response_code(400);
        echo json_encode(["message" => "A valid student record ID is required."]);
        return;
    }

    $studentStmt = $pdo->prepare("SELECT id FROM students WHERE id = ? LIMIT 1");
    $studentStmt->execute([$studentRecordId]);
    if (!$studentStmt->fetchColumn()) {
        http_response_code(404);
        echo json_encode(["message" => "Student not found."]);
        return;
    }

    $rawBatchId = $body["batchId"] ?? $body["batch_id"] ?? null;
    $batchId = null;
    if ($rawBatchId !== null && $rawBatchId !== "") {
        $validatedBatchId = filter_var($rawBatchId, FILTER_VALIDATE_INT, ["options" => ["min_range" => 1]]);
        if ($validatedBatchId === false) {
            http_response_code(400);
            echo json_encode(["message" => "A valid batch ID or an empty assignment is required."]);
            return;
        }
        $batchId = $validatedBatchId;
        $batchStmt = $pdo->prepare("SELECT id FROM institute_batches WHERE id = ? LIMIT 1");
        $batchStmt->execute([$batchId]);
        if (!$batchStmt->fetchColumn()) {
            http_response_code(404);
            echo json_encode(["message" => "Batch not found."]);
            return;
        }
    }

    $updatedBy = !empty($user["sub"]) ? (int)$user["sub"] : null;
    $stmt = $pdo->prepare("
        INSERT INTO student_batch_assignments (student_record_id, batch_id, updated_by)
        VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE
            batch_id = VALUES(batch_id),
            updated_by = VALUES(updated_by),
            updated_at = CURRENT_TIMESTAMP
    ");
    $stmt->execute([$studentRecordId, $batchId, $updatedBy]);

    echo json_encode(["message" => "Student batch assignment updated."]);
}

function ensureStudentsAndEnrollmentsTables($pdo) {
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS students (
          id INT(11) PRIMARY KEY AUTO_INCREMENT,
          student_id VARCHAR(50) UNIQUE NOT NULL,
          name VARCHAR(255) NOT NULL,
          guardian_name VARCHAR(255),
          phone VARCHAR(50),
          email VARCHAR(255),
          remarks TEXT,
          status VARCHAR(20) NOT NULL DEFAULT 'Active',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB;");

        $pdo->exec("CREATE TABLE IF NOT EXISTS enrollments (
          id INT(11) PRIMARY KEY AUTO_INCREMENT,
          enrollment_id VARCHAR(50) UNIQUE NOT NULL,
          student_id VARCHAR(50) NOT NULL,
          doa DATE,
          course VARCHAR(255),
          status VARCHAR(50) DEFAULT 'Active',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB;");
    } catch (Exception $e) {}

    // Migrations for existing tables
    $studentCols = [
        "status"     => "VARCHAR(20) NOT NULL DEFAULT 'Active'",
        "balance"    => "DECIMAL(12,2) DEFAULT 0",
        "total_fees" => "DECIMAL(12,2) DEFAULT 0"
    ];
    foreach ($studentCols as $col => $def) {
        try {
            $pdo->exec("ALTER TABLE students ADD COLUMN $col $def");
        } catch (Exception $e) {}
    }

    $enrCols = [
        "balance" => "DECIMAL(12,2) DEFAULT 0",
        "fee_due" => "DECIMAL(12,2) DEFAULT 0",
        "batch_id" => "BIGINT UNSIGNED DEFAULT NULL",
        "course_id" => "BIGINT UNSIGNED DEFAULT NULL"
    ];
    foreach ($enrCols as $col => $def) {
        try {
            $pdo->exec("ALTER TABLE enrollments ADD COLUMN $col $def");
        } catch (Exception $e) {}
    }
}

function generateNextStudentId($pdo) {
    $rows = $pdo->query("SELECT student_id FROM students ORDER BY id ASC")->fetchAll(PDO::FETCH_COLUMN);
    $stuPrefixCounts = [];
    $maxStuNum = 0;
    $padLen = 0;

    $scanId = function($raw) use (&$stuPrefixCounts, &$maxStuNum, &$padLen) {
        $idStr = trim((string)$raw);
        if ($idStr === '') return;
        // Follow the existing STU + numeric pattern (e.g., STU1001, STU-1001, STU0123)
        if (preg_match('/^(STU-?)(\d+)$/i', $idStr, $m)) {
            $prefix = strtoupper($m[1]);
            $digits = $m[2];
            $num = (int)$digits;
            // Ignore extreme phone-length outlier numbers (>= 1000000) unless no normal IDs exist
            if ($num < 1000000) {
                $stuPrefixCounts[$prefix] = ($stuPrefixCounts[$prefix] ?? 0) + 1;
                if ($num > $maxStuNum) $maxStuNum = $num;
                if (strlen($digits) > 1 && $digits[0] === '0') {
                    $padLen = max($padLen, strlen($digits));
                }
            }
        }
    };

    foreach ($rows as $sid) {
        $scanId($sid);
    }
    try {
        $aliases = $pdo->query("SELECT legacy_student_id FROM student_identity_aliases")->fetchAll(PDO::FETCH_COLUMN);
        foreach ($aliases as $aid) {
            $scanId($aid);
        }
    } catch (Exception $e) {}

    $bestPrefix = 'STU';
    if (!empty($stuPrefixCounts)) {
        arsort($stuPrefixCounts);
        $bestPrefix = (string)array_key_first($stuPrefixCounts);
    }

    if ($maxStuNum <= 0) {
        $maxStuNum = 1000;
    }

    do {
        $maxStuNum++;
        $numPart = $padLen > 0
            ? str_pad((string)$maxStuNum, $padLen, '0', STR_PAD_LEFT)
            : (string)$maxStuNum;
        $newId = $bestPrefix . $numPart;
        $chk = $pdo->prepare("SELECT id FROM students WHERE student_id = ?");
        $chk->execute([$newId]);
    } while ($chk->fetch());
    return $newId;
}

function generateNextEnrollmentId($pdo) {
    $rows = $pdo->query("SELECT id, enrollment_id FROM enrollments ORDER BY id DESC LIMIT 1000")->fetchAll(PDO::FETCH_ASSOC);
    $groups = [];

    foreach ($rows as $idx => $row) {
        $eid = trim((string)($row['enrollment_id'] ?? ''));
        if ($eid === '') continue;
        if (preg_match('/^(.*?\D)(\d+)$/', $eid, $m)) {
            $prefix = $m[1];
            $digits = $m[2];
        } elseif (preg_match('/^(\d+)$/', $eid, $m)) {
            $prefix = '';
            $digits = $m[1];
        } else {
            continue;
        }
        if (strlen($digits) > 9) continue;
        $num = (int)$digits;
        if (!isset($groups[$prefix])) {
            $groups[$prefix] = [
                'prefix' => $prefix,
                'count' => 0,
                'maxNum' => 0,
                'padLen' => 0,
                'firstSeenIdx' => $idx
            ];
        }
        $groups[$prefix]['count']++;
        if ($num > $groups[$prefix]['maxNum']) {
            $groups[$prefix]['maxNum'] = $num;
        }
        if (strlen($digits) > 1 && $digits[0] === '0') {
            $groups[$prefix]['padLen'] = max($groups[$prefix]['padLen'], strlen($digits));
        }
    }

    $chosen = null;
    if (!empty($groups)) {
        uasort($groups, function($a, $b) {
            if ($a['count'] !== $b['count']) return $b['count'] <=> $a['count'];
            return $a['firstSeenIdx'] <=> $b['firstSeenIdx'];
        });
        $chosen = reset($groups);
    }

    $bestPrefix = $chosen ? $chosen['prefix'] : 'M';
    $maxNum = $chosen && $chosen['maxNum'] > 0 ? $chosen['maxNum'] : 200000;
    $padLen = $chosen ? $chosen['padLen'] : 0;

    do {
        $maxNum++;
        $numPart = $padLen > 0
            ? str_pad((string)$maxNum, $padLen, '0', STR_PAD_LEFT)
            : (string)$maxNum;
        $newEnrId = $bestPrefix . $numPart;
        $chk = $pdo->prepare("SELECT id FROM enrollments WHERE enrollment_id = ?");
        $chk->execute([$newEnrId]);
    } while ($chk->fetch());
    return $newEnrId;
}

function createStudent($pdo, $body) {
    ensureStudentsAndEnrollmentsTables($pdo);

    $name = trim($body["name"] ?? "");
    $guardianName = trim($body["guardianName"] ?? "");
    $phone = trim($body["phone"] ?? "");
    $email = trim($body["email"] ?? "");
    $remarks = trim($body["remarks"] ?? "");
    $course = trim($body["course"] ?? ($body["courseSelection"] ?? ""));
    $rawStudentId = trim($body["studentId"] ?? "");

    if (!$name) {
        http_response_code(400);
        die(json_encode(["error" => true, "message" => "Student Name is required."]));
    }

    $cleanName = normalizeStudentIdentityName($name);
    $cleanPhone = normalizeStudentIdentityPhone($phone);
    $identityMatches = findStudentIdentityMatches($pdo, $name, $phone);
    if (count($identityMatches) > 1) {
        foreach ($identityMatches as $candidate) {
            recordStudentIdentityReview(
                $pdo,
                $candidate,
                $name,
                $phone,
                'manual_registration',
                'Multiple existing records have the same normalized name and phone; verify the canonical Student ID.'
            );
        }
        http_response_code(409);
        echo json_encode([
            "error" => true,
            "code" => "IDENTITY_REVIEW_REQUIRED",
            "message" => "Matching student records need admin verification before this registration can continue."
        ]);
        return;
    }

    $matchedStudent = $identityMatches[0] ?? null;
    if (!$matchedStudent) {
        $nameCandidates = findStudentNameCandidates($pdo, $name);
        if ($nameCandidates) {
            foreach ($nameCandidates as $candidate) {
                recordStudentIdentityReview(
                    $pdo,
                    $candidate,
                    $name,
                    $phone,
                    'manual_registration',
                    'A similar name exists with different or missing phone information; verify before creating another record.'
                );
            }
            http_response_code(409);
            echo json_encode([
                "error" => true,
                "code" => "IDENTITY_REVIEW_REQUIRED",
                "message" => "A similar student record exists. Admin verification is required before creating another record."
            ]);
            return;
        }
    }

    if ($matchedStudent) {
        $existingStudentId = $matchedStudent['student_id'];
        if ($cleanName !== '' && $cleanPhone !== '') {
            $identityKey = hash('sha256', $cleanName . '||' . $cleanPhone);
            $pdo->prepare("
                INSERT IGNORE INTO student_identity_keys (identity_key, student_record_id, student_id)
                VALUES (?, ?, ?)
            ")->execute([$identityKey, (int)$matchedStudent['id'], $existingStudentId]);
        }

        if (!empty($course)) {
            // Check if student already enrolled in this exact course
            $chkEnr = $pdo->prepare("SELECT * FROM enrollments WHERE student_id = ? AND LOWER(TRIM(course)) = ?");
            $chkEnr->execute([$existingStudentId, strtolower($course)]);
            $existingEnrollment = $chkEnr->fetch();

            if ($existingEnrollment) {
                // If all personal identifiers (Name, Phone, Email) AND the Course Selection match -> BLOCK duplicate entry
                http_response_code(409);
                echo json_encode([
                    "error" => true,
                    "code" => "DUPLICATE_ENROLLMENT",
                    "message" => "Duplicate entry: Student '{$matchedStudent['name']}' ($existingStudentId) is already enrolled in '{$course}'."
                ]);
                exit();
            }

            // If different "Course Selection" -> ALLOW: Add new course registration under the same student identity
            $now = date("Y-m-d H:i:s");
            $newEnrId = generateNextEnrollmentId($pdo);
            $doa = !empty($body["enrollmentDate"]) ? $body["enrollmentDate"] : (!empty($body["doa"]) ? $body["doa"] : date("Y-m-d"));
            require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
            $resolvedCourse = resolveCourseRecord($pdo, $course, $body['courseId'] ?? null);
            $resolvedCourseId = $resolvedCourse ? (int)$resolvedCourse['id'] : null;
            $insertEnr = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, course_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Active', ?, ?)");
            $insertEnr->execute([$newEnrId, $existingStudentId, $doa, $course, $resolvedCourseId, $now, $now]);
            $newEnrRecordId = (int)$pdo->lastInsertId();

            syncEnrollmentToBatch($pdo, [
                'enrollmentRecordId' => $newEnrRecordId,
                'course' => $course,
                'facultyId' => $body['facultyId'] ?? ($body['assignedFacultyId'] ?? null),
                'batchTime' => $body['batchTime'] ?? ($body['assignedBatchTime'] ?? ''),
                'batchId' => $body['batchId'] ?? ($body['batchRecordId'] ?? null),
                'batchStatus' => $body['batchStatus'] ?? '',
                'batchStartDate' => $body['batchStartDate'] ?? $doa,
                'doa' => $doa,
                'forceUpdateBatchLink' => true
            ]);

            if (!empty($remarks) && $remarks !== ($matchedStudent['remarks'] ?? '')) {
                $mergedRemarks = trim(($matchedStudent['remarks'] ? $matchedStudent['remarks'] . " | " : "") . $remarks);
                $upd = $pdo->prepare("UPDATE students SET remarks = ?, updated_at = ? WHERE id = ?");
                $upd->execute([$mergedRemarks, $now, $matchedStudent['id']]);
            }

            http_response_code(200);
            $res = normalizeStudent($matchedStudent);
            $res["isExistingStudent"] = true;
            $res["message"] = "Added new course enrollment ($course) under existing student ID: $existingStudentId.";
            echo json_encode($res);
            exit();
        } else {
            http_response_code(409);
            echo json_encode([
                "error" => true,
                "message" => "Student '{$matchedStudent['name']}' ($existingStudentId) already exists in the system."
            ]);
            exit();
        }
    }

    // 3. If any core personal detail differs -> Treat as brand-new unique student record
    $finalStudentId = (!empty($rawStudentId) && strtolower($rawStudentId) !== 'autofilled') 
        ? $rawStudentId 
        : generateNextStudentId($pdo);
    if (strlen($finalStudentId) > 50) {
        http_response_code(400);
        echo json_encode(["message" => "Student ID must be 50 characters or fewer."]);
        return;
    }

    // Ensure student_id uniqueness
    $chkId = $pdo->prepare("SELECT id FROM students WHERE student_id = ?");
    $chkId->execute([$finalStudentId]);
    if ($chkId->fetch()) {
        if (!empty($rawStudentId) && strtolower($rawStudentId) !== 'autofilled') {
            http_response_code(409);
            echo json_encode(["message" => "Student ID already exists."]);
            return;
        }
        $finalStudentId = generateNextStudentId($pdo);
    }

    $identityKey = ($cleanName !== '' && $cleanPhone !== '')
        ? hash('sha256', $cleanName . '||' . $cleanPhone)
        : null;
    if ($identityKey !== null) {
        $pdo->beginTransaction();
        try {
            $pdo->prepare("
                INSERT IGNORE INTO student_identity_keys (identity_key, student_record_id, student_id)
                VALUES (?, NULL, NULL)
            ")->execute([$identityKey]);
            $keyStmt = $pdo->prepare("
                SELECT student_record_id
                FROM student_identity_keys
                WHERE identity_key = ?
                FOR UPDATE
            ");
            $keyStmt->execute([$identityKey]);
            $identityOwner = $keyStmt->fetchColumn();
            if ($identityOwner !== false && $identityOwner !== null) {
                $pdo->commit();
                return createStudent($pdo, $body);
            }

            $concurrentMatches = findStudentIdentityMatches($pdo, $name, $phone);
            if ($concurrentMatches) {
                $pdo->prepare("
                    UPDATE student_identity_keys
                    SET student_record_id = ?, student_id = ?
                    WHERE identity_key = ?
                ")->execute([
                    (int)$concurrentMatches[0]['id'],
                    $concurrentMatches[0]['student_id'],
                    $identityKey
                ]);
                $pdo->commit();
                return createStudent($pdo, $body);
            }
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    $now = date("Y-m-d H:i:s");
    $stmt = $pdo->prepare("INSERT INTO students (student_id, name, guardian_name, phone, email, remarks, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    $stmt->execute([$finalStudentId, $name, $guardianName, $phone, $email, $remarks, $now, $now]);
    $newDbId = $pdo->lastInsertId();

    // Create enrollment for the course if selected
    if (!empty($course)) {
        $newEnrId = generateNextEnrollmentId($pdo);
        $doa = !empty($body["enrollmentDate"]) ? $body["enrollmentDate"] : (!empty($body["doa"]) ? $body["doa"] : date("Y-m-d"));
        require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
        $resolvedCourse = resolveCourseRecord($pdo, $course, $body['courseId'] ?? null);
        $resolvedCourseId = $resolvedCourse ? (int)$resolvedCourse['id'] : null;
        $insertEnr = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, course_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Active', ?, ?)");
        $insertEnr->execute([$newEnrId, $finalStudentId, $doa, $course, $resolvedCourseId, $now, $now]);
        $newEnrRecordId = (int)$pdo->lastInsertId();

        syncEnrollmentToBatch($pdo, [
            'enrollmentRecordId' => $newEnrRecordId,
            'course' => $course,
            'facultyId' => $body['facultyId'] ?? ($body['assignedFacultyId'] ?? null),
            'batchTime' => $body['batchTime'] ?? ($body['assignedBatchTime'] ?? ''),
            'batchId' => $body['batchId'] ?? ($body['batchRecordId'] ?? null),
            'batchStatus' => $body['batchStatus'] ?? '',
            'batchStartDate' => $body['batchStartDate'] ?? $doa,
            'doa' => $doa,
            'forceUpdateBatchLink' => true
        ]);
    }

    if ($identityKey !== null) {
        $pdo->prepare("
            UPDATE student_identity_keys
            SET student_record_id = ?, student_id = ?
            WHERE identity_key = ? AND student_record_id IS NULL
        ")->execute([(int)$newDbId, $finalStudentId, $identityKey]);
        $pdo->commit();
    }

    $stmt = $pdo->prepare("SELECT * FROM students WHERE id = ?");
    $stmt->execute([$newDbId]);
    http_response_code(201);
    echo json_encode(normalizeStudent($stmt->fetch()));
    exit();
}

function updateStudent($pdo, $id, $body) {
    ensureStudentsAndEnrollmentsTables($pdo);
    $currentStmt = $pdo->prepare("SELECT * FROM students WHERE id = ? LIMIT 1");
    $currentStmt->execute([$id]);
    $current = $currentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$current) {
        http_response_code(404);
        echo json_encode(["message" => "Student not found."]);
        return;
    }
    if (array_key_exists("studentId", $body)
        && trim((string)$body["studentId"]) !== (string)$current["student_id"]) {
        http_response_code(409);
        echo json_encode(["message" => "Student ID cannot be changed because historical records are linked to it."]);
        return;
    }

    $nextName = array_key_exists("name", $body) ? trim((string)$body["name"]) : (string)$current["name"];
    $nextPhone = array_key_exists("phone", $body) ? trim((string)$body["phone"]) : (string)($current["phone"] ?? "");
    $identityChanged = normalizeStudentIdentityName($nextName) !== normalizeStudentIdentityName($current["name"])
        || normalizeStudentIdentityPhone($nextPhone) !== normalizeStudentIdentityPhone($current["phone"] ?? "");
    if ($identityChanged) {
        $exactMatches = array_values(array_filter(
            findStudentIdentityMatches($pdo, $nextName, $nextPhone),
            function($candidate) use ($id) {
                return (int)$candidate["id"] !== (int)$id;
            }
        ));
        $nameMatches = array_values(array_filter(
            findStudentNameCandidates($pdo, $nextName),
            function($candidate) use ($id) {
                return (int)$candidate["id"] !== (int)$id;
            }
        ));
        if ($exactMatches || $nameMatches) {
            $reviewCandidates = $exactMatches ?: $nameMatches;
            foreach ($reviewCandidates as $candidate) {
                recordStudentIdentityReview(
                    $pdo,
                    $candidate,
                    $nextName,
                    $nextPhone,
                    "student_profile_update",
                    $exactMatches
                        ? "A profile update matches another student identity; verify the canonical Student ID before changing identity fields."
                        : "A profile update has a similar name with different or missing phone information; verify before changing identity fields."
                );
            }
            http_response_code(409);
            echo json_encode([
                "error" => true,
                "code" => "IDENTITY_REVIEW_REQUIRED",
                "message" => "The updated name and phone may match another student. Admin verification is required."
            ]);
            return;
        }
    }

    $updates = [];
    $params = [];
    $now = date("Y-m-d H:i:s");
    
    if (isset($body["status"])) {
        $status = ucfirst(strtolower(trim((string)$body["status"])));
        if (!in_array($status, ["Active", "Inactive"], true)) {
            http_response_code(400);
            echo json_encode(["message" => "Student status must be Active or Inactive."]);
            return;
        }
        $body["status"] = $status;
    }

    $fields = [
        "studentId" => "student_id",
        "name" => "name",
        "guardianName" => "guardian_name",
        "phone" => "phone",
        "email" => "email",
        "remarks" => "remarks",
        "status" => "status",
        "balance" => "balance",
        "totalFees" => "total_fees"
    ];
    foreach ($fields as $jsonKey => $dbKey) {
        if (array_key_exists($jsonKey, $body)) {
            $updates[] = "$dbKey = ?";
            $params[] = $body[$jsonKey];
        }
    }
    
    if (count($updates) > 0) {
        $updates[] = "updated_at = ?";
        $params[] = $now;
        $params[] = $id;
        $sql = "UPDATE students SET " . implode(", ", $updates) . " WHERE id = ?";
        if ($identityChanged) {
            $pdo->beginTransaction();
            try {
                $pdo->prepare("DELETE FROM student_identity_keys WHERE student_record_id = ?")
                    ->execute([(int)$id]);
                $identityName = normalizeStudentIdentityName($nextName);
                $identityPhone = normalizeStudentIdentityPhone($nextPhone);
                if ($identityName !== "" && $identityPhone !== "") {
                    $identityKey = hash("sha256", $identityName . "||" . $identityPhone);
                    $pdo->prepare("
                        INSERT IGNORE INTO student_identity_keys (identity_key, student_record_id, student_id)
                        VALUES (?, NULL, NULL)
                    ")->execute([$identityKey]);
                    $identityLock = $pdo->prepare("
                        SELECT student_record_id FROM student_identity_keys
                        WHERE identity_key = ? FOR UPDATE
                    ");
                    $identityLock->execute([$identityKey]);
                    $identityOwner = $identityLock->fetchColumn();
                    if ($identityOwner !== false && $identityOwner !== null && (int)$identityOwner !== (int)$id) {
                        $pdo->rollBack();
                        http_response_code(409);
                        echo json_encode([
                            "error" => true,
                            "code" => "IDENTITY_REVIEW_REQUIRED",
                            "message" => "The student identity changed while this profile was being updated. Please retry after verification."
                        ]);
                        return;
                    }
                    $pdo->prepare("
                        UPDATE student_identity_keys
                        SET student_record_id = ?, student_id = ?
                        WHERE identity_key = ?
                    ")->execute([(int)$id, $current["student_id"], $identityKey]);
                }
                $pdo->prepare($sql)->execute($params);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
        } else {
            $pdo->prepare($sql)->execute($params);
        }
    }
    
    $stmt = $pdo->prepare("SELECT * FROM students WHERE id = ?");
    $stmt->execute([$id]);
    $updated = $stmt->fetch();
    if (!$updated) {
        http_response_code(404);
        echo json_encode(["message" => "Student not found."]);
        return;
    }
    echo json_encode(normalizeStudent($updated));
}

function deleteStudent($pdo, $id) {
    $stmt = $pdo->prepare("UPDATE students SET status = 'Inactive', updated_at = NOW() WHERE id = ?");
    $stmt->execute([$id]);
    if ($stmt->rowCount() === 0) {
        $exists = $pdo->prepare("SELECT id FROM students WHERE id = ?");
        $exists->execute([$id]);
        if (!$exists->fetchColumn()) {
            http_response_code(404);
            echo json_encode(["message" => "Student not found."]);
            return;
        }
    }
    echo json_encode(["message" => "Student deactivated. Historical records were preserved."]);
}

function bulkCreateStudents($pdo, $body) {
    ensureStudentsAndEnrollmentsTables($pdo);
    $students = $body["students"] ?? [];
    if (!is_array($students) || empty($students)) {
        http_response_code(400);
        die(json_encode(["message" => "No valid data provided."]));
    }
    $success = 0;
    $skipped = 0;
    $errors = [];
    $now = date("Y-m-d H:i:s");
    $existingStudent = $pdo->prepare("SELECT id FROM students WHERE student_id = ? LIMIT 1");
    $insertStudent = $pdo->prepare("INSERT INTO students (student_id, name, guardian_name, phone, email, remarks, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    $seenIdentityKeys = [];
    $pdo->beginTransaction();
    foreach ($students as $st) {
        if (!is_array($st)) {
            $skipped++;
            $errors[] = "A student row is invalid.";
            continue;
        }
        $name = trim($st["name"] ?? "");
        if ($name === "") {
            $skipped++;
            $errors[] = "A student row is missing a name.";
            continue;
        }
        $phone = trim((string)($st["phone"] ?? ""));
        $nameKey = normalizeStudentIdentityName($name);
        $phoneKey = normalizeStudentIdentityPhone($phone);
        $identityKey = ($nameKey !== '' && $phoneKey !== '')
            ? hash('sha256', $nameKey . '||' . $phoneKey)
            : null;
        if ($identityKey !== null && isset($seenIdentityKeys[$identityKey])) {
            $skipped++;
            continue;
        }

        $identityMatches = findStudentIdentityMatches($pdo, $name, $phone);
        if (count($identityMatches) > 1) {
            foreach ($identityMatches as $candidate) {
                recordStudentIdentityReview(
                    $pdo,
                    $candidate,
                    $name,
                    $phone,
                    'bulk_student_import',
                    'Multiple existing records have the same normalized name and phone; verify the canonical Student ID.'
                );
            }
            $skipped++;
            $errors[] = "Student '{$name}' matches multiple existing records and needs admin verification.";
            continue;
        }
        if (count($identityMatches) === 1) {
            $candidate = $identityMatches[0];
            if ($identityKey !== null) {
                $pdo->prepare("
                    INSERT IGNORE INTO student_identity_keys (identity_key, student_record_id, student_id)
                    VALUES (?, ?, ?)
                ")->execute([$identityKey, (int)$candidate['id'], $candidate['student_id']]);
                $seenIdentityKeys[$identityKey] = true;
            }
            $skipped++;
            continue;
        }

        $nameCandidates = findStudentNameCandidates($pdo, $name);
        if ($nameCandidates) {
            foreach ($nameCandidates as $candidate) {
                recordStudentIdentityReview(
                    $pdo,
                    $candidate,
                    $name,
                    $phone,
                    'bulk_student_import',
                    'A similar name exists with different or missing phone information; verify before creating another record.'
                );
            }
            $skipped++;
            $errors[] = "Student '{$name}' has a possible identity match that needs admin verification.";
            continue;
        }

        $studentId = trim($st["studentId"] ?? "");
        if ($studentId === "" || strtolower($studentId) === "autofilled") {
            $studentId = generateNextStudentId($pdo);
        }
        try {
            $existingStudent->execute([$studentId]);
            if ($existingStudent->fetchColumn() !== false) {
                $skipped++;
                continue;
            }
            if ($identityKey !== null) {
                $pdo->prepare("
                    INSERT IGNORE INTO student_identity_keys (identity_key, student_record_id, student_id)
                    VALUES (?, NULL, NULL)
                ")->execute([$identityKey]);
                $identityLock = $pdo->prepare("
                    SELECT student_record_id
                    FROM student_identity_keys
                    WHERE identity_key = ?
                    FOR UPDATE
                ");
                $identityLock->execute([$identityKey]);
                $identityOwner = $identityLock->fetchColumn();
                if ($identityOwner !== false && $identityOwner !== null) {
                    $seenIdentityKeys[$identityKey] = true;
                    $skipped++;
                    continue;
                }
            }
            $insertStudent->execute([$studentId, $name, $st["guardianName"] ?? "", $phone, $st["email"] ?? "", $st["remarks"] ?? "", $now, $now]);
            if ($identityKey !== null) {
                $pdo->prepare("
                    UPDATE student_identity_keys
                    SET student_record_id = ?, student_id = ?
                    WHERE identity_key = ? AND student_record_id IS NULL
                ")->execute([(int)$pdo->lastInsertId(), $studentId, $identityKey]);
                $seenIdentityKeys[$identityKey] = true;
            }
            $success++;
        } catch (Exception $e) {
            error_log("Student import failed for {$studentId}: " . $e->getMessage());
            if ($identityKey !== null) {
                $pdo->prepare("
                    DELETE FROM student_identity_keys
                    WHERE identity_key = ? AND student_record_id IS NULL
                ")->execute([$identityKey]);
            }
            $skipped++;
            $errors[] = "Unable to import student {$studentId}; existing records were not modified.";
        }
    }
    $pdo->commit();
    echo json_encode([
        "message" => "Imported {$success} students; skipped {$skipped}.",
        "successCount" => $success,
        "skippedCount" => $skipped,
        "errors" => $errors
    ]);
}

