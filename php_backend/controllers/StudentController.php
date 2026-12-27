<?php

require_once __DIR__ . '/../helpers/StudentIdentity.php';
require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
function normalizeStudent($row) {
    return [
        "id" => (int)$row["id"],
        "studentId" => $row["student_id"],
        "name" => $row["name"],
        "guardianName" => $row["guardian_name"],
        "phone" => $row["phone"],
        "altPhone" => $row["alt_phone"] ?? null,
        "email" => $row["email"],
        "dob" => $row["dob"] ?? null,
        "gender" => $row["gender"] ?? null,
        "qualification" => $row["qualification"] ?? null,
        "address" => $row["address"] ?? null,
        "admissionRef" => $row["admission_ref"] ?? null,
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

function isTeacherScopedStudentUser($user) {
    if (!is_array($user)) return false;
    $role = strtolower(trim((string)($user['role'] ?? '')));
    if ($role === 'admin') return false;
    $roles = array_map('strtolower', is_array($user['roles'] ?? null) ? $user['roles'] : [$role]);
    if (in_array('admin', $roles, true) || in_array('counselor', $roles, true) || in_array('accountant', $roles, true)) {
        return false;
    }
    return in_array('teacher', $roles, true) || in_array('faculty', $roles, true);
}

function getStudents($pdo, $user = null) {
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureEnrollmentFeeCompletedColumns($pdo);
    require_once __DIR__ . '/BatchController.php';
    ensureBatchesTable($pdo);
    require_once __DIR__ . '/FeeController.php';
    ensureFeesTable($pdo);
    ensureStudentInstallmentsTable($pdo);

    $isTeacherScoped = isTeacherScopedStudentUser($user);
    $teacherUid = $isTeacherScoped ? (int)($user['sub'] ?? 0) : 0;
    if ($isTeacherScoped) {
        $stuStmt = $pdo->prepare("
            SELECT DISTINCT s.*
            FROM students s
            LEFT JOIN enrollments e ON LOWER(TRIM(e.student_id)) = LOWER(TRIM(s.student_id))
            LEFT JOIN enrollment_schedule_assignments esa ON esa.enrollment_record_id = e.id
            LEFT JOIN institute_batches eb ON eb.id = e.batch_id
            LEFT JOIN student_batch_assignments sba ON sba.student_record_id = s.id
            LEFT JOIN institute_batches sb ON sb.id = sba.batch_id
            WHERE esa.faculty_id = ?
               OR eb.instructor_id = ?
               OR sb.instructor_id = ?
            ORDER BY s.created_at DESC
        ");
        $stuStmt->execute([$teacherUid, $teacherUid, $teacherUid]);
        $students = $stuStmt->fetchAll(PDO::FETCH_ASSOC);
    } else {
        $students = $pdo->query("SELECT * FROM students ORDER BY created_at DESC")->fetchAll(PDO::FETCH_ASSOC);
    }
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

    $sidByRecordId = [];
    foreach ($students as $studentRow) {
        $sidKey = strtolower(trim((string)($studentRow["student_id"] ?? "")));
        if ($sidKey !== "") {
            $sidByRecordId[(string)$studentRow["id"]] = $sidKey;
        }
    }

    $enrFeeStats = [];
    try {
        $enrStatsRows = $pdo->query("
            SELECT LOWER(TRIM(student_id)) AS sid,
                   COALESCE(NULLIF(TRIM(status), ''), 'Active') AS status,
                   COALESCE(fee_completed, 0) AS fee_completed,
                   COALESCE(balance, 0) AS balance,
                   COALESCE(fee_due, 0) AS fee_due,
                   fee_completed_at,
                   fee_completed_by,
                   fee_completed_note
            FROM enrollments
            ORDER BY COALESCE(fee_completed_at, updated_at, created_at) DESC, id DESC
        ")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($enrStatsRows as $erow) {
            $sidKey = trim((string)($erow["sid"] ?? ""));
            if ($sidKey === "") continue;
            if (!isset($enrFeeStats[$sidKey])) {
                $enrFeeStats[$sidKey] = [
                    "activeCount" => 0,
                    "activeCompletedCount" => 0,
                    "totalCount" => 0,
                    "allCompletedCount" => 0,
                    "uncompletedBalanceSum" => 0.0,
                    "hasReopenedNote" => false,
                    "feeCompletedAt" => null,
                    "feeCompletedBy" => null,
                    "feeCompletedNote" => null,
                ];
            }
            $isActiveEnr = strtolower(trim((string)($erow["status"] ?? "Active"))) === "active";
            $isDone = (int)($erow["fee_completed"] ?? 0) === 1;
            $erowNote = (string)($erow["fee_completed_note"] ?? "");
            if (stripos($erowNote, "reopen") !== false) {
                $enrFeeStats[$sidKey]["hasReopenedNote"] = true;
            }
            $enrFeeStats[$sidKey]["totalCount"]++;
            if ($isDone) {
                $enrFeeStats[$sidKey]["allCompletedCount"]++;
                if ($enrFeeStats[$sidKey]["feeCompletedAt"] === null && !empty($erow["fee_completed_at"])) {
                    $enrFeeStats[$sidKey]["feeCompletedAt"] = $erow["fee_completed_at"];
                    $enrFeeStats[$sidKey]["feeCompletedBy"] = $erow["fee_completed_by"] ?? null;
                    $enrFeeStats[$sidKey]["feeCompletedNote"] = $erow["fee_completed_note"] ?? null;
                } elseif ($enrFeeStats[$sidKey]["feeCompletedBy"] === null && !empty($erow["fee_completed_by"])) {
                    $enrFeeStats[$sidKey]["feeCompletedBy"] = $erow["fee_completed_by"];
                    $enrFeeStats[$sidKey]["feeCompletedNote"] = $erow["fee_completed_note"] ?? null;
                }
            }
            if ($isActiveEnr) {
                $enrFeeStats[$sidKey]["activeCount"]++;
                if ($isDone) {
                    $enrFeeStats[$sidKey]["activeCompletedCount"]++;
                } else {
                    $enrFeeStats[$sidKey]["uncompletedBalanceSum"] += max(0.0, (float)($erow["balance"] ?? 0));
                }
            }
        }
    } catch (Exception $e) {}

    $paidTotalsBySid = [];
    $paymentCountBySid = [];
    try {
        $feeRows = $pdo->query("SELECT student_id, enquiry_id, amount FROM fees WHERE COALESCE(is_deleted, 0) = 0 AND (status IS NULL OR LOWER(status) <> 'cancelled')")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($feeRows as $frow) {
            $sidKey = strtolower(trim((string)($frow["student_id"] ?? "")));
            if ($sidKey === "" && !empty($frow["enquiry_id"])) {
                $sidKey = $sidByRecordId[(string)$frow["enquiry_id"]] ?? "";
            }
            if ($sidKey === "") continue;
            $paidTotalsBySid[$sidKey] = ($paidTotalsBySid[$sidKey] ?? 0.0) + (float)($frow["amount"] ?? 0);
            $paymentCountBySid[$sidKey] = ($paymentCountBySid[$sidKey] ?? 0) + 1;
        }
    } catch (Exception $e) {}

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
        $sidKey = strtolower(trim((string)($student["student_id"] ?? "")));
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

        $stats = $enrFeeStats[$sidKey] ?? [
            "activeCount" => 0,
            "activeCompletedCount" => 0,
            "totalCount" => 0,
            "allCompletedCount" => 0,
            "feeCompletedAt" => null,
            "feeCompletedBy" => null,
            "feeCompletedNote" => null,
        ];
        $activeEnrCount = (int)$stats["activeCount"];
        $activeFeeDoneCount = (int)$stats["activeCompletedCount"];
        $totalEnrCount = (int)$stats["totalCount"];
        $allFeeDoneCount = (int)$stats["allCompletedCount"];
        $paidTotalVal = (float)($paidTotalsBySid[$sidKey] ?? 0.0);
        $stuBalVal = (float)($student["balance"] ?? 0.0);
        $stuTotalFeesVal = (float)($student["total_fees"] ?? 0.0);
        $hasSettledZeroBalance = ($stuBalVal <= 0.0)
            && ((float)($stats["uncompletedBalanceSum"] ?? 0.0) <= 0.0)
            && ($paidTotalVal > 0.0 || $stuTotalFeesVal > 0.0)
            && empty($stats["hasReopenedNote"]);

        $isFeeCompleted = $activeEnrCount > 0
            ? ($activeFeeDoneCount >= $activeEnrCount || $hasSettledZeroBalance)
            : ($totalEnrCount > 0 && ($allFeeDoneCount >= $totalEnrCount || $hasSettledZeroBalance));

        $normalized = normalizeStudent($student);
        $normalized["feeCompleted"] = $isFeeCompleted;
        $normalized["activeEnrollmentsCount"] = $activeEnrCount;
        $normalized["feeCompletedCount"] = $isFeeCompleted && $activeEnrCount > 0 ? $activeEnrCount : ($activeEnrCount > 0 ? $activeFeeDoneCount : $allFeeDoneCount);
        $normalized["feeCompletedAt"] = $isFeeCompleted ? $stats["feeCompletedAt"] : null;
        $normalized["feeCompletedBy"] = $isFeeCompleted ? $stats["feeCompletedBy"] : null;
        $normalized["feeCompletedNote"] = $isFeeCompleted ? ($stats["feeCompletedNote"] ?: ($hasSettledZeroBalance ? "Auto-completed (balance settled)" : null)) : null;
        $normalized["totalPaid"] = round((float)($paidTotalsBySid[$sidKey] ?? 0.0), 2);
        $normalized["paymentCount"] = (int)($paymentCountBySid[$sidKey] ?? 0);
        $normalized["assignedBatch"] = count($matches) === 1 ? normalizeStudentBatch($matches[0]) : null;
        $normalized["batchAssignmentConflict"] = !$hasExplicitAssignment && count($matches) > 1;
        $normalized["batchAssignmentExplicit"] = $hasExplicitAssignment;
        $normalized["identityReview"] = !empty($identityReviews[$recordId]);
        $normalized["identityReviewReason"] = implode(' ', array_unique($identityReviews[$recordId] ?? []));
        if ($isTeacherScoped) {
            unset(
                $normalized["balance"],
                $normalized["totalFees"],
                $normalized["totalPaid"],
                $normalized["paymentCount"],
                $normalized["feeCompleted"],
                $normalized["feeCompletedCount"],
                $normalized["feeCompletedAt"],
                $normalized["feeCompletedBy"],
                $normalized["feeCompletedNote"]
            );
        }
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

function ensureStudentExtendedColumns($pdo) {
    static $checked = false;
    if ($checked) return;
    $checked = true;

    $colsToAdd = [
        "alt_phone"     => "VARCHAR(40) DEFAULT NULL",
        "dob"           => "DATE DEFAULT NULL",
        "gender"        => "VARCHAR(30) DEFAULT NULL",
        "qualification" => "VARCHAR(120) DEFAULT NULL",
        "address"       => "TEXT DEFAULT NULL",
        "admission_ref" => "VARCHAR(40) DEFAULT NULL"
    ];
    $existing = [];
    try {
        $res = $pdo->query("SHOW COLUMNS FROM students");
        while ($col = $res->fetch(PDO::FETCH_ASSOC)) {
            $existing[] = strtolower((string)$col["Field"]);
        }
    } catch (Exception $e) {
        return;
    }

    foreach ($colsToAdd as $col => $def) {
        if (!in_array(strtolower($col), $existing, true)) {
            try {
                $pdo->exec("ALTER TABLE students ADD COLUMN $col $def");
            } catch (Exception $e) {}
        }
    }

    // One-time safe backfill for legacy online-admission approvals where fields were concatenated into remarks
    try {
        $legacyRows = $pdo->query("
            SELECT id, student_id, remarks, alt_phone, dob, gender, qualification, address, admission_ref
            FROM students
            WHERE admission_ref IS NULL
              AND remarks LIKE 'Online Admission Ref:%'
        ")->fetchAll(PDO::FETCH_ASSOC);

        if (!empty($legacyRows)) {
            $hasAppTable = false;
            try {
                $pdo->query("SELECT 1 FROM admission_applications LIMIT 1");
                $hasAppTable = true;
            } catch (Exception $e) {}

            $findByStu = $hasAppTable
                ? $pdo->prepare("SELECT application_ref, alt_phone, dob, gender, qualification, address, review_notes FROM admission_applications WHERE approved_student_id = ? LIMIT 1")
                : null;
            $findByRef = $hasAppTable
                ? $pdo->prepare("SELECT application_ref, alt_phone, dob, gender, qualification, address, review_notes FROM admission_applications WHERE application_ref = ? LIMIT 1")
                : null;
            $updStmt = $pdo->prepare("
                UPDATE students
                SET alt_phone = ?,
                    dob = ?,
                    gender = ?,
                    qualification = ?,
                    address = ?,
                    admission_ref = ?,
                    remarks = ?
                WHERE id = ?
            ");

            foreach ($legacyRows as $srow) {
                $remText = (string)($srow["remarks"] ?? "");
                $parsedRef = null;
                if (preg_match('/Online Admission Ref:\s*([A-Za-z0-9\-]+)/i', $remText, $m)) {
                    $parsedRef = trim($m[1]);
                }

                $app = null;
                if ($findByStu && !empty($srow["student_id"])) {
                    $findByStu->execute([$srow["student_id"]]);
                    $app = $findByStu->fetch(PDO::FETCH_ASSOC) ?: null;
                }
                if (!$app && $findByRef && $parsedRef) {
                    $findByRef->execute([$parsedRef]);
                    $app = $findByRef->fetch(PDO::FETCH_ASSOC) ?: null;
                }

                $parsedQual = null;
                if (preg_match('/(?:^|\|)\s*Qual:\s*([^|]+)/i', $remText, $qm)) {
                    $parsedQual = trim($qm[1]);
                }
                $parsedAddr = null;
                if (preg_match('/(?:^|\|)\s*Address:\s*(.+)$/i', $remText, $am)) {
                    $parsedAddr = trim($am[1]);
                }

                $nextAltPhone = trim((string)($srow["alt_phone"] ?? "")) ?: trim((string)($app["alt_phone"] ?? ""));
                $nextDob = trim((string)($srow["dob"] ?? "")) ?: trim((string)($app["dob"] ?? ""));
                $nextGender = trim((string)($srow["gender"] ?? "")) ?: trim((string)($app["gender"] ?? ""));
                $nextQual = trim((string)($srow["qualification"] ?? "")) ?: (trim((string)($app["qualification"] ?? "")) ?: ($parsedQual ?? ""));
                $nextAddress = trim((string)($srow["address"] ?? "")) ?: (trim((string)($app["address"] ?? "")) ?: ($parsedAddr ?? ""));
                $nextRef = trim((string)($app["application_ref"] ?? "")) ?: ($parsedRef ?? "");
                $cleanRemarks = trim((string)($app["review_notes"] ?? ""));

                $updStmt->execute([
                    $nextAltPhone !== "" ? $nextAltPhone : null,
                    $nextDob !== "" ? $nextDob : null,
                    $nextGender !== "" ? $nextGender : null,
                    $nextQual !== "" ? $nextQual : null,
                    $nextAddress !== "" ? $nextAddress : null,
                    $nextRef !== "" ? $nextRef : null,
                    $cleanRemarks,
                    (int)$srow["id"]
                ]);
            }
        }
    } catch (Exception $e) {}
}

function ensureEnrollmentFeeCompletedColumns($pdo) {
    static $checked = false;
    if ($checked) return;
    $checked = true;
    $colsToAdd = [
        "fee_completed"      => "TINYINT(1) NOT NULL DEFAULT 0",
        "fee_completed_at"   => "DATETIME DEFAULT NULL",
        "fee_completed_by"   => "VARCHAR(255) DEFAULT NULL",
        "fee_completed_note" => "TEXT DEFAULT NULL"
    ];
    $existing = [];
    try {
        $res = $pdo->query("SHOW COLUMNS FROM enrollments");
        while ($col = $res->fetch(PDO::FETCH_ASSOC)) {
            $existing[] = strtolower((string)$col["Field"]);
        }
    } catch (Exception $e) {
        return;
    }
    foreach ($colsToAdd as $col => $def) {
        if (!in_array(strtolower($col), $existing, true)) {
            try {
                $pdo->exec("ALTER TABLE enrollments ADD COLUMN $col $def");
            } catch (Exception $e) {}
        }
    }
}

function ensureStudentsAndEnrollmentsTables($pdo) {
    static $checked = false;
    if ($checked) return;
    $checked = true;

    $stamp = rtrim(sys_get_temp_dir(), '/\\') . '/lbsti_stu_enr_schema_' . md5(__DIR__) . '.stamp';
    if (@is_file($stamp) && (time() - (int)@filemtime($stamp)) < 3600) {
        return;
    }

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

    // Inspect existing columns once before issuing any ALTER TABLE (eliminates blind metadata locks)
    $existingStu = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM students")->fetchAll(PDO::FETCH_ASSOC) as $c) {
            $existingStu[] = strtolower((string)$c['Field']);
        }
    } catch (Exception $e) {}
    $studentCols = [
        "status"     => "VARCHAR(20) NOT NULL DEFAULT 'Active'",
        "balance"    => "DECIMAL(12,2) DEFAULT 0",
        "total_fees" => "DECIMAL(12,2) DEFAULT 0"
    ];
    foreach ($studentCols as $col => $def) {
        if (!in_array(strtolower($col), $existingStu, true)) {
            try { $pdo->exec("ALTER TABLE students ADD COLUMN $col $def"); } catch (Exception $e) {}
        }
    }

    $existingEnr = [];
    try {
        foreach ($pdo->query("SHOW COLUMNS FROM enrollments")->fetchAll(PDO::FETCH_ASSOC) as $c) {
            $existingEnr[] = strtolower((string)$c['Field']);
        }
    } catch (Exception $e) {}
    $enrCols = [
        "balance" => "DECIMAL(12,2) DEFAULT 0",
        "fee_due" => "DECIMAL(12,2) DEFAULT 0",
        "batch_id" => "BIGINT UNSIGNED DEFAULT NULL",
        "course_id" => "BIGINT UNSIGNED DEFAULT NULL"
    ];
    foreach ($enrCols as $col => $def) {
        if (!in_array(strtolower($col), $existingEnr, true)) {
            try { $pdo->exec("ALTER TABLE enrollments ADD COLUMN $col $def"); } catch (Exception $e) {}
        }
    }
    ensureStudentExtendedColumns($pdo);
    ensureEnrollmentFeeCompletedColumns($pdo);
    @touch($stamp);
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

function validateStudentPhonePhp($phone) {
    $digits = preg_replace('/\D+/', '', (string)$phone);
    if (strlen($digits) === 12 && strpos($digits, '91') === 0) {
        $digits = substr($digits, 2);
    }
    if (strlen($digits) !== 10 || !preg_match('/^[6-9]\d{9}$/', $digits)) {
        return ['valid' => false, 'phone' => '', 'error' => 'Please enter a valid 10-digit Indian mobile number starting with 6–9.'];
    }
    if (preg_match('/^(\d)\1{9}$/', $digits)
        || preg_match('/^(\d{2})\1{4}$/', $digits)
        || in_array($digits, ['9876543210', '9876543223', '9999999999', '9898989898', '9123456789', '9000000000'], true)) {
        return ['valid' => false, 'phone' => '', 'error' => 'Placeholder mobile numbers are not allowed. Please enter the student\'s real mobile number.'];
    }
    return ['valid' => true, 'phone' => $digits, 'error' => ''];
}

function validateStudentEmailPhp($email) {
    $trimmed = trim((string)$email);
    if ($trimmed === '') return ['valid' => true, 'email' => '', 'error' => ''];
    if (!filter_var($trimmed, FILTER_VALIDATE_EMAIL)) {
        return ['valid' => false, 'email' => '', 'error' => 'Please enter a valid email address (or leave Email blank).'];
    }
    return ['valid' => true, 'email' => $trimmed, 'error' => ''];
}

function createStudent($pdo, $body) {
    ensureStudentsAndEnrollmentsTables($pdo);

    $name = trim($body["name"] ?? "");
    $guardianName = trim($body["guardianName"] ?? "");
    $phone = trim($body["phone"] ?? "");
    $altPhone = trim((string)($body["altPhone"] ?? ($body["alt_phone"] ?? "")));
    $email = trim($body["email"] ?? "");
    $dob = trim((string)($body["dob"] ?? ""));
    $gender = trim((string)($body["gender"] ?? ""));
    $qualification = trim((string)($body["qualification"] ?? ""));
    $address = trim((string)($body["address"] ?? ""));
    $admissionRef = trim((string)($body["admissionRef"] ?? ($body["admission_ref"] ?? "")));
    $remarks = trim($body["remarks"] ?? "");
    $course = trim($body["course"] ?? ($body["courseSelection"] ?? ""));
    $rawStudentId = trim($body["studentId"] ?? "");

    if (!$name) {
        http_response_code(400);
        die(json_encode(["error" => true, "message" => "Student Name is required."]));
    }

    $phoneCheck = validateStudentPhonePhp($phone);
    if (!$phoneCheck['valid']) {
        http_response_code(400);
        echo json_encode(["error" => true, "field" => "phone", "message" => $phoneCheck['error']]);
        return;
    }
    $phone = $phoneCheck['phone'];

    $emailCheck = validateStudentEmailPhp($email);
    if (!$emailCheck['valid']) {
        http_response_code(400);
        echo json_encode(["error" => true, "field" => "email", "message" => $emailCheck['error']]);
        return;
    }
    $email = $emailCheck['email'];

    // Require faculty assignment for new active student enrollments (historical records untouched)
    if ($course !== '') {
        $reqFacultyId = (int)($body['facultyId'] ?? ($body['assignedFacultyId'] ?? 0));
        $reqBatchForFac = (int)($body['batchId'] ?? ($body['batchRecordId'] ?? 0));
        if ($reqFacultyId <= 0 && $reqBatchForFac > 0) {
            try {
                $bfStmt = $pdo->prepare("SELECT instructor_id FROM institute_batches WHERE id = ? LIMIT 1");
                $bfStmt->execute([$reqBatchForFac]);
                $reqFacultyId = (int)($bfStmt->fetchColumn() ?: 0);
            } catch (Exception $e) {}
        }
        if ($reqFacultyId <= 0) {
            http_response_code(400);
            echo json_encode(["error" => true, "field" => "facultyId", "message" => "Faculty assignment is required for active student enrollments."]);
            return;
        }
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
            $reqBatchId = !empty($body['batchId']) ? (int)$body['batchId'] : (!empty($body['batchRecordId']) ? (int)$body['batchRecordId'] : 0);
            // Check if student already has an active enrollment in this exact course or same course+batch
            $chkEnr = $pdo->prepare("
                SELECT * FROM enrollments
                WHERE student_id = ?
                  AND LOWER(TRIM(course)) = ?
                  AND LOWER(TRIM(COALESCE(status, 'Active'))) NOT IN ('dropped', 'archived')
                LIMIT 1
            ");
            $chkEnr->execute([$existingStudentId, strtolower($course)]);
            $existingEnrollment = $chkEnr->fetch();
            if (!$existingEnrollment && $reqBatchId > 0) {
                $chkBatch = $pdo->prepare("
                    SELECT * FROM enrollments
                    WHERE student_id = ?
                      AND batch_id = ?
                      AND LOWER(TRIM(COALESCE(status, 'Active'))) NOT IN ('dropped', 'archived')
                    LIMIT 1
                ");
                $chkBatch->execute([$existingStudentId, $reqBatchId]);
                $existingEnrollment = $chkBatch->fetch();
            }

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
            $resolverPath = __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
            if (file_exists($resolverPath)) {
                require_once $resolverPath;
            }
            try {
                $resolvedCourse = function_exists('resolveCourseRecord')
                    ? resolveCourseRecord($pdo, $course, $body['courseId'] ?? null)
                    : null;
                $resolvedCourseId = $resolvedCourse ? (int)$resolvedCourse['id'] : null;
                $insertEnr = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, course_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Active', ?, ?)");
                $insertEnr->execute([$newEnrId, $existingStudentId, $doa, $course, $resolvedCourseId, $now, $now]);
                $newEnrRecordId = (int)$pdo->lastInsertId();

                if (function_exists('syncEnrollmentToBatch')) {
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

                if (!empty($remarks) && $remarks !== ($matchedStudent['remarks'] ?? '')) {
                    $mergedRemarks = trim(($matchedStudent['remarks'] ? $matchedStudent['remarks'] . " | " : "") . $remarks);
                    $upd = $pdo->prepare("UPDATE students SET remarks = ?, updated_at = ? WHERE id = ?");
                    $upd->execute([$mergedRemarks, $now, $matchedStudent['id']]);
                }

                http_response_code(200);
                $res = normalizeStudent($matchedStudent);
                $res["isExistingStudent"] = true;
                $res["enrollmentId"] = $newEnrId;
                $res["message"] = "Added new course enrollment ($course) under existing student ID: $existingStudentId.";
                echo json_encode($res);
                exit();
            } catch (Throwable $e) {
                error_log('Existing student enrollment failed: ' . $e->getMessage());
                http_response_code(500);
                echo json_encode([
                    "error" => true,
                    "message" => "Unable to enroll existing student in '{$course}': " . $e->getMessage()
                ]);
                exit();
            }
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
    $stmt = $pdo->prepare("
        INSERT INTO students (
            student_id, name, guardian_name, phone, alt_phone, email,
            dob, gender, qualification, address, admission_ref,
            remarks, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ");
    $stmt->execute([
        $finalStudentId,
        $name,
        $guardianName,
        $phone,
        $altPhone !== '' ? $altPhone : null,
        $email,
        $dob !== '' ? $dob : null,
        $gender !== '' ? $gender : null,
        $qualification !== '' ? $qualification : null,
        $address !== '' ? $address : null,
        $admissionRef !== '' ? $admissionRef : null,
        $remarks,
        $now,
        $now
    ]);
    $newDbId = $pdo->lastInsertId();

    // Create enrollment for the course if selected
    if (!empty($course)) {
        try {
            $newEnrId = generateNextEnrollmentId($pdo);
            $doa = !empty($body["enrollmentDate"]) ? $body["enrollmentDate"] : (!empty($body["doa"]) ? $body["doa"] : date("Y-m-d"));
            $resolverPath = __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
            if (file_exists($resolverPath)) {
                require_once $resolverPath;
            }
            $resolvedCourse = function_exists('resolveCourseRecord')
                ? resolveCourseRecord($pdo, $course, $body['courseId'] ?? null)
                : null;
            $resolvedCourseId = $resolvedCourse ? (int)$resolvedCourse['id'] : null;
            $insertEnr = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, course_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Active', ?, ?)");
            $insertEnr->execute([$newEnrId, $finalStudentId, $doa, $course, $resolvedCourseId, $now, $now]);
            $newEnrRecordId = (int)$pdo->lastInsertId();

            if (function_exists('syncEnrollmentToBatch')) {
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
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            error_log('New student enrollment creation failed: ' . $e->getMessage());
            http_response_code(500);
            echo json_encode([
                "error" => true,
                "message" => "Unable to create course enrollment: " . $e->getMessage()
            ]);
            exit();
        }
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
    if (array_key_exists("phone", $body)) {
        $phoneCheck = validateStudentPhonePhp($body["phone"]);
        if (!$phoneCheck['valid']) {
            http_response_code(400);
            echo json_encode(["error" => true, "field" => "phone", "message" => $phoneCheck['error']]);
            return;
        }
        $body["phone"] = $phoneCheck['phone'];
    }
    if (array_key_exists("email", $body)) {
        $emailCheck = validateStudentEmailPhp($body["email"]);
        if (!$emailCheck['valid']) {
            http_response_code(400);
            echo json_encode(["error" => true, "field" => "email", "message" => $emailCheck['error']]);
            return;
        }
        $body["email"] = $emailCheck['email'];
    }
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
        "altPhone" => "alt_phone",
        "email" => "email",
        "dob" => "dob",
        "gender" => "gender",
        "qualification" => "qualification",
        "address" => "address",
        "admissionRef" => "admission_ref",
        "remarks" => "remarks",
        "status" => "status",
        "balance" => "balance",
        "totalFees" => "total_fees"
    ];
    foreach ($fields as $jsonKey => $dbKey) {
        if (array_key_exists($jsonKey, $body)) {
            $val = $body[$jsonKey];
            if (in_array($dbKey, ["dob", "alt_phone", "gender", "qualification", "address", "admission_ref"], true) && trim((string)$val) === "") {
                $val = null;
            }
            $updates[] = "$dbKey = ?";
            $params[] = $val;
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

function derivePaymentParticularsLabel($row, $receiptDetails) {
    $labelMap = [
        "registrationFee"   => "Registration Fee",
        "maintenanceCharge" => "Maintenance Charge",
        "enrollmentFee"     => "Enrollment Fee",
        "reinstatementFee"  => "Re-instatement Fee",
        "lateFee"           => "Late Fee",
        "extraCourseware"   => "Extra Courseware",
        "others"            => "Others"
    ];
    $othersDesc = trim((string)($row["others_description"] ?? ($receiptDetails["othersDescription"] ?? "")));
    $parts = [];
    if (is_array($receiptDetails) && !empty($receiptDetails["items"]) && is_array($receiptDetails["items"])) {
        foreach ($receiptDetails["items"] as $key => $item) {
            if (!is_array($item)) continue;
            $sum = (float)($item["cash"] ?? 0) + (float)($item["cheque"] ?? 0) + (float)($item["online"] ?? 0);
            if ($sum > 0) {
                $baseLabel = $labelMap[$key] ?? ucfirst((string)$key);
                if ($key === "others" && $othersDesc !== "") {
                    $baseLabel .= " (" . $othersDesc . ")";
                }
                $parts[] = $baseLabel;
            }
        }
    }
    if (!empty($parts)) {
        return implode(", ", $parts);
    }
    if ($othersDesc !== "") return $othersDesc;
    if (!empty($row["billing_month"])) return "Monthly Fee (" . $row["billing_month"] . ")";
    return "Course Fee";
}

function getStudentFeeLedger($pdo, $studentIdentifier) {
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureEnrollmentFeeCompletedColumns($pdo);
    require_once __DIR__ . '/BatchController.php';
    ensureBatchesTable($pdo);
    require_once __DIR__ . '/CourseContentController.php';
    ensureCourseContentTables($pdo);
    require_once __DIR__ . '/FeeController.php';
    ensureFeesTable($pdo);
    ensureStudentInstallmentsTable($pdo);

    $identifier = urldecode(trim((string)$studentIdentifier));
    if ($identifier === "") {
        http_response_code(400);
        echo json_encode(["message" => "Student ID is required."]);
        return;
    }

    $studentStmt = $pdo->prepare("SELECT * FROM students WHERE student_id = ? LIMIT 1");
    $studentStmt->execute([$identifier]);
    $studentRow = $studentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$studentRow) {
        $studentFallback = $pdo->prepare("SELECT * FROM students WHERE student_id = ? LIMIT 1");
        $studentFallback->execute([strtoupper($identifier)]);
        $studentRow = $studentFallback->fetch(PDO::FETCH_ASSOC);
    }
    if (!$studentRow && is_numeric($identifier)) {
        $studentByIdStmt = $pdo->prepare("SELECT * FROM students WHERE id = ? LIMIT 1");
        $studentByIdStmt->execute([(int)$identifier]);
        $studentRow = $studentByIdStmt->fetch(PDO::FETCH_ASSOC);
    }

    if (!$studentRow) {
        http_response_code(404);
        echo json_encode(["message" => "Student not found."]);
        return;
    }

    $studentRecordId = (int)$studentRow["id"];
    $studentIdStr = trim((string)$studentRow["student_id"]);

    // Fixed indexed query #2: enrollments + course + batch + faculty in one JOIN (no correlated subquery)
    $enrStmt = $pdo->prepare("
        SELECT e.*,
               c.id AS resolved_course_id,
               c.code AS resolved_course_code,
               COALESCE(a.faculty_id, b.instructor_id) AS assigned_faculty_id,
               COALESCE(a.batch_time, b.batch_time) AS assigned_batch_time,
               COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, NULLIF(TRIM(bu.full_name), ''), bu.username) AS assigned_faculty_name,
               b.batch_code
        FROM enrollments e
        LEFT JOIN courses c ON c.id = e.course_id
        LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
        LEFT JOIN portal_users u ON u.id = a.faculty_id
        LEFT JOIN institute_batches b ON b.id = e.batch_id
        LEFT JOIN portal_users bu ON bu.id = b.instructor_id
        WHERE e.student_id = ?
        ORDER BY e.doa DESC, e.id DESC
    ");
    $enrStmt->execute([$studentIdStr]);
    $rawEnrollments = $enrStmt->fetchAll(PDO::FETCH_ASSOC);

    // Fixed indexed query #3: payments via index-friendly student_id OR enquiry_id
    $feeStmt = $pdo->prepare("
        SELECT *
        FROM fees
        WHERE student_id = ? OR enquiry_id = ?
        ORDER BY payment_date DESC, id DESC
    ");
    $feeStmt->execute([$studentIdStr, $studentRecordId]);
    $rawFees = $feeStmt->fetchAll(PDO::FETCH_ASSOC);

    $paymentsOut = [];
    $voidedPaymentsOut = [];
    $totalPaid = 0.0;
    $lastPaymentDate = null;

    foreach ($rawFees as $frow) {
        $receiptDetails = null;
        if (!empty($frow["receipt_details"])) {
            $decoded = json_decode($frow["receipt_details"], true);
            if (json_last_error() === JSON_ERROR_NONE && is_array($decoded)) {
                $receiptDetails = $decoded;
            }
        }
        $isVoided = (int)($frow["is_deleted"] ?? 0) === 1 || strtolower(trim((string)($frow["status"] ?? ""))) === "cancelled";
        $amountVal = (float)($frow["amount"] ?? 0);
        $payDate = $frow["payment_date"] ?? "";
        $yearStr = $payDate ? substr($payDate, 0, 4) : date("Y");
        $receiptNo = !empty($frow["receipt_number"])
            ? $frow["receipt_number"]
            : ("LBSTI-" . $yearStr . "-" . str_pad((string)$frow["id"], 6, "0", STR_PAD_LEFT));
        $particulars = derivePaymentParticularsLabel($frow, $receiptDetails);

        $item = [
            "id" => (int)$frow["id"],
            "enquiryId" => (int)($frow["enquiry_id"] ?? 0),
            "studentId" => $frow["student_id"] ?: $studentIdStr,
            "studentName" => $frow["student_name"] ?: $studentRow["name"],
            "receiptNo" => $receiptNo,
            "receiptNumber" => $frow["receipt_number"] ?? null,
            "paymentDate" => $payDate,
            "course" => $frow["course"] ?: ($receiptDetails["course"] ?? ($receiptDetails["batch"] ?? "")),
            "enrollmentId" => $frow["enrollment_id"] ?? ($receiptDetails["enrollmentId"] ?? null),
            "billingMonth" => $frow["billing_month"] ?? ($receiptDetails["month"] ?? null),
            "amount" => round($amountVal, 2),
            "paymentMode" => $frow["mode"] ?? "Cash",
            "mode" => $frow["mode"] ?? "Cash",
            "particulars" => $particulars,
            "feeType" => $particulars,
            "collectedBy" => $frow["received_by"] ?? "Admin",
            "receivedBy" => $frow["received_by"] ?? "Admin",
            "notes" => $frow["notes"] ?? "",
            "othersDescription" => $frow["others_description"] ?? ($receiptDetails["othersDescription"] ?? ""),
            "transactionId" => $frow["transaction_id"] ?? ($receiptDetails["transactionId"] ?? ""),
            "receiptDetails" => $receiptDetails,
            "status" => $isVoided ? "Cancelled" : ($frow["status"] ?? "Paid"),
            "isDeleted" => $isVoided,
            "cancelledAt" => $frow["cancelled_at"] ?? null,
            "cancelledBy" => $frow["cancelled_by"] ?? null,
            "cancelledReason" => $frow["cancelled_reason"] ?? null,
            "createdAt" => $frow["created_at"] ?? ""
        ];

        if ($isVoided) {
            $voidedPaymentsOut[] = $item;
            continue;
        }
        $totalPaid += $amountVal;
        if ($lastPaymentDate === null && $payDate !== "") {
            $lastPaymentDate = $payDate;
        }
        $paymentsOut[] = $item;
    }

    $enrTotalCount = count($rawEnrollments);
    $enrollmentsOut = [];
    $activeCount = 0;
    $activeCompletedCount = 0;
    $allCompletedCount = 0;
    $sumEnrFees = 0.0;
    $sumActiveBalance = 0.0;
    $studentBalanceVal = (float)($studentRow["balance"] ?? 0);
    $studentTotalFeesVal = (float)($studentRow["total_fees"] ?? 0);
    $nowIst = date("Y-m-d H:i:s");

    foreach ($rawEnrollments as $erow) {
        $statusVal = trim((string)($erow["status"] ?? "")) ?: "Active";
        $isActiveEnr = strtolower($statusVal) === "active";
        $explicitDone = (int)($erow["fee_completed"] ?? 0) === 1;
        $wasReopened = stripos((string)($erow["fee_completed_note"] ?? ""), "reopen") !== false;
        $enrFeeDue = (float)($erow["fee_due"] ?? 0);
        if ($enrFeeDue <= 0 && $enrTotalCount === 1 && $studentTotalFeesVal > 0) {
            $enrFeeDue = $studentTotalFeesVal;
        }
        $rawEnrBalance = (float)($erow["balance"] ?? 0);

        $autoSettled = !$explicitDone && !$wasReopened && (
            ($enrFeeDue > 0 && $rawEnrBalance <= 0) ||
            (($totalPaid > 0 || $studentTotalFeesVal > 0) && $studentBalanceVal <= 0 && $rawEnrBalance <= 0 && ($enrTotalCount === 1 || $studentTotalFeesVal <= $totalPaid))
        );
        $feeDone = $explicitDone || $autoSettled;
        // Read-only GET endpoint: do NOT execute UPDATE enrollments inside a read loop.

        $enrBalance = $feeDone ? 0.0 : $rawEnrBalance;

        if ($isActiveEnr) {
            $activeCount++;
            if ($feeDone) $activeCompletedCount++;
            $sumActiveBalance += $enrBalance;
        }
        if ($feeDone) $allCompletedCount++;
        $sumEnrFees += $enrFeeDue;

        $enrollmentsOut[] = [
            "id" => (int)$erow["id"],
            "enrollmentId" => $erow["enrollment_id"],
            "studentId" => $erow["student_id"],
            "course" => $erow["course"] ?? "",
            "courseCode" => $erow["resolved_course_code"] ?? null,
            "doa" => $erow["doa"] ?? null,
            "batchTime" => $erow["assigned_batch_time"] ?? null,
            "batchCode" => $erow["batch_code"] ?? null,
            "facultyName" => $erow["assigned_faculty_name"] ?? null,
            "status" => ucfirst(strtolower($statusVal)),
            "totalFees" => round($enrFeeDue, 2),
            "balance" => round($enrBalance, 2),
            "feeCompleted" => $feeDone,
            "feeCompletedAt" => $erow["fee_completed_at"] ?? ($autoSettled ? $nowIst : null),
            "feeCompletedBy" => $erow["fee_completed_by"] ?? ($autoSettled ? "System Auto-Sync" : null),
            "feeCompletedNote" => $erow["fee_completed_note"] ?? ($autoSettled ? "Auto-completed (balance settled)" : null)
        ];
    }

    $allFeesCompleted = $activeCount > 0
        ? ($activeCompletedCount >= $activeCount)
        : ($enrTotalCount > 0 && $allCompletedCount >= $enrTotalCount);

    $remainingBalance = $allFeesCompleted ? 0.0 : max($studentBalanceVal, $sumActiveBalance);
    $totalCourseFees = $studentTotalFeesVal;
    if ($totalCourseFees <= 0 && $sumEnrFees > 0) {
        $totalCourseFees = $sumEnrFees;
    }

    $installmentsOut = [];
    try {
        date_default_timezone_set("Asia/Kolkata");
        $todayStr = date("Y-m-d");
        $instStmt = $pdo->prepare("
            SELECT * FROM student_installments
            WHERE student_id = ?
            ORDER BY due_date ASC, installment_no ASC, id ASC
        ");
        $instStmt->execute([$studentIdStr]);
        while ($irow = $instStmt->fetch(PDO::FETCH_ASSOC)) {
            $installmentsOut[] = normalizeInstallment($irow, $todayStr);
        }
    } catch (Exception $e) {}

    $studentNormalized = normalizeStudent($studentRow);
    $studentNormalized["feeCompleted"] = $allFeesCompleted;
    $studentNormalized["activeEnrollmentsCount"] = $activeCount;
    $studentNormalized["feeCompletedCount"] = $activeCount > 0 ? $activeCompletedCount : $allCompletedCount;
    $studentNormalized["totalPaid"] = round($totalPaid, 2);
    $studentNormalized["paymentCount"] = count($paymentsOut);

    echo json_encode([
        "ok" => true,
        "student" => $studentNormalized,
        "enrollments" => $enrollmentsOut,
        "payments" => $paymentsOut,
        "voidedPayments" => $voidedPaymentsOut,
        "installments" => $installmentsOut,
        "summary" => [
            "totalPaid" => round($totalPaid, 2),
            "totalCourseFees" => round($totalCourseFees, 2),
            "remainingBalance" => round($remainingBalance, 2),
            "paymentCount" => count($paymentsOut),
            "lastPaymentDate" => $lastPaymentDate,
            "allFeesCompleted" => $allFeesCompleted,
            "manuallyReopened" => !$allFeesCompleted && !empty(array_filter($rawEnrollments, function($r) { return stripos((string)($r["fee_completed_note"] ?? ""), "reopen") !== false; }))
        ]
    ]);
}

function findPossibleDuplicateStudents($pdo) {
    ensureStudentsAndEnrollmentsTables($pdo);
    require_once __DIR__ . '/FeeController.php';
    ensureFeesTable($pdo);
    ensureStudentInstallmentsTable($pdo);

    $students = $pdo->query("SELECT * FROM students ORDER BY id ASC")->fetchAll(PDO::FETCH_ASSOC);

    $enrBySid = [];
    try {
        $enrRows = $pdo->query("
            SELECT id, enrollment_id, student_id, course, doa, status, COALESCE(fee_completed, 0) AS fee_completed
            FROM enrollments
            ORDER BY doa DESC, id DESC
        ")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($enrRows as $er) {
            $sidKey = strtolower(trim((string)($er["student_id"] ?? "")));
            if ($sidKey === "") continue;
            $enrBySid[$sidKey][] = [
                "id" => (int)$er["id"],
                "enrollmentId" => $er["enrollment_id"],
                "course" => $er["course"] ?? "",
                "doa" => $er["doa"] ?? null,
                "status" => $er["status"] ?? "Active",
                "feeCompleted" => (int)($er["fee_completed"] ?? 0) === 1
            ];
        }
    } catch (Exception $e) {}

    $feesBySid = [];
    try {
        $feeRows = $pdo->query("
            SELECT LOWER(TRIM(student_id)) AS sid,
                   COUNT(*) AS fee_count,
                   COALESCE(SUM(amount), 0) AS total_paid,
                   MAX(payment_date) AS last_payment_date
            FROM fees
            WHERE student_id IS NOT NULL AND TRIM(student_id) <> ''
            GROUP BY LOWER(TRIM(student_id))
        ")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($feeRows as $fr) {
            $sidKey = trim((string)($fr["sid"] ?? ""));
            if ($sidKey === "") continue;
            $feesBySid[$sidKey] = [
                "feesCount" => (int)$fr["fee_count"],
                "totalPaid" => round((float)$fr["total_paid"], 2),
                "lastPaymentDate" => $fr["last_payment_date"] ?? null
            ];
        }
    } catch (Exception $e) {}

    $groupsByNamePhone = [];
    $groupsByPhone = [];
    $groupsByName = [];
    foreach ($students as $srow) {
        $normName = preg_replace('/\s+/', ' ', strtolower(trim((string)($srow["name"] ?? ""))));
        $normPhone = normalizeStudentIdentityPhone($srow["phone"] ?? "");
        if ($normName === "" && $normPhone === "") continue;
        $sidKey = strtolower(trim((string)($srow["student_id"] ?? "")));
        $enrs = $enrBySid[$sidKey] ?? [];
        $feeStat = $feesBySid[$sidKey] ?? ["feesCount" => 0, "totalPaid" => 0.0, "lastPaymentDate" => null];

        $item = normalizeStudent($srow);
        $item["enrollments"] = $enrs;
        $item["enrollmentCount"] = count($enrs);
        $item["courses"] = array_values(array_filter(array_unique(array_map(function($e) {
            return trim((string)($e["course"] ?? ""));
        }, $enrs))));
        $item["feesCount"] = $feeStat["feesCount"];
        $item["totalPaid"] = $feeStat["totalPaid"];
        $item["lastPaymentDate"] = $feeStat["lastPaymentDate"];

        if ($normName !== "" && strlen($normPhone) === 10) {
            $groupsByNamePhone[$normName . '||' . $normPhone][] = $item;
        }
        if (strlen($normPhone) === 10) {
            $groupsByPhone[$normPhone][] = $item;
        }
        if ($normName !== "") {
            $groupsByName[$normName][] = $item;
        }
    }

    $groups = [];
    $seenSignatures = [];
    $totalDuplicateRecords = 0;
    $counts = [
        "sameNamePhoneGroups" => 0,
        "samePhoneGroups" => 0,
        "sameNameGroups" => 0
    ];

    $pushGroups = function($map, $reason, $label, $priority, $countKey) use (&$groups, &$seenSignatures, &$totalDuplicateRecords, &$counts) {
        foreach ($map as $key => $members) {
            if (count($members) < 2) continue;
            $ids = array_map(function($m) { return (string)($m["studentId"] ?? $m["id"] ?? ""); }, $members);
            sort($ids);
            $sig = implode('|', $ids);
            if (isset($seenSignatures[$sig])) continue;
            $seenSignatures[$sig] = true;
            $totalDuplicateRecords += count($members);
            $counts[$countKey]++;
            $groups[] = [
                "groupKey" => "{$reason}:{$key}",
                "matchReason" => $reason,
                "matchLabel" => $label,
                "priority" => $priority,
                "normalizedName" => ($members[0]["name"] ?? $key),
                "displayName" => $reason === 'same_phone'
                    ? "Phone: {$key}"
                    : ($members[0]["name"] ?? $key),
                "count" => count($members),
                "records" => $members
            ];
        }
    };

    $pushGroups($groupsByNamePhone, 'same_name_phone', 'Same Name + Phone', 1, 'sameNamePhoneGroups');
    $pushGroups($groupsByPhone, 'same_phone', 'Same Phone', 2, 'samePhoneGroups');
    $pushGroups($groupsByName, 'same_name', 'Same Name', 3, 'sameNameGroups');

    usort($groups, function($a, $b) {
        if ($a["priority"] !== $b["priority"]) return $a["priority"] <=> $b["priority"];
        return strcmp($a["displayName"], $b["displayName"]);
    });

    echo json_encode([
        "ok" => true,
        "autoMerge" => false,
        "totalGroups" => count($groups),
        "totalDuplicateRecords" => $totalDuplicateRecords,
        "summary" => $counts,
        "groups" => $groups
    ]);
}

function mergeDuplicateStudent($pdo, $body, $user) {
    ensureStudentsAndEnrollmentsTables($pdo);
    require_once __DIR__ . '/FeeController.php';
    ensureFeesTable($pdo);
    ensureStudentInstallmentsTable($pdo);

    date_default_timezone_set('Asia/Kolkata');
    $now = date('Y-m-d H:i:s');

    $primaryInput = trim((string)($body["primaryStudentId"] ?? ""));
    $duplicateInput = trim((string)($body["duplicateStudentId"] ?? ""));
    $keepGuardian = strtolower(trim((string)($body["keepGuardian"] ?? "primary")));
    if (!in_array($keepGuardian, ["primary", "duplicate"], true)) {
        $keepGuardian = "primary";
    }

    if ($primaryInput === "" || $duplicateInput === "") {
        http_response_code(400);
        echo json_encode(["message" => "Both primaryStudentId and duplicateStudentId are required."]);
        return;
    }

    $resolveQuery = function($pdo, $identifier) {
        if (ctype_digit($identifier)) {
            $st = $pdo->prepare("SELECT * FROM students WHERE LOWER(TRIM(student_id)) = LOWER(?) OR id = ? LIMIT 1 FOR UPDATE");
            $st->execute([$identifier, (int)$identifier]);
        } else {
            $st = $pdo->prepare("SELECT * FROM students WHERE LOWER(TRIM(student_id)) = LOWER(?) LIMIT 1 FOR UPDATE");
            $st->execute([$identifier]);
        }
        return $st->fetch(PDO::FETCH_ASSOC);
    };

    $pdo->beginTransaction();
    try {
        $primary = $resolveQuery($pdo, $primaryInput);
        $duplicate = $resolveQuery($pdo, $duplicateInput);

        if (!$primary || !$duplicate) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "One or both selected student records could not be found."]);
            return;
        }
        if ((int)$primary["id"] === (int)$duplicate["id"]) {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode(["message" => "Primary and duplicate student records must be different."]);
            return;
        }

        $pId = (int)$primary["id"];
        $dId = (int)$duplicate["id"];
        $pSid = trim((string)$primary["student_id"]);
        $dSid = trim((string)$duplicate["student_id"]);
        $pName = trim((string)$primary["name"]);

        // 1. Reassign enrollments
        $pdo->prepare("UPDATE enrollments SET student_id = ?, updated_at = ? WHERE LOWER(TRIM(student_id)) = LOWER(?)")
            ->execute([$pSid, $now, $dSid]);

        // 2. Reassign fees (including updating enquiry_id if it pointed directly to the duplicate student record ID while holding duplicate student_id)
        $pdo->prepare("
            UPDATE fees
            SET student_id = ?,
                enquiry_id = CASE WHEN enquiry_id = ? THEN ? ELSE enquiry_id END,
                student_name = ?,
                updated_at = ?
            WHERE LOWER(TRIM(student_id)) = LOWER(?)
        ")->execute([$pSid, $dId, $pId, $pName, $now, $dSid]);

        // 3. Reassign student_attendance safely (handle same date + batch_id collisions)
        try {
            $existingAttStmt = $pdo->prepare("SELECT date, COALESCE(CAST(batch_id AS CHAR), '') AS bkey FROM student_attendance WHERE LOWER(TRIM(student_id)) = LOWER(?)");
            $existingAttStmt->execute([$pSid]);
            $attSeen = [];
            foreach ($existingAttStmt->fetchAll(PDO::FETCH_ASSOC) as $ar) {
                $attSeen[$ar["date"] . "||" . $ar["bkey"]] = true;
            }

            $dupAttStmt = $pdo->prepare("SELECT id, date, COALESCE(CAST(batch_id AS CHAR), '') AS bkey FROM student_attendance WHERE LOWER(TRIM(student_id)) = LOWER(?)");
            $dupAttStmt->execute([$dSid]);
            $delAtt = $pdo->prepare("DELETE FROM student_attendance WHERE id = ?");
            $movAtt = $pdo->prepare("UPDATE student_attendance SET student_id = ?, student_name = ?, updated_at = ? WHERE id = ?");
            foreach ($dupAttStmt->fetchAll(PDO::FETCH_ASSOC) as $dar) {
                $k = $dar["date"] . "||" . $dar["bkey"];
                if (isset($attSeen[$k])) {
                    $delAtt->execute([(int)$dar["id"]]);
                } else {
                    $movAtt->execute([$pSid, $pName, $now, (int)$dar["id"]]);
                    $attSeen[$k] = true;
                }
            }
        } catch (Exception $e) {}

        // 4. Reassign student_batch_assignments safely
        try {
            $pBatchStmt = $pdo->prepare("SELECT id, batch_id FROM student_batch_assignments WHERE student_record_id = ? LIMIT 1");
            $pBatchStmt->execute([$pId]);
            $pBatchRow = $pBatchStmt->fetch(PDO::FETCH_ASSOC);

            $dBatchStmt = $pdo->prepare("SELECT id, batch_id FROM student_batch_assignments WHERE student_record_id = ? LIMIT 1");
            $dBatchStmt->execute([$dId]);
            $dBatchRow = $dBatchStmt->fetch(PDO::FETCH_ASSOC);

            if ($dBatchRow) {
                if ((!$pBatchRow || empty($pBatchRow["batch_id"])) && !empty($dBatchRow["batch_id"])) {
                    if ($pBatchRow) {
                        $pdo->prepare("DELETE FROM student_batch_assignments WHERE id = ?")->execute([(int)$pBatchRow["id"]]);
                    }
                    $pdo->prepare("UPDATE student_batch_assignments SET student_record_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
                        ->execute([$pId, (int)$dBatchRow["id"]]);
                } else {
                    $pdo->prepare("DELETE FROM student_batch_assignments WHERE id = ?")->execute([(int)$dBatchRow["id"]]);
                }
            }
        } catch (Exception $e) {}

        // 5. enrollment_schedule_assignments stays linked via enrollment_record_id, just ensure updated_at is touched if needed (no schema mismatch).

        // 6. Reassign student_portal_links / student_portal_users cleanly
        try {
            $pPortalCheck = $pdo->prepare("SELECT portal_user_id FROM student_portal_links WHERE LOWER(TRIM(student_id)) = LOWER(?) LIMIT 1");
            $pPortalCheck->execute([$pSid]);
            if ($pPortalCheck->fetchColumn() !== false) {
                $pdo->prepare("DELETE FROM student_portal_links WHERE LOWER(TRIM(student_id)) = LOWER(?)")->execute([$dSid]);
            } else {
                $pdo->prepare("UPDATE student_portal_links SET student_id = ? WHERE LOWER(TRIM(student_id)) = LOWER(?)")->execute([$pSid, $dSid]);
            }
        } catch (Exception $e) {}
        try {
            $pdo->prepare("UPDATE student_portal_users SET student_id = ? WHERE LOWER(TRIM(student_id)) = LOWER(?)")->execute([$pSid, $dSid]);
        } catch (Exception $e) {}

        // 7. Merge contact/profile fields onto primary student record
        $pPhone = trim((string)($primary["phone"] ?? ""));
        $dPhone = trim((string)($duplicate["phone"] ?? ""));
        $pAlt = trim((string)($primary["alt_phone"] ?? ""));
        $dAlt = trim((string)($duplicate["alt_phone"] ?? ""));

        $nextPhone = $pPhone !== "" ? $pPhone : $dPhone;
        $nextAltPhone = $pAlt;
        if ($nextAltPhone === "" && $dPhone !== "" && preg_replace('/\D/', '', $dPhone) !== preg_replace('/\D/', '', $nextPhone)) {
            $nextAltPhone = $dPhone;
        }
        if ($nextAltPhone === "" && $dAlt !== "" && preg_replace('/\D/', '', $dAlt) !== preg_replace('/\D/', '', $nextPhone)) {
            $nextAltPhone = $dAlt;
        }

        $nextGuardian = ($keepGuardian === "duplicate" && trim((string)($duplicate["guardian_name"] ?? "")) !== "")
            ? trim((string)$duplicate["guardian_name"])
            : trim((string)($primary["guardian_name"] ?? ($duplicate["guardian_name"] ?? "")));

        $nextEmail = trim((string)($primary["email"] ?? "")) ?: trim((string)($duplicate["email"] ?? ""));
        $nextAddress = trim((string)($primary["address"] ?? "")) ?: trim((string)($duplicate["address"] ?? ""));
        $nextQual = trim((string)($primary["qualification"] ?? "")) ?: trim((string)($duplicate["qualification"] ?? ""));
        $nextDob = trim((string)($primary["dob"] ?? "")) ?: trim((string)($duplicate["dob"] ?? ""));
        $nextGender = trim((string)($primary["gender"] ?? "")) ?: trim((string)($duplicate["gender"] ?? ""));
        $nextAdmRef = trim((string)($primary["admission_ref"] ?? "")) ?: trim((string)($duplicate["admission_ref"] ?? ""));

        $staffLabel = trim((string)($user["name"] ?? ($user["full_name"] ?? ($user["username"] ?? "Admin"))));
        $mergeNote = "Merged duplicate {$dSid}" . ($dPhone !== "" ? " ({$dPhone})" : "") . " by {$staffLabel} on " . substr($now, 0, 10);
        $existingRemarks = trim((string)($primary["remarks"] ?? ""));
        $dupRemarks = trim((string)($duplicate["remarks"] ?? ""));
        $remarkParts = array_filter([$existingRemarks, ($dupRemarks !== "" && $dupRemarks !== $existingRemarks ? $dupRemarks : ""), $mergeNote]);
        $nextRemarks = implode(" | ", $remarkParts);

        $nextBalance = max(0.0, (float)($primary["balance"] ?? 0) + (float)($duplicate["balance"] ?? 0));
        $nextTotalFees = max((float)($primary["total_fees"] ?? 0), (float)($duplicate["total_fees"] ?? 0));

        $pdo->prepare("
            UPDATE students
            SET phone = ?,
                alt_phone = ?,
                guardian_name = ?,
                email = ?,
                address = ?,
                qualification = ?,
                dob = ?,
                gender = ?,
                admission_ref = ?,
                remarks = ?,
                balance = ?,
                total_fees = ?,
                updated_at = ?
            WHERE id = ?
        ")->execute([
            $nextPhone,
            $nextAltPhone !== "" ? $nextAltPhone : null,
            $nextGuardian,
            $nextEmail,
            $nextAddress !== "" ? $nextAddress : null,
            $nextQual !== "" ? $nextQual : null,
            $nextDob !== "" ? $nextDob : null,
            $nextGender !== "" ? $nextGender : null,
            $nextAdmRef !== "" ? $nextAdmRef : null,
            $nextRemarks,
            $nextBalance,
            $nextTotalFees,
            $now,
            $pId
        ]);

        // 8. Clean up identity tracking / alias tables and delete duplicate student row
        try {
            $pdo->prepare("
                INSERT INTO student_identity_aliases (legacy_student_id, canonical_student_id)
                VALUES (?, ?)
                ON DUPLICATE KEY UPDATE canonical_student_id = VALUES(canonical_student_id)
            ")->execute([$dSid, $pSid]);
        } catch (Exception $e) {}
        try {
            $pdo->prepare("DELETE FROM student_identity_keys WHERE student_record_id = ?")->execute([$dId]);
        } catch (Exception $e) {}
        try {
            $pdo->prepare("
                UPDATE student_identity_merge_reviews
                SET status = 'resolved'
                WHERE canonical_student_record_id = ? OR duplicate_student_record_id = ?
            ")->execute([$dId, $dId]);
        } catch (Exception $e) {}

        $pdo->prepare("DELETE FROM students WHERE id = ?")->execute([$dId]);
        $pdo->commit();

        $updatedStmt = $pdo->prepare("SELECT * FROM students WHERE id = ? LIMIT 1");
        $updatedStmt->execute([$pId]);
        $updatedPrimary = $updatedStmt->fetch(PDO::FETCH_ASSOC);

        echo json_encode([
            "ok" => true,
            "message" => "Merged {$dSid} into {$pSid} successfully.",
            "primaryStudentId" => $pSid,
            "mergedDuplicateId" => $dSid,
            "primaryStudent" => $updatedPrimary ? normalizeStudent($updatedPrimary) : null
        ]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Failed to merge students: " . $e->getMessage()]);
    }
}

