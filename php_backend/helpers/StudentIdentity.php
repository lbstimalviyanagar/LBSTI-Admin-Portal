<?php

function normalizeStudentIdentityName($value) {
    $name = trim(preg_replace('/\s+/', ' ', (string)$value));
    if (class_exists('Normalizer')) {
        $name = Normalizer::normalize($name, Normalizer::FORM_KC) ?: $name;
    }
    return function_exists('mb_strtolower') ? mb_strtolower($name, 'UTF-8') : strtolower($name);
}

function normalizeStudentIdentityPhone($value) {
    $phone = preg_replace('/\D+/', '', (string)$value);
    return strlen($phone) > 10 ? substr($phone, -10) : $phone;
}

function findStudentIdentityMatches($pdo, $name, $phone) {
    $nameKey = normalizeStudentIdentityName($name);
    $phoneKey = normalizeStudentIdentityPhone($phone);
    if ($nameKey === '' || $phoneKey === '') return [];

    $students = $pdo->query("SELECT * FROM students")->fetchAll(PDO::FETCH_ASSOC);
    return array_values(array_filter($students, function($student) use ($nameKey, $phoneKey) {
        return normalizeStudentIdentityName($student['name'] ?? '') === $nameKey
            && normalizeStudentIdentityPhone($student['phone'] ?? '') === $phoneKey;
    }));
}

function findStudentNameCandidates($pdo, $name) {
    $nameKey = normalizeStudentIdentityName($name);
    if ($nameKey === '') return [];
    $students = $pdo->query("SELECT * FROM students")->fetchAll(PDO::FETCH_ASSOC);
    return array_values(array_filter($students, function($student) use ($nameKey) {
        return normalizeStudentIdentityName($student['name'] ?? '') === $nameKey;
    }));
}

function recordStudentIdentityReview($pdo, $candidate, $incomingName, $incomingPhone, $source, $reason) {
    $stmt = $pdo->prepare("
        INSERT INTO student_identity_merge_reviews
            (canonical_student_record_id, duplicate_student_record_id, canonical_student_id, duplicate_student_id,
             incoming_name, incoming_phone, source, reason)
        VALUES (?, NULL, ?, NULL, ?, ?, ?, ?)
    ");
    $stmt->execute([
        $candidate['id'] ?? null,
        $candidate['student_id'] ?? null,
        trim((string)$incomingName),
        trim((string)$incomingPhone),
        $source,
        $reason
    ]);
}

function generateNextStudentId(PDO $pdo): string {
    $sql = "SELECT COALESCE(MAX(CAST(SUBSTRING(student_id, 4) AS UNSIGNED)), 0) FROM students WHERE student_id REGEXP '^STU[0-9]+$'";
    if ($pdo->inTransaction()) {
        $sql .= " FOR UPDATE";
    }
    $max = 0;
    try {
        $val = $pdo->query($sql)->fetchColumn();
        $max = ($val !== false && $val !== null) ? (int)$val : 0;
    } catch (Exception $e) {
        $max = 0;
    }

    if ($max < 1) {
        $max = 1000;
    }

    $chkStudent = $pdo->prepare("SELECT id FROM students WHERE student_id = ? LIMIT 1");
    $chkAlias = null;
    try {
        $pdo->query("SELECT 1 FROM student_identity_aliases LIMIT 1");
        $chkAlias = $pdo->prepare("SELECT 1 FROM student_identity_aliases WHERE legacy_student_id = ? LIMIT 1");
    } catch (Exception $e) {}

    do {
        $max++;
        $candidate = 'STU' . str_pad((string)$max, 4, '0', STR_PAD_LEFT);
        $chkStudent->execute([$candidate]);
        $exists = (bool)$chkStudent->fetchColumn();
        if (!$exists && $chkAlias) {
            $chkAlias->execute([$candidate]);
            $exists = (bool)$chkAlias->fetchColumn();
        }
    } while ($exists);

    return $candidate;
}

function normalizeMisalignedStudentIds(PDO $pdo) {
    static $checkedThisRequest = false;
    if ($checkedThisRequest) {
        return ['normalized' => 0];
    }
    $checkedThisRequest = true;

    try {
        $hasMisaligned = $pdo->query("
            SELECT 1 FROM students
            WHERE student_id IS NOT NULL
              AND TRIM(student_id) <> ''
              AND student_id NOT REGEXP '^STU[0-9]+$'
            LIMIT 1
        ")->fetchColumn();
        if (!$hasMisaligned) {
            return ['normalized' => 0];
        }
    } catch (Exception $e) {
        return ['normalized' => 0];
    }

    // Ensure alias table exists before starting transaction
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS `student_identity_aliases` (
            `legacy_student_id` VARCHAR(50) NOT NULL,
            `canonical_student_id` VARCHAR(50) NOT NULL,
            `merged_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (`legacy_student_id`),
            KEY `idx_identity_alias_canonical` (`canonical_student_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
    } catch (Exception $e) {}

    date_default_timezone_set('Asia/Kolkata');
    $now = date('Y-m-d H:i:s');
    $normalizedCount = 0;

    $startedTx = false;
    if (!$pdo->inTransaction()) {
        $pdo->beginTransaction();
        $startedTx = true;
    }

    try {
        $misalignedRows = $pdo->query("
            SELECT id, student_id
            FROM students
            WHERE student_id IS NOT NULL
              AND TRIM(student_id) <> ''
              AND student_id NOT REGEXP '^STU[0-9]+$'
            ORDER BY id ASC
            FOR UPDATE
        ")->fetchAll(PDO::FETCH_ASSOC);

        if (empty($misalignedRows)) {
            if ($startedTx && $pdo->inTransaction()) $pdo->commit();
            return ['normalized' => 0];
        }

        $updStudent = $pdo->prepare("UPDATE students SET student_id = ?, updated_at = ? WHERE id = ?");
        $updEnr = $pdo->prepare("UPDATE enrollments SET student_id = ?, updated_at = ? WHERE student_id = ?");
        $updFees = $pdo->prepare("UPDATE fees SET student_id = ?, updated_at = ? WHERE student_id = ?");
        $updSbaTouch = $pdo->prepare("UPDATE student_batch_assignments SET updated_at = CURRENT_TIMESTAMP WHERE student_record_id = ?");
        $updAdm = $pdo->prepare("UPDATE admission_applications SET approved_student_id = ? WHERE approved_student_id = ?");
        $updAlias = $pdo->prepare("
            INSERT INTO student_identity_aliases (legacy_student_id, canonical_student_id)
            VALUES (?, ?)
            ON DUPLICATE KEY UPDATE canonical_student_id = VALUES(canonical_student_id)
        ");

        foreach ($misalignedRows as $row) {
            $recordId = (int)$row['id'];
            $oldSid = trim((string)$row['student_id']);
            if ($oldSid === '') continue;

            $newSid = generateNextStudentId($pdo);

            $updStudent->execute([$newSid, $now, $recordId]);
            $updEnr->execute([$newSid, $now, $oldSid]);
            $updFees->execute([$newSid, $now, $oldSid]);

            try {
                $updSbaTouch->execute([$recordId]);
            } catch (Exception $e) {}

            try {
                $existingAttStmt = $pdo->prepare("SELECT date, COALESCE(CAST(batch_id AS CHAR), '') AS bkey FROM student_attendance WHERE student_id = ?");
                $existingAttStmt->execute([$newSid]);
                $attSeen = [];
                foreach ($existingAttStmt->fetchAll(PDO::FETCH_ASSOC) as $ar) {
                    $attSeen[$ar['date'] . '||' . $ar['bkey']] = true;
                }
                $oldAttStmt = $pdo->prepare("SELECT id, date, COALESCE(CAST(batch_id AS CHAR), '') AS bkey FROM student_attendance WHERE student_id = ?");
                $oldAttStmt->execute([$oldSid]);
                $delAtt = $pdo->prepare("DELETE FROM student_attendance WHERE id = ?");
                $movAtt = $pdo->prepare("UPDATE student_attendance SET student_id = ?, updated_at = ? WHERE id = ?");
                foreach ($oldAttStmt->fetchAll(PDO::FETCH_ASSOC) as $oar) {
                    $k = $oar['date'] . '||' . $oar['bkey'];
                    if (isset($attSeen[$k])) {
                        $delAtt->execute([(int)$oar['id']]);
                    } else {
                        $movAtt->execute([$newSid, $now, (int)$oar['id']]);
                        $attSeen[$k] = true;
                    }
                }
            } catch (Exception $e) {}

            try {
                $updAdm->execute([$newSid, $oldSid]);
            } catch (Exception $e) {}

            try {
                $pdo->prepare("UPDATE student_portal_links SET student_id = ? WHERE student_id = ?")->execute([$newSid, $oldSid]);
            } catch (Exception $e) {}

            try {
                $pdo->prepare("UPDATE student_portal_users SET student_id = ? WHERE student_id = ?")->execute([$newSid, $oldSid]);
            } catch (Exception $e) {}

            try {
                $pdo->prepare("UPDATE student_identity_keys SET student_id = ? WHERE student_record_id = ? OR student_id = ?")->execute([$newSid, $recordId, $oldSid]);
            } catch (Exception $e) {}

            try {
                $pdo->prepare("UPDATE student_identity_merge_reviews SET canonical_student_id = ? WHERE canonical_student_id = ?")->execute([$newSid, $oldSid]);
                $pdo->prepare("UPDATE student_identity_merge_reviews SET duplicate_student_id = ? WHERE duplicate_student_id = ?")->execute([$newSid, $oldSid]);
            } catch (Exception $e) {}

            try {
                $updAlias->execute([$oldSid, $newSid]);
            } catch (Exception $e) {}

            $normalizedCount++;
        }

        if ($startedTx && $pdo->inTransaction()) {
            $pdo->commit();
        }
    } catch (Throwable $e) {
        if ($startedTx && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log('normalizeMisalignedStudentIds failed: ' . $e->getMessage());
    }

    return ['normalized' => $normalizedCount];
}
