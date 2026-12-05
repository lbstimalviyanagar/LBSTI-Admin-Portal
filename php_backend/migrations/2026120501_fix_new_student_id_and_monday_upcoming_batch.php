<?php

return function($pdo) {
    require_once __DIR__ . '/../controllers/StudentController.php';
    require_once __DIR__ . '/../controllers/BatchController.php';
    require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';

    ensureStudentsAndEnrollmentsTables($pdo);
    ensureBatchesTable($pdo);

    date_default_timezone_set('Asia/Kolkata');

    // 1. Safely normalize outlier student_id 'S11871188' to the canonical STU+numeric sequence
    $canonicalStudentId = null;
    $outlierStmt = $pdo->prepare("SELECT id, student_id, name, phone FROM students WHERE student_id = ? LIMIT 1");
    $outlierStmt->execute(['S11871188']);
    $outlierStudent = $outlierStmt->fetch(PDO::FETCH_ASSOC);

    if ($outlierStudent) {
        $oldSid = (string)$outlierStudent['student_id'];
        $newSid = generateNextStudentId($pdo);
        $recordId = (int)$outlierStudent['id'];

        $pdo->beginTransaction();
        try {
            $pdo->prepare("UPDATE students SET student_id = ?, updated_at = NOW() WHERE id = ?")
                ->execute([$newSid, $recordId]);

            $tableColumnMap = [
                ['enrollments', 'student_id'],
                ['fees', 'student_id'],
                ['student_attendance', 'student_id'],
                ['staff_tasks', 'assignee_student_id'],
                ['student_portal_links', 'student_id'],
                ['student_identity_keys', 'student_id']
            ];
            $colCheck = $pdo->prepare("
                SELECT COUNT(*)
                FROM information_schema.columns
                WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?
            ");
            foreach ($tableColumnMap as [$tbl, $col]) {
                $colCheck->execute([$tbl, $col]);
                if ((int)$colCheck->fetchColumn() > 0) {
                    $pdo->prepare("UPDATE `{$tbl}` SET `{$col}` = ? WHERE `{$col}` = ?")
                        ->execute([$newSid, $oldSid]);
                }
            }

            // Update exact ID token if present in institute_batches text rosters
            $rosters = $pdo->query("SELECT id, students FROM institute_batches WHERE students IS NOT NULL")->fetchAll(PDO::FETCH_ASSOC);
            $updRoster = $pdo->prepare("UPDATE institute_batches SET students = ? WHERE id = ?");
            foreach ($rosters as $r) {
                $parts = preg_split('/([\r\n,]+)/', (string)$r['students'], -1, PREG_SPLIT_DELIM_CAPTURE);
                $changed = false;
                foreach ($parts as $idx => $part) {
                    if (preg_match('/^[\r\n,]+$/', $part)) continue;
                    if (strcasecmp(trim($part), $oldSid) === 0) {
                        $parts[$idx] = $newSid;
                        $changed = true;
                    }
                }
                if ($changed) {
                    $updRoster->execute([implode('', $parts), (int)$r['id']]);
                }
            }

            // Preserve legacy alias mapping
            $colCheck->execute(['student_identity_aliases', 'legacy_student_id']);
            if ((int)$colCheck->fetchColumn() > 0) {
                $pdo->prepare("
                    INSERT INTO student_identity_aliases (legacy_student_id, canonical_student_id)
                    VALUES (?, ?)
                    ON DUPLICATE KEY UPDATE canonical_student_id = VALUES(canonical_student_id)
                ")->execute([$oldSid, $newSid]);
            }

            $pdo->commit();
            $canonicalStudentId = $newSid;
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            error_log("Migration fix S11871188 failed: " . $e->getMessage());
        }
    }

    // 2. Assign today's 2 newly enrolled students (2026-12-05) to Rachna Thakur's Upcoming 12:00 PM batch (starting Monday 2026-12-07)
    $facStmt = $pdo->query("
        SELECT id, COALESCE(NULLIF(TRIM(full_name), ''), username) AS name
        FROM portal_users
        WHERE is_active = 1
          AND (
              LOWER(COALESCE(full_name, '')) LIKE '%rachna%thakur%'
              OR LOWER(COALESCE(full_name, '')) LIKE '%rachna%'
              OR LOWER(COALESCE(username, '')) LIKE '%rachna%'
          )
        ORDER BY (CASE WHEN LOWER(COALESCE(full_name, '')) LIKE '%rachna%thakur%' THEN 0 ELSE 1 END), id ASC
        LIMIT 1
    ");
    $rachna = $facStmt->fetch(PDO::FETCH_ASSOC);
    if (!$rachna) return;
    $rachnaId = (int)$rachna['id'];

    // Locate today's 2 newly enrolled active enrollments
    $targetEnrollments = $pdo->query("
        SELECT e.id, e.student_id, e.course, e.doa, e.created_at, s.id AS student_record_id, s.name AS student_name
        FROM enrollments e
        JOIN students s ON s.student_id = e.student_id
        WHERE LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
          AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
          AND (DATE(e.created_at) = '2026-12-05' OR DATE(s.created_at) = '2026-12-05')
        ORDER BY e.id DESC
        LIMIT 2
    ")->fetchAll(PDO::FETCH_ASSOC);

    if (empty($targetEnrollments) && $canonicalStudentId) {
        $fallbackStmt = $pdo->prepare("
            SELECT e.id, e.student_id, e.course, e.doa, e.created_at, s.id AS student_record_id, s.name AS student_name
            FROM enrollments e
            JOIN students s ON s.student_id = e.student_id
            WHERE e.student_id = ?
            ORDER BY e.id DESC
            LIMIT 2
        ");
        $fallbackStmt->execute([$canonicalStudentId]);
        $targetEnrollments = $fallbackStmt->fetchAll(PDO::FETCH_ASSOC);
    }

    if (empty($targetEnrollments)) return;

    // Look for Rachna Thakur's existing Upcoming 12:00 PM batch (or create one starting Monday 2026-12-07)
    $allBatches = $pdo->query("
        SELECT id, course_name, batch_time, instructor_id, status, `date`
        FROM institute_batches
        WHERE LOWER(TRIM(COALESCE(status, 'Ongoing'))) NOT IN ('completed', 'cancelled', 'closed', 'archived')
        ORDER BY id DESC
    ")->fetchAll(PDO::FETCH_ASSOC);

    $targetBatchId = null;
    $targetBatchTime = '12:00 PM - 01:00 PM';
    $noonWindow = normalizeBatchTimeWindow('12:00 PM - 01:00 PM');

    foreach ($allBatches as $b) {
        if ((int)($b['instructor_id'] ?? 0) !== $rachnaId) continue;
        $bWin = normalizeBatchTimeWindow($b['batch_time'] ?? '');
        if ($bWin === $noonWindow || strpos($bWin, '720-') === 0) {
            if (strtolower(trim((string)($b['status'] ?? ''))) === 'upcoming') {
                $targetBatchId = (int)$b['id'];
                $targetBatchTime = trim((string)$b['batch_time']) ?: $targetBatchTime;
                break;
            }
            if ($targetBatchId === null) {
                $targetBatchId = (int)$b['id'];
                $targetBatchTime = trim((string)$b['batch_time']) ?: $targetBatchTime;
            }
        }
    }

    $primaryCourse = trim((string)($targetEnrollments[0]['course'] ?? ''));
    if ($targetBatchId === null) {
        $batchCode = generateNextBatchCode($pdo);
        $courseLabel = $primaryCourse !== '' ? $primaryCourse : 'General';
        $insBatch = $pdo->prepare("
            INSERT INTO institute_batches (
                batch_code, batch_name, batch_time, instructor_id, course_name, topic,
                student_count, students, status, `date`
            ) VALUES (?, ?, ?, ?, ?, ?, 0, '', 'Upcoming', '2026-12-07')
        ");
        $insBatch->execute([
            $batchCode,
            $courseLabel . ' (' . $targetBatchTime . ')',
            $targetBatchTime,
            $rachnaId,
            $courseLabel,
            $courseLabel
        ]);
        $targetBatchId = (int)$pdo->lastInsertId();
    } else {
        // Ensure status stays Upcoming for Monday start (2026-12-07)
        $pdo->prepare("UPDATE institute_batches SET status = 'Upcoming' WHERE id = ?")->execute([$targetBatchId]);
    }

    foreach ($targetEnrollments as $enr) {
        syncEnrollmentToBatch($pdo, [
            'enrollmentRecordId' => (int)$enr['id'],
            'course' => $enr['course'],
            'facultyId' => $rachnaId,
            'batchTime' => $targetBatchTime,
            'batchId' => $targetBatchId,
            'forceUpdateBatchLink' => true
        ]);

        // Also update student_batch_assignments if present for consistency
        try {
            $sbaCol = $pdo->prepare("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'student_batch_assignments'");
            $sbaCol->execute();
            if ((int)$sbaCol->fetchColumn() > 0) {
                $pdo->prepare("
                    INSERT INTO student_batch_assignments (student_record_id, batch_id)
                    VALUES (?, ?)
                    ON DUPLICATE KEY UPDATE batch_id = VALUES(batch_id), updated_at = CURRENT_TIMESTAMP
                ")->execute([(int)$enr['student_record_id'], $targetBatchId]);
            }
        } catch (Exception $e) {}
    }

    recalculateBatchRosterCount($pdo, $targetBatchId);
};

