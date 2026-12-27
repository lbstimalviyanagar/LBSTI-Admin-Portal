<?php
function ensureFeesTable($pdo) {
    static $checked = false;
    if ($checked) return;
    $checked = true;

    // Fast path: skip CREATE/ALTER DDL when fees table and required columns already exist
    $existing = [];
    try {
        $res = $pdo->query("SHOW COLUMNS FROM fees");
        if ($res) {
            while ($col = $res->fetch()) {
                $existing[] = strtolower($col["Field"]);
            }
        }
    } catch (Exception $e) { /* table may not exist yet */ }

    if (empty($existing)) {
        try {
            $pdo->exec("CREATE TABLE IF NOT EXISTS fees (
                id INT(11) PRIMARY KEY AUTO_INCREMENT,
                enquiry_id INT(11),
                student_id VARCHAR(50) DEFAULT NULL,
                student_name VARCHAR(255),
                course VARCHAR(255),
                amount DECIMAL(12,2) DEFAULT 0,
                payment_date DATE,
                mode VARCHAR(100),
                transaction_id VARCHAR(150) DEFAULT NULL,
                received_by VARCHAR(255) DEFAULT 'Admin',
                notes TEXT,
                others_description VARCHAR(255) DEFAULT NULL,
                receipt_details TEXT,
                receipt_number VARCHAR(100),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
            $res = $pdo->query("SHOW COLUMNS FROM fees");
            if ($res) {
                while ($col = $res->fetch()) {
                    $existing[] = strtolower($col["Field"]);
                }
            }
        } catch (Exception $e) {}
    }

    $columnsToAdd = [
        "student_id"         => "VARCHAR(50) DEFAULT NULL",
        "student_name"       => "VARCHAR(255) DEFAULT NULL",
        "course"             => "VARCHAR(255) DEFAULT NULL",
        "enrollment_id"      => "VARCHAR(50) DEFAULT NULL",
        "course_id"          => "VARCHAR(50) DEFAULT NULL",
        "billing_month"      => "VARCHAR(50) DEFAULT NULL",
        "balance"            => "DECIMAL(12,2) DEFAULT 0",
        "total_due"          => "DECIMAL(12,2) DEFAULT 0",
        "is_bulk"            => "TINYINT(1) DEFAULT 0",
        "others_description" => "VARCHAR(255) DEFAULT NULL",
        "receipt_details"    => "TEXT DEFAULT NULL",
        "receipt_number"     => "VARCHAR(100) DEFAULT NULL",
        "transaction_id"     => "VARCHAR(150) DEFAULT NULL",
        "updated_at"         => "DATETIME DEFAULT CURRENT_TIMESTAMP",
    ];

    foreach ($columnsToAdd as $col => $definition) {
        if (!in_array(strtolower($col), $existing)) {
            try {
                $pdo->exec("ALTER TABLE fees ADD COLUMN $col $definition");
            } catch (Exception $e) {}
        }
    }
}

function ensureStudentInstallmentsTable($pdo) {
    static $checked = false;
    if ($checked) return;
    $checked = true;

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `student_installments` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `student_id` VARCHAR(50) NOT NULL,
            `enrollment_id` VARCHAR(50) DEFAULT NULL,
            `course` VARCHAR(255) DEFAULT NULL,
            `installment_no` INT NOT NULL DEFAULT 1,
            `due_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
            `due_date` DATE NOT NULL,
            `status` ENUM('Pending','Paid','Overdue') NOT NULL DEFAULT 'Pending',
            `paid_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
            `paid_date` DATE DEFAULT NULL,
            `receipt_ref` VARCHAR(100) DEFAULT NULL,
            `notes` VARCHAR(255) DEFAULT NULL,
            `created_by` VARCHAR(120) DEFAULT NULL,
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            KEY `idx_inst_student` (`student_id`),
            KEY `idx_inst_due` (`due_date`, `status`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    ");
}

function normalizeInstallment($row, $todayStr = null) {
    if ($todayStr === null) {
        date_default_timezone_set('Asia/Kolkata');
        $todayStr = date('Y-m-d');
    }
    $rawStatus = trim((string)($row['status'] ?? 'Pending'));
    $dueDate = trim((string)($row['due_date'] ?? ''));
    $isPaid = strcasecmp($rawStatus, 'Paid') === 0;
    $isOverdue = !$isPaid && $dueDate !== '' && $dueDate < $todayStr;
    $isDueToday = !$isPaid && $dueDate !== '' && $dueDate === $todayStr;
    $effectiveStatus = $isPaid ? 'Paid' : ($isOverdue ? 'Overdue' : 'Pending');

    $daysLeft = null;
    if ($dueDate !== '') {
        try {
            $d1 = new DateTime($todayStr, new DateTimeZone('Asia/Kolkata'));
            $d2 = new DateTime($dueDate, new DateTimeZone('Asia/Kolkata'));
            $daysLeft = (int)$d1->diff($d2)->format('%r%a');
        } catch (Exception $e) {}
    }

    return [
        "id" => (int)$row['id'],
        "studentId" => $row['student_id'],
        "enrollmentId" => $row['enrollment_id'] ?? null,
        "course" => $row['course'] ?? '',
        "installmentNo" => (int)($row['installment_no'] ?? 1),
        "dueAmount" => round((float)($row['due_amount'] ?? 0), 2),
        "dueDate" => $dueDate,
        "status" => $effectiveStatus,
        "isDueToday" => $isDueToday,
        "isOverdue" => $isOverdue,
        "daysLeft" => $daysLeft,
        "paidAmount" => round((float)($row['paid_amount'] ?? 0), 2),
        "paidDate" => $row['paid_date'] ?? null,
        "receiptRef" => $row['receipt_ref'] ?? null,
        "notes" => $row['notes'] ?? null,
        "createdBy" => $row['created_by'] ?? null,
        "createdAt" => $row['created_at'] ?? null,
        "updatedAt" => $row['updated_at'] ?? null
    ];
}

function syncEnrollmentFeeCompletionOnPayment($pdo, $studentIdStr, $selectedCourse, $enrollmentId, $isBulk, $outstandingBalance, $totalCourseFeesDue, $amount, $staffName) {
    if (empty($studentIdStr)) return;
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureEnrollmentFeeCompletedColumns($pdo);

    date_default_timezone_set('Asia/Kolkata');
    $now = date('Y-m-d H:i:s');
    $shouldComplete = ($outstandingBalance <= 0) && ($totalCourseFeesDue > 0 || $amount > 0);
    $autoNote = 'Auto-completed (balance settled)';

    try {
        if ($isBulk) {
            if ($shouldComplete) {
                $pdo->prepare("
                    UPDATE enrollments
                    SET balance = 0,
                        fee_completed = 1,
                        fee_completed_at = COALESCE(fee_completed_at, ?),
                        fee_completed_by = COALESCE(fee_completed_by, ?),
                        fee_completed_note = COALESCE(NULLIF(fee_completed_note, 'Manually reopened'), ?),
                        updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
                      AND LOWER(TRIM(COALESCE(status, 'Active'))) = 'active'
                ")->execute([$now, $staffName, $autoNote, $now, $studentIdStr]);
            }
            return;
        }

        if ($shouldComplete) {
            if (!empty($enrollmentId) && strtoupper(trim($enrollmentId)) !== 'BULK') {
                $stmt = $pdo->prepare("
                    UPDATE enrollments
                    SET balance = 0,
                        fee_completed = 1,
                        fee_completed_at = COALESCE(fee_completed_at, ?),
                        fee_completed_by = COALESCE(fee_completed_by, ?),
                        fee_completed_note = COALESCE(NULLIF(fee_completed_note, 'Manually reopened'), ?),
                        updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
                      AND LOWER(TRIM(enrollment_id)) = LOWER(TRIM(?))
                ");
                $stmt->execute([$now, $staffName, $autoNote, $now, $studentIdStr, $enrollmentId]);
            } elseif (!empty($selectedCourse)) {
                $stmt = $pdo->prepare("
                    UPDATE enrollments
                    SET balance = 0,
                        fee_completed = 1,
                        fee_completed_at = COALESCE(fee_completed_at, ?),
                        fee_completed_by = COALESCE(fee_completed_by, ?),
                        fee_completed_note = COALESCE(NULLIF(fee_completed_note, 'Manually reopened'), ?),
                        updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
                      AND LOWER(TRIM(course)) = LOWER(TRIM(?))
                ");
                $stmt->execute([$now, $staffName, $autoNote, $now, $studentIdStr, $selectedCourse]);
            }
        } else {
            if (!empty($enrollmentId) && strtoupper(trim($enrollmentId)) !== 'BULK') {
                $pdo->prepare("
                    UPDATE enrollments
                    SET balance = ?, fee_completed = 0, fee_completed_at = NULL, fee_completed_by = NULL, updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
                      AND LOWER(TRIM(enrollment_id)) = LOWER(TRIM(?))
                ")->execute([$outstandingBalance, $now, $studentIdStr, $enrollmentId]);
            } elseif (!empty($selectedCourse)) {
                $pdo->prepare("
                    UPDATE enrollments
                    SET balance = ?, fee_completed = 0, fee_completed_at = NULL, fee_completed_by = NULL, updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
                      AND LOWER(TRIM(course)) = LOWER(TRIM(?))
                ")->execute([$outstandingBalance, $now, $studentIdStr, $selectedCourse]);
            }
        }

        if ($totalCourseFeesDue > 0 && !empty($selectedCourse)) {
            $pdo->prepare("
                UPDATE enrollments
                SET fee_due = GREATEST(COALESCE(fee_due, 0), ?)
                WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
                  AND LOWER(TRIM(course)) = LOWER(TRIM(?))
            ")->execute([$totalCourseFeesDue, $studentIdStr, $selectedCourse]);
        }
    } catch (Exception $e) {}
}

function getFees($pdo, $id) {
    ensureFeesTable($pdo);
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);

    $baseSelect = "
        SELECT f.*,
               s.student_id AS joined_student_id,
               s.name AS joined_student_name,
               s.phone AS joined_student_phone,
               s.alt_phone AS joined_student_alt_phone,
               s.email AS joined_student_email,
               COALESCE(NULLIF(TRIM(enr.course), ''), f.course) AS resolved_course
        FROM fees f
        LEFT JOIN enrollments enr
          ON (f.enrollment_id IS NOT NULL AND f.enrollment_id <> '' AND UPPER(TRIM(f.enrollment_id)) <> 'BULK'
              AND LOWER(TRIM(enr.enrollment_id)) = LOWER(TRIM(f.enrollment_id)))
        LEFT JOIN students s
          ON LOWER(TRIM(s.student_id)) = LOWER(TRIM(COALESCE(NULLIF(TRIM(f.student_id), ''), enr.student_id)))
    ";

    if ($id) {
        $stmt = $pdo->prepare($baseSelect . " WHERE f.id = ? LIMIT 1");
        $stmt->execute([$id]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$row) {
            http_response_code(404);
            die(json_encode(["message" => "Fee record not found."]));
        }
        echo json_encode(normalizeFee($row));
    } else {
        $stmt = $pdo->query($baseSelect . " ORDER BY f.created_at DESC, f.id DESC");
        $data = [];
        while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
            $data[] = normalizeFee($row);
        }
        echo json_encode($data);
    }
}

function createFee($pdo, $body, $user) {
    ensureFeesTable($pdo);

    $enquiryId      = isset($body["enquiryId"])      ? (int)$body["enquiryId"]      : null;
    $amount         = isset($body["amount"])          ? (float)$body["amount"]       : 0;
    $paymentDate    = isset($body["paymentDate"])     ? $body["paymentDate"]         : date("Y-m-d");
    $mode           = isset($body["mode"])            ? $body["mode"]                : "Cash";
    $transactionId  = isset($body["transactionId"])   ? trim($body["transactionId"]) : null;
    if ($transactionId === '') $transactionId = null;
    $notes          = isset($body["notes"])           ? $body["notes"]               : "";
    $receiptDetails = isset($body["receiptDetails"])  ? $body["receiptDetails"]      : null;
    $othersDescription = isset($body["othersDescription"]) ? trim($body["othersDescription"]) : (!empty($receiptDetails["othersDescription"]) ? trim($receiptDetails["othersDescription"]) : null);
    if ($othersDescription === '') $othersDescription = null;

    // Course selection
    $selectedCourse = "";
    if (!empty($body["course"])) {
        $selectedCourse = trim($body["course"]);
    } elseif (!empty($receiptDetails["course"])) {
        $selectedCourse = trim($receiptDetails["course"]);
    } elseif (!empty($receiptDetails["batch"])) {
        $selectedCourse = trim($receiptDetails["batch"]);
    }

    $isBulk = !empty($body["isBulkPayment"]) || $selectedCourse === "ALL_COURSES" || strtolower($selectedCourse) === "all enrolled courses (bulk payment)";
    if ($isBulk) {
        $selectedCourse = "All Enrolled Courses (Bulk Payment)";
    }

    $enrollmentId = !empty($body["enrollmentId"]) ? trim($body["enrollmentId"]) : (!empty($receiptDetails["enrollmentId"]) ? trim($receiptDetails["enrollmentId"]) : null);
    $courseId     = !empty($body["courseId"]) ? trim($body["courseId"]) : (!empty($receiptDetails["courseId"]) ? trim($receiptDetails["courseId"]) : ($isBulk ? "BULK" : null));
    $billingMonth = !empty($body["billingMonth"]) ? trim($body["billingMonth"]) : (!empty($receiptDetails["month"]) ? trim($receiptDetails["month"]) : null);

    $totalCourseFeesDue = isset($body["totalCourseFeesDue"]) ? (float)$body["totalCourseFeesDue"] : 0;
    $outstandingBalance = isset($body["outstandingBalance"]) ? (float)$body["outstandingBalance"] : (isset($body["balance"]) ? (float)$body["balance"] : 0);

    if (!$enquiryId || !($amount > 0)) {
        http_response_code(400);
        die(json_encode(["message" => "Student and amount are required."]));
    }

    if (empty($selectedCourse)) {
        http_response_code(400);
        die(json_encode(["message" => "A specific course or bulk payment must be selected."]));
    }

    // Look up student details
    $studentName  = "Student";
    $studentIdStr = !empty($body["studentId"]) ? trim($body["studentId"]) : null;

    try {
        $stmt = $pdo->prepare("SELECT student_id, name FROM students WHERE id = ?");
        $stmt->execute([$enquiryId]);
        $studentRow = $stmt->fetch();
        if ($studentRow) {
            $studentName  = $studentRow["name"] ? $studentRow["name"] : "Student";
            if (empty($studentIdStr)) {
                $studentIdStr = $studentRow["student_id"];
            }
        }
    } catch (Exception $e) {}

    if ($studentName === "Student") {
        try {
            $stmt = $pdo->prepare("SELECT name, course FROM enquiries WHERE id = ?");
            $stmt->execute([$enquiryId]);
            $enquiryRow = $stmt->fetch();
            if ($enquiryRow) {
                $studentName = $enquiryRow["name"] ? $enquiryRow["name"] : "Student";
            }
        } catch (Exception $e) {}
    }

    // If single course and enrollment_id not provided, look it up specifically
    if (!$isBulk && empty($enrollmentId) && !empty($studentIdStr) && !empty($selectedCourse)) {
        try {
            $stmt = $pdo->prepare("SELECT enrollment_id FROM enrollments WHERE student_id = ? AND course = ? LIMIT 1");
            $stmt->execute([$studentIdStr, $selectedCourse]);
            $enrRow = $stmt->fetch();
            if ($enrRow && !empty($enrRow["enrollment_id"])) {
                $enrollmentId = $enrRow["enrollment_id"];
            }
        } catch (Exception $e) {}
    }

    if (empty($courseId) && !empty($enrollmentId)) {
        $courseId = $enrollmentId;
    }

    // Ensure receiptDetails explicitly isolates metadata
    if (is_array($receiptDetails)) {
        $receiptDetails["batch"] = $selectedCourse;
        $receiptDetails["course"] = $selectedCourse;
        $receiptDetails["isBulkPayment"] = $isBulk;
        if ($studentIdStr) $receiptDetails["studentId"] = $studentIdStr;
        $receiptDetails["transactionId"] = $transactionId;
        $receiptDetails["totalCourseFeesDue"] = $totalCourseFeesDue;
        $receiptDetails["outstandingBalance"] = $outstandingBalance;
        $receiptDetails["isSettled"] = $outstandingBalance <= 0;
        if ($othersDescription) $receiptDetails["othersDescription"] = $othersDescription;
        if ($enrollmentId) $receiptDetails["enrollmentId"] = $enrollmentId;
        if ($courseId) $receiptDetails["courseId"] = $courseId;
        if ($billingMonth) $receiptDetails["month"] = $billingMonth;
    }

    $receivedBy         = isset($user["name"]) ? $user["name"] : "Admin";
    $receiptDetailsJson = $receiptDetails ? json_encode($receiptDetails) : null;

    // NOTE: created_at and updated_at are set automatically via DEFAULT CURRENT_TIMESTAMP.
    $stmt = $pdo->prepare(
        "INSERT INTO fees
            (enquiry_id, student_id, student_name, course, enrollment_id, course_id, billing_month, amount, balance, total_due, is_bulk, payment_date, mode, transaction_id, received_by, notes, others_description, receipt_details)
         VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    $stmt->execute([
        $enquiryId, $studentIdStr, $studentName, $selectedCourse, $enrollmentId, $courseId, $billingMonth,
        $amount, $outstandingBalance, $totalCourseFeesDue, ($isBulk ? 1 : 0),
        $paymentDate, $mode, $transactionId, $receivedBy, $notes, $othersDescription,
        $receiptDetailsJson
    ]);

    $newId = $pdo->lastInsertId();

    // ── Natively update relational student balance and ledger data fields ──
    try {
        if (!empty($studentIdStr) || !empty($enquiryId)) {
            $updStudent = $pdo->prepare("UPDATE students SET balance = ?, total_fees = ? WHERE id = ? OR student_id = ?");
            $updStudent->execute([$outstandingBalance, $totalCourseFeesDue, $enquiryId, $studentIdStr]);
        }
    } catch (Exception $e) {}

    try {
        syncEnrollmentFeeCompletionOnPayment(
            $pdo,
            $studentIdStr,
            $selectedCourse,
            $enrollmentId,
            $isBulk,
            $outstandingBalance,
            $totalCourseFeesDue,
            $amount,
            $receivedBy
        );
    } catch (Exception $e) {}

    try {
        ensureStudentInstallmentsTable($pdo);
        $instId = isset($body['installmentId']) ? (int)$body['installmentId'] : 0;
        $recRef = $receiptDetails['receiptNumber'] ?? ('FEE-' . $newId);
        if ($instId > 0) {
            $pdo->prepare("
                UPDATE student_installments
                SET status = 'Paid', paid_amount = ?, paid_date = ?, receipt_ref = COALESCE(receipt_ref, ?)
                WHERE id = ?
            ")->execute([$amount, $paymentDate, $recRef, $instId]);
        } elseif ($outstandingBalance <= 0 && ($totalCourseFeesDue > 0 || $amount > 0) && !empty($studentIdStr)) {
            $pdo->prepare("
                UPDATE student_installments
                SET status = 'Paid',
                    paid_amount = CASE WHEN paid_amount > 0 THEN paid_amount ELSE due_amount END,
                    paid_date = COALESCE(paid_date, ?),
                    receipt_ref = COALESCE(receipt_ref, ?)
                WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))
                  AND status <> 'Paid'
            ")->execute([$paymentDate, $recRef, $studentIdStr]);
        }
    } catch (Exception $e) {}

    try {
        if (!empty($enquiryId)) {
            $updEnq = $pdo->prepare("UPDATE enquiries SET balance = ? WHERE id = ?");
            $updEnq->execute([$outstandingBalance, $enquiryId]);
        }
    } catch (Exception $e) {}

    $stmt = $pdo->prepare("SELECT * FROM fees WHERE id = ?");
    $stmt->execute([$newId]);

    http_response_code(201);
    echo json_encode(normalizeFee($stmt->fetch()));
}

function updateFee($pdo, $id, $body) {
    ensureFeesTable($pdo);

    $updates = [];
    $params  = [];

    $fields = [
        "studentId"         => "student_id",
        "amount"            => "amount",
        "paymentDate"       => "payment_date",
        "mode"              => "mode",
        "transactionId"     => "transaction_id",
        "notes"             => "notes",
        "course"            => "course",
        "enrollmentId"      => "enrollment_id",
        "courseId"          => "course_id",
        "billingMonth"      => "billing_month",
        "balance"           => "balance",
        "totalDue"          => "total_due",
        "isBulk"            => "is_bulk",
        "othersDescription" => "others_description",
        "others_description"=> "others_description"
    ];

    foreach ($fields as $jsonKey => $dbKey) {
        if (array_key_exists($jsonKey, $body)) {
            $updates[] = "$dbKey = ?";
            $params[]  = $body[$jsonKey];
        }
    }

    if (array_key_exists("receiptDetails", $body)) {
        $rd = $body["receiptDetails"];
        if (is_array($rd) && array_key_exists("othersDescription", $body) && !isset($rd["othersDescription"])) {
            $rd["othersDescription"] = $body["othersDescription"];
        }
        $updates[] = "receipt_details = ?";
        $params[]  = json_encode($rd);
    } elseif (array_key_exists("othersDescription", $body)) {
        try {
            $s = $pdo->prepare("SELECT receipt_details FROM fees WHERE id = ?");
            $s->execute([$id]);
            $r = $s->fetch();
            if ($r && !empty($r["receipt_details"])) {
                $dec = json_decode($r["receipt_details"], true);
                if (is_array($dec)) {
                    $dec["othersDescription"] = $body["othersDescription"];
                    $updates[] = "receipt_details = ?";
                    $params[]  = json_encode($dec);
                }
            }
        } catch (Exception $e) {}
    }

    if (count($updates) > 0) {
        $params[] = $id;
        $sql      = "UPDATE fees SET " . implode(", ", $updates) . " WHERE id = ?";
        $stmt     = $pdo->prepare($sql);
        $stmt->execute($params);
    }

    $stmt = $pdo->prepare("SELECT * FROM fees WHERE id = ?");
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    if (!$row) {
        http_response_code(404);
        die(json_encode(["message" => "Fee record not found."]));
    }
    try {
        $rdNorm = !empty($row["receipt_details"]) ? json_decode($row["receipt_details"], true) : [];
        $updBal = (float)($row["balance"] ?? ($rdNorm["outstandingBalance"] ?? 0));
        $updDue = (float)($row["total_due"] ?? ($rdNorm["totalCourseFeesDue"] ?? 0));
        $updAmt = (float)($row["amount"] ?? 0);
        if (!empty($row["student_id"])) {
            $pdo->prepare("UPDATE students SET balance = ?, total_fees = GREATEST(COALESCE(total_fees, 0), ?) WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?))")
                ->execute([$updBal, $updDue, $row["student_id"]]);
            syncEnrollmentFeeCompletionOnPayment(
                $pdo,
                $row["student_id"],
                $row["course"] ?? "",
                $row["enrollment_id"] ?? null,
                !empty($row["is_bulk"]),
                $updBal,
                $updDue,
                $updAmt,
                $row["received_by"] ?? "Admin"
            );
        }
    } catch (Exception $e) {}
    echo json_encode(normalizeFee($row));
}

function deleteFee($pdo, $id, $user = null, $body = null) {
    ensureFeesTable($pdo);
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureEnrollmentFeeCompletedColumns($pdo);
    ensureStudentInstallmentsTable($pdo);

    $role = strtolower(trim((string)($user['role'] ?? '')));
    if ($role !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Forbidden: Only administrators can void payment receipts."]);
        return;
    }

    $id = (int)$id;
    $reason = trim((string)($body['reason'] ?? ''));
    if (strlen($reason) < 3) {
        http_response_code(400);
        echo json_encode([
            "message" => "A reason is required to void a receipt (at least 3 characters).",
            "field" => "reason"
        ]);
        return;
    }

    $actor = trim((string)($user['name'] ?? $user['username'] ?? 'Admin'));
    date_default_timezone_set('Asia/Kolkata');
    $now = date('Y-m-d H:i:s');
    $todayStr = date('Y-m-d');

    // Guard soft-cancel columns if migration hasn't executed yet
    try {
        $chk = $pdo->query("SHOW COLUMNS FROM `fees` LIKE 'is_deleted'");
        if (!$chk || $chk->rowCount() === 0) {
            $pdo->exec("ALTER TABLE `fees` ADD COLUMN `status` VARCHAR(30) NOT NULL DEFAULT 'Paid'");
            $pdo->exec("ALTER TABLE `fees` ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0");
            $pdo->exec("ALTER TABLE `fees` ADD COLUMN `cancelled_at` DATETIME DEFAULT NULL");
            $pdo->exec("ALTER TABLE `fees` ADD COLUMN `cancelled_by` VARCHAR(190) DEFAULT NULL");
            $pdo->exec("ALTER TABLE `fees` ADD COLUMN `cancelled_reason` VARCHAR(255) DEFAULT NULL");
        }
    } catch (Exception $e) {}

    $pdo->beginTransaction();
    try {
        $lockStmt = $pdo->prepare("SELECT * FROM fees WHERE id = ? LIMIT 1 FOR UPDATE");
        $lockStmt->execute([$id]);
        $feeRow = $lockStmt->fetch(PDO::FETCH_ASSOC);
        if (!$feeRow) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "Fee payment not found."]);
            return;
        }
        $alreadyVoided = (int)($feeRow['is_deleted'] ?? 0) === 1 || strtolower(trim((string)($feeRow['status'] ?? ''))) === 'cancelled';
        if ($alreadyVoided) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "This receipt is already voided."]);
            return;
        }

        // Golden Rule: NEVER hard-delete financial receipts — preserves receipt_number forever so it is never reused
        $updFee = $pdo->prepare("
            UPDATE fees
            SET status = 'Cancelled', is_deleted = 1, cancelled_at = ?, cancelled_by = ?, cancelled_reason = ?, updated_at = ?
            WHERE id = ?
        ");
        $updFee->execute([$now, $actor, substr($reason, 0, 255), $now, $id]);

        $studentIdStr = trim((string)($feeRow['student_id'] ?? ''));
        $enquiryId = (int)($feeRow['enquiry_id'] ?? 0);
        $enrollmentId = trim((string)($feeRow['enrollment_id'] ?? ''));
        $receiptNumber = trim((string)($feeRow['receipt_number'] ?? ''));
        $voidAmount = (float)($feeRow['amount'] ?? 0);

        $newStudentBalance = null;
        $oldStudentBalance = null;
        $activeTotalPaid = 0.0;

        // 1. Recompute active total paid & student balance strictly excluding voided payments
        if ($studentIdStr !== '' || $enquiryId > 0) {
            $stuStmt = $pdo->prepare(
                $studentIdStr !== ''
                    ? "SELECT id, student_id, total_fees, balance FROM students WHERE student_id = ? LIMIT 1 FOR UPDATE"
                    : "SELECT id, student_id, total_fees, balance FROM students WHERE id = ? LIMIT 1 FOR UPDATE"
            );
            $stuStmt->execute([$studentIdStr !== '' ? $studentIdStr : $enquiryId]);
            $stu = $stuStmt->fetch(PDO::FETCH_ASSOC);

            if ($stu) {
                $sid = (string)$stu['student_id'];
                $stuRecId = (int)$stu['id'];
                $totalFees = (float)($stu['total_fees'] ?? 0);
                $oldStudentBalance = (float)($stu['balance'] ?? 0);

                $sumStmt = $pdo->prepare("
                    SELECT COALESCE(SUM(amount), 0)
                    FROM fees
                    WHERE (student_id = ? OR enquiry_id = ?)
                      AND COALESCE(is_deleted, 0) = 0
                      AND (status IS NULL OR LOWER(status) <> 'cancelled')
                ");
                $sumStmt->execute([$sid, $stuRecId]);
                $activeTotalPaid = round((float)$sumStmt->fetchColumn(), 2);

                if ($totalFees > 0) {
                    $newStudentBalance = max(0.0, round($totalFees - $activeTotalPaid, 2));
                } else {
                    $newStudentBalance = round(max(0.0, $oldStudentBalance + $voidAmount), 2);
                }

                $pdo->prepare("UPDATE students SET balance = ?, updated_at = ? WHERE id = ?")
                    ->execute([$newStudentBalance, $now, $stuRecId]);

                // 2. Recompute matching enrollment balance & reopen fee_completed if balance > 0
                if ($enrollmentId !== '' && strtoupper($enrollmentId) !== 'BULK') {
                    $enrStmt = $pdo->prepare("SELECT id, fee_due, balance, fee_completed FROM enrollments WHERE enrollment_id = ? LIMIT 1 FOR UPDATE");
                    $enrStmt->execute([$enrollmentId]);
                    $enr = $enrStmt->fetch(PDO::FETCH_ASSOC);
                    if ($enr) {
                        $enrFeeDue = (float)($enr['fee_due'] ?? 0);
                        $enrPaidStmt = $pdo->prepare("
                            SELECT COALESCE(SUM(amount), 0)
                            FROM fees
                            WHERE enrollment_id = ?
                              AND COALESCE(is_deleted, 0) = 0
                              AND (status IS NULL OR LOWER(status) <> 'cancelled')
                        ");
                        $enrPaidStmt->execute([$enrollmentId]);
                        $enrActivePaid = round((float)$enrPaidStmt->fetchColumn(), 2);
                        $newEnrBal = $enrFeeDue > 0
                            ? max(0.0, round($enrFeeDue - $enrActivePaid, 2))
                            : max(0.0, round((float)($enr['balance'] ?? 0) + $voidAmount, 2));
                        if ($newEnrBal > 0) {
                            $pdo->prepare("
                                UPDATE enrollments
                                SET balance = ?, fee_completed = 0, fee_completed_at = NULL, fee_completed_by = NULL, updated_at = ?
                                WHERE id = ?
                            ")->execute([$newEnrBal, $now, (int)$enr['id']]);
                        } else {
                            $pdo->prepare("UPDATE enrollments SET balance = ?, updated_at = ? WHERE id = ?")
                                ->execute([0.0, $now, (int)$enr['id']]);
                        }
                    }
                } elseif ($newStudentBalance > 0) {
                    $pdo->prepare("
                        UPDATE enrollments
                        SET balance = GREATEST(COALESCE(balance, 0), ?),
                            fee_completed = 0, fee_completed_at = NULL, fee_completed_by = NULL, updated_at = ?
                        WHERE student_id = ? AND LOWER(TRIM(COALESCE(status, 'Active'))) = 'active'
                    ")->execute([$newStudentBalance, $now, $sid]);
                }

                // 3. Reopen any installment settled by this exact receipt reference
                $refs = array_values(array_filter([$receiptNumber, 'FEE-' . $id]));
                if (!empty($refs)) {
                    $ph = implode(',', array_fill(0, count($refs), '?'));
                    $instFind = $pdo->prepare("SELECT id, due_date FROM student_installments WHERE student_id = ? AND receipt_ref IN ({$ph})");
                    $instFind->execute(array_merge([$sid], $refs));
                    $instRows = $instFind->fetchAll(PDO::FETCH_ASSOC);
                    $instReset = $pdo->prepare("
                        UPDATE student_installments
                        SET status = ?, paid_amount = 0, paid_date = NULL, receipt_ref = NULL, updated_at = ?
                        WHERE id = ?
                    ");
                    foreach ($instRows as $ir) {
                        $nextInstStatus = (!empty($ir['due_date']) && $ir['due_date'] < $todayStr) ? 'Overdue' : 'Pending';
                        $instReset->execute([$nextInstStatus, $now, (int)$ir['id']]);
                    }
                }
            }
        }

        $pdo->commit();

        // 4. Write audit log entry
        $auditHelper = __DIR__ . '/../helpers/AuditLogger.php';
        if (file_exists($auditHelper)) {
            require_once $auditHelper;
            if (function_exists('logPortalAudit')) {
                logPortalAudit($pdo, 'payment_voided', 'fee', (string)$id, $user, [
                    'receiptNumber' => $receiptNumber ?: null,
                    'amount' => $voidAmount,
                    'studentId' => $studentIdStr ?: null,
                    'studentBalance' => $oldStudentBalance,
                    'status' => $feeRow['status'] ?? 'Paid'
                ], [
                    'status' => 'Cancelled',
                    'isDeleted' => true,
                    'reason' => $reason,
                    'studentBalance' => $newStudentBalance,
                    'activeTotalPaid' => $activeTotalPaid
                ]);
            }
        }

        $dashCtrl = __DIR__ . '/DashboardController.php';
        if (file_exists($dashCtrl)) {
            require_once $dashCtrl;
            if (function_exists('invalidateDashboardSummaryCache')) {
                invalidateDashboardSummaryCache();
            }
        }

        $freshStmt = $pdo->prepare("SELECT * FROM fees WHERE id = ? LIMIT 1");
        $freshStmt->execute([$id]);
        $fresh = $freshStmt->fetch(PDO::FETCH_ASSOC);

        echo json_encode([
            "ok" => true,
            "message" => "Receipt voided and preserved in Audit View. Student balance recalculated.",
            "cancelled" => true,
            "voided" => true,
            "receiptNumber" => $receiptNumber ?: null,
            "activeTotalPaid" => $activeTotalPaid,
            "studentBalance" => $newStudentBalance,
            "fee" => $fresh ? normalizeFee($fresh) : null
        ]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Failed to void receipt: " . $e->getMessage()]);
    }
}

function normalizeFee($row) {
    $receiptDetails = null;
    if (!empty($row["receipt_details"])) {
        $decoded = json_decode($row["receipt_details"], true);
        if (json_last_error() === JSON_ERROR_NONE) {
            $receiptDetails = $decoded;
        }
    }
    $joinedPhone = trim((string)($row["joined_student_phone"] ?? ""));
    $fallbackRowPhone = trim((string)($row["student_phone"] ?? ""));
    $detailsPhone = is_array($receiptDetails) ? trim((string)($receiptDetails["studentPhone"] ?? ($receiptDetails["phone"] ?? ""))) : "";
    $resolvedPhone = $joinedPhone !== "" ? $joinedPhone : ($fallbackRowPhone !== "" ? $fallbackRowPhone : $detailsPhone);
    $resolvedStudentId = trim((string)($row["student_id"] ?? "")) ?: (trim((string)($row["joined_student_id"] ?? "")) ?: ($receiptDetails["studentId"] ?? null));
    $resolvedStudentName = trim((string)($row["student_name"] ?? "")) ?: (trim((string)($row["joined_student_name"] ?? "")) ?: "Student");
    $resolvedCourse = trim((string)($row["resolved_course"] ?? ($row["course"] ?? "")));

    return [
        "id"                => (int)$row["id"],
        "enquiryId"         => (int)($row["enquiry_id"]   ?? 0),
        "studentId"         => $resolvedStudentId,
        "studentName"       => $resolvedStudentName,
        "studentPhone"      => $resolvedPhone,
        "studentAltPhone"   => trim((string)($row["joined_student_alt_phone"] ?? "")),
        "studentEmail"      => trim((string)($row["joined_student_email"] ?? "")),
        "course"            => $resolvedCourse,
        "enrollmentId"      => $row["enrollment_id"]       ?? null,
        "courseId"          => $row["course_id"]           ?? null,
        "billingMonth"      => $row["billing_month"]       ?? ($receiptDetails["month"] ?? null),
        "amount"            => (float)($row["amount"]      ?? 0),
        "balance"           => (float)($row["balance"]     ?? 0),
        "totalDue"          => (float)($row["total_due"]   ?? 0),
        "isBulk"            => (bool)($row["is_bulk"]      ?? 0),
        "paymentDate"       => $row["payment_date"]        ?? "",
        "mode"              => $row["mode"]                ?? "Cash",
        "transactionId"     => $row["transaction_id"]     ?? ($receiptDetails["transactionId"] ?? ""),
        "receivedBy"        => $row["received_by"]         ?? "Admin",
        "notes"             => $row["notes"]               ?? "",
        "othersDescription" => $row["others_description"]  ?? ($receiptDetails["othersDescription"] ?? ""),
        "receiptDetails"    => $receiptDetails,
        "receiptNumber"     => $row["receipt_number"]      ?? null,
        "status"            => $row["status"]              ?? "Paid",
        "isDeleted"         => (int)($row["is_deleted"]    ?? 0) === 1,
        "cancelledAt"       => $row["cancelled_at"]        ?? null,
        "cancelledBy"       => $row["cancelled_by"]        ?? null,
        "cancelledReason"   => $row["cancelled_reason"]    ?? null,
        "createdAt"         => $row["created_at"]          ?? "",
        "updatedAt"         => $row["updated_at"]          ?? ""
    ];
}


function getDailyDueFeeReminders($pdo, $returnArray = false) {
    ensureFeesTable($pdo);
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureEnrollmentFeeCompletedColumns($pdo);

    try {
        $today = new DateTime('now', new DateTimeZone('Asia/Kolkata'));
        $todayStr = $today->format('Y-m-d');
        $curYm = $today->format('Y-m');
        $curDay = (int)$today->format('j');
        $curYear = (int)$today->format('Y');
        $curMonth = (int)$today->format('n');

        // Fetch all Active enrollments with student & faculty info
        $enrStmt = $pdo->query("
            SELECT e.id AS enrollment_record_id, e.enrollment_id, e.student_id, e.course, e.doa,
                   e.balance AS enr_balance, e.fee_due,
                   COALESCE(e.fee_completed, 0) AS fee_completed,
                   e.fee_completed_at, e.fee_completed_by, e.fee_completed_note,
                   s.id AS student_record_id, s.name AS student_name, s.phone, s.alt_phone, s.email,
                   s.balance AS stu_balance, s.total_fees,
                   COALESCE(a.batch_time, b.batch_time) AS batch_time,
                   COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, NULLIF(TRIM(bu.full_name), ''), bu.username) AS faculty_name
            FROM enrollments e
            INNER JOIN students s ON LOWER(TRIM(s.student_id)) = LOWER(TRIM(e.student_id))
            LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
            LEFT JOIN portal_users u ON u.id = a.faculty_id
            LEFT JOIN institute_batches b ON b.id = e.batch_id
            LEFT JOIN portal_users bu ON bu.id = b.instructor_id
            WHERE LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
              AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
            ORDER BY s.name ASC
        ");
        $activeEnrollments = $enrStmt->fetchAll(PDO::FETCH_ASSOC);

        // Index fees by student_id & enquiry_id (student_record_id) — strictly excluding voided/cancelled receipts
        $feeStmt = $pdo->query("
            SELECT id, enquiry_id, student_id, enrollment_id, amount, payment_date, billing_month, balance
            FROM fees
            WHERE COALESCE(is_deleted, 0) = 0
              AND (status IS NULL OR LOWER(status) <> 'cancelled')
            ORDER BY payment_date DESC, id DESC
        ");
        $paidThisMonthByStudent = [];
        $lastPaymentByStudent = [];
        while ($frow = $feeStmt->fetch(PDO::FETCH_ASSOC)) {
            $sid = trim((string)($frow['student_id'] ?? ''));
            $recId = (string)($frow['enquiry_id'] ?? '');
            $keys = array_filter([$sid, $recId ? 'REC_' . $recId : '']);
            $pDate = (string)($frow['payment_date'] ?? '');
            $bMonth = (string)($frow['billing_month'] ?? '');
            $isCurMonth = (strpos($pDate, $curYm) === 0) || (strpos($bMonth, $curYm) === 0);

            foreach ($keys as $k) {
                if (!isset($lastPaymentByStudent[$k])) {
                    $lastPaymentByStudent[$k] = [
                        "date" => $pDate,
                        "amount" => (float)$frow['amount']
                    ];
                }
                if ($isCurMonth) {
                    $paidThisMonthByStudent[$k] = true;
                }
            }
        }

        // Index active students with balance > 0 in case any lack an active enrollment row
        $stuBalStmt = $pdo->query("
            SELECT s.id AS student_record_id, s.student_id, s.name AS student_name, s.phone, s.alt_phone, s.email,
                   s.balance AS stu_balance, s.total_fees,
                   (SELECT e.course FROM enrollments e WHERE e.student_id = s.student_id ORDER BY e.id DESC LIMIT 1) AS course,
                   s.created_at
            FROM students s
            WHERE LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
              AND COALESCE(s.balance, 0) > 0
            ORDER BY s.name ASC
        ");
        $activeStudentsWithBalance = $stuBalStmt->fetchAll(PDO::FETCH_ASSOC);

        $overdue = [];
        $dueToday = [];
        $dueSoon = [];
        $upcoming = [];
        $feeCompleted = [];
        $seenStudents = [];
        $seenStudentIds = [];

        $computeDueItem = function($row) use ($curYear, $curMonth, $curDay, $paidThisMonthByStudent, $lastPaymentByStudent) {
            if ((int)($row['fee_completed'] ?? 0) === 1) return null;
            $sid = trim((string)($row['student_id'] ?? ''));
            $recKey = 'REC_' . (string)$row['student_record_id'];
            $paidThisMonth = !empty($paidThisMonthByStudent[$sid]) || !empty($paidThisMonthByStudent[$recKey]);
            $balance = max((float)($row['enr_balance'] ?? 0), (float)($row['stu_balance'] ?? 0));
            $totalFeesVal = (float)($row['total_fees'] ?? ($row['fee_due'] ?? 0));
            $lastPayCheck = $lastPaymentByStudent[$sid] ?? ($lastPaymentByStudent[$recKey] ?? null);
            $wasReopened = stripos((string)($row['fee_completed_note'] ?? ''), 'reopen') !== false;

            if (!$wasReopened && $balance <= 0 && ($totalFeesVal > 0 || $lastPayCheck !== null || $paidThisMonth)) {
                return null;
            }
            if ($paidThisMonth && $balance <= 0) return null;

            // Exact 4-tier Fee Reminder Cycle Rule (maximum collection by 20th):
            // 1st-10th -> exact DOA day
            // 11th-15th -> 10th of the month
            // 16th-20th -> exact DOA day
            // 21st-31st -> 20th of the month
            $doaStr = (string)($row['doa'] ?? '');
            $doaDay = 1;
            if ($doaStr && preg_match('/^\d{4}-\d{2}-(\d{2})/', $doaStr, $dm)) {
                $doaDay = (int)$dm[1];
            }

            if ($doaDay >= 1 && $doaDay <= 10) {
                $dueDay = $doaDay;
                $slotLabel = "DOA 1–10 (On Admission Date)";
            } elseif ($doaDay >= 11 && $doaDay <= 15) {
                $dueDay = 10;
                $slotLabel = "DOA 11–15 (Early Alert by 10th)";
            } elseif ($doaDay >= 16 && $doaDay <= 20) {
                $dueDay = $doaDay;
                $slotLabel = "DOA 16–20 (On Admission Date)";
            } else {
                $dueDay = 20;
                $slotLabel = "DOA 21–31 (Capped Alert by 20th)";
            }

            $dueDateStr = sprintf("%04d-%02d-%02d", $curYear, $curMonth, $dueDay);
            $daysLeft = $dueDay - $curDay;

            if ($daysLeft === 0) {
                $urgency = "due_today";
            } elseif ($daysLeft < 0 || ($paidThisMonth && $balance > 0)) {
                $urgency = "overdue";
            } elseif ($daysLeft <= 3) {
                $urgency = "due_soon";
            } else {
                $urgency = "upcoming";
            }

            $lastPay = $lastPaymentByStudent[$sid] ?? ($lastPaymentByStudent[$recKey] ?? null);
            $name = $row['student_name'];
            $course = $row['course'] ?: 'Course';
            $dueHuman = date('d M Y', strtotime($dueDateStr));
            $balText = $balance > 0 ? " (Pending balance: Rs. " . number_format($balance, 0) . ")" : "";
            $waMsg = "Hello {$name}, this is a gentle fee reminder from LBSTI Malviya Nagar for your {$course} course. Your monthly fee due date is {$dueHuman}{$balText}. Kindly submit your fee on time. Ignore if already paid. Thank you!";

            return [
                "studentRecordId" => (int)$row['student_record_id'],
                "studentId" => $sid,
                "enrollmentRecordId" => (int)($row['enrollment_record_id'] ?? 0),
                "enrollmentId" => $row['enrollment_id'] ?? '',
                "studentName" => $name,
                "phone" => $row['phone'] ?? '',
                "altPhone" => $row['alt_phone'] ?? '',
                "email" => $row['email'] ?? '',
                "course" => $course,
                "doa" => $doaStr,
                "dueDate" => $dueDateStr,
                "dueDay" => $dueDay,
                "daysLeft" => $daysLeft,
                "slotLabel" => $slotLabel,
                "urgency" => $urgency,
                "balance" => $balance,
                "totalFees" => (float)($row['total_fees'] ?? 0),
                "lastPaymentDate" => $lastPay ? $lastPay['date'] : null,
                "lastPaymentAmount" => $lastPay ? $lastPay['amount'] : null,
                "facultyName" => $row['faculty_name'] ?? '',
                "batchTime" => $row['batch_time'] ?? '',
                "feeCompleted" => false,
                "whatsappMessage" => $waMsg
            ];
        };

        foreach ($activeEnrollments as $row) {
            $sid = trim((string)($row['student_id'] ?? ''));
            $dedupKey = $sid . '::' . $row['enrollment_id'];
            if (isset($seenStudents[$dedupKey])) continue;
            $seenStudents[$dedupKey] = true;
            $seenStudentIds[$sid] = true;

            if ((int)($row['fee_completed'] ?? 0) === 1) {
                $recKey = 'REC_' . (string)$row['student_record_id'];
                $lastPay = $lastPaymentByStudent[$sid] ?? ($lastPaymentByStudent[$recKey] ?? null);
                $feeCompleted[] = [
                    "studentRecordId" => (int)$row['student_record_id'],
                    "studentId" => $sid,
                    "enrollmentRecordId" => (int)($row['enrollment_record_id'] ?? 0),
                    "enrollmentId" => $row['enrollment_id'] ?? '',
                    "studentName" => $row['student_name'],
                    "phone" => $row['phone'] ?? '',
                    "altPhone" => $row['alt_phone'] ?? '',
                    "email" => $row['email'] ?? '',
                    "course" => $row['course'] ?: 'Course',
                    "doa" => (string)($row['doa'] ?? ''),
                    "dueDate" => !empty($row['fee_completed_at']) ? substr((string)$row['fee_completed_at'], 0, 10) : $todayStr,
                    "daysLeft" => 0,
                    "slotLabel" => "Fee Completed",
                    "urgency" => "fee_completed",
                    "balance" => 0,
                    "totalFees" => (float)($row['total_fees'] ?? 0),
                    "lastPaymentDate" => $lastPay ? $lastPay['date'] : null,
                    "lastPaymentAmount" => $lastPay ? $lastPay['amount'] : null,
                    "facultyName" => $row['faculty_name'] ?? '',
                    "batchTime" => $row['batch_time'] ?? '',
                    "feeCompleted" => true,
                    "feeCompletedAt" => $row['fee_completed_at'] ?? null,
                    "feeCompletedBy" => $row['fee_completed_by'] ?? null,
                    "feeCompletedNote" => $row['fee_completed_note'] ?? null,
                    "whatsappMessage" => ""
                ];
                continue;
            }

            $item = $computeDueItem($row);
            if (!$item) continue;

            if ($item['urgency'] === 'due_today') $dueToday[] = $item;
            elseif ($item['urgency'] === 'overdue') $overdue[] = $item;
            elseif ($item['urgency'] === 'due_soon') $dueSoon[] = $item;
            else $upcoming[] = $item;
        }

        // Also check any Active student with balance > 0 without an active enrollment row
        foreach ($activeStudentsWithBalance as $srow) {
            $sid = trim((string)($srow['student_id'] ?? ''));
            if (!$sid || isset($seenStudentIds[$sid])) continue;
            $seenStudentIds[$sid] = true;

            $row = [
                'student_record_id' => $srow['student_record_id'],
                'student_id' => $sid,
                'enrollment_id' => '',
                'student_name' => $srow['student_name'],
                'phone' => $srow['phone'],
                'alt_phone' => $srow['alt_phone'] ?? '',
                'email' => $srow['email'],
                'course' => $srow['course'],
                'doa' => substr((string)($srow['created_at'] ?? ''), 0, 10),
                'enr_balance' => 0,
                'stu_balance' => $srow['stu_balance'],
                'total_fees' => $srow['total_fees'],
                'faculty_name' => '',
                'batch_time' => '',
                'fee_completed' => 0
            ];
            $item = $computeDueItem($row);
            if (!$item) continue;

            if ($item['urgency'] === 'due_today') $dueToday[] = $item;
            elseif ($item['urgency'] === 'overdue') $overdue[] = $item;
            elseif ($item['urgency'] === 'due_soon') $dueSoon[] = $item;
            else $upcoming[] = $item;
        }

        $scheduledDueTodayCount = 0;
        $scheduledOverdueCount = 0;
        $installmentAlerts = [];
        try {
            ensureStudentInstallmentsTable($pdo);
            $instStmt = $pdo->query("
                SELECT i.*, s.id AS student_record_id, s.name AS student_name, s.phone, s.alt_phone, s.email, s.balance AS stu_balance, s.total_fees
                FROM student_installments i
                INNER JOIN students s ON LOWER(TRIM(s.student_id)) = LOWER(TRIM(i.student_id))
                WHERE i.status <> 'Paid'
                  AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
                ORDER BY i.due_date ASC, i.installment_no ASC
            ");
            while ($irow = $instStmt->fetch(PDO::FETCH_ASSOC)) {
                $normInst = normalizeInstallment($irow, $todayStr);
                $dLeft = $normInst['daysLeft'];
                if ($dLeft === null) continue;
                $dueDateStr = $normInst['dueDate'];
                $dueHuman = date('d M Y', strtotime($dueDateStr));
                $amtNum = (float)$normInst['dueAmount'];
                $amtStr = number_format($amtNum, 0);
                $courseName = $normInst['course'] ?: 'Course';
                $stuName = $irow['student_name'] ?: 'Student';
                $instNo = (int)$normInst['installmentNo'];
                $waInstMsg = "Hello {$stuName}, this is a fee reminder from LBSTI Malviya Nagar for {$courseName}. Installment #{$instNo} of Rs. {$amtStr} is due on {$dueHuman}. Kindly pay on time. Thank you!";

                $alertItem = [
                    "sourceType" => "installment",
                    "installmentId" => (int)$normInst['id'],
                    "installmentNo" => $instNo,
                    "studentRecordId" => (int)$irow['student_record_id'],
                    "studentId" => trim((string)$irow['student_id']),
                    "enrollmentId" => $normInst['enrollmentId'] ?: ("INST-" . $normInst['id']),
                    "studentName" => $stuName,
                    "phone" => $irow['phone'] ?? '',
                    "altPhone" => $irow['alt_phone'] ?? '',
                    "email" => $irow['email'] ?? '',
                    "course" => $courseName,
                    "dueDate" => $dueDateStr,
                    "daysLeft" => $dLeft,
                    "slotLabel" => "Installment #{$instNo}",
                    "urgency" => $dLeft === 0 ? "due_today" : ($dLeft < 0 ? "overdue" : ($dLeft <= 3 ? "due_soon" : "upcoming")),
                    "balance" => $amtNum,
                    "amountDue" => $amtNum,
                    "totalFees" => (float)($irow['total_fees'] ?? 0),
                    "feeCompleted" => false,
                    "whatsappMessage" => $waInstMsg
                ];

                if ($dLeft === 0) {
                    $scheduledDueTodayCount++;
                    array_unshift($dueToday, $alertItem);
                    $installmentAlerts[] = $alertItem;
                } elseif ($dLeft < 0) {
                    $scheduledOverdueCount++;
                    array_unshift($overdue, $alertItem);
                    $installmentAlerts[] = $alertItem;
                } elseif ($dLeft <= 3) {
                    $dueSoon[] = $alertItem;
                }
            }
        } catch (Exception $e) {}

        $result = [
            "date" => $todayStr,
            "month" => $curYm,
            "summary" => [
                "dueTodayCount" => count($dueToday),
                "overdueCount" => count($overdue),
                "dueSoonCount" => count($dueSoon),
                "upcomingCount" => count($upcoming),
                "feeCompletedCount" => count($feeCompleted),
                "scheduledDueTodayCount" => $scheduledDueTodayCount,
                "scheduledOverdueCount" => $scheduledOverdueCount,
                "totalActionable" => count($dueToday) + count($overdue) + count($dueSoon)
            ],
            "dueToday" => $dueToday,
            "overdue" => $overdue,
            "dueSoon" => $dueSoon,
            "upcoming" => $upcoming,
            "feeCompleted" => $feeCompleted,
            "installmentAlerts" => $installmentAlerts
        ];
        if ($returnArray) return $result;
        echo json_encode($result);
    } catch (PDOException $e) {
        if ($returnArray) throw $e;
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function sendFeeReminderNotification($pdo, $body) {
    $name = trim($body['studentName'] ?? 'Student');
    $email = trim($body['email'] ?? '');
    $phone = trim($body['phone'] ?? '');
    $course = trim($body['course'] ?? 'Course');
    $dueDate = trim($body['dueDate'] ?? date('Y-m-d'));
    $customMessage = trim($body['message'] ?? '');

    $msg = $customMessage ?: "Hello {$name}, this is a gentle fee reminder from LBSTI Malviya Nagar for your {$course} course (Due Date: {$dueDate}). Kindly submit your fee on time. Ignore if already paid.";
    $results = ["email" => "skipped", "whatsapp_api" => "skipped"];

    if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $subject = "Fee Reminder ({$course}) - LBSTI Malviya Nagar";
        $headers = "MIME-Version: 1.0\r\nContent-type:text/html;charset=UTF-8\r\nFrom: LBSTI Malviya Nagar <notifications@lbstimn.com>\r\n";
        $html = "<div style='font-family:sans-serif;max-width:560px;padding:20px;border:1px solid #e2e8f0;border-radius:10px;'>"
              . "<h3 style='color:#1d4ed8;margin-top:0;'>LBSTI Monthly Fee Reminder</h3>"
              . "<p>" . nl2br(htmlspecialchars($msg)) . "</p>"
              . "<p style='color:#64748b;font-size:12px;'>Lal Bahadur Shastri Training Institute, Malviya Nagar, New Delhi</p>"
              . "</div>";
        $sent = @mail($email, $subject, $html, $headers);
        $results["email"] = $sent ? "sent" : "logged";
    }

    $webhookUrl = getenv("WHATSAPP_WEBHOOK_URL") ?: (defined('WHATSAPP_WEBHOOK_URL') ? WHATSAPP_WEBHOOK_URL : null);
    $waToken = getenv("WHATSAPP_API_TOKEN") ?: (defined('WHATSAPP_API_TOKEN') ? WHATSAPP_API_TOKEN : null);
    $cleanPhone = preg_replace('/[^0-9]/', '', $phone);
    if (strlen($cleanPhone) === 10) $cleanPhone = '91' . $cleanPhone;
    if ($webhookUrl && $cleanPhone) {
        $ch = curl_init($webhookUrl);
        $payload = json_encode([
            "messaging_product" => "whatsapp",
            "to" => $cleanPhone,
            "type" => "text",
            "text" => ["body" => $msg]
        ]);
        $hdrs = ["Content-Type: application/json"];
        if ($waToken) $hdrs[] = "Authorization: Bearer {$waToken}";
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
        curl_setopt($ch, CURLOPT_HTTPHEADER, $hdrs);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, 6);
        @curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        $results["whatsapp_api"] = ($code >= 200 && $code < 300) ? "sent" : "failed";
    }

    echo json_encode([
        "ok" => true,
        "message" => "Fee reminder processed for {$name}.",
        "channels" => $results
    ]);
}

function markFeeComplete($pdo, $body, $user) {
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    ensureEnrollmentFeeCompletedColumns($pdo);

    date_default_timezone_set('Asia/Kolkata');
    $now = date('Y-m-d H:i:s');
    $staffName = trim((string)($user['name'] ?? ($user['full_name'] ?? ($user['username'] ?? 'Admin'))));
    if ($staffName === '') $staffName = 'Admin';

    $rawEnrId = trim((string)($body['enrollmentId'] ?? ($body['enrollmentRecordId'] ?? '')));
    $rawStuId = trim((string)($body['studentId'] ?? ($body['studentRecordId'] ?? '')));
    $markAllActive = !empty($body['markAllActive']);
    $isReopen = !empty($body['reopen'])
        || (array_key_exists('completed', $body) && $body['completed'] === false)
        || (array_key_exists('feeCompleted', $body) && $body['feeCompleted'] === false)
        || strtolower(trim((string)($body['action'] ?? ''))) === 'reopen';
    $completed = !$isReopen;
    $note = trim((string)($body['note'] ?? ($body['feeCompletedNote'] ?? '')));
    if (!$completed && $note === '') {
        $note = 'Manually reopened';
    }

    if ($rawEnrId === '' && $rawStuId === '') {
        http_response_code(400);
        echo json_encode(["message" => "An enrollmentId or studentId is required."]);
        return;
    }

    $targetStudentId = '';
    $affectedCount = 0;

    if ($rawEnrId !== '' && !$markAllActive) {
        if (is_numeric($rawEnrId)) {
            $stmt = $pdo->prepare("SELECT id, enrollment_id, student_id FROM enrollments WHERE id = ? OR LOWER(TRIM(enrollment_id)) = LOWER(?) LIMIT 1");
            $stmt->execute([(int)$rawEnrId, $rawEnrId]);
        } else {
            $stmt = $pdo->prepare("SELECT id, enrollment_id, student_id FROM enrollments WHERE LOWER(TRIM(enrollment_id)) = LOWER(?) LIMIT 1");
            $stmt->execute([$rawEnrId]);
        }
        $enr = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$enr) {
            http_response_code(404);
            echo json_encode(["message" => "Enrollment not found."]);
            return;
        }
        $targetStudentId = trim((string)$enr['student_id']);
        if ($completed) {
            $upd = $pdo->prepare("
                UPDATE enrollments
                SET fee_completed = 1, balance = 0, fee_completed_at = ?, fee_completed_by = ?, fee_completed_note = ?, updated_at = ?
                WHERE id = ?
            ");
            $upd->execute([$now, $staffName, ($note !== '' ? $note : null), $now, (int)$enr['id']]);
        } else {
            $upd = $pdo->prepare("
                UPDATE enrollments
                SET fee_completed = 0, fee_completed_at = NULL, fee_completed_by = NULL, fee_completed_note = ?, updated_at = ?
                WHERE id = ?
            ");
            $upd->execute([($note !== '' ? $note : null), $now, (int)$enr['id']]);
        }
        $affectedCount = 1;
    } else {
        if (is_numeric($rawStuId)) {
            $stuStmt = $pdo->prepare("SELECT id, student_id FROM students WHERE LOWER(TRIM(student_id)) = LOWER(?) OR id = ? LIMIT 1");
            $stuStmt->execute([$rawStuId, (int)$rawStuId]);
        } else {
            $stuStmt = $pdo->prepare("SELECT id, student_id FROM students WHERE LOWER(TRIM(student_id)) = LOWER(?) LIMIT 1");
            $stuStmt->execute([$rawStuId]);
        }
        $stuRow = $stuStmt->fetch(PDO::FETCH_ASSOC);
        if (!$stuRow) {
            http_response_code(404);
            echo json_encode(["message" => "Student not found."]);
            return;
        }
        $targetStudentId = trim((string)$stuRow['student_id']);

        $activeCheck = $pdo->prepare("
            SELECT COUNT(*) FROM enrollments
            WHERE LOWER(TRIM(student_id)) = LOWER(?)
              AND LOWER(TRIM(COALESCE(status, 'Active'))) = 'active'
        ");
        $activeCheck->execute([$targetStudentId]);
        $hasActiveEnr = (int)$activeCheck->fetchColumn() > 0;

        if ($hasActiveEnr) {
            if ($completed) {
                $upd = $pdo->prepare("
                    UPDATE enrollments
                    SET fee_completed = 1, balance = 0, fee_completed_at = ?, fee_completed_by = ?, fee_completed_note = ?, updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(?)
                      AND LOWER(TRIM(COALESCE(status, 'Active'))) = 'active'
                ");
                $upd->execute([$now, $staffName, ($note !== '' ? $note : null), $now, $targetStudentId]);
            } else {
                $upd = $pdo->prepare("
                    UPDATE enrollments
                    SET fee_completed = 0, fee_completed_at = NULL, fee_completed_by = NULL, fee_completed_note = ?, updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(?)
                      AND LOWER(TRIM(COALESCE(status, 'Active'))) = 'active'
                ");
                $upd->execute([($note !== '' ? $note : null), $now, $targetStudentId]);
            }
            $affectedCount = $upd->rowCount();
        } else {
            if ($completed) {
                $upd = $pdo->prepare("
                    UPDATE enrollments
                    SET fee_completed = 1, balance = 0, fee_completed_at = ?, fee_completed_by = ?, fee_completed_note = ?, updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(?)
                      AND LOWER(TRIM(COALESCE(status, 'Active'))) NOT IN ('dropped', 'archived')
                ");
                $upd->execute([$now, $staffName, ($note !== '' ? $note : null), $now, $targetStudentId]);
            } else {
                $upd = $pdo->prepare("
                    UPDATE enrollments
                    SET fee_completed = 0, fee_completed_at = NULL, fee_completed_by = NULL, fee_completed_note = ?, updated_at = ?
                    WHERE LOWER(TRIM(student_id)) = LOWER(?)
                ");
                $upd->execute([($note !== '' ? $note : null), $now, $targetStudentId]);
            }
            $affectedCount = $upd->rowCount();
        }
    }

    if ($targetStudentId !== '') {
        try {
            $balStmt = $pdo->prepare("
                SELECT COUNT(*) AS active_cnt,
                       SUM(CASE WHEN COALESCE(fee_completed, 0) = 0 THEN 1 ELSE 0 END) AS uncompleted_cnt,
                       COALESCE(SUM(CASE WHEN COALESCE(fee_completed, 0) = 0 THEN COALESCE(balance, 0) ELSE 0 END), 0) AS uncompleted_bal
                FROM enrollments
                WHERE LOWER(TRIM(student_id)) = LOWER(?)
                  AND LOWER(TRIM(COALESCE(status, 'Active'))) = 'active'
            ");
            $balStmt->execute([$targetStudentId]);
            $balRow = $balStmt->fetch(PDO::FETCH_ASSOC);
            if ($balRow && (int)$balRow['active_cnt'] > 0 && (int)$balRow['uncompleted_cnt'] === 0) {
                $pdo->prepare("UPDATE students SET balance = 0, updated_at = ? WHERE LOWER(TRIM(student_id)) = LOWER(?)")
                    ->execute([$now, $targetStudentId]);
            } elseif ($completed && $markAllActive) {
                $pdo->prepare("UPDATE students SET balance = 0, updated_at = ? WHERE LOWER(TRIM(student_id)) = LOWER(?)")
                    ->execute([$now, $targetStudentId]);
            }
        } catch (Exception $e) {}
    }

    echo json_encode([
        "ok" => true,
        "feeCompleted" => $completed,
        "studentId" => $targetStudentId,
        "enrollmentId" => $rawEnrId !== '' ? $rawEnrId : null,
        "feeCompletedAt" => $completed ? $now : null,
        "feeCompletedBy" => $completed ? $staffName : null,
        "feeCompletedNote" => $note !== '' ? $note : null,
        "affectedEnrollments" => $affectedCount,
        "message" => $completed
            ? "Fee marked as completed for {$targetStudentId}."
            : "Fee status reopened for {$targetStudentId}."
    ]);
}

function getStudentInstallments($pdo) {
    ensureStudentInstallmentsTable($pdo);
    date_default_timezone_set('Asia/Kolkata');
    $todayStr = date('Y-m-d');

    $studentId = trim((string)($_GET['student_id'] ?? ($_GET['studentId'] ?? '')));
    $enrollmentId = trim((string)($_GET['enrollment_id'] ?? ($_GET['enrollmentId'] ?? '')));
    $statusFilter = trim((string)($_GET['status'] ?? ''));

    $conds = [];
    $params = [];
    if ($studentId !== '') {
        $conds[] = "LOWER(TRIM(student_id)) = LOWER(TRIM(?))";
        $params[] = $studentId;
    }
    if ($enrollmentId !== '') {
        $conds[] = "LOWER(TRIM(COALESCE(enrollment_id, ''))) = LOWER(TRIM(?))";
        $params[] = $enrollmentId;
    }
    $where = !empty($conds) ? ("WHERE " . implode(" AND ", $conds)) : "";
    $stmt = $pdo->prepare("SELECT * FROM student_installments {$where} ORDER BY due_date ASC, installment_no ASC, id ASC");
    $stmt->execute($params);

    $items = [];
    while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
        $norm = normalizeInstallment($row, $todayStr);
        if ($statusFilter !== '' && strcasecmp($statusFilter, 'all') !== 0 && strcasecmp($norm['status'], $statusFilter) !== 0) {
            continue;
        }
        $items[] = $norm;
    }
    echo json_encode($items);
}

function saveStudentInstallments($pdo, $body, $user) {
    ensureStudentInstallmentsTable($pdo);
    date_default_timezone_set('Asia/Kolkata');
    $todayStr = date('Y-m-d');
    $staffName = trim((string)($user['name'] ?? ($user['full_name'] ?? ($user['username'] ?? 'Admin')))) ?: 'Admin';

    $studentId = trim((string)($body['studentId'] ?? ($body['student_id'] ?? '')));
    $defaultEnrollmentId = trim((string)($body['enrollmentId'] ?? ($body['enrollment_id'] ?? '')));
    $defaultCourse = trim((string)($body['course'] ?? ''));
    $rows = $body['installments'] ?? null;

    if (!is_array($rows)) {
        // Single installment creation
        $dueDate = trim((string)($body['dueDate'] ?? ($body['due_date'] ?? '')));
        $dueAmount = (float)($body['dueAmount'] ?? ($body['due_amount'] ?? ($body['amount'] ?? 0)));
        if ($studentId === '' || $dueDate === '' || $dueAmount <= 0) {
            http_response_code(400);
            echo json_encode(["message" => "studentId, dueDate, and positive dueAmount are required."]);
            return;
        }
        $instNo = max(1, (int)($body['installmentNo'] ?? ($body['installment_no'] ?? 1)));
        $statusVal = trim((string)($body['status'] ?? 'Pending'));
        if (!in_array($statusVal, ['Pending', 'Paid', 'Overdue'], true)) $statusVal = 'Pending';
        $notesVal = trim((string)($body['notes'] ?? ''));

        $stmt = $pdo->prepare("
            INSERT INTO student_installments
                (student_id, enrollment_id, course, installment_no, due_amount, due_date, status, notes, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $stmt->execute([
            $studentId,
            $defaultEnrollmentId !== '' ? $defaultEnrollmentId : null,
            $defaultCourse !== '' ? $defaultCourse : null,
            $instNo,
            $dueAmount,
            $dueDate,
            $statusVal,
            $notesVal !== '' ? $notesVal : null,
            $staffName
        ]);
        $newId = (int)$pdo->lastInsertId();
        $fetch = $pdo->prepare("SELECT * FROM student_installments WHERE id = ?");
        $fetch->execute([$newId]);
        http_response_code(201);
        echo json_encode(normalizeInstallment($fetch->fetch(PDO::FETCH_ASSOC), $todayStr));
        return;
    }

    if ($studentId === '') {
        http_response_code(400);
        echo json_encode(["message" => "studentId is required for installment schedule."]);
        return;
    }

    $replaceMode = !empty($body['replace']);
    $pdo->beginTransaction();
    try {
        if ($replaceMode) {
            if ($defaultCourse !== '') {
                $pdo->prepare("DELETE FROM student_installments WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?)) AND LOWER(TRIM(COALESCE(course, ''))) = LOWER(TRIM(?)) AND status <> 'Paid'")
                    ->execute([$studentId, $defaultCourse]);
            } else {
                $pdo->prepare("DELETE FROM student_installments WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?)) AND status <> 'Paid'")
                    ->execute([$studentId]);
            }
        }

        $insStmt = $pdo->prepare("
            INSERT INTO student_installments
                (student_id, enrollment_id, course, installment_no, due_amount, due_date, status, notes, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $updStmt = $pdo->prepare("
            UPDATE student_installments
            SET installment_no = ?, due_amount = ?, due_date = ?, course = ?, enrollment_id = ?, notes = ?, status = ?
            WHERE id = ? AND LOWER(TRIM(student_id)) = LOWER(TRIM(?))
        ");

        $seq = 1;
        foreach ($rows as $row) {
            if (!is_array($row)) continue;
            $dueDate = trim((string)($row['dueDate'] ?? ($row['due_date'] ?? '')));
            $dueAmount = (float)($row['dueAmount'] ?? ($row['due_amount'] ?? ($row['amount'] ?? 0)));
            if ($dueDate === '' || $dueAmount <= 0) continue;

            $instNo = max(1, (int)($row['installmentNo'] ?? ($row['installment_no'] ?? $seq)));
            $courseVal = trim((string)($row['course'] ?? $defaultCourse));
            $enrVal = trim((string)($row['enrollmentId'] ?? ($row['enrollment_id'] ?? $defaultEnrollmentId)));
            $statusVal = trim((string)($row['status'] ?? 'Pending'));
            if (!in_array($statusVal, ['Pending', 'Paid', 'Overdue'], true)) $statusVal = 'Pending';
            $notesVal = trim((string)($row['notes'] ?? ''));
            $existingId = !empty($row['id']) ? (int)$row['id'] : 0;

            if ($existingId > 0 && !$replaceMode) {
                $updStmt->execute([
                    $instNo,
                    $dueAmount,
                    $dueDate,
                    $courseVal !== '' ? $courseVal : null,
                    $enrVal !== '' ? $enrVal : null,
                    $notesVal !== '' ? $notesVal : null,
                    $statusVal,
                    $existingId,
                    $studentId
                ]);
            } else {
                $insStmt->execute([
                    $studentId,
                    $enrVal !== '' ? $enrVal : null,
                    $courseVal !== '' ? $courseVal : null,
                    $instNo,
                    $dueAmount,
                    $dueDate,
                    $statusVal,
                    $notesVal !== '' ? $notesVal : null,
                    $staffName
                ]);
            }
            $seq++;
        }
        $pdo->commit();
    } catch (Exception $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Failed to save installment schedule: " . $e->getMessage()]);
        return;
    }

    $listStmt = $pdo->prepare("SELECT * FROM student_installments WHERE LOWER(TRIM(student_id)) = LOWER(TRIM(?)) ORDER BY due_date ASC, installment_no ASC, id ASC");
    $listStmt->execute([$studentId]);
    $out = [];
    while ($r = $listStmt->fetch(PDO::FETCH_ASSOC)) {
        $out[] = normalizeInstallment($r, $todayStr);
    }
    echo json_encode(["ok" => true, "installments" => $out]);
}

function updateStudentInstallment($pdo, $id, $body, $user) {
    ensureStudentInstallmentsTable($pdo);
    date_default_timezone_set('Asia/Kolkata');
    $todayStr = date('Y-m-d');
    $instId = (int)$id;
    $existingStmt = $pdo->prepare("SELECT * FROM student_installments WHERE id = ?");
    $existingStmt->execute([$instId]);
    $existing = $existingStmt->fetch(PDO::FETCH_ASSOC);
    if (!$existing) {
        http_response_code(404);
        echo json_encode(["message" => "Installment record not found."]);
        return;
    }

    $instNo = array_key_exists('installmentNo', $body) ? max(1, (int)$body['installmentNo']) : (int)$existing['installment_no'];
    $dueAmount = array_key_exists('dueAmount', $body) ? (float)$body['dueAmount'] : (float)$existing['due_amount'];
    $dueDate = array_key_exists('dueDate', $body) ? trim((string)$body['dueDate']) : $existing['due_date'];
    $status = array_key_exists('status', $body) ? trim((string)$body['status']) : $existing['status'];
    if (!in_array($status, ['Pending', 'Paid', 'Overdue'], true)) $status = 'Pending';

    $paidAmount = array_key_exists('paidAmount', $body)
        ? (float)$body['paidAmount']
        : ($status === 'Paid' && (float)$existing['paid_amount'] <= 0 ? $dueAmount : (float)$existing['paid_amount']);
    $paidDate = array_key_exists('paidDate', $body)
        ? ($body['paidDate'] ?: null)
        : ($status === 'Paid' ? ($existing['paid_date'] ?: $todayStr) : null);
    $receiptRef = array_key_exists('receiptRef', $body) ? ($body['receiptRef'] ?: null) : $existing['receipt_ref'];
    $notes = array_key_exists('notes', $body) ? ($body['notes'] ?: null) : $existing['notes'];

    $pdo->prepare("
        UPDATE student_installments
        SET installment_no = ?, due_amount = ?, due_date = ?, status = ?, paid_amount = ?, paid_date = ?, receipt_ref = ?, notes = ?
        WHERE id = ?
    ")->execute([$instNo, $dueAmount, $dueDate, $status, $paidAmount, $paidDate, $receiptRef, $notes, $instId]);

    $fetch = $pdo->prepare("SELECT * FROM student_installments WHERE id = ?");
    $fetch->execute([$instId]);
    echo json_encode(normalizeInstallment($fetch->fetch(PDO::FETCH_ASSOC), $todayStr));
}

function deleteStudentInstallment($pdo, $id) {
    ensureStudentInstallmentsTable($pdo);
    $pdo->prepare("DELETE FROM student_installments WHERE id = ?")->execute([(int)$id]);
    echo json_encode(["ok" => true, "message" => "Installment deleted."]);
}
