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
            `payment_amount` DECIMAL(12,2) DEFAULT NULL,
            `utr_number` VARCHAR(120) DEFAULT NULL,
            `payment_status` VARCHAR(30) NOT NULL DEFAULT 'Pending',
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
    try {
        $chkAmt = $pdo->query("SHOW COLUMNS FROM `admission_applications` LIKE 'payment_amount'");
        if (!$chkAmt || $chkAmt->rowCount() === 0) {
            $pdo->exec("ALTER TABLE `admission_applications` ADD COLUMN `payment_amount` DECIMAL(12,2) DEFAULT NULL AFTER `payment_mode`");
        }
        $chkSt = $pdo->query("SHOW COLUMNS FROM `admission_applications` LIKE 'payment_status'");
        if (!$chkSt || $chkSt->rowCount() === 0) {
            $pdo->exec("ALTER TABLE `admission_applications` ADD COLUMN `payment_status` VARCHAR(30) NOT NULL DEFAULT 'Pending' AFTER `utr_number`");
        }
    } catch (Exception $e) {}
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
    $rawPayAmt = $body['paymentAmount'] ?? ($body['payment_amount'] ?? ($body['amount'] ?? null));
    $payAmt = ($rawPayAmt !== null && $rawPayAmt !== '' && is_numeric($rawPayAmt) && (float)$rawPayAmt >= 0) ? round((float)$rawPayAmt, 2) : null;
    $utr = trim((string)($body['utrNumber'] ?? ($body['utr_number'] ?? '')));
    $payStatus = trim((string)($body['paymentStatus'] ?? ($body['payment_status'] ?? '')));
    if ($payStatus === '') {
        $payStatus = $utr !== '' ? 'Submitted (Verify)' : 'Pending';
    }
    $ssName = trim((string)($body['paymentScreenshotName'] ?? ($body['payment_screenshot_name'] ?? '')));
    $ssData = (string)($body['paymentScreenshotData'] ?? ($body['payment_screenshot_data'] ?? ''));
    // Cap inline base64 screenshot to ~3MB
    if (strlen($ssData) > 4200000) $ssData = '';

    $stmt = $pdo->prepare("
        INSERT INTO admission_applications
        (application_ref, student_name, guardian_name, dob, gender, phone, alt_phone, email, address, qualification, course, preferred_batch_time, payment_mode, payment_amount, utr_number, payment_status, payment_screenshot_name, payment_screenshot_data, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Approval', ?)
    ");
    $stmt->execute([
        $ref, $name, $guardian, $dob !== '' ? $dob : null, $gender !== '' ? $gender : null,
        substr($phone, -10), $altPhone !== '' ? substr($altPhone, -10) : null,
        $email !== '' ? $email : null, $address !== '' ? $address : null,
        $qual !== '' ? $qual : null, $course, $batchTime !== '' ? $batchTime : null,
        $payMode, $payAmt, $utr !== '' ? $utr : null, $payStatus, $ssName !== '' ? $ssName : null,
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
            payment_amount,
            utr_number,
            payment_status,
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

function parseAdmissionFeeAmount($raw) {
    if ($raw === null) return 0.0;
    if (is_int($raw) || is_float($raw)) {
        return is_finite((float)$raw) ? round((float)$raw, 2) : 0.0;
    }
    $clean = trim((string)$raw);
    if ($clean === '') return 0.0;
    // Strip currency symbol, "Rs.", commas, and spaces
    $clean = preg_replace('/[₹,\s]+/u', '', $clean);
    $clean = preg_replace('/^rs\.?/i', '', $clean);
    if ($clean === '' || !is_numeric($clean)) {
        return NAN;
    }
    return round((float)$clean, 2);
}

function getAdminAdmissionDetail($pdo, $id) {
    getAdminAdmissionById($pdo, $id);
}

function normalizeAdmissionPaymentMode($rawMode, $utr = '') {
    $raw = trim((string)$rawMode);
    $lower = strtolower($raw);
    if ($lower === '') {
        return trim((string)$utr) !== '' ? 'UPI' : 'Cash';
    }
    if (strpos($lower, 'pay at campus') !== false || $lower === 'cash') {
        return 'Cash';
    }
    if (strpos($lower, 'upi') !== false || strpos($lower, 'online') !== false || strpos($lower, 'qr') !== false) {
        return 'UPI';
    }
    if (strpos($lower, 'bank') !== false || strpos($lower, 'neft') !== false || strpos($lower, 'imps') !== false || strpos($lower, 'rtgs') !== false) {
        return 'Bank Transfer';
    }
    if (strpos($lower, 'card') !== false || strpos($lower, 'debit') !== false || strpos($lower, 'credit') !== false) {
        return 'Card';
    }
    if (strpos($lower, 'cheque') !== false || strpos($lower, 'check') !== false) {
        return 'Bank';
    }
    return $raw;
}

function approveAdminAdmission($pdo, $id, $user, $body = []) {
    date_default_timezone_set('Asia/Kolkata');
    ensureAdmissionApplicationsTable($pdo);
    require_once __DIR__ . '/../helpers/StudentIdentity.php';
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureStudentExtendedColumns($pdo);

    $nowIst = date('Y-m-d H:i:s');
    $todayIst = date('Y-m-d');
    $reviewer = $user['name'] ?? ($user['username'] ?? 'Admin');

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

        // Part A: Aligned approval validation (frontend & backend agree 100%)
        // - Total Course Fee is required (> 0) unless explicitly bypassed via legacy allowZeroTotalFee
        // - Initial Fee Received Now is optional (0 or empty allowed; cannot exceed Total Course Fee)
        // - UTR is required ONLY when Initial Fee > 0 AND Payment Mode is not Cash
        $rawTotalFee = null;
        foreach (['totalCourseFees', 'totalCourseFee', 'total_course_fees', 'totalFee', 'total_fee'] as $k) {
            if (array_key_exists($k, $body)) { $rawTotalFee = $body[$k]; break; }
        }
        $rawInitialPaid = null;
        foreach (['initialPaidAmount', 'initialPaid', 'initial_paid_amount', 'paymentAmount', 'payment_amount'] as $k) {
            if (array_key_exists($k, $body)) { $rawInitialPaid = $body[$k]; break; }
        }

        $totalCourseFeesDue = parseAdmissionFeeAmount($rawTotalFee);
        $initialFeeAmount = parseAdmissionFeeAmount($rawInitialPaid);

        $hasExplicitMode = array_key_exists('paymentMode', $body) || array_key_exists('payment_mode', $body);
        $rawModeInput = $hasExplicitMode
            ? ($body['paymentMode'] ?? ($body['payment_mode'] ?? ''))
            : ($app['payment_mode'] ?? '');
        $hasExplicitUtr = array_key_exists('utrNumber', $body) || array_key_exists('utr_number', $body);
        $effectiveUtr = trim((string)($hasExplicitUtr
            ? ($body['utrNumber'] ?? ($body['utr_number'] ?? ''))
            : ($app['utr_number'] ?? '')));
        $effectiveMode = normalizeAdmissionPaymentMode($rawModeInput, $effectiveUtr);
        $reviewNotesInput = array_key_exists('review_notes', $body) || array_key_exists('notes', $body)
            ? trim((string)($body['review_notes'] ?? ($body['notes'] ?? '')))
            : null;

        if (!is_finite($totalCourseFeesDue) || $totalCourseFeesDue <= 0) {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode([
                "ok" => false,
                "field" => "totalCourseFees",
                "message" => "Total Course Fee is required and must be greater than ₹0."
            ]);
            return;
        }
        if (!is_finite($initialFeeAmount) || $initialFeeAmount < 0) {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode([
                "ok" => false,
                "field" => "initialPaidAmount",
                "message" => "Initial Fee Received cannot be negative."
            ]);
            return;
        }
        if ($initialFeeAmount > $totalCourseFeesDue) {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode([
                "ok" => false,
                "field" => "initialPaidAmount",
                "message" => "Initial Fee Received cannot exceed Total Course Fee."
            ]);
            return;
        }
        if ($initialFeeAmount > 0 && strcasecmp($effectiveMode, 'Cash') !== 0 && $effectiveUtr === '') {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode([
                "ok" => false,
                "field" => "utrNumber",
                "message" => "UTR is required for non-cash payments."
            ]);
            return;
        }

        $batchAssigned = false;
        $customBatchCreated = false;
        $resolvedBatchName = null;
        $initialPaymentRecorded = false;
        $paymentReceiptId = null;
        $rawBatchId = $body['batchId'] ?? ($body['batch_id'] ?? null);
        $batchId = (is_numeric($rawBatchId) && (int)$rawBatchId > 0) ? (int)$rawBatchId : null;
        $customBatchName = trim((string)($body['customBatchName'] ?? ($body['custom_batch_name'] ?? ($body['batchName'] ?? ''))));
        $facultyId = !empty($body['facultyId']) && is_numeric($body['facultyId']) ? (int)$body['facultyId'] : null;
        $batchTime = trim((string)($body['batchTime'] ?? ($app['preferred_batch_time'] ?? '')));
        $newEnrRecordId = null;

        // Validate explicitly selected facultyId against active teaching-eligible users (incl. Admin Sahil)
        if ($facultyId !== null && $facultyId > 0) {
            $hasCanTeach = false;
            try {
                $ctChk = $pdo->query("SHOW COLUMNS FROM `portal_users` LIKE 'can_teach'");
                $hasCanTeach = $ctChk && $ctChk->rowCount() > 0;
            } catch (Exception $e) {}
            $facSql = $hasCanTeach
                ? "SELECT id FROM portal_users WHERE id = ? AND is_active = 1 AND (COALESCE(can_teach, 0) = 1 OR LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%') LIMIT 1"
                : "SELECT id FROM portal_users WHERE id = ? AND is_active = 1 AND (LOWER(TRIM(COALESCE(role, ''))) IN ('teacher', 'faculty') OR LOWER(COALESCE(full_name, '')) LIKE '%sahil%') LIMIT 1";
            $facCheck = $pdo->prepare($facSql);
            $facCheck->execute([$facultyId]);
            if (!$facCheck->fetchColumn()) {
                $pdo->rollBack();
                http_response_code(400);
                echo json_encode([
                    "ok" => false,
                    "field" => "facultyId",
                    "message" => "Select an active faculty member."
                ]);
                return;
            }
        }

        if (!empty($app['approved_student_id']) && !empty($app['approved_enrollment_id'])) {
            $newStuId = $app['approved_student_id'];
            $enrId = $app['approved_enrollment_id'];
        } else {
            // Match existing student identity so repeat online applications do not duplicate student records
            $identityMatches = findStudentIdentityMatches($pdo, $app['student_name'], $app['phone']);
            $existingStudent = count($identityMatches) === 1 ? $identityMatches[0] : null;
            $remarks = trim((string)($app['review_notes'] ?? ($body['review_notes'] ?? '')));

            if ($existingStudent) {
                $newStuId = $existingStudent['student_id'];
                $studentRecordId = (int)$existingStudent['id'];
            } else {
                $newStuId = generateNextStudentId($pdo);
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
                        remarks, status, total_fees, balance, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?, ?, ?)
                ");
                $initBal = max(0.0, $totalCourseFeesDue - max(0.0, $initialFeeAmount));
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
                    $totalCourseFeesDue,
                    $initBal,
                    $nowIst,
                    $nowIst
                ]);
                $studentRecordId = (int)$pdo->lastInsertId();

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
            }

            // Check if this student already has an active enrollment in the same course
            $dupEnrStmt = $pdo->prepare("
                SELECT id, enrollment_id FROM enrollments
                WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
                  AND LOWER(TRIM(course)) = LOWER(TRIM(?))
                  AND LOWER(TRIM(COALESCE(status, 'Active'))) NOT IN ('dropped', 'archived')
                LIMIT 1
            ");
            $dupEnrStmt->execute([$newStuId, $app['course']]);
            $existingCourseEnr = $dupEnrStmt->fetch(PDO::FETCH_ASSOC);

            if ($existingCourseEnr) {
                $enrId = $existingCourseEnr['enrollment_id'];
                $newEnrRecordId = (int)$existingCourseEnr['id'];
            } else {
                $enrId = generateNextEnrollmentId($pdo);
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

                $enrBal = max(0.0, $totalCourseFeesDue - max(0.0, $initialFeeAmount));
                $eStmt = $pdo->prepare("
                    INSERT INTO enrollments (enrollment_id, student_id, doa, course, course_id, status, fee_due, balance, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, 'Active', ?, ?, ?, ?)
                ");
                $eStmt->execute([$enrId, $newStuId, $todayIst, $app['course'], $resolvedCourseId, $totalCourseFeesDue, $enrBal, $nowIst, $nowIst]);
                $newEnrRecordId = (int)$pdo->lastInsertId();
            }

            // Resolve or create custom batch (preventing duplicates) before linking enrollment
            if (!$batchId && $customBatchName !== '') {
                require_once __DIR__ . '/BatchController.php';
                ensureBatchesTable($pdo);
                $dupBatchStmt = $pdo->prepare("
                    SELECT id, batch_name FROM institute_batches
                    WHERE LOWER(TRIM(COALESCE(batch_name, ''))) = LOWER(TRIM(?))
                       OR LOWER(TRIM(COALESCE(batch_code, ''))) = LOWER(TRIM(?))
                    ORDER BY id ASC
                    LIMIT 1
                ");
                $dupBatchStmt->execute([$customBatchName, $customBatchName]);
                $existingCustomBatch = $dupBatchStmt->fetch(PDO::FETCH_ASSOC);
                if ($existingCustomBatch) {
                    $batchId = (int)$existingCustomBatch['id'];
                    $resolvedBatchName = $existingCustomBatch['batch_name'];
                } else {
                    $newBatchCode = generateNextBatchCode($pdo);
                    $newBatchTime = $batchTime !== '' ? $batchTime : 'Flexible';
                    $insCustomBatch = $pdo->prepare("
                        INSERT INTO institute_batches
                            (batch_code, batch_name, batch_time, instructor_id, course_name, topic, student_count, students, status, `date`)
                        VALUES (?, ?, ?, ?, ?, ?, 0, '', 'Ongoing', ?)
                    ");
                    $insCustomBatch->execute([
                        $newBatchCode,
                        $customBatchName,
                        $newBatchTime,
                        $facultyId,
                        $app['course'],
                        $customBatchName,
                        $todayIst
                    ]);
                    $batchId = (int)$pdo->lastInsertId();
                    $resolvedBatchName = $customBatchName;
                    $customBatchCreated = true;
                }
            }

            // Assign batch & schedule atomically inside approval if batchId, facultyId, or preferred batchTime was chosen
            if ($newEnrRecordId && ($batchId || $facultyId || $batchTime !== '')) {
                $resolverPath = __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
                if (file_exists($resolverPath)) {
                    require_once $resolverPath;
                    if (function_exists('syncEnrollmentToBatch')) {
                        try {
                            syncEnrollmentToBatch($pdo, [
                                'enrollmentRecordId' => $newEnrRecordId,
                                'course' => $app['course'],
                                'facultyId' => $facultyId,
                                'batchTime' => $batchTime,
                                'batchId' => $batchId,
                                'doa' => $todayIst,
                                'forceUpdateBatchLink' => true
                            ]);
                            $batchAssigned = true;
                        } catch (Throwable $e) {}
                    }
                }
            }

            // Optional initial fee payment recorded atomically
            if ($initialFeeAmount > 0) {
                require_once __DIR__ . '/FeeController.php';
                ensureFeesTable($pdo);
                $payMode = $effectiveMode;
                $utrRef = $effectiveUtr;
                $outBal = max(0.0, $totalCourseFeesDue - $initialFeeAmount);
                $rd = [
                    "batch" => $app['course'],
                    "course" => $app['course'],
                    "isBulkPayment" => false,
                    "studentId" => $newStuId,
                    "enrollmentId" => $enrId,
                    "paymentMode" => $payMode,
                    "transactionId" => $utrRef,
                    "totalCourseFeesDue" => $totalCourseFeesDue,
                    "netPaymentReceived" => $initialFeeAmount,
                    "outstandingBalance" => $outBal,
                    "isSettled" => $outBal <= 0,
                    "items" => [
                        "enrollmentFee" => [
                            "cash" => strcasecmp($payMode, 'Cash') === 0 ? $initialFeeAmount : 0,
                            "online" => strcasecmp($payMode, 'Cash') !== 0 ? $initialFeeAmount : 0
                        ]
                    ]
                ];
                $feeIns = $pdo->prepare("
                    INSERT INTO fees
                        (enquiry_id, student_id, student_name, course, enrollment_id, amount, balance, total_due, is_bulk, payment_date, mode, transaction_id, received_by, notes, receipt_details)
                    VALUES
                        (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
                ");
                $feeIns->execute([
                    $studentRecordId,
                    $newStuId,
                    strtoupper(trim((string)$app['student_name'])),
                    $app['course'],
                    $enrId,
                    $initialFeeAmount,
                    $outBal,
                    $totalCourseFeesDue,
                    $todayIst,
                    $payMode,
                    $utrRef !== '' ? $utrRef : null,
                    $reviewer,
                    "Initial fee via Online Admission (" . $app['application_ref'] . ")" . ($reviewNotesInput ? " · " . $reviewNotesInput : ""),
                    json_encode($rd)
                ]);
                $paymentReceiptId = (int)$pdo->lastInsertId();
                $initialPaymentRecorded = true;
                syncEnrollmentFeeCompletionOnPayment($pdo, $newStuId, $app['course'], $enrId, false, $outBal, $totalCourseFeesDue, $initialFeeAmount, $reviewer);
            }
        }

        $savedPayAmt = $initialFeeAmount > 0 ? $initialFeeAmount : ($app['payment_amount'] ?? null);
        $savedUtr = $effectiveUtr !== '' ? $effectiveUtr : ($app['utr_number'] ?? null);
        $savedNotes = $reviewNotesInput !== null ? ($reviewNotesInput !== '' ? $reviewNotesInput : null) : ($app['review_notes'] ?? null);
        $uStmt = $pdo->prepare("
            UPDATE admission_applications
            SET status = 'Approved',
                payment_mode = ?,
                payment_amount = ?,
                utr_number = ?,
                review_notes = ?,
                approved_student_id = ?,
                approved_enrollment_id = ?,
                reviewed_by = ?,
                reviewed_at = ?
            WHERE id = ?
        ");
        $uStmt->execute([$effectiveMode, $savedPayAmt, $savedUtr, $savedNotes, $newStuId, $enrId, $reviewer, $nowIst, (int)$id]);

        // Link & close ALL matching enquiries by application_ref OR last 10 phone digits (never delete!)
        try {
            $last10 = substr(preg_replace('/\D+/', '', (string)($app['phone'] ?? '')), -10);
            $findEnq = $pdo->prepare("
                SELECT id FROM enquiries
                WHERE COALESCE(is_deleted, 0) = 0
                  AND (notes LIKE ? OR (? <> '' AND phone LIKE ?))
            ");
            $findEnq->execute(['%' . $app['application_ref'] . '%', $last10, '%' . $last10]);
            $matchedIds = $findEnq->fetchAll(PDO::FETCH_COLUMN);
            if (!empty($matchedIds)) {
                $updEnq = $pdo->prepare("UPDATE enquiries SET status = 'Admission Confirmed', updated_at = ? WHERE id = ?");
                $remEnq = $pdo->prepare("INSERT INTO remarks (enquiry_id, text, author, created_at) VALUES (?, ?, ?, ?)");
                foreach ($matchedIds as $eid) {
                    $updEnq->execute([$nowIst, (int)$eid]);
                    try {
                        $remEnq->execute([
                            (int)$eid,
                            "Linked & closed via approved Online Admission {$app['application_ref']} (Student ID: {$newStuId}, Enrollment: {$enrId}).",
                            $reviewer,
                            $nowIst
                        ]);
                    } catch (Exception $e) {}
                }
            }
            if ($initialPaymentRecorded) {
                $pdo->prepare("UPDATE admission_applications SET payment_status = 'Verified' WHERE id = ?")->execute([(int)$id]);
            }
        } catch (Exception $e) {}

        $pdo->commit();
        $auditHelper = __DIR__ . '/../helpers/AuditLogger.php';
        if (file_exists($auditHelper)) {
            require_once $auditHelper;
            if (function_exists('logPortalAudit')) {
                logPortalAudit($pdo, 'admission_approved', 'admission_application', (string)$id, $user, null, [
                    'applicationRef' => $app['application_ref'],
                    'studentId' => $newStuId,
                    'enrollmentId' => $enrId,
                    'facultyId' => $facultyId,
                    'batchId' => $batchId,
                    'totalCourseFees' => $totalCourseFeesDue,
                    'initialPaidAmount' => $initialFeeAmount,
                    'paymentMode' => $effectiveMode,
                    'utrNumber' => $effectiveUtr !== '' ? $effectiveUtr : null,
                    'paymentReceiptId' => $paymentReceiptId
                ]);
            }
        }
        $updatedApp = fetchFormattedAdmissionById($pdo, $id, true);
        echo json_encode([
            "ok" => true,
            "studentId" => $newStuId,
            "enrollmentId" => $enrId,
            "batchAssigned" => $batchAssigned,
            "batchId" => $batchId,
            "batchName" => $resolvedBatchName,
            "customBatchCreated" => $customBatchCreated,
            "initialPaymentRecorded" => $initialPaymentRecorded,
            "paymentReceiptId" => $paymentReceiptId,
            "paymentMode" => $effectiveMode,
            "utrNumber" => $effectiveUtr !== '' ? $effectiveUtr : null,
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
        approveAdminAdmission($pdo, $id, $user, is_array($body) ? $body : []);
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

    // Soft-delete paired enquiry alert only when it was an unapproved/test entry (never hard-delete)
    if (($app['status'] ?? '') !== 'Approved' && !empty($app['application_ref'])) {
        try {
            $softEnq = $pdo->prepare("
                UPDATE enquiries
                SET is_deleted = 1, deleted_at = NOW(), deleted_by = ?
                WHERE source = 'Online Admission Form' AND notes LIKE ? AND COALESCE(is_deleted, 0) = 0
            ");
            $softEnq->execute([$user['name'] ?? ($user['username'] ?? 'Admin'), '%' . $app['application_ref'] . '%']);
        } catch (Exception $e) {}
    }

    echo json_encode([
        "ok" => true,
        "deletedId" => (int)$id,
        "message" => "Application deleted."
    ]);
}
