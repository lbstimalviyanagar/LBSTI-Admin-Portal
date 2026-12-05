<?php
/**
 * Online Admission Application Controller
 * Captures online admission forms into `admission_applications` (status = 'Pending Approval').
 * ONLY when Admin or Staff explicitly approves an application does it create official
 * `students` + `enrollments` records inside a database transaction.
 */

function ensureAdmissionApplicationsTable($pdo) {
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `admission_applications` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `application_ref` VARCHAR(40) NOT NULL,
            `student_name` VARCHAR(255) NOT NULL,
            `guardian_name` VARCHAR(255) NOT NULL,
            `dob` DATE DEFAULT NULL,
            `gender` VARCHAR(30) DEFAULT NULL,
            `phone` VARCHAR(40) NOT NULL,
            `alt_phone` VARCHAR(40) DEFAULT NULL,
            `email` VARCHAR(254) DEFAULT NULL,
            `address` TEXT DEFAULT NULL,
            `qualification` VARCHAR(120) DEFAULT NULL,
            `course` VARCHAR(255) NOT NULL,
            `preferred_batch_time` VARCHAR(100) DEFAULT NULL,
            `payment_mode` VARCHAR(80) DEFAULT 'Pay at Campus',
            `utr_number` VARCHAR(120) DEFAULT NULL,
            `payment_screenshot_name` VARCHAR(255) DEFAULT NULL,
            `payment_screenshot_data` LONGTEXT DEFAULT NULL,
            `status` ENUM('Pending Approval','Approved','Rejected') NOT NULL DEFAULT 'Pending Approval',
            `approved_student_id` VARCHAR(50) DEFAULT NULL,
            `approved_enrollment_id` VARCHAR(50) DEFAULT NULL,
            `reviewed_by` VARCHAR(190) DEFAULT NULL,
            `reviewed_at` DATETIME DEFAULT NULL,
            `review_notes` TEXT DEFAULT NULL,
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            UNIQUE KEY `uq_app_ref` (`application_ref`),
            KEY `idx_app_status` (`status`, `created_at`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    ");
}

function checkAdmissionPublicRateLimit($actionKey, $maxRequests = 12, $windowSec = 600) {
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    $file = sys_get_temp_dir() . '/lbsti_rl_' . md5($actionKey . '_' . $ip) . '.json';
    $now = time();
    $hits = [];
    if (file_exists($file)) {
        $decoded = json_decode(@file_get_contents($file), true);
        if (is_array($decoded)) {
            $hits = array_values(array_filter($decoded, function($t) use ($now, $windowSec) {
                return ($now - (int)$t) < $windowSec;
            }));
        }
    }
    if (count($hits) >= $maxRequests) {
        http_response_code(429);
        echo json_encode(["ok" => false, "message" => "Too many requests. Please wait a few minutes or call +91 9990352721."]);
        exit();
    }
    $hits[] = $now;
    @file_put_contents($file, json_encode($hits));
}

function submitPublicAdmission($pdo, $body) {
    ensureAdmissionApplicationsTable($pdo);
    checkAdmissionPublicRateLimit('admission', 8, 600);

    // Honeypot anti-spam check
    if (!empty($body['website_url'])) {
        echo json_encode(["ok" => true, "applicationRef" => "LBSTI-ADM-OK"]);
        return;
    }

    $name = trim((string)($body['studentName'] ?? ''));
    $guardian = trim((string)($body['guardianName'] ?? ''));
    $phone = preg_replace('/[^0-9]/', '', (string)($body['phone'] ?? ''));
    $course = trim((string)($body['course'] ?? ''));
    if ($name === '' || $guardian === '' || strlen($phone) < 10 || $course === '') {
        http_response_code(400);
        echo json_encode(["ok" => false, "message" => "Student name, guardian name, valid 10-digit phone, and course are required."]);
        return;
    }

    $ref = 'LBSTI-ADM-' . date('ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 4));
    $altPhone = preg_replace('/[^0-9]/', '', (string)($body['altPhone'] ?? ''));
    $email = trim((string)($body['email'] ?? ''));
    $dob = trim((string)($body['dob'] ?? ''));
    if ($dob !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $dob)) $dob = '';
    $gender = trim((string)($body['gender'] ?? ''));
    $address = trim((string)($body['address'] ?? ''));
    $qual = trim((string)($body['qualification'] ?? ''));
    $batchTime = trim((string)($body['preferredBatchTime'] ?? ''));
    $payMode = trim((string)($body['paymentMode'] ?? 'Pay at Campus'));
    $utr = trim((string)($body['utrNumber'] ?? ''));
    $ssName = trim((string)($body['paymentScreenshotName'] ?? ''));
    $ssData = (string)($body['paymentScreenshotData'] ?? '');
    // Cap inline base64 screenshot to ~3MB
    if (strlen($ssData) > 4200000) $ssData = '';

    $stmt = $pdo->prepare("
        INSERT INTO admission_applications
        (application_ref, student_name, guardian_name, dob, gender, phone, alt_phone, email, address, qualification, course, preferred_batch_time, payment_mode, utr_number, payment_screenshot_name, payment_screenshot_data, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Approval')
    ");
    $stmt->execute([
        $ref, $name, $guardian, $dob !== '' ? $dob : null, $gender !== '' ? $gender : null,
        substr($phone, -10), $altPhone !== '' ? substr($altPhone, -10) : null,
        $email !== '' ? $email : null, $address !== '' ? $address : null,
        $qual !== '' ? $qual : null, $course, $batchTime !== '' ? $batchTime : null,
        $payMode, $utr !== '' ? $utr : null, $ssName !== '' ? $ssName : null,
        $ssData !== '' ? $ssData : null
    ]);

    // Also log an alert in enquiries table so staff see a notification immediately (without touching students table!)
    try {
        $enqStmt = $pdo->prepare("
            INSERT INTO enquiries (name, phone, email, city, course, batch, source, status, assigned_to, inquiry_date, notes, created_at, updated_at)
            VALUES (?, ?, ?, 'Malviya Nagar, New Delhi', ?, ?, 'Online Admission Form', 'Pending Approval', 'Sahil Choudhary', CURDATE(), ?, NOW(), NOW())
        ");
        $note = "Online Admission Ref: {$ref} | Guardian: {$guardian} | Payment: {$payMode}" . ($utr ? " (UTR: {$utr})" : "") . " — Awaiting Admin/Staff Approval before adding to Students.";
        $enqStmt->execute([$name, substr($phone, -10), $email !== '' ? $email : null, $course, $batchTime !== '' ? $batchTime : null, $note]);
    } catch (Exception $e) {}

    echo json_encode([
        "ok" => true,
        "applicationRef" => $ref,
        "status" => "Pending Approval",
        "message" => "Admission application submitted! Our team will verify and confirm your enrollment shortly."
    ]);
}

function getAdminAdmissions($pdo) {
    ensureAdmissionApplicationsTable($pdo);
    $status = trim((string)($_GET['status'] ?? ''));
    $where = "";
    $params = [];
    if ($status !== '' && strtolower($status) !== 'all') {
        $allowed = ['Pending Approval', 'Approved', 'Rejected'];
        if (!in_array($status, $allowed, true)) {
            http_response_code(400);
            echo json_encode(["message" => "Invalid status filter."]);
            return;
        }
        $where = "WHERE status = ?";
        $params[] = $status;
    }

    $stmt = $pdo->prepare("
        SELECT
            id,
            application_ref,
            student_name,
            guardian_name,
            dob,
            gender,
            phone,
            alt_phone,
            email,
            address,
            qualification,
            course,
            preferred_batch_time,
            payment_mode,
            utr_number,
            payment_screenshot_name,
            (payment_screenshot_data IS NOT NULL AND payment_screenshot_data <> '') AS has_screenshot,
            status,
            approved_student_id,
            approved_enrollment_id,
            reviewed_by,
            reviewed_at,
            review_notes,
            created_at
        FROM admission_applications
        {$where}
        ORDER BY
            CASE WHEN status = 'Pending Approval' THEN 0 ELSE 1 END ASC,
            created_at DESC,
            id DESC
    ");
    $stmt->execute($params);
    $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
    foreach ($rows as &$row) {
        $row['id'] = (int)$row['id'];
        $row['has_screenshot'] = !empty($row['has_screenshot']);
    }
    unset($row);

    echo json_encode($rows);
}

function getAdminAdmissionDetail($pdo, $id) {
    ensureAdmissionApplicationsTable($pdo);
    $stmt = $pdo->prepare("SELECT * FROM admission_applications WHERE id = ? LIMIT 1");
    $stmt->execute([(int)$id]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$row) {
        http_response_code(404);
        echo json_encode(["message" => "Application not found."]);
        return;
    }
    $row['id'] = (int)$row['id'];
    $row['has_screenshot'] = !empty($row['payment_screenshot_data']);
    echo json_encode($row);
}

function approveAdminAdmission($pdo, $id, $user) {
    ensureAdmissionApplicationsTable($pdo);
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare("SELECT * FROM admission_applications WHERE id = ? LIMIT 1 FOR UPDATE");
        $stmt->execute([(int)$id]);
        $app = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$app) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "Application not found."]);
            return;
        }
        if ($app['status'] === 'Approved') {
            $pdo->rollBack();
            echo json_encode([
                "ok" => true,
                "message" => "Already approved.",
                "studentId" => $app['approved_student_id'],
                "enrollmentId" => $app['approved_enrollment_id']
            ]);
            return;
        }

        $newStuId = generateNextStudentId($pdo);
        $enrId = generateNextEnrollmentId($pdo);

        $remParts = ["Online Admission Ref: {$app['application_ref']}"];
        if (!empty($app['qualification'])) $remParts[] = "Qual: {$app['qualification']}";
        if (!empty($app['preferred_batch_time'])) $remParts[] = "Preferred Batch: {$app['preferred_batch_time']}";
        if (!empty($app['address'])) $remParts[] = "Address: {$app['address']}";
        $remarks = implode(' | ', $remParts);

        $sStmt = $pdo->prepare("
            INSERT INTO students (student_id, name, guardian_name, phone, email, remarks, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'Active', NOW(), NOW())
        ");
        $sStmt->execute([
            $newStuId,
            strtoupper(trim((string)$app['student_name'])),
            strtoupper(trim((string)$app['guardian_name'])),
            $app['phone'],
            $app['email'] ?? '',
            $remarks
        ]);
        $studentRecordId = (int)$pdo->lastInsertId();

        // Register canonical identity key if helper is loaded
        if (function_exists('normalizeStudentIdentityName') && function_exists('normalizeStudentIdentityPhone')) {
            try {
                $cleanName = normalizeStudentIdentityName($app['student_name']);
                $cleanPhone = normalizeStudentIdentityPhone($app['phone']);
                if ($cleanName !== '' && $cleanPhone !== '') {
                    $identityKey = hash('sha256', $cleanName . '||' . $cleanPhone);
                    $pdo->prepare("
                        INSERT IGNORE INTO student_identity_keys (identity_key, student_record_id, student_id)
                        VALUES (?, ?, ?)
                    ")->execute([$identityKey, $studentRecordId, $newStuId]);
                }
            } catch (Exception $e) {}
        }

        $resolvedCourseId = null;
        $resolverPath = __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
        if (file_exists($resolverPath)) {
            try {
                require_once $resolverPath;
                if (function_exists('resolveCourseRecord')) {
                    $resolvedCourse = resolveCourseRecord($pdo, $app['course'], null);
                    if ($resolvedCourse && !empty($resolvedCourse['id'])) {
                        $resolvedCourseId = (int)$resolvedCourse['id'];
                    }
                }
            } catch (Exception $e) {}
        }

        $eStmt = $pdo->prepare("
            INSERT INTO enrollments (enrollment_id, student_id, doa, course, course_id, status, created_at, updated_at)
            VALUES (?, ?, CURDATE(), ?, ?, 'Active', NOW(), NOW())
        ");
        $eStmt->execute([$enrId, $newStuId, $app['course'], $resolvedCourseId]);

        $reviewer = $user['name'] ?? ($user['username'] ?? 'Admin');
        $uStmt = $pdo->prepare("
            UPDATE admission_applications
            SET status = 'Approved',
                approved_student_id = ?,
                approved_enrollment_id = ?,
                reviewed_by = ?,
                reviewed_at = NOW()
            WHERE id = ?
        ");
        $uStmt->execute([$newStuId, $enrId, $reviewer, (int)$id]);

        // Best-effort sync of the linked Online Admission enquiry notification
        try {
            $syncEnq = $pdo->prepare("
                UPDATE enquiries
                SET status = 'Admission Confirmed', updated_at = NOW()
                WHERE source = 'Online Admission Form' AND notes LIKE ?
            ");
            $syncEnq->execute(['%' . $app['application_ref'] . '%']);
        } catch (Exception $e) {}

        $pdo->commit();
        echo json_encode([
            "ok" => true,
            "studentId" => $newStuId,
            "enrollmentId" => $enrId,
            "message" => "Approved and added to Students & Enrollments."
        ]);
    } catch (Exception $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Approval error: " . $e->getMessage()]);
    }
}

function rejectAdminAdmission($pdo, $id, $user, $body) {
    ensureAdmissionApplicationsTable($pdo);
    $stmt = $pdo->prepare("SELECT id, status, application_ref FROM admission_applications WHERE id = ? LIMIT 1");
    $stmt->execute([(int)$id]);
    $app = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$app) {
        http_response_code(404);
        echo json_encode(["message" => "Application not found."]);
        return;
    }
    if ($app['status'] === 'Approved') {
        http_response_code(409);
        echo json_encode(["message" => "Approved application cannot be rejected."]);
        return;
    }

    $notes = trim((string)($body['notes'] ?? ($body['review_notes'] ?? '')));
    $reviewer = $user['name'] ?? ($user['username'] ?? 'Admin');
    $upd = $pdo->prepare("
        UPDATE admission_applications
        SET status = 'Rejected',
            reviewed_by = ?,
            reviewed_at = NOW(),
            review_notes = ?
        WHERE id = ?
    ");
    $upd->execute([$reviewer, $notes !== '' ? $notes : null, (int)$id]);

    try {
        $syncEnq = $pdo->prepare("
            UPDATE enquiries
            SET status = 'Lost / Closed', updated_at = NOW()
            WHERE source = 'Online Admission Form' AND notes LIKE ?
        ");
        $syncEnq->execute(['%' . $app['application_ref'] . '%']);
    } catch (Exception $e) {}

    echo json_encode(["ok" => true, "message" => "Application marked as Rejected."]);
}
