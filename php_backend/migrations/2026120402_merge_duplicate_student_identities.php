<?php

return function($pdo) {
    require_once __DIR__ . '/../helpers/StudentIdentity.php';
    $pdo->exec("CREATE TABLE IF NOT EXISTS `student_identity_merge_archive` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `canonical_student_record_id` BIGINT UNSIGNED NOT NULL,
        `canonical_student_id` VARCHAR(50) NOT NULL,
        `merged_student_record_id` BIGINT UNSIGNED NOT NULL,
        `merged_student_id` VARCHAR(50) NOT NULL,
        `student_snapshot` LONGTEXT NOT NULL,
        `merged_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        UNIQUE KEY `uq_merged_student_record` (`merged_student_record_id`),
        KEY `idx_identity_merge_canonical` (`canonical_student_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
    $pdo->exec("CREATE TABLE IF NOT EXISTS `student_identity_merge_reviews` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `canonical_student_record_id` BIGINT UNSIGNED DEFAULT NULL,
        `duplicate_student_record_id` BIGINT UNSIGNED DEFAULT NULL,
        `canonical_student_id` VARCHAR(50) DEFAULT NULL,
        `duplicate_student_id` VARCHAR(50) DEFAULT NULL,
        `incoming_name` VARCHAR(255) DEFAULT NULL,
        `incoming_phone` VARCHAR(50) DEFAULT NULL,
        `source` VARCHAR(50) NOT NULL DEFAULT 'database_merge',
        `reason` TEXT NOT NULL,
        `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        UNIQUE KEY `uq_identity_review_duplicate` (`duplicate_student_record_id`),
        KEY `idx_identity_review_canonical` (`canonical_student_record_id`),
        KEY `idx_identity_review_status` (`status`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
    $pdo->exec("CREATE TABLE IF NOT EXISTS `student_identity_aliases` (
        `legacy_student_id` VARCHAR(50) NOT NULL,
        `canonical_student_id` VARCHAR(50) NOT NULL,
        `merged_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`legacy_student_id`),
        KEY `idx_identity_alias_canonical` (`canonical_student_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
    $pdo->exec("CREATE TABLE IF NOT EXISTS `student_identity_keys` (
        `identity_key` CHAR(64) NOT NULL,
        `student_record_id` BIGINT UNSIGNED DEFAULT NULL,
        `student_id` VARCHAR(50) DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`identity_key`),
        KEY `idx_identity_key_student` (`student_record_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $tables = $pdo->query("
        SELECT TABLE_NAME
        FROM information_schema.tables
        WHERE table_schema = DATABASE()
    ")->fetchAll(PDO::FETCH_COLUMN);
    if (!in_array('students', $tables, true)) return;

    $columnsByTable = [];
    $columnRows = $pdo->query("
        SELECT TABLE_NAME, COLUMN_NAME
        FROM information_schema.columns
        WHERE table_schema = DATABASE()
    ")->fetchAll(PDO::FETCH_ASSOC);
    foreach ($columnRows as $column) {
        $columnsByTable[$column['TABLE_NAME']][$column['COLUMN_NAME']] = true;
    }

    $students = $pdo->query("
        SELECT *
        FROM students
        ORDER BY created_at ASC, id ASC
    ")->fetchAll(PDO::FETCH_ASSOC);
    $groups = [];
    foreach ($students as $student) {
        $name = normalizeStudentIdentityName($student['name'] ?? '');
        $phone = normalizeStudentIdentityPhone($student['phone'] ?? '');
        if ($name === '' || $phone === '') continue;
        $groups[$name . '||' . $phone][] = $student;
    }

    foreach ($groups as $group) {
        if (count($group) < 2) continue;
        $canonical = $group[0];
        $duplicates = array_slice($group, 1);
        $identityRows = array_merge([$canonical], $duplicates);
        $recordIds = array_map(function($student) {
            return (int)$student['id'];
        }, $identityRows);
        $studentIds = array_map(function($student) {
            return (string)$student['student_id'];
        }, $identityRows);
        $reasons = [];
        $batchAssignments = [];

        if (isset($columnsByTable['student_portal_links']['student_id'])) {
            $links = $pdo->prepare("
                SELECT COUNT(DISTINCT portal_user_id)
                FROM student_portal_links
                WHERE student_id IN (" . implode(',', array_fill(0, count($studentIds), '?')) . ")
            ");
            $links->execute($studentIds);
            if ((int)$links->fetchColumn() > 1) $reasons[] = 'Multiple student portal accounts are linked to this identity.';
        }

        if (isset($columnsByTable['student_attendance']['student_id'])) {
            $attendance = $pdo->prepare("
                SELECT `date`, batch_id
                FROM student_attendance
                WHERE student_id IN (" . implode(',', array_fill(0, count($studentIds), '?')) . ")
            ");
            $attendance->execute($studentIds);
            $attendanceKeys = [];
            while ($row = $attendance->fetch(PDO::FETCH_ASSOC)) {
                $key = (string)$row['date'] . '||' . ($row['batch_id'] === null ? 'NULL' : (string)$row['batch_id']);
                $attendanceKeys[$key] = ($attendanceKeys[$key] ?? 0) + 1;
            }
            if (count(array_filter($attendanceKeys, function($count) {
                return $count > 1;
            })) > 0) {
                $reasons[] = 'Attendance records would collide on the same date and batch.';
            }
        }

        if (isset($columnsByTable['fees']['student_id'])
            && isset($columnsByTable['fees']['enquiry_id'])) {
            $unresolvedFees = $pdo->prepare("
                SELECT COUNT(*)
                FROM fees
                WHERE enquiry_id IN (" . implode(',', array_fill(0, count($recordIds), '?')) . ")
                  AND (student_id IS NULL OR student_id NOT IN (" . implode(',', array_fill(0, count($studentIds), '?')) . "))
            ");
            $unresolvedFees->execute(array_merge($recordIds, $studentIds));
            if ((int)$unresolvedFees->fetchColumn() > 0) {
                $reasons[] = 'Payment rows reference student record IDs without a matching Student ID; admin verification is required.';
            }
        }

        if (isset($columnsByTable['student_batch_assignments']['student_record_id'])
            && isset($columnsByTable['student_batch_assignments']['batch_id'])
            && isset($columnsByTable['enrollments']['student_id'])
            && isset($columnsByTable['institute_batches']['course_name'])) {
            $assignments = $pdo->prepare("
                SELECT sba.student_record_id, sba.batch_id, b.course_name
                FROM student_batch_assignments sba
                LEFT JOIN institute_batches b ON b.id = sba.batch_id
                WHERE sba.student_record_id IN (" . implode(',', array_fill(0, count($recordIds), '?')) . ")
                  AND sba.batch_id IS NOT NULL
            ");
            $assignments->execute($recordIds);
            while ($assignment = $assignments->fetch(PDO::FETCH_ASSOC)) {
                $sourceStudent = null;
                foreach ($identityRows as $student) {
                    if ((int)$student['id'] === (int)$assignment['student_record_id']) {
                        $sourceStudent = $student;
                        break;
                    }
                }
                if (!$sourceStudent || !$assignment['course_name']) {
                    $reasons[] = 'A student batch assignment has no matching batch record.';
                    continue;
                }

                $enrollmentStmt = $pdo->prepare("
                    SELECT id, batch_id
                    FROM enrollments
                    WHERE student_id = ? AND LOWER(TRIM(course)) = LOWER(TRIM(?))
                ");
                $enrollmentStmt->execute([$sourceStudent['student_id'], $assignment['course_name']]);
                $matchingEnrollments = $enrollmentStmt->fetchAll(PDO::FETCH_ASSOC);
                if (count($matchingEnrollments) !== 1
                    || (!empty($matchingEnrollments[0]['batch_id'])
                        && (int)$matchingEnrollments[0]['batch_id'] !== (int)$assignment['batch_id'])) {
                    $reasons[] = 'A student batch assignment cannot be matched to one enrollment by course.';
                    continue;
                }
                $batchAssignments[] = [
                    'studentRecordId' => (int)$sourceStudent['id'],
                    'enrollmentId' => (int)$matchingEnrollments[0]['id'],
                    'batchId' => (int)$assignment['batch_id'],
                    'updatedBy' => null
                ];
            }
        } elseif (isset($columnsByTable['student_batch_assignments']['student_record_id'])) {
            $reasons[] = 'Student batch assignments cannot be safely reconciled with enrollment records.';
        }

        if (isset($columnsByTable['student_identity_aliases']['legacy_student_id'])) {
            $aliasStmt = $pdo->prepare("
                SELECT canonical_student_id
                FROM student_identity_aliases
                WHERE legacy_student_id = ?
                LIMIT 1
            ");
            foreach ($duplicates as $duplicate) {
                $aliasStmt->execute([$duplicate['student_id']]);
                $existingAlias = $aliasStmt->fetchColumn();
                if ($existingAlias !== false && (string)$existingAlias !== (string)$canonical['student_id']) {
                    $reasons[] = 'An old Student ID already aliases a different canonical record.';
                    break;
                }
            }
        }

        if ($reasons) {
            $review = $pdo->prepare("
                INSERT INTO student_identity_merge_reviews
                    (canonical_student_record_id, duplicate_student_record_id, canonical_student_id, duplicate_student_id, source, reason)
                VALUES (?, ?, ?, ?, 'database_merge', ?)
                ON DUPLICATE KEY UPDATE reason = VALUES(reason), status = 'pending'
            ");
            foreach ($duplicates as $duplicate) {
                $review->execute([
                    (int)$canonical['id'],
                    (int)$duplicate['id'],
                    $canonical['student_id'],
                    $duplicate['student_id'],
                    implode(' ', array_unique($reasons))
                ]);
            }
            continue;
        }

        $pdo->beginTransaction();
        try {
            $now = date('Y-m-d H:i:s');
            $updateEnrollment = $pdo->prepare("
                UPDATE enrollments
                SET batch_id = ?
                WHERE id = ? AND batch_id IS NULL
            ");
            foreach ($batchAssignments as $assignment) {
                $updateEnrollment->execute([$assignment['batchId'], $assignment['enrollmentId']]);
            }

            $allBatchIds = array_values(array_unique(array_column($batchAssignments, 'batchId')));
            if (isset($columnsByTable['student_batch_assignments']['student_record_id'])) {
                $assignmentRows = $pdo->prepare("
                    SELECT batch_id, updated_by
                    FROM student_batch_assignments
                    WHERE student_record_id IN (" . implode(',', array_fill(0, count($recordIds), '?')) . ")
                ");
                $assignmentRows->execute($recordIds);
                $allAssignmentRows = $assignmentRows->fetchAll(PDO::FETCH_ASSOC);
                $allBatchIds = array_values(array_unique(array_filter(array_map(function($row) {
                    return $row['batch_id'] === null ? null : (int)$row['batch_id'];
                }, $allAssignmentRows))));
                $updatedBy = null;
                foreach ($allAssignmentRows as $assignmentRow) {
                    if (!empty($assignmentRow['updated_by'])) $updatedBy = (int)$assignmentRow['updated_by'];
                }
                $deleteAssignments = $pdo->prepare("
                    DELETE FROM student_batch_assignments
                    WHERE student_record_id IN (" . implode(',', array_fill(0, count($recordIds), '?')) . ")
                ");
                $deleteAssignments->execute($recordIds);
                if ($allAssignmentRows) {
                    $saveAssignment = $pdo->prepare("
                        INSERT INTO student_batch_assignments (student_record_id, batch_id, updated_by)
                        VALUES (?, ?, ?)
                    ");
                    $saveAssignment->execute([
                        (int)$canonical['id'],
                        count($allBatchIds) === 1 ? $allBatchIds[0] : null,
                        $updatedBy
                    ]);
                }
            }

            foreach ($duplicates as $duplicate) {
                if (isset($columnsByTable['enrollments']['student_id'])) {
                    $pdo->prepare("UPDATE enrollments SET student_id = ? WHERE student_id = ?")
                        ->execute([$canonical['student_id'], $duplicate['student_id']]);
                }
                if (isset($columnsByTable['student_attendance']['student_id'])) {
                    $pdo->prepare("UPDATE student_attendance SET student_id = ? WHERE student_id = ?")
                        ->execute([$canonical['student_id'], $duplicate['student_id']]);
                }
                if (isset($columnsByTable['fees']['student_id'])) {
                    if (isset($columnsByTable['fees']['enquiry_id'])) {
                        $pdo->prepare("
                            UPDATE fees
                            SET student_id = ?,
                                enquiry_id = IF(enquiry_id = ?, ?, enquiry_id)
                            WHERE student_id = ?
                        ")->execute([
                            $canonical['student_id'],
                            (int)$duplicate['id'],
                            (int)$canonical['id'],
                            $duplicate['student_id']
                        ]);
                    } else {
                        $pdo->prepare("UPDATE fees SET student_id = ? WHERE student_id = ?")
                            ->execute([$canonical['student_id'], $duplicate['student_id']]);
                    }
                }
                if (isset($columnsByTable['staff_tasks']['assignee_student_id'])) {
                    $pdo->prepare("UPDATE staff_tasks SET assignee_student_id = ? WHERE assignee_student_id = ?")
                        ->execute([$canonical['student_id'], $duplicate['student_id']]);
                }
                if (isset($columnsByTable['student_portal_links']['student_id'])) {
                    $pdo->prepare("UPDATE student_portal_links SET student_id = ? WHERE student_id = ?")
                        ->execute([$canonical['student_id'], $duplicate['student_id']]);
                }
                if (isset($columnsByTable['institute_batches']['students'])) {
                    $rosters = $pdo->query("SELECT id, students FROM institute_batches WHERE students IS NOT NULL")
                        ->fetchAll(PDO::FETCH_ASSOC);
                    $updateRoster = $pdo->prepare("UPDATE institute_batches SET students = ? WHERE id = ?");
                    foreach ($rosters as $roster) {
                        $parts = preg_split('/([\r\n,]+)/', (string)$roster['students'], -1, PREG_SPLIT_DELIM_CAPTURE);
                        $changed = false;
                        foreach ($parts as $index => $part) {
                            if (preg_match('/^[\r\n,]+$/', $part)) continue;
                            if (strtolower(trim($part)) === strtolower(trim((string)$duplicate['student_id']))) {
                                $parts[$index] = $canonical['student_id'];
                                $changed = true;
                            }
                        }
                        if ($changed) {
                            $updateRoster->execute([implode('', $parts), (int)$roster['id']]);
                        }
                    }
                }

                $snapshot = [
                    'student' => $duplicate,
                    'batchAssignments' => array_values(array_filter($batchAssignments, function($assignment) use ($duplicate) {
                        return $assignment['studentRecordId'] === (int)$duplicate['id'];
                    }))
                ];
                $pdo->prepare("
                    INSERT INTO student_identity_merge_archive
                        (canonical_student_record_id, canonical_student_id, merged_student_record_id, merged_student_id, student_snapshot)
                    VALUES (?, ?, ?, ?, ?)
                ")->execute([
                    (int)$canonical['id'],
                    $canonical['student_id'],
                    (int)$duplicate['id'],
                    $duplicate['student_id'],
                    json_encode($snapshot, JSON_UNESCAPED_UNICODE)
                ]);
                $pdo->prepare("
                    INSERT INTO student_identity_aliases (legacy_student_id, canonical_student_id)
                    VALUES (?, ?)
                    ON DUPLICATE KEY UPDATE canonical_student_id = VALUES(canonical_student_id)
                ")->execute([$duplicate['student_id'], $canonical['student_id']]);
            }

            $personalUpdates = [];
            $personalParams = [];
            foreach (['guardian_name', 'email', 'remarks'] as $field) {
                if (!isset($columnsByTable['students'][$field]) || trim((string)($canonical[$field] ?? '')) !== '') continue;
                foreach ($duplicates as $duplicate) {
                    if (trim((string)($duplicate[$field] ?? '')) !== '') {
                        $personalUpdates[] = "{$field} = ?";
                        $personalParams[] = $duplicate[$field];
                        break;
                    }
                }
            }
            foreach (['balance', 'total_fees'] as $field) {
                if (!isset($columnsByTable['students'][$field])) continue;
                $values = array_map(function($student) use ($field) {
                    return (float)($student[$field] ?? 0);
                }, $identityRows);
                $personalUpdates[] = "{$field} = ?";
                $personalParams[] = max($values);
            }
            if ($personalUpdates) {
                $personalParams[] = (int)$canonical['id'];
                $pdo->prepare("UPDATE students SET " . implode(', ', $personalUpdates) . " WHERE id = ?")
                    ->execute($personalParams);
            }

            $deleteStudent = $pdo->prepare("DELETE FROM students WHERE id = ?");
            foreach ($duplicates as $duplicate) {
                $deleteStudent->execute([(int)$duplicate['id']]);
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            error_log('Student identity merge failed for ' . $canonical['student_id'] . ': ' . $e->getMessage());
            $review = $pdo->prepare("
                INSERT INTO student_identity_merge_reviews
                    (canonical_student_record_id, duplicate_student_record_id, canonical_student_id, duplicate_student_id, source, reason)
                VALUES (?, ?, ?, ?, 'database_merge', ?)
                ON DUPLICATE KEY UPDATE reason = VALUES(reason), status = 'pending'
            ");
            foreach ($duplicates as $duplicate) {
                $review->execute([
                    (int)$canonical['id'],
                    (int)$duplicate['id'],
                    $canonical['student_id'],
                    $duplicate['student_id'],
                    'Merge rolled back safely: ' . $e->getMessage()
                ]);
            }
        }
    }

    $students = $pdo->query("
        SELECT id, student_id, name, phone
        FROM students
        ORDER BY created_at ASC, id ASC
    ")->fetchAll(PDO::FETCH_ASSOC);
    $saveIdentityKey = $pdo->prepare("
        INSERT IGNORE INTO student_identity_keys (identity_key, student_record_id, student_id)
        VALUES (?, ?, ?)
    ");
    foreach ($students as $student) {
        $name = normalizeStudentIdentityName($student['name'] ?? '');
        $phone = normalizeStudentIdentityPhone($student['phone'] ?? '');
        if ($name === '' || $phone === '') continue;
        $saveIdentityKey->execute([
            hash('sha256', $name . '||' . $phone),
            (int)$student['id'],
            $student['student_id']
        ]);
    }
};
