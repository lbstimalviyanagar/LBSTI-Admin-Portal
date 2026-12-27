<?php

require_once __DIR__ . '/StudentController.php';
require_once __DIR__ . '/BatchController.php';
require_once __DIR__ . '/../helpers/StudentIdentity.php';

function csvNormalizePhone($phone) {
    return normalizeStudentIdentityPhone($phone);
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
    $hasCanTeach = false;
    try {
        $ctChk = $pdo->query("SHOW COLUMNS FROM `portal_users` LIKE 'can_teach'");
        $hasCanTeach = $ctChk && $ctChk->rowCount() > 0;
    } catch (Exception $e) {}
    $facCond = $hasCanTeach
        ? "is_active = 1 AND (COALESCE(can_teach, 0) = 1 OR LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%')"
        : "is_active = 1 AND (LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%')";
    $rows = $pdo->query("
        SELECT id, full_name, username, role
        FROM portal_users
        WHERE {$facCond}
    ")->fetchAll(PDO::FETCH_ASSOC);

    $exact = [];
    $namesById = [];
    foreach ($rows as $r) {
        $id = (int)$r['id'];
        $full = trim((string)($r['full_name'] ?: $r['username']));
        $namesById[$id] = $full;

        foreach ([$r['full_name'] ?? '', $r['username'] ?? ''] as $cand) {
            $k = strtolower(trim((string)$cand));
            if ($k !== '') {
                $exact[$k][$id] = $id;
            }
        }
    }

    return [
        'exact' => $exact,
        'namesById' => $namesById
    ];
}

function csvMatchFacultyId($facultyName, $facultyMap) {
    $key = strtolower(trim((string)$facultyName));
    if ($key === '') return null;
    if (isset($facultyMap['exact'][$key]) && count($facultyMap['exact'][$key]) === 1) {
        return array_values($facultyMap['exact'][$key])[0];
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
        $n = normalizeStudentIdentityName($st['name'] ?? '');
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
        $enrollmentsByStudentCourse[$scKey][] = $enr;
    }

    // Load existing batches
    $existingBatches = $pdo->query("
        SELECT b.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS instructor_name
        FROM institute_batches b
        LEFT JOIN portal_users u ON u.id = b.instructor_id
        ORDER BY b.id ASC
    ")->fetchAll(PDO::FETCH_ASSOC);

    $batchesByKey = [];
    $batchesById = [];
    $maxBatchNum = 0;
    foreach ($existingBatches as $b) {
        $batchesById[(string)$b['id']] = $b;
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

    $enrollmentAssignmentRows = $pdo->query("
        SELECT e.id, e.batch_id, a.faculty_id AS schedule_faculty_id,
               a.batch_time AS schedule_batch_time, b.batch_time,
               b.instructor_id AS batch_faculty_id,
               COALESCE(NULLIF(u.full_name, ''), u.username) AS batch_faculty_name
        FROM enrollments e
        LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
        LEFT JOIN institute_batches b ON b.id = e.batch_id
        LEFT JOIN portal_users u ON u.id = b.instructor_id
    ")->fetchAll(PDO::FETCH_ASSOC);
    $enrollmentAssignmentsById = [];
    foreach ($enrollmentAssignmentRows as $assignment) {
        $enrollmentAssignmentsById[(string)$assignment['id']] = $assignment;
    }

    $seenCsvRegs = [];
    $seenCsvNamePhoneCourse = [];
    $plannedBatches = [];
    $analyzedRows = [];
    $csvStudentsByIdentity = [];
    $csvPhonesByName = [];
    $newStudentIdentitySequence = 0;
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
        $cleanName = normalizeStudentIdentityName($name);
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
            if (strtolower(trim((string)$matchedEnrollment['course'])) !== $cleanCourse) {
                $stats['conflictingRows']++;
                $reason = "REG {$reg} belongs to course '{$matchedEnrollment['course']}', but CSV has '{$course}'";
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

        if ($matchedStudent && $matchMethod === 'REG' && $cleanPhone !== ''
            && csvNormalizePhone($matchedStudent['phone'] ?? '') !== ''
            && csvNormalizePhone($matchedStudent['phone'] ?? '') !== $cleanPhone) {
            $stats['conflictingRows']++;
            $reason = "REG {$reg} matches an existing student, but the CSV phone number conflicts with the database.";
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

        $identityKey = ($cleanName !== '' && $cleanPhone !== '')
            ? $cleanName . '||' . $cleanPhone
            : '';
        $newStudentKey = null;
        $isFirstCsvStudent = false;
        $priorCsvStudent = $identityKey !== '' ? ($csvStudentsByIdentity[$identityKey] ?? null) : null;
        if ($matchedStudent) {
            if ($priorCsvStudent && (
                $priorCsvStudent['newStudentKey'] !== null
                || (string)$priorCsvStudent['studentId'] !== (string)$matchedStudent['student_id']
            )) {
                $stats['conflictingRows']++;
                $reason = "Rows with the same normalized name and phone resolve to different existing students.";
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
            if ($identityKey !== '') {
                $csvStudentsByIdentity[$identityKey] = [
                    'studentId' => (string)$matchedStudent['student_id'],
                    'newStudentKey' => null
                ];
            }
        } elseif ($priorCsvStudent) {
            if ($priorCsvStudent['newStudentKey'] !== null) {
                $newStudentKey = $priorCsvStudent['newStudentKey'];
                $matchMethod = 'CSV+NAME+PHONE';
            } else {
                $matchedStudent = $studentsByStudentId[strtolower(trim((string)$priorCsvStudent['studentId']))] ?? null;
                if (!$matchedStudent) {
                    $stats['conflictingRows']++;
                    $reason = "The existing student associated with this identity could not be found.";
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
        } else {
            $nameMatches = array_values(array_filter($existingStudents, function($student) use ($cleanName) {
                return normalizeStudentIdentityName($student['name'] ?? '') === $cleanName;
            }));
            if ($nameMatches) {
                $stats['conflictingRows']++;
                $reason = "A similar existing student name has different or missing phone information; admin verification is required.";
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
            if ($identityKey !== '') {
                $newStudentKey = 'csv-student-' . (++$newStudentIdentitySequence);
                $csvStudentsByIdentity[$identityKey] = [
                    'studentId' => null,
                    'newStudentKey' => $newStudentKey
                ];
                $isFirstCsvStudent = true;
            }
        }

        if ($matchedEnrollment && (!$matchedStudent
            || strtolower(trim((string)$matchedEnrollment['student_id'])) !== strtolower(trim((string)$matchedStudent['student_id'])))) {
            $stats['conflictingRows']++;
            $reason = "REG {$reg} and the matched student identify different existing records.";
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

        $priorPhonesForName = $csvPhonesByName[$cleanName] ?? [];
        $hasMissingPhoneVariant = array_key_exists('', $priorPhonesForName);
        if (!$matchedStudent && $cleanName !== ''
            && (($cleanPhone === '' && !empty($priorPhonesForName)) || ($cleanPhone !== '' && $hasMissingPhoneVariant))) {
            $stats['conflictingRows']++;
            $reason = "Rows with the same name have missing or different phone information; admin verification is required.";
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
        if ($cleanName !== '') $csvPhonesByName[$cleanName][$cleanPhone] = true;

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

        if ($matchedStudent && !$matchedEnrollment) {
            $scKey = strtolower(trim((string)$matchedStudent['student_id'])) . '||' . $cleanCourse;
            $courseEnrollments = $enrollmentsByStudentCourse[$scKey] ?? [];
            if (count($courseEnrollments) === 1) {
                $matchedEnrollment = $courseEnrollments[0];
                $matchMethod = 'STUDENT+COURSE';
            } elseif (count($courseEnrollments) > 1) {
                $stats['conflictingRows']++;
                $reason = "Multiple existing enrollments match Student ID {$matchedStudent['student_id']} and course '{$course}'; skipped for safety.";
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

        // 3. Resolve Batch (Course + Time + Faculty)
        $facultyId = csvMatchFacultyId($faculty, $facultyMap);
        if ($faculty !== '' && $facultyId === null) {
            if ($isFirstCsvStudent && $identityKey !== '') {
                unset($csvStudentsByIdentity[$identityKey]);
            }
            $stats['conflictingRows']++;
            $reason = "Faculty '{$faculty}' could not be matched uniquely to an active faculty record.";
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
        $existingEnrollmentAssignment = $matchedEnrollment
            ? ($enrollmentAssignmentsById[(string)$matchedEnrollment['id']] ?? null)
            : null;
        if ($existingEnrollmentAssignment) {
            $existingTime = trim((string)($existingEnrollmentAssignment['schedule_batch_time']
                ?: $existingEnrollmentAssignment['batch_time']));
            $existingFacultyId = (int)($existingEnrollmentAssignment['schedule_faculty_id']
                ?: $existingEnrollmentAssignment['batch_faculty_id']);
            if ($existingTime !== '' && csvNormalizeBatchTime($existingTime) !== csvNormalizeBatchTime($time)) {
                $stats['conflictingRows']++;
                $reason = "REG {$reg} already has batch timing '{$existingTime}', which conflicts with CSV timing '{$time}'.";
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
            if ($facultyId !== null && $existingFacultyId > 0 && $facultyId !== $existingFacultyId) {
                $stats['conflictingRows']++;
                $reason = "REG {$reg} is already assigned to a different faculty member than the CSV.";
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
            if ($facultyId === null && $existingFacultyId > 0) {
                $facultyId = $existingFacultyId;
                $faculty = $existingEnrollmentAssignment['batch_faculty_name'] ?? '';
            }
            if (!empty($existingEnrollmentAssignment['batch_id'])
                && !isset($batchesById[(string)$existingEnrollmentAssignment['batch_id']])) {
                $stats['conflictingRows']++;
                $reason = "REG {$reg} points to a batch record that no longer exists.";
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
        $bKey = csvBuildBatchKey($course, $time, $facultyId, $faculty);

        $linkedBatch = $existingEnrollmentAssignment && !empty($existingEnrollmentAssignment['batch_id'])
            ? $batchesById[(string)$existingEnrollmentAssignment['batch_id']]
            : null;
        if ($linkedBatch
            && strtolower(trim((string)$linkedBatch['course_name'])) !== strtolower(trim($course))) {
            $stats['conflictingRows']++;
            $reason = "REG {$reg} is linked to a batch for a different course.";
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
        if ($linkedBatch) {
            $batchInfo = $linkedBatch;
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
        } elseif (isset($batchesByKey[$bKey])) {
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
            $needsEnrollment = !$matchedEnrollment;
            if ($needsEnrollment) {
                $stats['newEnrollmentsToCreate']++;
            }
            $action = $needsEnrollment ? 'existing_student_new_enrollment' : 'existing_update';
        } else {
            if ($newStudentKey === null) {
                $newStudentKey = 'csv-student-' . (++$newStudentIdentitySequence);
                $isFirstCsvStudent = true;
            }
            if ($isFirstCsvStudent) {
                $stats['newStudentsToCreate']++;
            }
            $stats['newEnrollmentsToCreate']++;
            $action = $isFirstCsvStudent ? 'new_student' : 'existing_student_new_enrollment';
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
            'batchId' => $linkedBatch ? (int)$linkedBatch['id'] : null,
            'existingBatchId' => $matchedEnrollment && !empty($matchedEnrollment['batch_id'])
                ? (int)$matchedEnrollment['batch_id']
                : null,
            'batchCode' => $batchCode,
            'matchedStudentId' => $matchedStudent ? $matchedStudent['student_id'] : null,
            'matchedStudentRecordId' => $matchedStudent ? (int)$matchedStudent['id'] : null,
            'matchedEnrollmentRecordId' => $matchedEnrollment ? (int)$matchedEnrollment['id'] : null,
            'newStudentKey' => $newStudentKey,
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
        'rows' => $analysis['rows']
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
        $newStudentsByKey = [];

        foreach ($analysis['rows'] as $row) {
            if ($row['action'] === 'duplicate_csv' || $row['action'] === 'conflict') {
                continue;
            }

            $batchId = !empty($row['batchId'])
                ? (int)$row['batchId']
                : ($batchIdByKey[$row['batchKey']] ?? null);
            if (!$batchId) continue;
            $affectedBatchIds[$batchId] = true;
            $batchRosterNames[$batchId][] = $row['name'];

            $studentRecordId = $row['matchedStudentRecordId'];
            $studentId = $row['matchedStudentId'];
            $status = in_array($row['status'], ['Active', 'Inactive'], true) ? $row['status'] : 'Active';

            if ($row['newStudentKey'] !== null && isset($newStudentsByKey[$row['newStudentKey']])) {
                $studentRecordId = $newStudentsByKey[$row['newStudentKey']]['recordId'];
                $studentId = $newStudentsByKey[$row['newStudentKey']]['studentId'];
            } elseif ($row['action'] === 'new_student') {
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
                $newStudentsByKey[$row['newStudentKey']] = [
                    'recordId' => $studentRecordId,
                    'studentId' => $studentId
                ];
            } elseif (!empty($studentRecordId)) {
                // Existing student: only fill missing guardian/phone without overwriting existing data
                $updateStudentMissing->execute([
                    $row['guardian'], $row['guardian'],
                    $row['phone'], $row['phone'],
                    $now,
                    $studentRecordId
                ]);
                $updatedStudents++;
            } else {
                throw new RuntimeException("CSV student identity key {$row['newStudentKey']} was not created before its enrollment row.");
            }

            $identityName = normalizeStudentIdentityName($row['name']);
            $identityPhone = normalizeStudentIdentityPhone($row['phone']);
            if ($identityName !== '' && $identityPhone !== '') {
                $identityHash = hash('sha256', $identityName . '||' . $identityPhone);
                $pdo->prepare("
                    INSERT IGNORE INTO student_identity_keys (identity_key, student_record_id, student_id)
                    VALUES (?, NULL, NULL)
                ")->execute([$identityHash]);
                $identityOwnerStmt = $pdo->prepare("
                    SELECT student_record_id
                    FROM student_identity_keys
                    WHERE identity_key = ?
                    FOR UPDATE
                ");
                $identityOwnerStmt->execute([$identityHash]);
                $identityOwner = $identityOwnerStmt->fetchColumn();
                if ($identityOwner !== false && $identityOwner !== null && (int)$identityOwner !== (int)$studentRecordId) {
                    throw new RuntimeException("Student identity changed after preview; no CSV rows were committed.");
                }
                $pdo->prepare("
                    UPDATE student_identity_keys
                    SET student_record_id = ?, student_id = ?
                    WHERE identity_key = ?
                ")->execute([(int)$studentRecordId, $studentId, $identityHash]);
            }

            // Link student_batch_assignments
            if ($studentRecordId) {
                $upsertStudentBatch->execute([$studentRecordId, $batchId, $updatedBy]);
            }

            // Enrollment handling
            $enrollmentRecordId = $row['matchedEnrollmentRecordId'];
            if ($enrollmentRecordId) {
                if (empty($row['existingBatchId'])) {
                    $updateEnrollmentBatch->execute([$batchId, $now, $enrollmentRecordId]);
                }
            } else {
                $enrCode = $row['reg'] !== '' ? $row['reg'] : generateNextEnrollmentId($pdo);
                // Ensure enrollment_id uniqueness
                $chkEnr = $pdo->prepare("SELECT id, student_id, course FROM enrollments WHERE enrollment_id = ? LIMIT 1");
                $chkEnr->execute([$enrCode]);
                $existingEnrollment = $chkEnr->fetch(PDO::FETCH_ASSOC);
                if ($existingEnrollment) {
                    if (strtolower(trim((string)$existingEnrollment['student_id'])) !== strtolower(trim((string)$studentId))
                        || strtolower(trim((string)$existingEnrollment['course'])) !== strtolower(trim((string)$row['course']))) {
                        throw new RuntimeException("Enrollment ID {$enrCode} now points to a different student or course.");
                    }
                    $enrollmentRecordId = (int)$existingEnrollment['id'];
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
