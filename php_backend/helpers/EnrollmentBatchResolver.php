<?php

function normalizeBatchText($value) {
    return strtolower(trim(preg_replace('/\s+/', ' ', (string)$value)));
}

function stripCourseDurationSuffix($course) {
    $norm = normalizeBatchText($course);
    $stripped = trim(preg_replace('/\([^)]*\)/', '', $norm));
    return preg_replace('/\s+/', ' ', $stripped);
}

function parseSingleClockTokenMinutes($token, $defaultMeridiemHint = null) {
    $token = trim((string)$token);
    if ($token === '') return null;
    if (!preg_match('/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i', $token, $m)) {
        return null;
    }
    $h = (int)$m[1];
    $min = isset($m[2]) && $m[2] !== '' ? (int)$m[2] : 0;
    $mer = strtoupper($m[3] ?? '');
    if ($mer === '' && $defaultMeridiemHint) {
        $mer = $defaultMeridiemHint;
    }
    if ($mer === 'PM' && $h < 12) {
        $h += 12;
    } elseif ($mer === 'AM' && $h === 12) {
        $h = 0;
    } elseif ($mer === '') {
        // Coaching classes run ~07:00 AM to ~08:00 PM: 1..6 default to PM, 7..11 to AM, 12 to PM
        if ($h >= 1 && $h <= 6) $h += 12;
    }
    if ($h < 0 || $h > 23 || $min < 0 || $min > 59) return null;
    return ($h * 60) + $min;
}

function normalizeBatchTimeWindow($timeStr) {
    $raw = normalizeBatchText($timeStr);
    if ($raw === '') return '';
    $parts = preg_split('/\s*(?:-|–|—|\bto\b)\s*/i', $raw);
    if (count($parts) >= 2) {
        $endHint = null;
        if (preg_match('/\b(am|pm)\b/i', $parts[1], $em)) {
            $endHint = strtoupper($em[1]);
        }
        $startHint = null;
        if (preg_match('/\b(am|pm)\b/i', $parts[0], $sm)) {
            $startHint = strtoupper($sm[1]);
        }
        $startMin = parseSingleClockTokenMinutes($parts[0], $startHint);
        $endMin = parseSingleClockTokenMinutes($parts[1], $endHint ?: $startHint);
        if ($startMin !== null && $endMin !== null) {
            if ($endMin < $startMin && $endMin + 720 <= 1439 && $endHint === null) {
                $endMin += 720;
            }
            return $startMin . '-' . $endMin;
        }
    }
    return $raw;
}

function enrollmentBatchCoursesMatch($enrCourse, $batchCourse) {
    $ec = normalizeBatchText($enrCourse);
    $bc = normalizeBatchText($batchCourse);
    if ($ec === '' || $bc === '') return true;
    if ($ec === $bc) return true;
    $eBase = stripCourseDurationSuffix($ec);
    $bBase = stripCourseDurationSuffix($bc);
    if ($eBase !== '' && $bBase !== '' && $eBase === $bBase) return true;
    return false;
}

function findEnrollmentBatchId($pdo, $course, $facultyId, $batchTime) {
    $batches = $pdo->query("
        SELECT id, course_name, batch_time, instructor_id, status
        FROM institute_batches
        WHERE LOWER(TRIM(COALESCE(status, 'Ongoing'))) NOT IN ('completed', 'cancelled', 'closed', 'archived')
        ORDER BY id DESC
    ")->fetchAll(PDO::FETCH_ASSOC);

    $courseKey = normalizeBatchText($course);
    $timeKey = normalizeBatchTimeWindow($batchTime);
    if ($timeKey === '') return null;

    $matches = array_values(array_filter($batches, function($batch) use ($courseKey, $timeKey) {
        $bTimeKey = normalizeBatchTimeWindow($batch["batch_time"] ?? "");
        if ($bTimeKey !== $timeKey) return false;
        if ($courseKey === '') return true;
        return enrollmentBatchCoursesMatch($courseKey, $batch["course_name"] ?? "");
    }));

    if (empty($matches) && (int)$facultyId > 0) {
        // Fallback: if faculty + timing uniquely matches 1 non-completed batch even if course label was entered differently
        $facTimeMatches = array_values(array_filter($batches, function($batch) use ($facultyId, $timeKey) {
            return (int)($batch["instructor_id"] ?? 0) === (int)$facultyId
                && normalizeBatchTimeWindow($batch["batch_time"] ?? "") === $timeKey;
        }));
        if (count($facTimeMatches) === 1) {
            return (int)$facTimeMatches[0]["id"];
        }
    }

    if ((int)$facultyId > 0) {
        $facultyMatches = array_values(array_filter($matches, function($batch) use ($facultyId) {
            return (int)($batch["instructor_id"] ?? 0) === (int)$facultyId;
        }));
        if (count($facultyMatches) >= 1) return (int)$facultyMatches[0]["id"];
        $unassignedMatches = array_values(array_filter($matches, function($batch) {
            return (int)($batch["instructor_id"] ?? 0) === 0;
        }));
        if (count($unassignedMatches) === 1) return (int)$unassignedMatches[0]["id"];
        return null;
    }

    if (count($matches) === 1) {
        return (int)$matches[0]["id"];
    }
    return null;
}

function recalculateBatchRosterCount($pdo, $batchId) {
    $bid = (int)$batchId;
    if ($bid <= 0) return;

    try {
        $namesByKey = [];
        $enrStmt = $pdo->prepare("
            SELECT s.student_id, s.name
            FROM enrollments e
            JOIN students s ON s.student_id = e.student_id
            WHERE e.batch_id = ?
              AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
              AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
            ORDER BY s.name ASC
        ");
        $enrStmt->execute([$bid]);
        while ($row = $enrStmt->fetch(PDO::FETCH_ASSOC)) {
            $k = strtolower(trim((string)($row['student_id'] ?: $row['name'])));
            if ($k !== '') $namesByKey[$k] = trim((string)$row['name']);
        }

        try {
            $sbaStmt = $pdo->prepare("
                SELECT s.student_id, s.name
                FROM student_batch_assignments sba
                JOIN students s ON s.id = sba.student_record_id
                WHERE sba.batch_id = ?
                  AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
                  AND (
                      NOT EXISTS (SELECT 1 FROM enrollments e0 WHERE e0.student_id = s.student_id)
                      OR EXISTS (SELECT 1 FROM enrollments e1 WHERE e1.student_id = s.student_id AND LOWER(TRIM(COALESCE(e1.status, 'Active'))) = 'active')
                  )
                ORDER BY s.name ASC
            ");
            $sbaStmt->execute([$bid]);
            while ($row = $sbaStmt->fetch(PDO::FETCH_ASSOC)) {
                $k = strtolower(trim((string)($row['student_id'] ?: $row['name'])));
                if ($k !== '' && !isset($namesByKey[$k])) $namesByKey[$k] = trim((string)$row['name']);
            }
        } catch (Exception $e) {}

        $count = count($namesByKey);
        if ($count > 0) {
            $rosterStr = implode(', ', array_values($namesByKey));
            $upd = $pdo->prepare("UPDATE institute_batches SET student_count = ?, students = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
            $upd->execute([$count, $rosterStr, $bid]);
        } else {
            $upd = $pdo->prepare("UPDATE institute_batches SET student_count = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
            $upd->execute([$bid]);
        }
    } catch (Exception $e) {}
}

function syncEnrollmentToBatch($pdo, array $opts) {
    require_once __DIR__ . '/../controllers/BatchController.php';
    ensureBatchesTable($pdo);

    date_default_timezone_set('Asia/Kolkata');

    $enrollmentRecordId = (int)($opts['enrollmentRecordId'] ?? 0);
    if ($enrollmentRecordId <= 0) return null;

    $enrStmt = $pdo->prepare("SELECT id, student_id, course, doa, batch_id FROM enrollments WHERE id = ? LIMIT 1");
    $enrStmt->execute([$enrollmentRecordId]);
    $enrollment = $enrStmt->fetch(PDO::FETCH_ASSOC);
    if (!$enrollment) return null;

    $oldBatchId = !empty($enrollment['batch_id']) ? (int)$enrollment['batch_id'] : null;
    $course = trim((string)($opts['course'] ?? $enrollment['course'] ?? ''));
    $facultyId = !empty($opts['facultyId']) ? (int)$opts['facultyId'] : 0;
    $batchTime = trim((string)($opts['batchTime'] ?? ''));
    $explicitBatchId = !empty($opts['batchId']) ? (int)$opts['batchId'] : 0;
    $requestedStatus = trim((string)($opts['batchStatus'] ?? ''));
    $requestedStartDate = trim((string)($opts['batchStartDate'] ?? ''));
    $updatedBy = !empty($opts['updatedBy']) ? (int)$opts['updatedBy'] : null;
    $forceUpdateBatchLink = !empty($opts['forceUpdateBatchLink']);

    $resolvedBatchId = null;

    // 1. Explicit batch selected by user
    if ($explicitBatchId > 0) {
        $bStmt = $pdo->prepare("SELECT id, instructor_id, batch_time, status FROM institute_batches WHERE id = ? LIMIT 1");
        $bStmt->execute([$explicitBatchId]);
        $batchRow = $bStmt->fetch(PDO::FETCH_ASSOC);
        if ($batchRow) {
            $resolvedBatchId = (int)$batchRow['id'];
            if ($facultyId <= 0 && !empty($batchRow['instructor_id'])) {
                $facultyId = (int)$batchRow['instructor_id'];
            }
            if ($batchTime === '' && !empty($batchRow['batch_time'])) {
                $batchTime = trim((string)$batchRow['batch_time']);
            }
        }
    }

    // 2. Match existing batch or auto-create when Faculty + Timing are provided
    if ($resolvedBatchId === null && $facultyId > 0 && $batchTime !== '') {
        $resolvedBatchId = findEnrollmentBatchId($pdo, $course, $facultyId, $batchTime);

        if ($resolvedBatchId === null) {
            $todayIst = date('Y-m-d');
            $startDate = ($requestedStartDate !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $requestedStartDate))
                ? $requestedStartDate
                : ((!empty($enrollment['doa']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $enrollment['doa'])) ? $enrollment['doa'] : $todayIst);

            $statusLower = strtolower($requestedStatus);
            if ($statusLower === 'upcoming') {
                $newStatus = 'Upcoming';
            } elseif ($statusLower === 'ongoing') {
                $newStatus = 'Ongoing';
            } else {
                $newStatus = ($startDate > $todayIst) ? 'Upcoming' : 'Ongoing';
            }

            $batchCode = generateNextBatchCode($pdo);
            $courseLabel = $course !== '' ? $course : 'General';
            $batchName = $courseLabel . ' (' . $batchTime . ')';

            $insBatch = $pdo->prepare("
                INSERT INTO institute_batches (
                    batch_code, batch_name, batch_time, instructor_id, course_name, topic,
                    student_count, students, status, `date`
                ) VALUES (?, ?, ?, ?, ?, ?, 0, '', ?, ?)
            ");
            $insBatch->execute([
                $batchCode, $batchName, $batchTime, $facultyId, $courseLabel, $courseLabel,
                $newStatus, $startDate
            ]);
            $resolvedBatchId = (int)$pdo->lastInsertId();
        } else {
            // If an existing unassigned batch was matched and we have facultyId, link instructor_id only if currently unassigned
            $chkInst = $pdo->prepare("UPDATE institute_batches SET instructor_id = ? WHERE id = ? AND (instructor_id IS NULL OR instructor_id = 0)");
            $chkInst->execute([$facultyId, $resolvedBatchId]);
        }
    }

    // 3. Upsert enrollment_schedule_assignments when facultyId + batchTime exist
    if ($facultyId > 0 && $batchTime !== '') {
        $esaStmt = $pdo->prepare("
            INSERT INTO enrollment_schedule_assignments (enrollment_record_id, faculty_id, batch_time, updated_by)
            VALUES (?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                faculty_id = VALUES(faculty_id),
                batch_time = VALUES(batch_time),
                updated_by = VALUES(updated_by),
                updated_at = CURRENT_TIMESTAMP
        ");
        $esaStmt->execute([$enrollmentRecordId, $facultyId, $batchTime, $updatedBy]);
    }

    // 4. Link enrollments.batch_id and sync counts (without altering batch status such as 'Upcoming')
    if ($resolvedBatchId !== null && ($forceUpdateBatchLink || empty($enrollment['batch_id']))) {
        $linkStmt = $pdo->prepare("UPDATE enrollments SET batch_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
        $linkStmt->execute([$resolvedBatchId, $enrollmentRecordId]);

        recalculateBatchRosterCount($pdo, $resolvedBatchId);
        if ($oldBatchId !== null && $oldBatchId !== $resolvedBatchId) {
            recalculateBatchRosterCount($pdo, $oldBatchId);
        }
    }

    return $resolvedBatchId;
}

function resolveCourseRecord($pdo, $courseName = '', $explicitCourseId = null) {
    $courseControllerPath = __DIR__ . '/../controllers/CourseContentController.php';
    if (file_exists($courseControllerPath)) {
        require_once $courseControllerPath;
        if (function_exists('ensureCourseContentTables')) {
            ensureCourseContentTables($pdo);
        }
    }

    try {
        $cid = filter_var($explicitCourseId, FILTER_VALIDATE_INT, ["options" => ["min_range" => 1]]);
        if ($cid !== false) {
            $stmt = $pdo->prepare("SELECT id, name, code FROM courses WHERE id = ? LIMIT 1");
            $stmt->execute([$cid]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($row) return $row;
        }

        $name = trim((string)$courseName);
        if ($name === '') return null;

        $stmt = $pdo->prepare("
            SELECT id, name, code
            FROM courses
            WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))
               OR LOWER(TRIM(code)) = LOWER(TRIM(?))
            ORDER BY is_active DESC, id ASC
            LIMIT 1
        ");
        $stmt->execute([$name, $name]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        if ($row) return $row;

        // Fallback: base name match without trailing duration suffix e.g. "(6 Months)"
        $base = stripCourseDurationSuffix($name);
        if ($base !== '') {
            $all = $pdo->query("SELECT id, name, code FROM courses ORDER BY is_active DESC, id ASC")->fetchAll(PDO::FETCH_ASSOC);
            foreach ($all as $c) {
                if (stripCourseDurationSuffix($c['name'] ?? '') === $base) {
                    return $c;
                }
            }
        }
    } catch (Throwable $e) {
        error_log('resolveCourseRecord failed: ' . $e->getMessage());
    }
    return null;
}
