<?php

function countBatchStudentRoster($students) {
    if (!is_string($students) || trim($students) === '') return 0;
    $items = array_filter(array_map('trim', preg_split('/[\r\n,]+/', trim($students))), function($item) {
        return $item !== '';
    });
    return count($items);
}

function generateNextBatchCode($pdo) {
    $stmt = $pdo->query("SELECT batch_code FROM institute_batches WHERE batch_code IS NOT NULL AND batch_code != ''");
    $maxNum = 0;
    while ($code = $stmt->fetchColumn()) {
        if (preg_match('/BATCH-?(\d+)/i', (string)$code, $m)) {
            $num = (int)$m[1];
            if ($num > $maxNum) $maxNum = $num;
        }
    }
    do {
        $maxNum++;
        $candidate = 'BATCH-' . str_pad((string)$maxNum, 3, '0', STR_PAD_LEFT);
        $chk = $pdo->prepare("SELECT id FROM institute_batches WHERE batch_code = ? LIMIT 1");
        $chk->execute([$candidate]);
    } while ($chk->fetchColumn() !== false);
    return $candidate;
}

function ensureBatchesTable($pdo) {
    static $initialized = false;
    if ($initialized) return;
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS `institute_batches` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `batch_code` VARCHAR(30) DEFAULT NULL,
            `batch_name` VARCHAR(255) DEFAULT NULL,
            `batch_time` VARCHAR(100) NOT NULL,
            `instructor_id` BIGINT UNSIGNED DEFAULT NULL,
            `course_name` VARCHAR(255) NOT NULL,
            `topic` VARCHAR(255) DEFAULT NULL,
            `student_count` INT DEFAULT 0,
            `students` TEXT DEFAULT NULL,
            `status` VARCHAR(50) DEFAULT 'Upcoming',
            `date` DATE NOT NULL,
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            UNIQUE KEY `uq_batch_code` (`batch_code`),
            KEY `idx_batch_time` (`batch_time`),
            KEY `idx_instructor` (`instructor_id`),
            KEY `idx_course` (`course_name`(100))
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        try {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `batch_code` VARCHAR(30) DEFAULT NULL AFTER `id`;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `institute_batches` ADD UNIQUE KEY `uq_batch_code` (`batch_code`);");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `batch_name` VARCHAR(255) DEFAULT NULL AFTER `batch_code`;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `students` TEXT DEFAULT NULL AFTER `student_count`;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `batch_level` VARCHAR(60) DEFAULT NULL AFTER `course_name`;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `archived_at` DATETIME DEFAULT NULL;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `institute_batches` ADD COLUMN `archived_by` VARCHAR(190) DEFAULT NULL;");
        } catch (Exception $e) {}

        // Backfill missing batch_code for existing batches deterministically by id ASC
        try {
            $missingStmt = $pdo->query("SELECT id FROM institute_batches WHERE batch_code IS NULL OR TRIM(batch_code) = '' ORDER BY id ASC");
            $missingIds = $missingStmt->fetchAll(PDO::FETCH_COLUMN);
            if (!empty($missingIds)) {
                $updCode = $pdo->prepare("UPDATE institute_batches SET batch_code = ? WHERE id = ?");
                foreach ($missingIds as $bid) {
                    $updCode->execute([generateNextBatchCode($pdo), $bid]);
                }
            }
        } catch (Exception $e) {}

        $initialized = true;
    } catch (Exception $e) {
        error_log("Batch table setup warning: " . $e->getMessage());
    }
}

function isTeacherScopedBatchUser($user) {
    if (!is_array($user)) return false;
    $role = strtolower(trim((string)($user['role'] ?? '')));
    if ($role === 'admin') return false;
    $roles = array_map('strtolower', is_array($user['roles'] ?? null) ? $user['roles'] : [$role]);
    if (in_array('admin', $roles, true) || in_array('counselor', $roles, true) || in_array('accountant', $roles, true)) {
        return false;
    }
    return in_array('teacher', $roles, true) || in_array('faculty', $roles, true);
}

function getBatches($pdo, $user = null) {
    ensureBatchesTable($pdo);
    try {
        $date = $_GET['date'] ?? null;
        $course = $_GET['course'] ?? null;
        $instructorId = $_GET['instructor_id'] ?? null;
        $status = $_GET['status'] ?? null;
        $q = $_GET['q'] ?? null;

        $conditions = ["COALESCE(b.is_deleted, 0) = 0"];
        $params = [];

        // Part B: Faculty/Teacher logins strictly see only their own assigned batches
        if (isTeacherScopedBatchUser($user)) {
            $conditions[] = "b.instructor_id = ?";
            $params[] = (int)($user['sub'] ?? 0);
        }

        if (!empty($date)) {
            $conditions[] = "b.`date` = ?";
            $params[] = $date;
        }

        if (!empty($course) && strtolower($course) !== 'all') {
            $conditions[] = "LOWER(TRIM(b.course_name)) = LOWER(TRIM(?))";
            $params[] = $course;
        }

        if ($instructorId !== null && $instructorId !== '' && strtolower($instructorId) !== 'all') {
            if (strtolower($instructorId) === 'unassigned' || $instructorId === '0') {
                $conditions[] = "(b.instructor_id IS NULL OR b.instructor_id = 0)";
            } else {
                $conditions[] = "b.instructor_id = ?";
                $params[] = $instructorId;
            }
        }

        if (!empty($status) && strtolower($status) !== 'all') {
            $conditions[] = "LOWER(TRIM(b.status)) = LOWER(TRIM(?))";
            $params[] = $status;
        }

        if (!empty($q)) {
            $like = "%" . trim($q) . "%";
            $conditions[] = "(b.course_name LIKE ? OR b.topic LIKE ? OR b.batch_name LIKE ? OR u.full_name LIKE ? OR b.batch_time LIKE ? OR b.status LIKE ? OR b.students LIKE ?)";
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
        }

        $whereClause = !empty($conditions) ? "WHERE " . implode(" AND ", $conditions) : "";

        $stmt = $pdo->prepare("
            SELECT b.*, 
                   COALESCE(b.batch_name, b.topic, b.course_name) as display_name,
                   u.full_name as instructor_name 
            FROM institute_batches b 
            LEFT JOIN portal_users u ON u.id = b.instructor_id 
            {$whereClause}
            ORDER BY 
                COALESCE(STR_TO_DATE(TRIM(SUBSTRING_INDEX(b.batch_time, '-', 1)), '%h:%i %p'), '23:59:59') ASC,
                b.batch_time ASC,
                b.id ASC
        ");
        $stmt->execute($params);
        $batches = $stmt->fetchAll(PDO::FETCH_ASSOC);
        $activeStudentsMap = []; // batchId => [uniqueKey => displayName]
        $stuStatusByToken = [];
        try {
            $allStuStmt = $pdo->query("SELECT id, student_id, name, status FROM students");
            while ($sr = $allStuStmt->fetch(PDO::FETCH_ASSOC)) {
                $isStuActive = strtolower(trim((string)($sr['status'] ?? 'Active'))) === 'active';
                $tokens = array_filter([
                    strtolower(trim((string)($sr['student_id'] ?? ''))),
                    strtolower(trim(preg_replace('/\s+/', ' ', (string)($sr['name'] ?? ''))))
                ]);
                foreach ($tokens as $tok) {
                    if (!isset($stuStatusByToken[$tok])) {
                        $stuStatusByToken[$tok] = $isStuActive;
                    } else {
                        // Active wins if duplicate names exist
                        $stuStatusByToken[$tok] = $stuStatusByToken[$tok] || $isStuActive;
                    }
                }
            }
        } catch (Exception $e) {}

        try {
            $cntStmt = $pdo->query("
                SELECT sba.batch_id, s.student_id, s.name
                FROM student_batch_assignments sba
                JOIN students s ON s.id = sba.student_record_id
                WHERE sba.batch_id IS NOT NULL
                  AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
                  AND (
                      NOT EXISTS (SELECT 1 FROM enrollments e0 WHERE e0.student_id = s.student_id)
                      OR EXISTS (SELECT 1 FROM enrollments e1 WHERE e1.student_id = s.student_id AND LOWER(TRIM(COALESCE(e1.status, 'Active'))) = 'active')
                  )
            ");
            while ($r = $cntStmt->fetch(PDO::FETCH_ASSOC)) {
                $bid = (string)$r['batch_id'];
                $ukey = strtolower(trim((string)($r['student_id'] ?: $r['name'])));
                if ($ukey !== '') $activeStudentsMap[$bid][$ukey] = trim((string)$r['name']);
            }
        } catch (Exception $e) {}
        try {
            $enrCntStmt = $pdo->query("
                SELECT e.batch_id, s.student_id, s.name
                FROM enrollments e
                JOIN students s ON s.student_id = e.student_id
                WHERE e.batch_id IS NOT NULL
                  AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
                  AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
            ");
            while ($r = $enrCntStmt->fetch(PDO::FETCH_ASSOC)) {
                $bid = (string)$r['batch_id'];
                $ukey = strtolower(trim((string)($r['student_id'] ?: $r['name'])));
                if ($ukey !== '') $activeStudentsMap[$bid][$ukey] = trim((string)$r['name']);
            }
        } catch (Exception $e) {}

        // Also match any active enrollment assigned via enrollment_schedule_assignments whose batch_id is NULL
        try {
            require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
            $unlinkedStmt = $pdo->query("
                SELECT e.id, e.course, s.student_id, s.name, a.faculty_id, a.batch_time
                FROM enrollments e
                JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
                JOIN students s ON s.student_id = e.student_id
                WHERE e.batch_id IS NULL
                  AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
                  AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
            ");
            $unlinkedRows = $unlinkedStmt->fetchAll(PDO::FETCH_ASSOC);
            if (!empty($unlinkedRows)) {
                foreach ($batches as $bMeta) {
                    if (in_array(strtolower(trim((string)($bMeta['status'] ?? ''))), ['completed', 'cancelled', 'closed', 'archived'], true)) {
                        continue;
                    }
                    $bInst = (int)($bMeta['instructor_id'] ?? 0);
                    $bWin = normalizeBatchTimeWindow($bMeta['batch_time'] ?? '');
                    if ($bInst <= 0 || $bWin === '') continue;
                    $bid = (string)$bMeta['id'];
                    foreach ($unlinkedRows as $ur) {
                        if ((int)($ur['faculty_id'] ?? 0) !== $bInst) continue;
                        if (normalizeBatchTimeWindow($ur['batch_time'] ?? '') !== $bWin) continue;
                        if (!enrollmentBatchCoursesMatch($ur['course'] ?? '', $bMeta['course_name'] ?? '')
                            && normalizeBatchText($bMeta['course_name'] ?? '') !== '') {
                            continue;
                        }
                        $ukey = strtolower(trim((string)($ur['student_id'] ?: $ur['name'])));
                        if ($ukey !== '') $activeStudentsMap[$bid][$ukey] = trim((string)$ur['name']);
                    }
                }
            }
        } catch (Exception $e) {}

        // Count attendance records per batch so the UI knows when a batch has history
        $attendanceCountByBatch = [];
        try {
            $attCntStmt = $pdo->query("SELECT batch_id, COUNT(*) AS cnt FROM student_attendance WHERE batch_id IS NOT NULL GROUP BY batch_id");
            while ($ar = $attCntStmt->fetch(PDO::FETCH_ASSOC)) {
                $attendanceCountByBatch[(int)$ar['batch_id']] = (int)$ar['cnt'];
            }
        } catch (Exception $e) {}

        foreach ($batches as &$batch) {
            $bid = (string)$batch['id'];
            $dbRoster = $activeStudentsMap[$bid] ?? [];
            $rawStudents = trim((string)($batch['students'] ?? ''));
            $filteredRosterNames = [];
            $seenNamesLower = [];

            foreach ($dbRoster as $dName) {
                $nl = strtolower(trim(preg_replace('/\s+/', ' ', (string)$dName)));
                if ($nl !== '' && !isset($seenNamesLower[$nl])) {
                    $seenNamesLower[$nl] = true;
                    $filteredRosterNames[] = $dName;
                }
            }

            if ($rawStudents !== '') {
                $items = array_filter(array_map('trim', preg_split('/[\r\n,]+/', $rawStudents)), function($v) { return $v !== ''; });
                foreach ($items as $item) {
                    $norm = strtolower(preg_replace('/\s+/', ' ', $item));
                    // Exclude any token known to belong strictly to an inactive/completed/dropped student
                    if (isset($stuStatusByToken[$norm]) && $stuStatusByToken[$norm] === false) {
                        continue;
                    }
                    if (!isset($seenNamesLower[$norm])) {
                        $seenNamesLower[$norm] = true;
                        $filteredRosterNames[] = $item;
                    }
                }
            }

            if (count($filteredRosterNames) > 0 || $rawStudents !== '' || !empty($dbRoster)) {
                $activeCount = count($filteredRosterNames);
                $batch['students'] = implode(', ', $filteredRosterNames);
            } else {
                $activeCount = max(0, (int)($batch['student_count'] ?? 0));
            }
            $batch['active_student_count'] = $activeCount;
            $batch['student_count'] = $activeCount;
            $batch['attendance_count'] = $attendanceCountByBatch[(int)$batch['id']] ?? 0;
            $batch['empty_roster'] = strtolower(trim((string)($batch['status'] ?? ''))) === 'ongoing' && $activeCount === 0;
        }
        unset($batch);

        $parseTime = function($timeStr) {
            if (empty($timeStr)) return 9999;
            $parts = preg_split('/[-–—]|to/i', $timeStr);
            $start = trim($parts[0] ?? '');
            if (preg_match('/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i', $start, $m)) {
                $h = (int)$m[1];
                $min = isset($m[2]) && $m[2] !== '' ? (int)$m[2] : 0;
                $ampm = strtoupper($m[3] ?? '');
                if ($ampm === 'PM' && $h < 12) $h += 12;
                else if ($ampm === 'AM' && $h === 12) $h = 0;
                return ($h * 60) + $min;
            }
            return 9999;
        };

        usort($batches, function($a, $b) use ($parseTime) {
            $tA = $parseTime($a['batch_time'] ?? '');
            $tB = $parseTime($b['batch_time'] ?? '');
            if ($tA !== $tB) {
                return $tA - $tB;
            }
            $cComp = strcasecmp($a['course_name'] ?? '', $b['course_name'] ?? '');
            if ($cComp !== 0) {
                return $cComp;
            }
            return ($a['id'] ?? 0) <=> ($b['id'] ?? 0);
        });

        echo json_encode($batches);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getBatchFilterOptions($pdo) {
    ensureBatchesTable($pdo);
    try {
        $courses = [];
        try {
            $stmt = $pdo->query("SELECT DISTINCT course_name FROM institute_batches WHERE course_name IS NOT NULL AND TRIM(course_name) != '' ORDER BY course_name ASC");
            while ($row = $stmt->fetchColumn()) {
                if ($row) $courses[] = trim($row);
            }
        } catch (Exception $e) {}

        try {
            $stmt = $pdo->query("SELECT DISTINCT name FROM courses WHERE is_active = 1 AND name IS NOT NULL AND TRIM(name) != '' ORDER BY name ASC");
            while ($row = $stmt->fetchColumn()) {
                if ($row) $courses[] = trim($row);
            }
        } catch (Exception $e) {}

        try {
            $stmt = $pdo->query("SELECT DISTINCT course FROM enrollments WHERE course IS NOT NULL AND TRIM(course) != '' ORDER BY course ASC");
            while ($row = $stmt->fetchColumn()) {
                if ($row) $courses[] = trim($row);
            }
        } catch (Exception $e) {}

        try {
            $stmt = $pdo->query("SELECT DISTINCT course FROM enquiries WHERE course IS NOT NULL AND TRIM(course) != '' ORDER BY course ASC");
            while ($row = $stmt->fetchColumn()) {
                if ($row) $courses[] = trim($row);
            }
        } catch (Exception $e) {}

        $courses = array_values(array_unique(array_filter($courses)));
        sort($courses, SORT_NATURAL | SORT_FLAG_CASE);

        $faculty = [];
        try {
            $hasCanTeach = false;
            try {
                $ctChk = $pdo->query("SHOW COLUMNS FROM `portal_users` LIKE 'can_teach'");
                $hasCanTeach = $ctChk && $ctChk->rowCount() > 0;
            } catch (Exception $e) {}
            $facWhere = $hasCanTeach
                ? "WHERE is_active = 1 AND (COALESCE(can_teach, 0) = 1 OR LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%')"
                : "WHERE is_active = 1 AND (LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%')";
            $stmt = $pdo->query("SELECT id, full_name, username, role" . ($hasCanTeach ? ", can_teach" : "") . " FROM portal_users {$facWhere} AND ((full_name IS NOT NULL AND TRIM(full_name) != '') OR (username IS NOT NULL AND TRIM(username) != '')) ORDER BY full_name ASC");
            while ($row = $stmt->fetch()) {
                $name = trim($row['full_name'] ?: $row['username']);
                if ($name && strtolower($name) !== 'unassigned') {
                    $faculty[] = [
                        'id' => (int)$row['id'],
                        'name' => $name,
                        'role' => $row['role'] ?? 'teacher',
                        'canTeach' => $hasCanTeach ? ((int)($row['can_teach'] ?? 0) === 1) : true
                    ];
                }
            }
        } catch (Exception $e) {}

        $canonicalCourses = [];
        try {
            $stmt = $pdo->query("SELECT DISTINCT name FROM courses WHERE is_active = 1 AND name IS NOT NULL AND TRIM(name) != '' ORDER BY name ASC");
            while ($row = $stmt->fetchColumn()) {
                if ($row) $canonicalCourses[] = trim($row);
            }
        } catch (Exception $e) {}

        echo json_encode([
            "courses" => $courses,
            "canonicalCourses" => $canonicalCourses,
            "faculty" => $faculty
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function createBatch($pdo, $user, $body) {
    ensureBatchesTable($pdo);
    try {
        $userRole = strtolower($user['role'] ?? '');
        if ($userRole !== 'admin' && $userRole !== 'teacher') {
            http_response_code(403);
            echo json_encode(["message" => "Access denied. Only administrators and authorized teachers can create batches."]);
            return;
        }

        $batchTime = trim($body['batchTime'] ?? $body['batch_time'] ?? '');
        $courseName = trim($body['courseName'] ?? $body['course_name'] ?? '');
        $batchLevel = trim($body['batchLevel'] ?? $body['batch_level'] ?? '');
        $batchName = trim($body['batchName'] ?? $body['batch_name'] ?? '');
        $topic = trim($body['topic'] ?? '');
        $status = trim($body['status'] ?? 'Upcoming');
        $allowedStatuses = ['Upcoming', 'Ongoing', 'Completed', 'Draft', 'Inactive', 'Cancelled'];
        if (!in_array($status, $allowedStatuses, true)) {
            $status = 'Upcoming';
        }
        $date = trim($body['date'] ?? date('Y-m-d'));
        $students = trim($body['students'] ?? '');

        // Instructor ID
        $instructorId = null;
        if (array_key_exists('instructorId', $body) || array_key_exists('instructor_id', $body)) {
            $rawInst = $body['instructorId'] ?? $body['instructor_id'];
            if ($rawInst !== '' && $rawInst !== '0' && $rawInst !== 0 && $rawInst !== null && strtolower(strval($rawInst)) !== 'unassigned') {
                $instructorId = (int)$rawInst;
            }
        }
        if ($instructorId === null && $userRole === 'teacher') {
            $instructorId = (int)$user['sub'];
        }

        // Use the provided roster as the source of truth when it is available.
        $studentCount = 0;
        if ($students !== '') {
            $studentCount = countBatchStudentRoster($students);
        } elseif (isset($body['studentCount']) && is_numeric($body['studentCount'])) {
            $studentCount = (int)$body['studentCount'];
        } elseif (isset($body['student_count']) && is_numeric($body['student_count'])) {
            $studentCount = (int)$body['student_count'];
        }

        if (!$batchTime || !$courseName) {
            http_response_code(400);
            echo json_encode(["message" => "Batch time slot and course name are required."]);
            return;
        }

        if (empty($batchName)) {
            $parts = array_filter([$courseName, $batchLevel, $batchTime], function($v) { return trim((string)$v) !== ''; });
            $batchName = $topic ?: implode(' · ', $parts);
        }
        if (empty($topic)) {
            $topic = $batchName;
        }

        $batchCode = generateNextBatchCode($pdo);
        $stmt = $pdo->prepare("
            INSERT INTO institute_batches 
                (batch_code, batch_name, batch_time, instructor_id, course_name, batch_level, topic, student_count, students, status, `date`) 
            VALUES 
                (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $stmt->execute([
            $batchCode,
            $batchName,
            $batchTime,
            $instructorId,
            $courseName,
            $batchLevel !== '' ? $batchLevel : null,
            $topic,
            $studentCount,
            $students,
            $status,
            $date
        ]);

        $id = $pdo->lastInsertId();
        $stmt = $pdo->prepare("
            SELECT b.*, u.full_name as instructor_name 
            FROM institute_batches b 
            LEFT JOIN portal_users u ON u.id = b.instructor_id 
            WHERE b.id = ?
        ");
        $stmt->execute([$id]);
        $record = $stmt->fetch(PDO::FETCH_ASSOC);

        http_response_code(201);
        echo json_encode($record);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function updateBatch($pdo, $user, $id, $body) {
    ensureBatchesTable($pdo);
    try {
        $userRole = strtolower($user['role'] ?? '');
        if ($userRole !== 'admin' && $userRole !== 'teacher') {
            http_response_code(403);
            echo json_encode(["message" => "Access denied. Only administrators and authorized teachers can edit batches."]);
            return;
        }

        $stmt = $pdo->prepare("SELECT * FROM institute_batches WHERE id = ?");
        $stmt->execute([$id]);
        $batch = $stmt->fetch(PDO::FETCH_ASSOC);

        if (!$batch) {
            http_response_code(404);
            echo json_encode(["message" => "Batch not found."]);
            return;
        }

// Authorized teachers and admin can edit all batches

        $batchName = array_key_exists('batchName', $body) 
            ? trim($body['batchName']) 
            : (array_key_exists('batch_name', $body) ? trim($body['batch_name']) : ($batch['batch_name'] ?? $batch['topic']));

        $batchTime = trim($body['batchTime'] ?? $body['batch_time'] ?? $batch['batch_time']);
        $courseName = trim($body['courseName'] ?? $body['course_name'] ?? $batch['course_name']);
        $batchLevel = array_key_exists('batchLevel', $body)
            ? trim((string)$body['batchLevel'])
            : (array_key_exists('batch_level', $body) ? trim((string)$body['batch_level']) : (string)($batch['batch_level'] ?? ''));
        $topic = array_key_exists('topic', $body) ? trim($body['topic']) : $batch['topic'];
        $status = trim($body['status'] ?? $batch['status']);
        $allowedStatuses = ['Upcoming', 'Ongoing', 'Completed', 'Draft', 'Inactive', 'Cancelled'];
        if (!in_array($status, $allowedStatuses, true)) {
            $status = $batch['status'] ?: 'Upcoming';
        }
        $date = trim($body['date'] ?? $batch['date'] ?? date('Y-m-d'));
        $students = array_key_exists('students', $body) ? trim($body['students']) : ($batch['students'] ?? '');

        // Instructor ID
        $instructorId = $batch['instructor_id'];
        if (array_key_exists('instructorId', $body) || array_key_exists('instructor_id', $body)) {
            $rawInst = $body['instructorId'] ?? $body['instructor_id'];
            if ($rawInst === '' || $rawInst === '0' || $rawInst === 0 || $rawInst === null || strtolower(strval($rawInst)) === 'unassigned') {
                $instructorId = null;
            } else {
                $instructorId = (int)$rawInst;
            }
        }

        // Use the provided roster as the source of truth when it is available.
        $studentCount = $batch['student_count'];
        if ($students !== '') {
            $studentCount = countBatchStudentRoster($students);
        } elseif (isset($body['studentCount']) && is_numeric($body['studentCount'])) {
            $studentCount = (int)$body['studentCount'];
        } elseif (isset($body['student_count']) && is_numeric($body['student_count'])) {
            $studentCount = (int)$body['student_count'];
        }

        if (empty($batchName)) {
            $batchName = $topic ?: "{$courseName} ({$batchTime})";
        }

        $stmt = $pdo->prepare("
            UPDATE institute_batches 
            SET batch_name = ?,
                batch_time = ?, 
                instructor_id = ?, 
                course_name = ?, 
                batch_level = ?,
                topic = ?, 
                student_count = ?, 
                students = ?, 
                status = ?, 
                `date` = ?, 
                updated_at = NOW() 
            WHERE id = ?
        ");
        $stmt->execute([
            $batchName, 
            $batchTime, 
            $instructorId, 
            $courseName, 
            $batchLevel !== '' ? $batchLevel : null,
            $topic, 
            $studentCount, 
            $students, 
            $status, 
            $date, 
            $id
        ]);

        $stmt = $pdo->prepare("
            SELECT b.*, u.full_name as instructor_name 
            FROM institute_batches b 
            LEFT JOIN portal_users u ON u.id = b.instructor_id 
            WHERE b.id = ?
        ");
        $stmt->execute([$id]);
        echo json_encode($stmt->fetch(PDO::FETCH_ASSOC));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function deleteBatch($pdo, $user, $id) {
    ensureBatchesTable($pdo);
    try {
        $userRole = strtolower($user['role'] ?? '');
        if ($userRole !== 'admin' && $userRole !== 'teacher') {
            http_response_code(403);
            echo json_encode(["message" => "Access denied. Only administrators and authorized teachers can delete batches."]);
            return;
        }

        $stmt = $pdo->prepare("SELECT * FROM institute_batches WHERE id = ?");
        $stmt->execute([$id]);
        $batch = $stmt->fetch(PDO::FETCH_ASSOC);

        if (!$batch) {
            http_response_code(404);
            echo json_encode(["message" => "Batch not found."]);
            return;
        }

        $archivedBy = !empty($user['name']) ? $user['name'] : (!empty($user['fullName']) ? $user['fullName'] : (!empty($user['username']) ? $user['username'] : 'Admin'));

        // Never hard-delete batches (Golden Rule #4 & Phase 5 Task 4).
        // If batch has linked attendance or enrollments, keep row visible under 'Inactive' so history stays intact.
        $attCnt = 0;
        $enrCnt = 0;
        try {
            $chkAtt = $pdo->prepare("SELECT COUNT(*) FROM student_attendance WHERE batch_id = ?");
            $chkAtt->execute([$id]);
            $attCnt = (int)$chkAtt->fetchColumn();
        } catch (Exception $e) {}
        try {
            $chkEnr = $pdo->prepare("SELECT COUNT(*) FROM enrollments WHERE batch_id = ?");
            $chkEnr->execute([$id]);
            $enrCnt = (int)$chkEnr->fetchColumn();
        } catch (Exception $e) {}

        $hasHistory = ($attCnt > 0 || $enrCnt > 0);
        if ($hasHistory) {
            $stmt = $pdo->prepare("UPDATE institute_batches SET status = 'Inactive', archived_at = NOW(), archived_by = ?, updated_at = NOW() WHERE id = ?");
            $stmt->execute([$archivedBy, $id]);
            echo json_encode([
                "ok" => true,
                "archived" => true,
                "hasHistory" => true,
                "message" => "Batch moved to Inactive instead of deleting because it has linked history ({$attCnt} attendance row(s), {$enrCnt} enrollment(s)).",
                "archivedId" => $id
            ]);
        } else {
            $stmt = $pdo->prepare("UPDATE institute_batches SET status = 'Inactive', is_deleted = 1, archived_at = NOW(), archived_by = ?, updated_at = NOW() WHERE id = ?");
            $stmt->execute([$archivedBy, $id]);
            echo json_encode([
                "ok" => true,
                "archived" => true,
                "hasHistory" => false,
                "message" => "Batch soft-archived (moved to Inactive) and preserved in database.",
                "archivedId" => $id
            ]);
        }
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getBatchStudents($pdo, $batchIdentifier, $user = null) {
    ensureBatchesTable($pdo);
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);

    try {
        if (is_numeric($batchIdentifier)) {
            $stmt = $pdo->prepare("
                SELECT b.*, u.full_name AS instructor_name
                FROM institute_batches b
                LEFT JOIN portal_users u ON u.id = b.instructor_id
                WHERE b.id = ?
                LIMIT 1
            ");
            $stmt->execute([(int)$batchIdentifier]);
        } else {
            $stmt = $pdo->prepare("
                SELECT b.*, u.full_name AS instructor_name
                FROM institute_batches b
                LEFT JOIN portal_users u ON u.id = b.instructor_id
                WHERE LOWER(TRIM(b.batch_code)) = LOWER(TRIM(?))
                LIMIT 1
            ");
            $stmt->execute([trim((string)$batchIdentifier)]);
        }
        $batch = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$batch) {
            http_response_code(404);
            echo json_encode(["message" => "Batch not found."]);
            return;
        }
        if (isTeacherScopedBatchUser($user) && (int)($batch['instructor_id'] ?? 0) !== (int)($user['sub'] ?? 0)) {
            http_response_code(403);
            echo json_encode(["message" => "Forbidden: You can only view students in your own assigned batches."]);
            return;
        }

        $bid = (int)$batch['id'];
        $studentsByKey = [];

        // 1. Students linked via enrollments.batch_id
        try {
            $enrStmt = $pdo->prepare("
                SELECT s.id, s.student_id, s.name, s.guardian_name, s.phone, s.email, s.status,
                       e.enrollment_id, e.course, e.doa, e.status AS enrollment_status
                FROM enrollments e
                JOIN students s ON s.student_id = e.student_id
                WHERE e.batch_id = ?
                  AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
                  AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
                ORDER BY s.name ASC
            ");
            $enrStmt->execute([$bid]);
            while ($row = $enrStmt->fetch(PDO::FETCH_ASSOC)) {
                $key = 'S_' . $row['student_id'];
                $studentsByKey[$key] = [
                    "id" => (int)$row['id'],
                    "studentId" => $row['student_id'],
                    "registrationNumber" => $row['enrollment_id'],
                    "name" => $row['name'],
                    "guardianName" => $row['guardian_name'],
                    "phone" => $row['phone'],
                    "email" => $row['email'],
                    "course" => $row['course'],
                    "doa" => $row['doa'],
                    "status" => $row['status'] ?? 'Active'
                ];
            }
        } catch (Exception $e) {}

        // 2. Students linked via student_batch_assignments
        try {
            $sbaStmt = $pdo->prepare("
                SELECT s.id, s.student_id, s.name, s.guardian_name, s.phone, s.email, s.status,
                       (SELECT e.enrollment_id FROM enrollments e WHERE e.student_id = s.student_id AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active' ORDER BY e.id DESC LIMIT 1) AS enrollment_id,
                       (SELECT e.course FROM enrollments e WHERE e.student_id = s.student_id AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active' ORDER BY e.id DESC LIMIT 1) AS course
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
                $key = 'S_' . $row['student_id'];
                if (!isset($studentsByKey[$key])) {
                    $studentsByKey[$key] = [
                        "id" => (int)$row['id'],
                        "studentId" => $row['student_id'],
                        "registrationNumber" => $row['enrollment_id'] ?: '',
                        "name" => $row['name'],
                        "guardianName" => $row['guardian_name'],
                        "phone" => $row['phone'],
                        "email" => $row['email'],
                        "course" => $row['course'] ?: $batch['course_name'],
                        "doa" => null,
                        "status" => $row['status'] ?? 'Active'
                    ];
                }
            }
        } catch (Exception $e) {}

        // 3. Active enrollments matched via enrollment_schedule_assignments (when enrollments.batch_id is NULL)
        try {
            require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
            $bInst = (int)($batch['instructor_id'] ?? 0);
            $bWin = normalizeBatchTimeWindow($batch['batch_time'] ?? '');
            if ($bInst > 0 && $bWin !== '') {
                $schStmt = $pdo->prepare("
                    SELECT s.id, s.student_id, s.name, s.guardian_name, s.phone, s.email, s.status,
                           e.enrollment_id, e.course, e.doa, a.batch_time
                    FROM enrollments e
                    JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
                    JOIN students s ON s.student_id = e.student_id
                    WHERE e.batch_id IS NULL
                      AND a.faculty_id = ?
                      AND LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
                      AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
                    ORDER BY s.name ASC
                ");
                $schStmt->execute([$bInst]);
                while ($row = $schStmt->fetch(PDO::FETCH_ASSOC)) {
                    if (normalizeBatchTimeWindow($row['batch_time'] ?? '') !== $bWin) continue;
                    if (!enrollmentBatchCoursesMatch($row['course'] ?? '', $batch['course_name'] ?? '')) continue;
                    $key = 'S_' . $row['student_id'];
                    if (!isset($studentsByKey[$key])) {
                        $studentsByKey[$key] = [
                            "id" => (int)$row['id'],
                            "studentId" => $row['student_id'],
                            "registrationNumber" => $row['enrollment_id'],
                            "name" => $row['name'],
                            "guardianName" => $row['guardian_name'],
                            "phone" => $row['phone'],
                            "email" => $row['email'],
                            "course" => $row['course'],
                            "doa" => $row['doa'],
                            "status" => $row['status'] ?? 'Active'
                        ];
                    }
                }
            }
        } catch (Exception $e) {}

        echo json_encode([
            "batch" => $batch,
            "students" => array_values($studentsByKey)
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}
