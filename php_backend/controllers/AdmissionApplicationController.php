<?php
/**
 * Online Admission Application Controller
 * Captures online admission forms into `admission_applications` (status = 'Pending Approval').
 * ONLY when Admin or Staff explicitly approves an application does it create official
 * `students` + `enrollments` records inside a database transaction.
 */

date_default_timezone_set('Asia/Kolkata');

function formatAdmissionIstTimestamp($value) {
    $raw = trim((string)($value ?? ''));
    if ($raw === '') return null;
    try {
        $ist = new DateTimeZone('Asia/Kolkata');
        if (preg_match('/(?:Z|[+\-]\d{2}:?\d{2})$/i', $raw)) {
            $dt = new DateTime($raw);
            $dt->setTimezone($ist);
        } else {
            $dt = new DateTime($raw, $ist);
        }
        return $dt->format('Y-m-d\TH:i:sP'); // +05:30
    } catch (Exception $e) {
        return $raw;
    }
}

function formatAdmissionApplicationRow($row, $includeScreenshotData = false) {
    if (!$row) return null;
    $row['id'] = (int)$row['id'];
    $hasProof = !empty($row['has_screenshot']) || !empty($row['has_proof']) || !empty($row['payment_screenshot_data']);
    $row['has_proof'] = $hasProof;
    $row['has_screenshot'] = $hasProof;
    $row['created_at'] = formatAdmissionIstTimestamp($row['created_at'] ?? null);
    $row['reviewed_at'] = formatAdmissionIstTimestamp($row['reviewed_at'] ?? null);
    if (!$includeScreenshotData) {
        unset($row['payment_screenshot_data']);
    }
    return $row;
}

function fetchFormattedAdmissionById($pdo, $id, $includeScreenshotData = true) {
    $stmt = $pdo->prepare("SELECT * FROM admission_applications WHERE id = ? LIMIT 1");
    $stmt->execute([(int)$id]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    return $row ? formatAdmissionApplicationRow($row, $includeScreenshotData) : null;
}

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
    date_default_timezone_set('Asia/Kolkata');
    ensureAdmissionApplicationsTable($pdo);
    checkAdmissionPublicRateLimit('admission', 8, 600);

    // Honeypot anti-spam check
    if (!empty($body['website_url'])) {
        echo json_encode(["ok" => true, "applicationRef" => "LBSTI-ADM-OK"]);
        return;
    }

    $name = trim((string)($body['studentName'] ?? ($body['student_name'] ?? '')));
    $guardian = trim((string)($body['guardianName'] ?? ($body['guardian_name'] ?? '')));
    $phone = preg_replace('/[^0-9]/', '', (string)($body['phone'] ?? ''));
    $course = trim((string)($body['course'] ?? ''));
    if ($name === '' || $guardian === '' || strlen($phone) < 10 || $course === '') {
        http_response_code(400);
        echo json_encode(["ok" => false, "message" => "Student name, guardian name, valid 10-digit phone, and course are required."]);
        return;
    }

    $nowIst = date('Y-m-d H:i:s');
    $todayIst = date('Y-m-d');
    $ref = 'LBSTI-ADM-' . date('ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 4));
    $altPhone = preg_replace('/[^0-9]/', '', (string)($body['altPhone'] ?? ($body['alt_phone'] ?? '')));
    $email = trim((string)($body['email'] ?? ''));
    $dob = trim((string)($body['dob'] ?? ''));
    if ($dob !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $dob)) $dob = '';
    $gender = trim((string)($body['gender'] ?? ''));
    $address = trim((string)($body['address'] ?? ''));
    $qual = trim((string)($body['qualification'] ?? ''));
    $batchTime = trim((string)($body['preferredBatchTime'] ?? ($body['preferred_batch_time'] ?? '')));
    $payMode = trim((string)($body['paymentMode'] ?? ($body['payment_mode'] ?? 'Pay at Campus'))) ?: 'Pay at Campus';
    $utr = trim((string)($body['utrNumber'] ?? ($body['utr_number'] ?? '')));
    $ssName = trim((string)($body['paymentScreenshotName'] ?? ($body['payment_screenshot_name'] ?? '')));
    $ssData = (string)($body['paymentScreenshotData'] ?? ($body['payment_screenshot_data'] ?? ''));
    // Cap inline base64 screenshot to ~3MB
    if (strlen($ssData) > 4200000) $ssData = '';

    $stmt = $pdo->prepare("
        INSERT INTO admission_applications
        (application_ref, student_name, guardian_name, dob, gender, phone, alt_phone, email, address, qualification, course, preferred_batch_time, payment_mode, utr_number, payment_screenshot_name, payment_screenshot_data, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Approval', ?)
    ");
    $stmt->execute([
        $ref, $name, $guardian, $dob !== '' ? $dob : null, $gender !== '' ? $gender : null,
        substr($phone, -10), $altPhone !== '' ? substr($altPhone, -10) : null,
        $email !== '' ? $email : null, $address !== '' ? $address : null,
        $qual !== '' ? $qual : null, $course, $batchTime !== '' ? $batchTime : null,
        $payMode, $utr !== '' ? $utr : null, $ssName !== '' ? $ssName : null,
        $ssData !== '' ? $ssData : null, $nowIst
    ]);

    // Also log an alert in enquiries table so staff see a notification immediately (without touching students table!)
    try {
        $enqStmt = $pdo->prepare("
            INSERT INTO enquiries (name, phone, email, city, course, batch, source, status, assigned_to, inquiry_date, notes, created_at, updated_at)
            VALUES (?, ?, ?, 'Malviya Nagar, New Delhi', ?, ?, 'Online Admission Form', 'Pending Approval', 'Sahil Choudhary', ?, ?, ?, ?)
        ");
        $note = "Online Admission Ref: {$ref} | Guardian: {$guardian} | Payment: {$payMode}" . ($utr ? " (UTR: {$utr})" : "") . " — Awaiting Admin/Staff Approval before adding to Students.";
        $enqStmt->execute([$name, substr($phone, -10), $email !== '' ? $email : null, $course, $batchTime !== '' ? $batchTime : null, $todayIst, $note, $nowIst, $nowIst]);
    } catch (Exception $e) {}

    echo json_encode([
        "ok" => true,
        "applicationRef" => $ref,
        "status" => "Pending Approval",
        "createdAt" => formatAdmissionIstTimestamp($nowIst),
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
        $row = formatAdmissionApplicationRow($row, false);
    }
    unset($row);

    echo json_encode($rows);
}

function getAdminAdmissionById($pdo, $id) {
    ensureAdmissionApplicationsTable($pdo);
    $row = fetchFormattedAdmissionById($pdo, $id, true);
    if (!$row) {
        http_response_code(404);
        echo json_encode(["ok" => false, "message" => "Application not found."]);
        return;
    }
    echo json_encode(["ok" => true, "application" => $row]);
}

function getAdminAdmissionDetail($pdo, $id) {
    getAdminAdmissionById($pdo, $id);
}

function approveAdminAdmission($pdo, $id, $user) {
    date_default_timezone_set('Asia/Kolkata');
    ensureAdmissionApplicationsTable($pdo);
    require_once __DIR__ . '/../helpers/StudentIdentity.php';
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureStudentExtendedColumns($pdo);

    $nowIst = date('Y-m-d H:i:s');
    $todayIst = date('Y-m-d');

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare("SELECT * FROM admission_applications WHERE id = ? LIMIT 1 FOR UPDATE");
        $stmt->execute([(int)$id]);
        $app = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$app) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["ok" => false, "message" => "Application not found."]);
            return;
        }
        if ($app['status'] === 'Approved' && !empty($app['approved_student_id'])) {
            $pdo->rollBack();
            echo json_encode([
                "ok" => true,
                "message" => "Already approved.",
                "studentId" => $app['approved_student_id'],
                "enrollmentId" => $app['approved_enrollment_id'],
                "application" => formatAdmissionApplicationRow($app, true)
            ]);
            return;
        }

        if (!empty($app['approved_student_id']) && !empty($app['approved_enrollment_id'])) {
            $newStuId = $app['approved_student_id'];
            $enrId = $app['approved_enrollment_id'];
        } else {
            $newStuId = generateNextStudentId($pdo);
            $enrId = generateNextEnrollmentId($pdo);

            // Keep remarks strictly for staff review notes; store profile fields in dedicated columns
            $remarks = trim((string)($app['review_notes'] ?? ''));
            $altPhoneVal = trim((string)($app['alt_phone'] ?? ''));
            $dobVal = trim((string)($app['dob'] ?? ''));
            $genderVal = trim((string)($app['gender'] ?? ''));
            $qualVal = trim((string)($app['qualification'] ?? ''));
            $addressVal = trim((string)($app['address'] ?? ''));
            $refVal = trim((string)($app['application_ref'] ?? ''));

            $sStmt = $pdo->prepare("
                INSERT INTO students (
                    student_id, name, guardian_name, phone, alt_phone, email,
                    dob, gender, qualification, address, admission_ref,
                    remarks, status, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?)
            ");
            $sStmt->execute([
                $newStuId,
                strtoupper(trim((string)$app['student_name'])),
                strtoupper(trim((string)$app['guardian_name'])),
                $app['phone'],
                $altPhoneVal !== '' ? $altPhoneVal : null,
                $app['email'] ?? '',
                $dobVal !== '' ? $dobVal : null,
                $genderVal !== '' ? $genderVal : null,
                $qualVal !== '' ? $qualVal : null,
                $addressVal !== '' ? $addressVal : null,
                $refVal !== '' ? $refVal : null,
                $remarks,
                $nowIst,
                $nowIst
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
                } catch (Throwable $e) {}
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
                } catch (Throwable $e) {}
            }

            $eStmt = $pdo->prepare("
                INSERT INTO enrollments (enrollment_id, student_id, doa, course, course_id, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'Active', ?, ?)
            ");
            $eStmt->execute([$enrId, $newStuId, $todayIst, $app['course'], $resolvedCourseId, $nowIst, $nowIst]);
        }

        $reviewer = $user['name'] ?? ($user['username'] ?? 'Admin');
        $uStmt = $pdo->prepare("
            UPDATE admission_applications
            SET status = 'Approved',
                approved_student_id = ?,
                approved_enrollment_id = ?,
                reviewed_by = ?,
                reviewed_at = ?
            WHERE id = ?
        ");
        $uStmt->execute([$newStuId, $enrId, $reviewer, $nowIst, (int)$id]);

        // Best-effort sync of the linked Online Admission enquiry notification
        try {
            $syncEnq = $pdo->prepare("
                UPDATE enquiries
                SET status = 'Admission Confirmed', updated_at = ?
                WHERE source = 'Online Admission Form' AND notes LIKE ?
            ");
            $syncEnq->execute([$nowIst, '%' . $app['application_ref'] . '%']);
        } catch (Exception $e) {}

        $pdo->commit();
        $updatedApp = fetchFormattedAdmissionById($pdo, $id, true);
        echo json_encode([
            "ok" => true,
            "studentId" => $newStuId,
            "enrollmentId" => $enrId,
            "application" => $updatedApp,
            "message" => "Approved and added to Students & Enrollments."
        ]);
    } catch (Exception $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["ok" => false, "message" => "Approval error: " . $e->getMessage()]);
    }
}

function rejectAdminAdmission($pdo, $id, $user, $body) {
    date_default_timezone_set('Asia/Kolkata');
    ensureAdmissionApplicationsTable($pdo);
    $stmt = $pdo->prepare("SELECT id, status, application_ref FROM admission_applications WHERE id = ? LIMIT 1");
    $stmt->execute([(int)$id]);
    $app = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$app) {
        http_response_code(404);
        echo json_encode(["ok" => false, "message" => "Application not found."]);
        return;
    }

    $nowIst = date('Y-m-d H:i:s');
    $notes = trim((string)($body['reason'] ?? ($body['notes'] ?? ($body['review_notes'] ?? ''))));
    $reviewer = $user['name'] ?? ($user['username'] ?? 'Admin');
    $upd = $pdo->prepare("
        UPDATE admission_applications
        SET status = 'Rejected',
            reviewed_by = ?,
            reviewed_at = ?,
            review_notes = ?
        WHERE id = ?
    ");
    $upd->execute([$reviewer, $nowIst, $notes !== '' ? $notes : null, (int)$id]);

    try {
        $syncEnq = $pdo->prepare("
            UPDATE enquiries
            SET status = 'Lost / Closed', updated_at = ?
            WHERE source = 'Online Admission Form' AND notes LIKE ?
        ");
        $syncEnq->execute([$nowIst, '%' . $app['application_ref'] . '%']);
    } catch (Exception $e) {}

    $updatedApp = fetchFormattedAdmissionById($pdo, $id, true);
    echo json_encode([
        "ok" => true,
        "application" => $updatedApp,
        "message" => "Application marked as Rejected."
    ]);
}

function updateAdminAdmission($pdo, $id, $user, $body) {
    date_default_timezone_set('Asia/Kolkata');
    ensureAdmissionApplicationsTable($pdo);
    $stmt = $pdo->prepare("SELECT * FROM admission_applications WHERE id = ? LIMIT 1");
    $stmt->execute([(int)$id]);
    $app = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$app) {
        http_response_code(404);
        echo json_encode(["ok" => false, "message" => "Application not found."]);
        return;
    }

    $requestedStatus = trim((string)($body['status'] ?? $app['status']));
    $allowed = ['Pending Approval', 'Approved', 'Rejected'];
    if (!in_array($requestedStatus, $allowed, true)) {
        http_response_code(400);
        echo json_encode(["ok" => false, "message" => "Invalid status. Allowed: Pending Approval, Approved, Rejected."]);
        return;
    }

    $hasNotes = array_key_exists('review_notes', $body) || array_key_exists('notes', $body) || array_key_exists('reason', $body);
    $notes = $hasNotes ? trim((string)($body['review_notes'] ?? ($body['notes'] ?? ($body['reason'] ?? '')))) : ($app['review_notes'] ?? null);

    if ($requestedStatus === 'Approved') {
        if ($hasNotes) {
            $pdo->prepare("UPDATE admission_applications SET review_notes = ? WHERE id = ?")
                ->execute([$notes !== '' ? $notes : null, (int)$id]);
        }
        approveAdminAdmission($pdo, $id, $user);
        return;
    }

    $nowIst = date('Y-m-d H:i:s');
    $reviewer = $user['name'] ?? ($user['username'] ?? 'Admin');
    $upd = $pdo->prepare("
        UPDATE admission_applications
        SET status = ?,
            reviewed_by = ?,
            reviewed_at = ?,
            review_notes = ?
        WHERE id = ?
    ");
    $upd->execute([$requestedStatus, $reviewer, $nowIst, ($notes !== null && $notes !== '') ? $notes : null, (int)$id]);

    $enqStatus = $requestedStatus === 'Rejected' ? 'Lost / Closed' : 'Pending Approval';
    try {
        $syncEnq = $pdo->prepare("
            UPDATE enquiries
            SET status = ?, updated_at = ?
            WHERE source = 'Online Admission Form' AND notes LIKE ?
        ");
        $syncEnq->execute([$enqStatus, $nowIst, '%' . $app['application_ref'] . '%']);
    } catch (Exception $e) {}

    $updatedApp = fetchFormattedAdmissionById($pdo, $id, true);
    echo json_encode([
        "ok" => true,
        "application" => $updatedApp,
        "message" => "Application updated to {$requestedStatus}."
    ]);
}

function deleteAdminAdmission($pdo, $id, $user) {
    ensureAdmissionApplicationsTable($pdo);
    $role = strtolower(trim((string)($user['role'] ?? '')));
    if ($role !== 'admin') {
        http_response_code(403);
        echo json_encode(["ok" => false, "message" => "Forbidden: Only admins can permanently delete admission applications."]);
        return;
    }

    $stmt = $pdo->prepare("SELECT id, application_ref, status FROM admission_applications WHERE id = ? LIMIT 1");
    $stmt->execute([(int)$id]);
    $app = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$app) {
        http_response_code(404);
        echo json_encode(["ok" => false, "message" => "Application not found."]);
        return;
    }

    $del = $pdo->prepare("DELETE FROM admission_applications WHERE id = ?");
    $del->execute([(int)$id]);

    // Remove the paired enquiry alert only when it was an unapproved/test entry
    if (($app['status'] ?? '') !== 'Approved' && !empty($app['application_ref'])) {
        try {
            $delEnq = $pdo->prepare("
                DELETE FROM enquiries
                WHERE source = 'Online Admission Form' AND notes LIKE ?
            ");
            $delEnq->execute(['%' . $app['application_ref'] . '%']);
        } catch (Exception $e) {}
    }

    echo json_encode([
        "ok" => true,
        "deletedId" => (int)$id,
        "message" => "Application deleted."
    ]);
}
