<?php

require_once __DIR__ . '/StudentController.php';
require_once __DIR__ . '/BatchController.php';

function csvNormalizePhone($phone) {
    $digits = preg_replace('/\D+/', '', (string)$phone);
    if (strlen($digits) > 10) {
        $digits = substr($digits, -10);
    }
    return $digits;
}

function csvNormalizeDate($raw) {
    $val = trim((string)$raw);
    if ($val === '') return null;
    // Handle formats like 05/Apr/2025, 1-May-2026, 09-Oct2026
    $val = preg_replace('/([a-zA-Z]{3})(\d{4})/', '$1-$2', $val);
    $val = str_replace('/', '-', $val);
    $ts = strtotime($val);
    if ($ts === false) return null;
    return date('Y-m-d', $ts);
}

function csvNormalizeBatchTime($raw) {
    $t = trim((string)$raw);
    $t = preg_replace('/\s+/', ' ', $t);
    return strtoupper($t);
}

function csvResolveFacultyMap($pdo) {
    $rows = $pdo->query("
        SELECT id, full_name, username, role
        FROM portal_users
        WHERE (full_name IS NOT NULL AND TRIM(full_name) != '')
           OR (username IS NOT NULL AND TRIM(username) != '')
    ")->fetchAll(PDO::FETCH_ASSOC);

    $exact = [];
    $firstToken = [];
    $namesById = [];
    foreach ($rows as $r) {
        $id = (int)$r['id'];
        $full = trim((string)($r['full_name'] ?: $r['username']));
        $namesById[$id] = $full;

        foreach ([$r['full_name'] ?? '', $r['username'] ?? ''] as $cand) {
            $k = strtolower(trim((string)$cand));
            if ($k !== '') {
                $exact[$k][$id] = $id;
                $parts = preg_split('/\s+/', $k);
                if (!empty($parts[0])) {
                    $firstToken[$parts[0]][$id] = $id;
                }
            }
        }
    }

    return [
        'exact' => $exact,
        'firstToken' => $firstToken,
        'namesById' => $namesById
    ];
}

function csvMatchFacultyId($facultyName, $facultyMap) {
    $key = strtolower(trim((string)$facultyName));
    if ($key === '') return null;
    if (isset($facultyMap['exact'][$key]) && count($facultyMap['exact'][$key]) === 1) {
        return array_values($facultyMap['exact'][$key])[0];
    }
    if (isset($facultyMap['firstToken'][$key]) && count($facultyMap['firstToken'][$key]) === 1) {
        return array_values($facultyMap['firstToken'][$key])[0];
    }
    $parts = preg_split('/\s+/', $key);
    if (!empty($parts[0]) && isset($facultyMap['firstToken'][$parts[0]]) && count($facultyMap['firstToken'][$parts[0]]) === 1) {
        return array_values($facultyMap['firstToken'][$parts[0]])[0];
    }
    return null;
}

function csvBuildBatchKey($course, $time, $facultyId, $facultyNameRaw) {
    $c = strtolower(trim((string)$course));
    $t = strtolower(csvNormalizeBatchTime($time));
    $f = $facultyId ? ('id:' . $facultyId) : ('name:' . strtolower(trim((string)$facultyNameRaw)));
    return $c . '||' . $t . '||' . $f;
}

function analyzeCsvStudentImport($pdo, $rows) {
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureBatchesTable($pdo);

    $facultyMap = csvResolveFacultyMap($pdo);

    // Load existing students
    $existingStudents = $pdo->query("SELECT * FROM students")->fetchAll(PDO::FETCH_ASSOC);
    $studentsByStudentId = [];
    $studentsByPhoneName = [];
    foreach ($existingStudents as $st) {
        $studentsByStudentId[strtolower(trim((string)$st['student_id']))] = $st;
        $p = csvNormalizePhone($st['phone'] ?? '');
        $n = strtolower(trim((string)($st['name'] ?? '')));
        if ($p !== '' && $n !== '') {
            $studentsByPhoneName[$p . '||' . $n][] = $st;
        }
    }

    // Load existing enrollments
    $existingEnrollments = $pdo->query("SELECT * FROM enrollments")->fetchAll(PDO::FETCH_ASSOC);
    $enrollmentsByReg = [];
    $enrollmentsByStudentCourse = [];
    foreach ($existingEnrollments as $enr) {
        $regKey = strtolower(trim((string)$enr['enrollment_id']));
        if ($regKey !== '') {
            $enrollmentsByReg[$regKey] = $enr;
        }
        $scKey = strtolower(trim((string)$enr['student_id'])) . '||' . strtolower(trim((string)$enr['course']));
        $enrollmentsByStudentCourse[$scKey] = $enr;
    }

    // Load existing batches
    $existingBatches = $pdo->query("
        SELECT b.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS instructor_name
        FROM institute_batches b
        LEFT JOIN portal_users u ON u.id = b.instructor_id
        ORDER BY b.id ASC
    ")->fetchAll(PDO::FETCH_ASSOC);

    $batchesByKey = [];
    $maxBatchNum = 0;
    foreach ($existingBatches as $b) {
        if (preg_match('/BATCH-?(\d+)/i', (string)($b['batch_code'] ?? ''), $m)) {
            $num = (int)$m[1];
            if ($num > $maxBatchNum) $maxBatchNum = $num;
        }
        $bKey = csvBuildBatchKey(
            $b['course_name'] ?? '',
            $b['batch_time'] ?? '',
            $b['instructor_id'] ? (int)$b['instructor_id'] : null,
            $b['instructor_name'] ?? ''
        );
        if (!isset($batchesByKey[$bKey])) {
            $batchesByKey[$bKey] = $b;
        }
    }

    $seenCsvRegs = [];
    $seenCsvNamePhoneCourse = [];
    $plannedBatches = [];
    $analyzedRows = [];
    $conflicts = [];

    $stats = [
        'totalRows' => 0,
        'existingStudentsMatched' => 0,
        'newStudentsToCreate' => 0,
        'newEnrollmentsToCreate' => 0,
        'duplicateRowsInCsv' => 0,
        'conflictingRows' => 0,
        'existingBatchesReused' => 0,
        'newBatchesToCreate' => 0
    ];

    foreach ($rows as $idx => $raw) {
        if (!is_array($raw)) continue;
        $rowNum = $idx + 1;
        $reg = strtoupper(trim((string)($raw['reg'] ?? $raw['REG'] ?? $raw['enrollmentId'] ?? '')));
        $doa = csvNormalizeDate($raw['doa'] ?? $raw['DOA'] ?? '');
        $name = trim((string)($raw['name'] ?? $raw['NAME'] ?? ''));
        $guardian = trim((string)($raw['guardian'] ?? $raw['GUARDIAN'] ?? $raw['guardianName'] ?? ''));
        $course = trim((string)($raw['course'] ?? $raw['COURSE'] ?? ''));
        $time = trim((string)($raw['time'] ?? $raw['TIME'] ?? $raw['batchTime'] ?? ''));
        $phone = trim((string)($raw['phone'] ?? $raw['PHONE'] ?? ''));
        $statusRaw = trim((string)($raw['status'] ?? $raw['STATUS'] ?? 'Active'));
        $faculty = trim((string)($raw['faculty'] ?? $raw['FACULTY'] ?? ''));

        if ($reg === '' && $name === '' && $course === '') continue;
        $stats['totalRows']++;

        $cleanPhone = csvNormalizePhone($phone);
        $cleanName = strtolower($name);
        $cleanCourse = strtolower($course);
        $regKey = strtolower($reg);

        // 1. Check intra-CSV duplicate
        $npcKey = $cleanName . '||' . $cleanPhone . '||' . $cleanCourse;
        if (($regKey !== '' && isset($seenCsvRegs[$regKey])) || ($cleanName !== '' && $cleanPhone !== '' && isset($seenCsvNamePhoneCourse[$npcKey]))) {
            $stats['duplicateRowsInCsv']++;
            $analyzedRows[] = [
                'rowNumber' => $rowNum,
                'reg' => $reg,
                'name' => $name,
                'course' => $course,
                'time' => $time,
                'faculty' => $faculty,
                'action' => 'duplicate_csv',
                'reason' => 'Duplicate row within CSV'
            ];
            continue;
        }
        if ($regKey !== '') $seenCsvRegs[$regKey] = true;
        if ($cleanName !== '' && $cleanPhone !== '') $seenCsvNamePhoneCourse[$npcKey] = true;

        // Validate essential fields
        if ($name === '' || $course === '' || $time === '') {
            $stats['conflictingRows']++;
            $reason = 'Missing required Name, Course, or Batch Timing';
            $conflicts[] = ['rowNumber' => $rowNum, 'reg' => $reg, 'name' => $name, 'reason' => $reason];
            $analyzedRows[] = [
                'rowNumber' => $rowNum,
                'reg' => $reg,
                'name' => $name,
                'course' => $course,
                'time' => $time,
                'faculty' => $faculty,
                'action' => 'conflict',
                'reason' => $reason
            ];
            continue;
        }

        // 2. Match student: Primary by REG -> enrollments.enrollment_id, Secondary by Phone + Name
        $matchedStudent = null;
        $matchedEnrollment = null;
        $matchMethod = '';

        if ($regKey !== '' && isset($enrollmentsByReg[$regKey])) {
            $matchedEnrollment = $enrollmentsByReg[$regKey];
            $sidKey = strtolower(trim((string)$matchedEnrollment['student_id']));
            if (isset($studentsByStudentId[$sidKey])) {
                $matchedStudent = $studentsByStudentId[$sidKey];
                $matchMethod = 'REG';
                // Check for name mismatch conflict on REG
                $dbName = strtolower(trim((string)$matchedStudent['name']));
                if ($dbName !== '' && $cleanName !== '' && $dbName !== $cleanName && strpos($dbName, $cleanName) === false && strpos($cleanName, $dbName) === false) {
                    $stats['conflictingRows']++;
                    $reason = "REG {$reg} belongs to '{$matchedStudent['name']}' in DB, but CSV has '{$name}'";
                    $conflicts[] = ['rowNumber' => $rowNum, 'reg' => $reg, 'name' => $name, 'reason' => $reason];
                    $analyzedRows[] = [
                        'rowNumber' => $rowNum,
                        'reg' => $reg,
                        'name' => $name,
                        'course' => $course,
                        'time' => $time,
                        'faculty' => $faculty,
                        'action' => 'conflict',
                        'reason' => $reason
                    ];
                    continue;
                }
            }
        }

        if (!$matchedStudent && $cleanPhone !== '' && $cleanName !== '') {
            $pnMatches = $studentsByPhoneName[$cleanPhone . '||' . $cleanName] ?? [];
            if (count($pnMatches) === 1) {
                $matchedStudent = $pnMatches[0];
                $matchMethod = 'PHONE+NAME';
            } elseif (count($pnMatches) > 1) {
                $stats['conflictingRows']++;
                $reason = "Multiple existing students match Phone + Name ({$name} / {$phone}); skipped for safety.";
                $conflicts[] = ['rowNumber' => $rowNum, 'reg' => $reg, 'name' => $name, 'reason' => $reason];
                $analyzedRows[] = [
                    'rowNumber' => $rowNum,
                    'reg' => $reg,
                    'name' => $name,
                    'course' => $course,
                    'time' => $time,
                    'faculty' => $faculty,
                    'action' => 'conflict',
                    'reason' => $reason
                ];
                continue;
            }
        }

        // If REG is missing and no secondary match was found, do not auto-create uncertain match unless phone & name exist
        if ($reg === '' && !$matchedStudent && $cleanPhone === '') {
            $stats['conflictingRows']++;
            $reason = "Missing both REG and Phone; cannot safely identify or create student.";
            $conflicts[] = ['rowNumber' => $rowNum, 'reg' => $reg, 'name' => $name, 'reason' => $reason];
            $analyzedRows[] = [
                'rowNumber' => $rowNum,
                'reg' => $reg,
                'name' => $name,
                'course' => $course,
                'time' => $time,
                'faculty' => $faculty,
                'action' => 'conflict',
                'reason' => $reason
            ];
            continue;
        }

        // 3. Resolve Batch (Course + Time + Faculty)
        $facultyId = csvMatchFacultyId($faculty, $facultyMap);
        $bKey = csvBuildBatchKey($course, $time, $facultyId, $faculty);

        if (isset($batchesByKey[$bKey])) {
            $batchInfo = $batchesByKey[$bKey];
            $batchCode = $batchInfo['batch_code'];
            $isNewBatch = false;
            if (!isset($plannedBatches[$bKey])) {
                $plannedBatches[$bKey] = [
                    'batchId' => (int)$batchInfo['id'],
                    'batchCode' => $batchCode,
                    'courseName' => $batchInfo['course_name'],
                    'batchTime' => $batchInfo['batch_time'],
                    'facultyId' => $batchInfo['instructor_id'] ? (int)$batchInfo['instructor_id'] : null,
                    'facultyName' => $batchInfo['instructor_name'] ?: ($faculty ?: 'Unassigned'),
                    'isNew' => false,
                    'studentCount' => 0
                ];
                $stats['existingBatchesReused']++;
            }
        } else {
            if (!isset($plannedBatches[$bKey])) {
                $maxBatchNum++;
                $batchCode = 'BATCH-' . str_pad((string)$maxBatchNum, 3, '0', STR_PAD_LEFT);
                $plannedBatches[$bKey] = [
                    'batchId' => null,
                    'batchCode' => $batchCode,
                    'courseName' => $course,
                    'batchTime' => $time,
                    'facultyId' => $facultyId,
                    'facultyName' => $facultyId ? ($facultyMap['namesById'][$facultyId] ?? $faculty) : ($faculty ?: 'Unassigned'),
                    'isNew' => true,
                    'studentCount' => 0
                ];
                $stats['newBatchesToCreate']++;
            }
            $batchCode = $plannedBatches[$bKey]['batchCode'];
            $isNewBatch = true;
        }
        $plannedBatches[$bKey]['studentCount']++;

        // Determine action
        if ($matchedStudent) {
            $stats['existingStudentsMatched']++;
            $scKey = strtolower(trim((string)$matchedStudent['student_id'])) . '||' . $cleanCourse;
            $needsEnrollment = !$matchedEnrollment && !isset($enrollmentsByStudentCourse[$scKey]);
            if ($needsEnrollment) {
                $stats['newEnrollmentsToCreate']++;
            }
            $action = $needsEnrollment ? 'existing_student_new_enrollment' : 'existing_update';
        } else {
            $stats['newStudentsToCreate']++;
            $stats['newEnrollmentsToCreate']++;
            $action = 'new_student';
        }

        $analyzedRows[] = [
            'rowNumber' => $rowNum,
            'reg' => $reg,
            'doa' => $doa,
            'name' => $name,
            'guardian' => $guardian,
            'course' => $course,
            'time' => $time,
            'phone' => $phone,
            'status' => ucfirst(strtolower($statusRaw ?: 'Active')),
            'faculty' => $faculty,
            'facultyId' => $facultyId,
            'batchKey' => $bKey,
            'batchCode' => $batchCode,
            'matchedStudentId' => $matchedStudent ? $matchedStudent['student_id'] : null,
            'matchedStudentRecordId' => $matchedStudent ? (int)$matchedStudent['id'] : null,
            'matchedEnrollmentRecordId' => $matchedEnrollment ? (int)$matchedEnrollment['id'] : null,
            'matchMethod' => $matchMethod,
            'action' => $action
        ];
    }

    return [
        'summary' => $stats,
        'batchesPreview' => array_values($plannedBatches),
        'plannedBatchesMap' => $plannedBatches,
        'conflicts' => $conflicts,
        'rows' => $analyzedRows
    ];
}

function previewCsvStudentImport($pdo, $body, $user) {
    $rows = $body['rows'] ?? [];
    if (!is_array($rows) || empty($rows)) {
        http_response_code(400);
        echo json_encode(["message" => "No CSV rows were provided."]);
        return;
    }
    if (count($rows) > 3000) {
        http_response_code(400);
        echo json_encode(["message" => "CSV preview is limited to 3,000 rows at a time."]);
        return;
    }

    $analysis = analyzeCsvStudentImport($pdo, $rows);
    echo json_encode([
        'summary' => $analysis['summary'],
        'batchesPreview' => $analysis['batchesPreview'],
        'conflicts' => $analysis['conflicts'],
        'rows' => array_slice($analysis['rows'], 0, 200)
    ]);
}

function commitCsvStudentImport($pdo, $body, $user) {
    $rows = $body['rows'] ?? [];
    if (!is_array($rows) || empty($rows)) {
        http_response_code(400);
        echo json_encode(["message" => "No CSV rows were provided."]);
        return;
    }
    if (count($rows) > 3000) {
        http_response_code(400);
        echo json_encode(["message" => "CSV import is limited to 3,000 rows at a time."]);
        return;
    }

    $analysis = analyzeCsvStudentImport($pdo, $rows);
    $updatedBy = !empty($user['sub']) ? (int)$user['sub'] : null;
    $now = date('Y-m-d H:i:s');
    $today = date('Y-m-d');

    $createdStudents = 0;
    $updatedStudents = 0;
    $createdEnrollments = 0;
    $createdBatches = 0;
    $reusedBatches = 0;
    $skippedDuplicates = $analysis['summary']['duplicateRowsInCsv'];
    $skippedConflicts = $analysis['summary']['conflictingRows'];

    $pdo->beginTransaction();
    try {
        // 1. Create any genuinely new batches with permanent BATCH-XXX IDs
        $batchIdByKey = [];
        $insertBatch = $pdo->prepare("
            INSERT INTO institute_batches
                (batch_code, batch_name, batch_time, instructor_id, course_name, topic, student_count, status, `date`)
            VALUES (?, ?, ?, ?, ?, ?, 0, 'Ongoing', ?)
        ");

        foreach ($analysis['plannedBatchesMap'] as $bKey => $bp) {
            if (!$bp['isNew'] && !empty($bp['batchId'])) {
                $batchIdByKey[$bKey] = (int)$bp['batchId'];
                $reusedBatches++;
            } else {
                $bCode = generateNextBatchCode($pdo);
                $bName = $bp['courseName'] . ' (' . $bp['batchTime'] . ')';
                $insertBatch->execute([
                    $bCode,
                    $bName,
                    $bp['batchTime'],
                    $bp['facultyId'],
                    $bp['courseName'],
                    $bp['courseName'],
                    $today
                ]);
                $batchIdByKey[$bKey] = (int)$pdo->lastInsertId();
                $createdBatches++;
            }
        }

        // Prepared statements for students, enrollments, and assignments
        $insertStudent = $pdo->prepare("
            INSERT INTO students (student_id, name, guardian_name, phone, email, remarks, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, '', '', ?, ?, ?)
        ");
        $updateStudentMissing = $pdo->prepare("
            UPDATE students
            SET guardian_name = CASE WHEN (guardian_name IS NULL OR TRIM(guardian_name) = '') AND ? != '' THEN ? ELSE guardian_name END,
                phone = CASE WHEN (phone IS NULL OR TRIM(phone) = '') AND ? != '' THEN ? ELSE phone END,
                updated_at = ?
            WHERE id = ?
        ");
        $insertEnrollment = $pdo->prepare("
            INSERT INTO enrollments (enrollment_id, student_id, doa, course, status, batch_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $updateEnrollmentBatch = $pdo->prepare("
            UPDATE enrollments SET batch_id = ?, updated_at = ? WHERE id = ?
        ");
        $upsertStudentBatch = $pdo->prepare("
            INSERT INTO student_batch_assignments (student_record_id, batch_id, updated_by)
            VALUES (?, ?, ?)
            ON DUPLICATE KEY UPDATE batch_id = VALUES(batch_id), updated_by = VALUES(updated_by), updated_at = CURRENT_TIMESTAMP
        ");
        $upsertEnrSchedule = $pdo->prepare("
            INSERT INTO enrollment_schedule_assignments (enrollment_record_id, faculty_id, batch_time, updated_by)
            VALUES (?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE faculty_id = VALUES(faculty_id), batch_time = VALUES(batch_time), updated_by = VALUES(updated_by), updated_at = CURRENT_TIMESTAMP
        ");

        $affectedBatchIds = [];
        $batchRosterNames = [];

        foreach ($analysis['rows'] as $row) {
            if ($row['action'] === 'duplicate_csv' || $row['action'] === 'conflict') {
                continue;
            }

            $batchId = $batchIdByKey[$row['batchKey']] ?? null;
            if (!$batchId) continue;
            $affectedBatchIds[$batchId] = true;
            $batchRosterNames[$batchId][] = $row['name'];

            $studentRecordId = $row['matchedStudentRecordId'];
            $studentId = $row['matchedStudentId'];
            $status = in_array($row['status'], ['Active', 'Inactive'], true) ? $row['status'] : 'Active';

            if ($row['action'] === 'new_student') {
                $studentId = generateNextStudentId($pdo);
                $insertStudent->execute([
                    $studentId,
                    $row['name'],
                    $row['guardian'],
                    $row['phone'],
                    $status,
                    $now,
                    $now
                ]);
                $studentRecordId = (int)$pdo->lastInsertId();
                $createdStudents++;
            } else {
                // Existing student: only fill missing guardian/phone without overwriting existing data
                $updateStudentMissing->execute([
                    $row['guardian'], $row['guardian'],
                    $row['phone'], $row['phone'],
                    $now,
                    $studentRecordId
                ]);
                $updatedStudents++;
            }

            // Link student_batch_assignments
            if ($studentRecordId) {
                $upsertStudentBatch->execute([$studentRecordId, $batchId, $updatedBy]);
            }

            // Enrollment handling
            $enrollmentRecordId = $row['matchedEnrollmentRecordId'];
            if ($enrollmentRecordId) {
                $updateEnrollmentBatch->execute([$batchId, $now, $enrollmentRecordId]);
            } else {
                $enrCode = $row['reg'] !== '' ? $row['reg'] : generateNextEnrollmentId($pdo);
                // Ensure enrollment_id uniqueness
                $chkEnr = $pdo->prepare("SELECT id FROM enrollments WHERE enrollment_id = ? LIMIT 1");
                $chkEnr->execute([$enrCode]);
                $existingEnrId = $chkEnr->fetchColumn();
                if ($existingEnrId !== false) {
                    $enrollmentRecordId = (int)$existingEnrId;
                    $updateEnrollmentBatch->execute([$batchId, $now, $enrollmentRecordId]);
                } else {
                    $insertEnrollment->execute([
                        $enrCode,
                        $studentId,
                        $row['doa'] ?: $today,
                        $row['course'],
                        $status,
                        $batchId,
                        $now,
                        $now
                    ]);
                    $enrollmentRecordId = (int)$pdo->lastInsertId();
                    $createdEnrollments++;
                }
            }

            if ($enrollmentRecordId && !empty($row['facultyId'])) {
                $upsertEnrSchedule->execute([$enrollmentRecordId, (int)$row['facultyId'], $row['time'], $updatedBy]);
            }
        }

        // Update student_count for all affected batches
        $countStmt = $pdo->prepare("
            SELECT COUNT(DISTINCT student_id) FROM enrollments WHERE batch_id = ?
        ");
        $sbaCountStmt = $pdo->prepare("
            SELECT COUNT(DISTINCT student_record_id) FROM student_batch_assignments WHERE batch_id = ?
        ");
        $updBatchCount = $pdo->prepare("UPDATE institute_batches SET student_count = ? WHERE id = ?");
        foreach (array_keys($affectedBatchIds) as $bid) {
            $countStmt->execute([$bid]);
            $c1 = (int)$countStmt->fetchColumn();
            $sbaCountStmt->execute([$bid]);
            $c2 = (int)$sbaCountStmt->fetchColumn();
            $updBatchCount->execute([max($c1, $c2), $bid]);
        }

        $pdo->commit();

        echo json_encode([
            'ok' => true,
            'createdStudents' => $createdStudents,
            'updatedStudents' => $updatedStudents,
            'createdEnrollments' => $createdEnrollments,
            'createdBatches' => $createdBatches,
            'reusedBatches' => $reusedBatches,
            'skippedDuplicates' => $skippedDuplicates,
            'skippedConflicts' => $skippedConflicts,
            'message' => "Import complete: {$createdStudents} new students, {$updatedStudents} existing matched, {$createdBatches} new batches created, {$reusedBatches} existing batches reused."
        ]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "CSV import failed safely (rolled back): " . $e->getMessage()]);
    }
}
