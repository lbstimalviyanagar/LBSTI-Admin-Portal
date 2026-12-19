<?php

require_once __DIR__ . '/../helpers/StudentIdentity.php';
require_once __DIR__ . '/SettingsController.php';

function ensureLeadOutcomesTable($pdo) {
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS `lead_outcomes` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `enquiry_id` BIGINT UNSIGNED NOT NULL,
            `outcome` VARCHAR(80) NOT NULL,
            `previous_status` VARCHAR(80) DEFAULT NULL,
            `new_status` VARCHAR(80) DEFAULT NULL,
            `previous_follow_up_date` DATE DEFAULT NULL,
            `next_follow_up_date` DATE DEFAULT NULL,
            `notes` TEXT DEFAULT NULL,
            `logged_by_id` BIGINT UNSIGNED DEFAULT NULL,
            `logged_by_name` VARCHAR(190) NOT NULL DEFAULT 'Staff',
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            KEY `idx_lead_outcomes_enquiry` (`enquiry_id`, `created_at`),
            KEY `idx_lead_outcomes_created` (`created_at`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
    } catch (Exception $e) {}
}

function ensureEnquiriesTableSchema($pdo) {
    try {
        $colCheck = $pdo->query("SHOW COLUMNS FROM `enquiries` LIKE 'inquiry_date'");
        if (!$colCheck || $colCheck->rowCount() === 0) {
            $pdo->exec("ALTER TABLE `enquiries` ADD COLUMN `inquiry_date` DATE DEFAULT NULL AFTER `assigned_to`");
            $pdo->exec("UPDATE `enquiries` SET `inquiry_date` = DATE(`created_at`) WHERE `inquiry_date` IS NULL");
        }
        $softCheck = $pdo->query("SHOW COLUMNS FROM `enquiries` LIKE 'is_deleted'");
        if (!$softCheck || $softCheck->rowCount() === 0) {
            $pdo->exec("ALTER TABLE `enquiries` ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0");
            $pdo->exec("ALTER TABLE `enquiries` ADD COLUMN `deleted_at` DATETIME DEFAULT NULL");
            $pdo->exec("ALTER TABLE `enquiries` ADD COLUMN `deleted_by` VARCHAR(190) DEFAULT NULL");
        }
    } catch (Exception $e) {}
}

function validateIndianMobilePhp($phone) {
    $digits = preg_replace('/\D+/', '', (string)$phone);
    if (strlen($digits) === 12 && strpos($digits, '91') === 0) {
        $ten = substr($digits, 2);
    } elseif (strlen($digits) === 11 && strpos($digits, '0') === 0) {
        $ten = substr($digits, 1);
    } else {
        $ten = $digits;
    }

    if (!preg_match('/^[6-9]\d{9}$/', $ten)) {
        return ['ok' => false, 'error' => 'Enter a valid 10-digit Indian mobile number starting with 6–9.'];
    }
    $placeholders = [
        '9876543223', '9876543210', '9898989898', '9999999999',
        '8888888888', '7777777777', '6666666666', '9000000000',
        '9988776655', '9123456789', '9090909090', '9876500000'
    ];
    if (preg_match('/^(\d)\1{9}$/', $ten) || preg_match('/^(\d\d)\1{4}$/', $ten) || in_array($ten, $placeholders, true)) {
        return ['ok' => false, 'error' => 'Placeholder or fake phone numbers are not allowed. Enter the student\'s real mobile number.'];
    }
    return ['ok' => true, 'normalized' => $ten];
}

function isClosedLeadStatusPhp($status) {
    $s = strtolower(trim((string)$status));
    return in_array($s, ['admission confirmed', 'confirmed', 'admitted', 'enrolled', 'lost / closed', 'lost', 'closed', 'dropped'], true);
}

function isValidFollowUpDatePhp($dateStr) {
    $val = trim((string)$dateStr);
    if ($val === '' || strpos($val, '0000-00-00') === 0 || strpos($val, '1899-') === 0) {
        return false;
    }
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $val, $m)) {
        return false;
    }
    return (int)$m[1] >= 2020 && checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}

function sanitizeStoredDatePhp($val) {
    $s = trim((string)$val);
    if ($s === '' || strpos($s, '0000-00-00') === 0 || strpos($s, '1899-') === 0) {
        return null;
    }
    return $s;
}

function findCrossModulePhoneMatches($pdo, $phone) {
    $digits = preg_replace('/\D+/', '', (string)$phone);
    $last10 = strlen($digits) >= 10 ? substr($digits, -10) : $digits;
    if ($last10 === '') return [];

    $matches = [];
    $like10 = '%' . $last10;

    // 1. Enquiries (excluding soft-deleted rows)
    try {
        $stmt = $pdo->prepare("SELECT id, name, phone, course, status, created_at, inquiry_date FROM enquiries WHERE COALESCE(is_deleted, 0) = 0 AND (phone LIKE ? OR phone = ?) ORDER BY id DESC LIMIT 3");
        $stmt->execute([$like10, $phone]);
        while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
            $matches[] = [
                "module" => "enquiry",
                "label" => "Enquiry",
                "id" => (int)$row['id'],
                "ref" => "ENQ-#" . (int)$row['id'],
                "name" => $row['name'],
                "phone" => $row['phone'],
                "course" => $row['course'],
                "status" => $row['status'],
                "inquiryDate" => sanitizeStoredDatePhp($row['inquiry_date']) ?: substr((string)$row['created_at'], 0, 10),
                "createdAt" => $row['created_at']
            ];
        }
    } catch (Exception $e) {}

    // 2. Online Admissions
    try {
        $stmt = $pdo->prepare("SELECT id, application_ref, student_name, phone, course_name, status, created_at FROM admission_applications WHERE phone LIKE ? ORDER BY id DESC LIMIT 3");
        $stmt->execute([$like10]);
        while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
            $matches[] = [
                "module" => "online_admission",
                "label" => "Online Admission",
                "id" => (int)$row['id'],
                "ref" => $row['application_ref'] ?: ("ADM-#" . (int)$row['id']),
                "name" => $row['student_name'] ?? 'Applicant',
                "phone" => $row['phone'],
                "course" => $row['course_name'] ?? '',
                "status" => $row['status'] ?? 'Pending Approval',
                "createdAt" => $row['created_at'] ?? null
            ];
        }
    } catch (Exception $e) {}

    // 3. Students
    try {
        $stmt = $pdo->prepare("SELECT id, student_id, name, phone, status FROM students WHERE phone LIKE ? OR alt_phone LIKE ? ORDER BY id DESC LIMIT 3");
        $stmt->execute([$like10, $like10]);
        while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
            $matches[] = [
                "module" => "student",
                "label" => "Student",
                "id" => (int)$row['id'],
                "ref" => $row['student_id'] ?: ("STU-#" . (int)$row['id']),
                "studentId" => $row['student_id'] ?? null,
                "name" => $row['name'],
                "phone" => $row['phone'],
                "course" => '',
                "status" => $row['status'] ?? 'Active'
            ];
        }
    } catch (Exception $e) {}

    return $matches;
}

function normalizeEnquiry($row, $latestRemark = null) {
    return [
        "id" => (int)$row['id'],
        "name" => $row['name'],
        "phone" => $row['phone'],
        "email" => $row['email'],
        "city" => $row['city'],
        "course" => $row['course'],
        "batch" => $row['batch'],
        "source" => $row['source'],
        "status" => $row['status'],
        "assignedTo" => $row['assigned_to'],
        "followUpDate" => sanitizeStoredDatePhp($row['follow_up_date'] ?? null),
        "notes" => $row['notes'],
        "latestRemark" => $latestRemark !== null ? $latestRemark : ($row['latest_remark'] ?? null),
        "inquiryDate" => sanitizeStoredDatePhp($row['inquiry_date'] ?? null) ?: substr((string)$row['created_at'], 0, 10),
        "createdAt" => $row['created_at'],
        "updatedAt" => $row['updated_at']
    ];
}

function ensureRemarksTable($pdo) {
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS `remarks` (
          `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
          `enquiry_id` BIGINT UNSIGNED NOT NULL,
          `text` TEXT NOT NULL,
          `author` VARCHAR(190) DEFAULT 'Admin',
          `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          KEY `idx_remarks_enquiry_id` (`enquiry_id`),
          KEY `idx_remarks_created_at` (`created_at`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
    } catch (Exception $e) {}
}

function getEnquiries($pdo, $id = null, $resource = null) {
    ensureEnquiriesTableSchema($pdo);
    if ($id && $resource === 'remarks') {
        getRemarks($pdo, $id);
        return;
    }
    
    if ($id) {
        $stmt = $pdo->prepare("SELECT * FROM enquiries WHERE id = ? AND COALESCE(is_deleted, 0) = 0");
        $stmt->execute([(int)$id]);
        $row = $stmt->fetch();
        if (!$row) {
            http_response_code(404);
            die(json_encode(["message" => "Enquiry not found."]));
        }
        $latestRemark = null;
        try {
            ensureRemarksTable($pdo);
            $remStmt = $pdo->prepare("SELECT text FROM remarks WHERE enquiry_id = ? ORDER BY created_at DESC, id DESC LIMIT 1");
            $remStmt->execute([(int)$id]);
            $remRow = $remStmt->fetch();
            if ($remRow && isset($remRow['text'])) {
                $latestRemark = $remRow['text'];
            }
        } catch (Exception $e) {}
        echo json_encode(normalizeEnquiry($row, $latestRemark));
        return;
    }

    $latestRemarksMap = [];
    try {
        ensureRemarksTable($pdo);
        $remStmt = $pdo->query("SELECT r1.enquiry_id, r1.text FROM remarks r1 INNER JOIN (SELECT enquiry_id, MAX(id) AS max_id FROM remarks GROUP BY enquiry_id) r2 ON r1.id = r2.max_id");
        if ($remStmt) {
            while ($remRow = $remStmt->fetch()) {
                $latestRemarksMap[(int)$remRow['enquiry_id']] = $remRow['text'];
            }
        }
    } catch (Exception $e) {}
    
    $stmt = $pdo->query("SELECT * FROM enquiries WHERE COALESCE(is_deleted, 0) = 0 ORDER BY COALESCE(inquiry_date, DATE(created_at)) DESC, created_at DESC");
    $enquiries = [];
    while ($row = $stmt->fetch()) {
        $enqId = (int)$row['id'];
        $latestRemark = array_key_exists($enqId, $latestRemarksMap) ? $latestRemarksMap[$enqId] : null;
        $enquiries[] = normalizeEnquiry($row, $latestRemark);
    }
    echo json_encode($enquiries);
}

function confirmEnquiry($pdo, $id, $user = null) {
    try {
        ensureEnquiriesTableSchema($pdo);
        $id = (int)$id;
        if (!$id) {
            http_response_code(400);
            echo json_encode(["message" => "Valid enquiry ID is required."]);
            return;
        }

        $stmt = $pdo->prepare("SELECT * FROM enquiries WHERE id = ?");
        $stmt->execute([$id]);
        $enquiry = $stmt->fetch();

        if (!$enquiry) {
            http_response_code(404);
            echo json_encode(["message" => "Enquiry not found."]);
            return;
        }

        $now = date('Y-m-d H:i:s');

        // Permanently persist Admission Confirmed status in database
        $updateStmt = $pdo->prepare("UPDATE enquiries SET status = 'Admission Confirmed', updated_at = ? WHERE id = ?");
        $updateStmt->execute([$now, $id]);

        // Add confirmation activity to remarks history
        ensureRemarksTable($pdo);
        try {
            $author = !empty($user['name']) ? $user['name'] : (!empty($user['username']) ? $user['username'] : 'Admin');
            $remStmt = $pdo->prepare("INSERT INTO remarks (enquiry_id, text, author, created_at) VALUES (?, 'Admission confirmed.', ?, ?)");
            $remStmt->execute([$id, $author, $now]);
        } catch (Exception $e) {}

        // Fetch fresh saved record directly from DB to verify persistence
        $freshStmt = $pdo->prepare("SELECT * FROM enquiries WHERE id = ?");
        $freshStmt->execute([$id]);
        $updated = $freshStmt->fetch();

        echo json_encode(normalizeEnquiry($updated));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function updateEnquiry($pdo, $id, $body) {
    try {
        ensureEnquiriesTableSchema($pdo);
        $id = (int)$id;
        if (!$id) {
            http_response_code(400);
            echo json_encode(["message" => "Valid enquiry ID is required."]);
            return;
        }

        $stmt = $pdo->prepare("SELECT * FROM enquiries WHERE id = ? AND COALESCE(is_deleted, 0) = 0");
        $stmt->execute([$id]);
        $existing = $stmt->fetch();

        if (!$existing) {
            http_response_code(404);
            echo json_encode(["message" => "Enquiry not found."]);
            return;
        }

        // Phase 2 validation on effective post-update record
        $effPhone = isset($body['phone']) ? trim((string)$body['phone']) : (string)($existing['phone'] ?? '');
        if (isset($body['phone'])) {
            $phoneCheck = validateIndianMobilePhp($effPhone);
            if (!$phoneCheck['ok']) {
                http_response_code(400);
                echo json_encode(["message" => $phoneCheck['error']]);
                return;
            }
            $effPhone = $phoneCheck['normalized'];
        }
        $effStatus = isset($body['status']) ? trim((string)$body['status']) : (string)($existing['status'] ?? 'New Enquiry');
        $effInquiryDate = sanitizeStoredDatePhp($body['inquiryDate'] ?? $body['inquiry_date'] ?? $body['date'] ?? $existing['inquiry_date'] ?? substr((string)$existing['created_at'], 0, 10));
        $effFollowUp = (array_key_exists('followUpDate', $body) || array_key_exists('follow_up_date', $body))
            ? sanitizeStoredDatePhp($body['followUpDate'] ?? $body['follow_up_date'] ?? null)
            : sanitizeStoredDatePhp($existing['follow_up_date'] ?? null);

        if (!isClosedLeadStatusPhp($effStatus) && !isValidFollowUpDatePhp($effFollowUp)) {
            http_response_code(400);
            echo json_encode(["message" => "Active leads must have a valid next follow-up date."]);
            return;
        }
        if ($effInquiryDate && $effFollowUp && substr($effFollowUp, 0, 10) < substr($effInquiryDate, 0, 10)) {
            http_response_code(400);
            echo json_encode(["message" => "Follow-up date cannot be earlier than the enquiry date."]);
            return;
        }

        $fields = [];
        $params = [];

        if (isset($body['name'])) {
            $fields[] = "name = ?";
            $params[] = trim($body['name']);
        }
        if (isset($body['phone'])) {
            $fields[] = "phone = ?";
            $params[] = $effPhone;
        }
        if (array_key_exists('email', $body)) {
            $fields[] = "email = ?";
            $params[] = $body['email'] !== null ? trim($body['email']) : null;
        }
        if (array_key_exists('city', $body)) {
            $fields[] = "city = ?";
            $params[] = $body['city'] !== null ? trim($body['city']) : null;
        }
        if (array_key_exists('course', $body)) {
            $fields[] = "course = ?";
            $params[] = $body['course'] !== null ? trim($body['course']) : null;
        }
        if (array_key_exists('batch', $body)) {
            $fields[] = "batch = ?";
            $params[] = $body['batch'] !== null ? trim($body['batch']) : null;
        }
        if (array_key_exists('source', $body)) {
            $fields[] = "source = ?";
            $params[] = $body['source'] !== null ? trim($body['source']) : null;
        }
        if (isset($body['status'])) {
            $fields[] = "status = ?";
            $params[] = trim($body['status']);
        }
        if (array_key_exists('assignedTo', $body) || array_key_exists('assigned_to', $body)) {
            $val = $body['assignedTo'] ?? $body['assigned_to'] ?? null;
            $fields[] = "assigned_to = ?";
            $params[] = $val !== null ? trim($val) : null;
        }
        if (array_key_exists('followUpDate', $body) || array_key_exists('follow_up_date', $body)) {
            $val = $body['followUpDate'] ?? $body['follow_up_date'] ?? null;
            $fields[] = "follow_up_date = ?";
            $params[] = !empty($val) ? trim($val) : null;
        }
        if (array_key_exists('notes', $body)) {
            $fields[] = "notes = ?";
            $params[] = $body['notes'] !== null ? trim($body['notes']) : null;
        }

        // Support editing inquiry_date (Phase 2.1) without modifying original created_at
        if (array_key_exists('inquiryDate', $body) || array_key_exists('inquiry_date', $body) || array_key_exists('date', $body)) {
            $val = $body['inquiryDate'] ?? $body['inquiry_date'] ?? $body['date'] ?? null;
            if (!empty($val) && preg_match('/^\d{4}-\d{2}-\d{2}$/', trim($val))) {
                $fields[] = "inquiry_date = ?";
                $params[] = trim($val);
            }
        }

        if (empty($fields)) {
            echo json_encode(normalizeEnquiry($existing));
            return;
        }

        $now = date('Y-m-d H:i:s');
        $fields[] = "updated_at = ?";
        $params[] = $now;

        $params[] = $id;

        $sql = "UPDATE enquiries SET " . implode(", ", $fields) . " WHERE id = ?";
        $updateStmt = $pdo->prepare($sql);
        $updateStmt->execute($params);

        $freshStmt = $pdo->prepare("SELECT * FROM enquiries WHERE id = ?");
        $freshStmt->execute([$id]);
        $updated = $freshStmt->fetch();

        echo json_encode(normalizeEnquiry($updated));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getRemarks($pdo, $id) {
    try {
        ensureRemarksTable($pdo);
        $id = (int)$id;
        $stmt = $pdo->prepare("SELECT * FROM remarks WHERE enquiry_id = ? ORDER BY created_at ASC");
        $stmt->execute([$id]);
        $remarks = [];
        while($row = $stmt->fetch()) {
            $remarks[] = [
                "id" => (int)$row['id'],
                "enquiryId" => (int)$row['enquiry_id'],
                "text" => $row['text'],
                "author" => $row['author'],
                "createdAt" => $row['created_at']
            ];
        }
        echo json_encode($remarks);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function addRemark($pdo, $id, $body, $user = null) {
    try {
        ensureRemarksTable($pdo);
        $id = (int)$id;
        $text = trim($body['text'] ?? ($body['remark'] ?? ''));
        if (!$text) {
            http_response_code(400);
            echo json_encode(["message" => "Remark text is required."]);
            return;
        }

        $author = trim($body['author'] ?? (!empty($user['name']) ? $user['name'] : (!empty($user['username']) ? $user['username'] : 'Admin')));
        $now = date('Y-m-d H:i:s');

        $stmt = $pdo->prepare("INSERT INTO remarks (enquiry_id, text, author, created_at) VALUES (?, ?, ?, ?)");
        $stmt->execute([$id, $text, $author, $now]);
        $remId = $pdo->lastInsertId();

        echo json_encode([
            "id" => (int)$remId,
            "enquiryId" => $id,
            "text" => $text,
            "author" => $author,
            "createdAt" => $now
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function checkPhone($pdo, $phone) {
    ensureEnquiriesTableSchema($pdo);
    $phone = trim($phone ?? '');
    if (!$phone) {
        echo json_encode(["exists" => false, "matches" => []]);
        return;
    }
    $matches = findCrossModulePhoneMatches($pdo, $phone);
    $firstEnquiry = null;
    foreach ($matches as $m) {
        if ($m['module'] === 'enquiry') {
            $firstEnquiry = $m;
            break;
        }
    }
    if (!empty($matches)) {
        echo json_encode([
            "exists" => true,
            "enquiry" => $firstEnquiry,
            "matches" => $matches
        ]);
    } else {
        echo json_encode(["exists" => false, "matches" => []]);
    }
}

function createEnquiry($pdo, $body) {
    ensureEnquiriesTableSchema($pdo);
    ensureRemarksTable($pdo);

    $name = trim($body['name'] ?? '');
    $phone = trim($body['phone'] ?? '');
    if (!$name || !$phone) {
        http_response_code(400);
        die(json_encode(["message" => "Name and phone required."]));
    }

    $phoneCheck = validateIndianMobilePhp($phone);
    if (!$phoneCheck['ok']) {
        http_response_code(400);
        die(json_encode(["message" => $phoneCheck['error']]));
    }
    $phone = $phoneCheck['normalized'];

    $inquiryDate = !empty($body['date']) ? trim($body['date']) : (!empty($body['inquiryDate']) ? trim($body['inquiryDate']) : date('Y-m-d'));
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $inquiryDate)) {
        $inquiryDate = date('Y-m-d');
    }
    $status = trim($body['status'] ?? 'New Enquiry') ?: 'New Enquiry';
    $followUpDate = sanitizeStoredDatePhp($body['followUpDate'] ?? ($body['follow_up_date'] ?? null));
    if (!isClosedLeadStatusPhp($status) && !isValidFollowUpDatePhp($followUpDate)) {
        http_response_code(400);
        die(json_encode(["message" => "Active leads must have a valid next follow-up date."]));
    }
    if ($followUpDate && substr($followUpDate, 0, 10) < substr($inquiryDate, 0, 10)) {
        http_response_code(400);
        die(json_encode(["message" => "Follow-up date cannot be earlier than the enquiry date."]));
    }

    // Cross-module duplicate phone check (Enquiries, Online Admissions, Students)
    $matches = findCrossModulePhoneMatches($pdo, $phone);
    $existingEnq = null;
    foreach ($matches as $m) {
        if ($m['module'] === 'enquiry') {
            $existingEnq = $m;
            break;
        }
    }

    $allowRepeat = !empty($body['allowRepeatContact']);

    if (!empty($matches) && !$allowRepeat) {
        // Prevent accidental rapid duplicate submissions (identical phone and course in last 5 minutes)
        $course = trim($body['course'] ?? '');
        $recentStmt = $pdo->prepare("SELECT id FROM enquiries WHERE COALESCE(is_deleted, 0) = 0 AND phone = ? AND course = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 5 MINUTE)");
        $recentStmt->execute([$phone, $course]);
        if ($recent = $recentStmt->fetch()) {
            getEnquiries($pdo, $recent['id']);
            return;
        }

        $primary = $existingEnq ?: $matches[0];
        http_response_code(409);
        echo json_encode([
            "error" => true,
            "conflict" => true,
            "message" => "A {$primary['label']} record with phone {$phone} already exists for {$primary['name']} ({$primary['ref']}).",
            "existing" => $primary,
            "matches" => $matches
        ]);
        return;
    }

    // Auto-assign via configurable portal_settings (default: Sahil Choudhary; switchable to round_robin)
    $assignedTo = trim((string)($body['assignedTo'] ?? $body['assigned_to'] ?? ''));
    if ($assignedTo === '') {
        $assignedTo = resolveNextLeadAssignee($pdo);
    }

    $now = date('Y-m-d H:i:s');
    $sql = "INSERT INTO enquiries (name, phone, email, city, course, batch, source, status, assigned_to, follow_up_date, notes, inquiry_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
    $stmt = $pdo->prepare($sql);
    $stmt->execute([
        $name, $phone, $body['email'] ?? null, $body['city'] ?? null, $body['course'] ?? null,
        $body['batch'] ?? null, $body['source'] ?? null, $status,
        $assignedTo, $followUpDate, $body['notes'] ?? null,
        $inquiryDate, $now, $now
    ]);

    $id = $pdo->lastInsertId();

    if (!empty($matches) && $allowRepeat) {
        try {
            $primary = $existingEnq ?: $matches[0];
            $remStmt = $pdo->prepare("INSERT INTO remarks (enquiry_id, text, author, created_at) VALUES (?, ?, 'System', ?)");
            $remStmt->execute([$id, "Additional inquiry recorded for existing {$primary['label']} {$primary['name']} ({$primary['ref']})", $now]);
        } catch (Exception $e) {}
    }

    getEnquiries($pdo, $id);
}

function deleteEnquiry($pdo, $id, $user = null) {
    ensureEnquiriesTableSchema($pdo);
    $id = (int)$id;
    $actor = !empty($user['name']) ? $user['name'] : (!empty($user['username']) ? $user['username'] : 'Admin');
    $now = date('Y-m-d H:i:s');
    // Golden Rule: NEVER hard-delete production records — soft-delete only (remarks preserved)
    $stmt = $pdo->prepare("UPDATE enquiries SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND COALESCE(is_deleted, 0) = 0");
    $stmt->execute([$now, $actor, $now, $id]);
    if ($stmt->rowCount() === 0) {
        http_response_code(404);
        echo json_encode(["message" => "Enquiry not found or already deleted."]);
        return;
    }
    echo json_encode(["message" => "Enquiry archived (soft-deleted). History preserved and restorable.", "softDeleted" => true]);
}

function bulkCreateEnquiries($pdo, $body) {
    ensureEnquiriesTableSchema($pdo);
    $leads = $body['leads'] ?? [];
    if (!is_array($leads) || count($leads) === 0) {
        http_response_code(400);
        die(json_encode(["message" => "No leads provided for import."]));
    }

    $successCount = 0;
    $skipCount = 0;
    
    $checkStmt = $pdo->prepare("SELECT id FROM enquiries WHERE COALESCE(is_deleted, 0) = 0 AND phone = ?");
    $insertStmt = $pdo->prepare("INSERT INTO enquiries (name, phone, email, city, course, batch, source, status, assigned_to, follow_up_date, notes, inquiry_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");

    foreach ($leads as $lead) {
        $name = trim($lead['name'] ?? '');
        $phone = trim($lead['phone'] ?? '');
        
        if (!$name || !$phone) {
            $skipCount++;
            continue;
        }

        $checkStmt->execute([$phone]);
        if ($checkStmt->fetch()) {
            $skipCount++;
            continue;
        }

        $now = date('Y-m-d H:i:s');
        $inqDate = !empty($lead['date']) ? trim($lead['date']) : (!empty($lead['inquiryDate']) ? trim($lead['inquiryDate']) : date('Y-m-d'));
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $inqDate)) $inqDate = date('Y-m-d');

        $insertStmt->execute([
            $name, $phone, trim($lead['email'] ?? ''), trim($lead['city'] ?? ''), trim($lead['course'] ?? ''),
            trim($lead['batch'] ?? ''), trim($lead['source'] ?? ''), trim($lead['status'] ?? 'New Enquiry'),
            trim($lead['assignedTo'] ?? ''), trim($lead['followUpDate'] ?? '') ?: null, trim($lead['notes'] ?? ''),
            $inqDate, $now, $now
        ]);
        $successCount++;
    }

    echo json_encode(["message" => "Successfully imported $successCount leads. Skipped $skipCount duplicates/invalid."]);
}

function getLeadOutcomes($pdo, $id) {
    ensureLeadOutcomesTable($pdo);
    $stmt = $pdo->prepare("SELECT * FROM lead_outcomes WHERE enquiry_id = ? ORDER BY created_at DESC, id DESC");
    $stmt->execute([(int)$id]);
    $rows = [];
    while ($r = $stmt->fetch(PDO::FETCH_ASSOC)) {
        $rows[] = [
            "id" => (int)$r['id'],
            "enquiryId" => (int)$r['enquiry_id'],
            "outcome" => $r['outcome'],
            "previousStatus" => $r['previous_status'],
            "newStatus" => $r['new_status'],
            "previousFollowUpDate" => sanitizeStoredDatePhp($r['previous_follow_up_date'] ?? null),
            "nextFollowUpDate" => sanitizeStoredDatePhp($r['next_follow_up_date'] ?? null),
            "notes" => $r['notes'] ?? '',
            "loggedById" => $r['logged_by_id'] !== null ? (int)$r['logged_by_id'] : null,
            "loggedByName" => $r['logged_by_name'],
            "createdAt" => $r['created_at']
        ];
    }
    echo json_encode($rows);
}

function logLeadOutcome($pdo, $id, $body, $user = null) {
    ensureEnquiriesTableSchema($pdo);
    ensureRemarksTable($pdo);
    ensureLeadOutcomesTable($pdo);

    $id = (int)$id;
    $allowedOutcomes = [
        'Connected',
        'Not picked',
        'Switched off',
        'Demo booked',
        'Visit booked',
        'Not interested',
        'Wrong number'
    ];
    $outcome = trim((string)($body['outcome'] ?? ''));
    if (!in_array($outcome, $allowedOutcomes, true)) {
        http_response_code(400);
        echo json_encode(["message" => "Select a valid call outcome."]);
        return;
    }

    $stmt = $pdo->prepare("SELECT * FROM enquiries WHERE id = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1");
    $stmt->execute([$id]);
    $existing = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$existing) {
        http_response_code(404);
        echo json_encode(["message" => "Enquiry not found."]);
        return;
    }

    $prevStatus = (string)($existing['status'] ?? 'New Enquiry');
    $prevFollowUp = sanitizeStoredDatePhp($existing['follow_up_date'] ?? null);
    $notes = trim((string)($body['notes'] ?? ''));
    $closingOutcome = in_array($outcome, ['Not interested', 'Wrong number'], true);
    $nextFollowUp = sanitizeStoredDatePhp($body['nextFollowUpDate'] ?? ($body['followUpDate'] ?? null));

    if (!$closingOutcome && !isValidFollowUpDatePhp($nextFollowUp)) {
        http_response_code(400);
        echo json_encode(["message" => "Choose a valid next follow-up date when logging '{$outcome}'."]);
        return;
    }

    $inqDate = sanitizeStoredDatePhp($existing['inquiry_date'] ?? null) ?: substr((string)$existing['created_at'], 0, 10);
    if ($nextFollowUp && $inqDate && substr($nextFollowUp, 0, 10) < substr($inqDate, 0, 10)) {
        http_response_code(400);
        echo json_encode(["message" => "Next follow-up date cannot be earlier than the enquiry date."]);
        return;
    }

    // Status transition map
    $newStatus = $prevStatus;
    if ($outcome === 'Not interested' || $outcome === 'Wrong number') {
        $newStatus = 'Lost / Closed';
    } elseif ($outcome === 'Visit booked') {
        $newStatus = 'Campus Visit Booked';
    } elseif ($outcome === 'Demo booked') {
        $newStatus = 'In Discussion';
    } elseif ($outcome === 'Connected' && in_array(strtolower(trim($prevStatus)), ['new', 'new enquiry'], true)) {
        $newStatus = 'In Discussion';
    } elseif (in_array($outcome, ['Not picked', 'Switched off'], true) && in_array(strtolower(trim($prevStatus)), ['new', 'new enquiry'], true)) {
        $newStatus = 'Deferred / Follow-up';
    }
    if (!empty($body['statusOverride'])) {
        $newStatus = trim((string)$body['statusOverride']);
    }

    $actorId = isset($user['sub']) ? (int)$user['sub'] : null;
    $actorName = !empty($user['name']) ? $user['name'] : (!empty($user['username']) ? $user['username'] : 'Staff');
    $now = date('Y-m-d H:i:s');

    $pdo->beginTransaction();
    try {
        // 1. Immutable history row in lead_outcomes
        $insOut = $pdo->prepare("
            INSERT INTO lead_outcomes
                (enquiry_id, outcome, previous_status, new_status, previous_follow_up_date, next_follow_up_date, notes, logged_by_id, logged_by_name, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $insOut->execute([$id, $outcome, $prevStatus, $newStatus, $prevFollowUp, $nextFollowUp, $notes !== '' ? $notes : null, $actorId, $actorName, $now]);
        $outcomeId = (int)$pdo->lastInsertId();

        // 2. Append permanent remark so Edit Lead timeline shows it too
        $remarkParts = ["Call Outcome: {$outcome}"];
        if ($nextFollowUp) $remarkParts[] = "Next FU: " . substr($nextFollowUp, 0, 10);
        if ($newStatus !== $prevStatus) $remarkParts[] = "Status: {$prevStatus} → {$newStatus}";
        if ($notes !== '') $remarkParts[] = $notes;
        $remarkText = implode(" | ", $remarkParts);
        $pdo->prepare("INSERT INTO remarks (enquiry_id, text, author, created_at) VALUES (?, ?, ?, ?)")
            ->execute([$id, $remarkText, $actorName, $now]);

        // 3. Update enquiry status & next follow-up date
        $updFu = $closingOutcome ? ($nextFollowUp ?: $prevFollowUp) : $nextFollowUp;
        $pdo->prepare("UPDATE enquiries SET status = ?, follow_up_date = ?, updated_at = ? WHERE id = ?")
            ->execute([$newStatus, $updFu, $now, $id]);

        $freshStmt = $pdo->prepare("SELECT * FROM enquiries WHERE id = ?");
        $freshStmt->execute([$id]);
        $updated = $freshStmt->fetch(PDO::FETCH_ASSOC);

        $pdo->commit();
        echo json_encode([
            "ok" => true,
            "outcomeId" => $outcomeId,
            "remark" => $remarkText,
            "enquiry" => normalizeEnquiry($updated, $remarkText)
        ]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Unable to log outcome: " . $e->getMessage()]);
    }
}

function bulkActionEnquiries($pdo, $body, $user = null) {
    ensureEnquiriesTableSchema($pdo);
    ensureRemarksTable($pdo);

    $ids = array_values(array_unique(array_filter(array_map('intval', is_array($body['ids'] ?? null) ? $body['ids'] : []))));
    $action = strtolower(trim((string)($body['action'] ?? '')));
    $value = trim((string)($body['value'] ?? ''));

    if (empty($ids)) {
        http_response_code(400);
        echo json_encode(["message" => "Select at least one enquiry."]);
        return;
    }
    if (!in_array($action, ['assign', 'followup_date', 'status'], true)) {
        http_response_code(400);
        echo json_encode(["message" => "Invalid bulk action."]);
        return;
    }
    if ($value === '') {
        http_response_code(400);
        echo json_encode(["message" => "Provide a target value for the bulk action."]);
        return;
    }
    if ($action === 'followup_date' && !isValidFollowUpDatePhp($value)) {
        http_response_code(400);
        echo json_encode(["message" => "Enter a valid follow-up date (year 2020 or later)."]);
        return;
    }

    $actorName = !empty($user['name']) ? $user['name'] : (!empty($user['username']) ? $user['username'] : 'Admin');
    $now = date('Y-m-d H:i:s');
    $updatedCount = 0;

    $pdo->beginTransaction();
    try {
        $checkStmt = $pdo->prepare("SELECT id, inquiry_date, created_at FROM enquiries WHERE id = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1");
        $remStmt = $pdo->prepare("INSERT INTO remarks (enquiry_id, text, author, created_at) VALUES (?, ?, ?, ?)");
        foreach ($ids as $eid) {
            $checkStmt->execute([$eid]);
            $row = $checkStmt->fetch(PDO::FETCH_ASSOC);
            if (!$row) continue;

            if ($action === 'assign') {
                $pdo->prepare("UPDATE enquiries SET assigned_to = ?, updated_at = ? WHERE id = ?")->execute([$value, $now, $eid]);
                $remStmt->execute([$eid, "Bulk reassigned to {$value}.", $actorName, $now]);
            } elseif ($action === 'status') {
                $pdo->prepare("UPDATE enquiries SET status = ?, updated_at = ? WHERE id = ?")->execute([$value, $now, $eid]);
                $remStmt->execute([$eid, "Bulk status updated to {$value}.", $actorName, $now]);
            } elseif ($action === 'followup_date') {
                $inqDate = sanitizeStoredDatePhp($row['inquiry_date'] ?? null) ?: substr((string)$row['created_at'], 0, 10);
                if ($inqDate && substr($value, 0, 10) < substr($inqDate, 0, 10)) {
                    $pdo->rollBack();
                    http_response_code(400);
                    echo json_encode(["message" => "Follow-up date {$value} is earlier than enquiry #{$eid}'s enquiry date ({$inqDate})."]);
                    return;
                }
                $pdo->prepare("UPDATE enquiries SET follow_up_date = ?, updated_at = ? WHERE id = ?")->execute([$value, $now, $eid]);
                $remStmt->execute([$eid, "Bulk follow-up date set to {$value}.", $actorName, $now]);
            }
            $updatedCount++;
        }
        $pdo->commit();
        echo json_encode(["ok" => true, "updatedCount" => $updatedCount, "message" => "Updated {$updatedCount} enquiries."]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Bulk update failed: " . $e->getMessage()]);
    }
}
