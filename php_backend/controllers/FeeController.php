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
        "balance_due_date"   => "DATE DEFAULT NULL",
        "category_breakdown" => "TEXT DEFAULT NULL",
        "status"             => "VARCHAR(30) NOT NULL DEFAULT 'Paid'",
        "is_deleted"         => "TINYINT(1) NOT NULL DEFAULT 0",
        "cancelled_at"       => "DATETIME DEFAULT NULL",
        "cancelled_by"       => "VARCHAR(190) DEFAULT NULL",
        "cancelled_reason"   => "VARCHAR(255) DEFAULT NULL",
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

function ensurePaymentCategoryBalancesTable($pdo) {
    static $checked = false;
    if ($checked) return;
    $checked = true;

    $pdo->exec("CREATE TABLE IF NOT EXISTS `payment_category_balances` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `fee_id` INT(11) NOT NULL,
        `student_id` VARCHAR(50) NOT NULL,
        `enrollment_id` VARCHAR(50) DEFAULT NULL,
        `category` VARCHAR(60) NOT NULL,
        `total_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        `paid_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        `balance_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        `balance_due_date` DATE DEFAULT NULL,
        `status` ENUM('Paid','Pending','Overdue','Voided') NOT NULL DEFAULT 'Paid',
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_pcb_student_status` (`student_id`, `status`),
        KEY `idx_pcb_due_status` (`balance_due_date`, `status`),
        KEY `idx_pcb_fee_id` (`fee_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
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
    ensurePaymentCategoryBalancesTable($pdo);
    date_default_timezone_set('Asia/Kolkata');
    $todayIst = date('Y-m-d');

    $enquiryId      = isset($body["enquiryId"])      ? (int)$body["enquiryId"]      : null;
    $amount         = isset($body["amount"])          ? (float)$body["amount"]       : 0;
    $paymentDate    = isset($body["paymentDate"]) && trim((string)$body["paymentDate"]) !== ''
        ? substr(trim((string)$body["paymentDate"]), 0, 10)
        : $todayIst;
    $mode           = isset($body["mode"])            ? trim((string)$body["mode"])  : "Cash";
    $transactionId  = isset($body["transactionId"])   ? trim((string)$body["transactionId"]) : null;
    if ($transactionId === '') $transactionId = null;
    $notes          = isset($body["notes"])           ? $body["notes"]               : "";
    $receiptDetails = isset($body["receiptDetails"])  ? $body["receiptDetails"]      : null;
    $othersDescription = isset($body["othersDescription"]) ? trim($body["othersDescription"]) : (!empty($receiptDetails["othersDescription"]) ? trim($receiptDetails["othersDescription"]) : null);
    if ($othersDescription === '') $othersDescription = null;

    // Block C validations: no future dates, no Cheque, UTR mandatory for UPI/Bank
    if ($paymentDate > $todayIst) {
        http_response_code(400);
        die(json_encode(["message" => "Future payment dates are not allowed."]));
    }
    $modeLower = strtolower($mode);
    if ($modeLower === 'cheque' || $modeLower === 'check') {
        http_response_code(400);
        die(json_encode(["message" => "Cheque payment mode is disabled. Please select Cash, UPI, or Bank."]));
    }
    if ($modeLower === 'bank transfer') {
        $mode = 'Bank';
        $modeLower = 'bank';
    } elseif ($modeLower === 'upi') {
        $mode = 'UPI';
    } elseif ($modeLower === 'bank') {
        $mode = 'Bank';
    } elseif ($modeLower === 'cash') {
        $mode = 'Cash';
        $transactionId = null;
    }
    if (($mode === 'UPI' || $mode === 'Bank') && $transactionId === null) {
        http_response_code(400);
        die(json_encode(["message" => "UTR / reference number is required for {$mode} payments."]));
    }

    // Block C Manual Slip categoryLines validation (7 exact categories)
    $hasCategoryLines = isset($body['categoryLines']) && is_array($body['categoryLines']);
    $normalizedCategoryLines = [];
    $courseFeePaidNow = 0.0;
    $slipTotalPayable = 0.0;
    $slipTotalPaidNow = 0.0;
    $slipBalanceRemaining = 0.0;
    $balanceDueDate = isset($body['balanceDueDate']) && trim((string)$body['balanceDueDate']) !== ''
        ? substr(trim((string)$body['balanceDueDate']), 0, 10)
        : null;
    if ($hasCategoryLines) {
        $allowedCategories = [
            'course fee' => 'Course Fee',
            'registration fee' => 'Registration Fee',
            'id card' => 'ID Card',
            'notebook' => 'Notebook',
            'study material' => 'Study Material',
            'late fee' => 'Late Fee',
            'examination fee' => 'Examination Fee'
        ];
        $advanceCats = [];
        foreach ($body['categoryLines'] as $line) {
            if (!is_array($line)) continue;
            $rawCat = trim((string)($line['category'] ?? ''));
            $canonCat = $allowedCategories[strtolower($rawCat)] ?? null;
            if (!$canonCat) continue;
            $t = max(0.0, round((float)($line['total'] ?? 0), 2));
            $p = max(0.0, round((float)($line['paidNow'] ?? 0), 2));
            if ($t <= 0 && $p <= 0) continue;
            $b = max(0.0, round($t - $p, 2));
            $slipTotalPayable += $t;
            $slipTotalPaidNow += $p;
            if ($canonCat === 'Course Fee') {
                $courseFeePaidNow += $p;
            }
            if ($p > $t && $p > 0) {
                $advanceCats[] = $canonCat;
            }
            $normalizedCategoryLines[] = [
                'key' => ($line['key'] ?? lcfirst(str_replace(' ', '', $canonCat))),
                'category' => $canonCat,
                'total' => $t,
                'paidNow' => $p,
                'balance' => $b
            ];
        }
        $slipTotalPayable = round($slipTotalPayable, 2);
        $slipTotalPaidNow = round($slipTotalPaidNow, 2);
        $slipBalanceRemaining = max(0.0, round($slipTotalPayable - $slipTotalPaidNow, 2));
        $amount = $slipTotalPaidNow;

        if ($slipTotalPaidNow <= 0) {
            http_response_code(400);
            die(json_encode(["message" => "Enter at least one Paid Now amount above ₹0."]));
        }
        if (!empty($advanceCats) && empty($body['confirmAdvance'])) {
            http_response_code(400);
            die(json_encode(["message" => "Paid Now exceeds Total for: " . implode(', ', $advanceCats) . ". Please confirm advance payment."]));
        }
        if ($slipBalanceRemaining > 0 && !$balanceDueDate) {
            http_response_code(400);
            die(json_encode(["message" => "Balance due date is required when Balance Remaining is above ₹0."]));
        }
    }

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
    $currentStudentBalance = null;
    $currentStudentTotalFees = null;

    try {
        $stmt = $pdo->prepare("SELECT student_id, name, total_fees, balance FROM students WHERE id = ?");
        $stmt->execute([$enquiryId]);
        $studentRow = $stmt->fetch();
        if ($studentRow) {
            $studentName  = $studentRow["name"] ? $studentRow["name"] : "Student";
            $currentStudentBalance = (float)($studentRow["balance"] ?? 0);
            $currentStudentTotalFees = (float)($studentRow["total_fees"] ?? 0);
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

    // Server-side Course Fee balance safeguard for Manual Slip:
    // ONLY Course Fee paidNow reduces course fee balance & installments!
    if ($hasCategoryLines) {
        if ($currentStudentBalance !== null) {
            $outstandingBalance = max(0.0, round($currentStudentBalance - $courseFeePaidNow, 2));
        }
        if ($currentStudentTotalFees !== null && $currentStudentTotalFees > 0) {
            $totalCourseFeesDue = $currentStudentTotalFees;
        }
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
        if ($hasCategoryLines) {
            $receiptDetails["categoryLines"] = $normalizedCategoryLines;
            $receiptDetails["totalPayable"] = $slipTotalPayable;
            $receiptDetails["paidNow"] = $slipTotalPaidNow;
            $receiptDetails["balanceRemaining"] = $slipBalanceRemaining;
            $receiptDetails["balanceDueDate"] = $slipBalanceRemaining > 0 ? $balanceDueDate : null;
        }
        if ($othersDescription) $receiptDetails["othersDescription"] = $othersDescription;
        if ($enrollmentId) $receiptDetails["enrollmentId"] = $enrollmentId;
        if ($courseId) $receiptDetails["courseId"] = $courseId;
        if ($billingMonth) $receiptDetails["month"] = $billingMonth;
    }

    $receivedBy         = isset($user["name"]) ? $user["name"] : "Admin";
    $receiptDetailsJson = $receiptDetails ? json_encode($receiptDetails) : null;
    $categoryBreakdownJson = $hasCategoryLines ? json_encode($normalizedCategoryLines) : null;
    $storedBalanceDueDate = ($hasCategoryLines && $slipBalanceRemaining > 0) ? $balanceDueDate : null;

    // NOTE: created_at and updated_at are set automatically via DEFAULT CURRENT_TIMESTAMP.
    $stmt = $pdo->prepare(
        "INSERT INTO fees
            (enquiry_id, student_id, student_name, course, enrollment_id, course_id, billing_month, amount, balance, total_due, is_bulk, payment_date, mode, transaction_id, received_by, notes, others_description, receipt_details, balance_due_date, category_breakdown)
         VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    $stmt->execute([
        $enquiryId, $studentIdStr, $studentName, $selectedCourse, $enrollmentId, $courseId, $billingMonth,
        $amount, $outstandingBalance, $totalCourseFeesDue, ($isBulk ? 1 : 0),
        $paymentDate, $mode, $transactionId, $receivedBy, $notes, $othersDescription,
        $receiptDetailsJson, $storedBalanceDueDate, $categoryBreakdownJson
    ]);

    $newId = $pdo->lastInsertId();

    // Persist Manual Slip category balances independently
    if ($hasCategoryLines && !empty($normalizedCategoryLines)) {
        try {
            $insCb = $pdo->prepare("
                INSERT INTO payment_category_balances
                    (fee_id, student_id, enrollment_id, category, total_amount, paid_amount, balance_amount, balance_due_date, status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ");
            foreach ($normalizedCategoryLines as $line) {
                $balAmt = (float)$line['balance'];
                $lineDueDate = $balAmt > 0 ? $storedBalanceDueDate : null;
                $lineStatus = $balAmt <= 0.009
                    ? 'Paid'
                    : (($lineDueDate && $lineDueDate < $todayIst) ? 'Overdue' : 'Pending');
                $insCb->execute([
                    (int)$newId,
                    (string)($studentIdStr ?: $enquiryId),
                    $enrollmentId,
                    $line['category'],
                    $line['total'],
                    $line['paidNow'],
                    $balAmt,
                    $lineDueDate,
                    $lineStatus
                ]);
            }
        } catch (Exception $e) {
            error_log('payment_category_balances insert failed: ' . $e->getMessage());
        }
    }

    // ── Natively update relational student balance and ledger data fields ──
    // For Manual Slips, ONLY update student/enrollment/installments when Course Fee Paid Now > 0!
    $shouldTouchCourseBalance = !$hasCategoryLines || $courseFeePaidNow > 0;
    if ($shouldTouchCourseBalance) {
        try {
            if (!empty($studentIdStr) || !empty($enquiryId)) {
                $updStudent = $pdo->prepare("UPDATE students SET balance = ?, total_fees = GREATEST(COALESCE(total_fees, 0), ?) WHERE id = ? OR student_id = ?");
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
                $hasCategoryLines ? $courseFeePaidNow : $amount,
                $receivedBy
            );
        } catch (Exception $e) {}

        try {
            ensureStudentInstallmentsTable($pdo);
            $instId = isset($body['installmentId']) ? (int)$body['installmentId'] : 0;
            $recRef = $receiptDetails['receiptNumber'] ?? ('FEE-' . $newId);
            require_once __DIR__ . '/../helpers/FeeDuesCalculator.php';
            $tuitionAllocAmt = $hasCategoryLines
                ? $courseFeePaidNow
                : extractTuitionAmountFromFee([
                    'amount' => $amount,
                    'others_description' => $othersDescription,
                    'receipt_details' => $receiptDetails
                ]);
            if (!empty($studentIdStr) && $tuitionAllocAmt > 0) {
                allocatePaymentToInstallmentsFifo($pdo, $studentIdStr, $tuitionAllocAmt, $paymentDate, $recRef, $instId);
            }
        } catch (Exception $e) {}

        try {
            if (!empty($enquiryId)) {
                $updEnq = $pdo->prepare("UPDATE enquiries SET balance = ? WHERE id = ?");
                $updEnq->execute([$outstandingBalance, $enquiryId]);
            }
        } catch (Exception $e) {}
    }

    $stmt = $pdo->prepare("SELECT * FROM fees WHERE id = ?");
    $stmt->execute([$newId]);

    http_response_code(201);
    echo json_encode(normalizeFee($stmt->fetch()));
}

function updateFee($pdo, $id, $body) {
    ensureFeesTable($pdo);

    if (array_key_exists('mode', $body)) {
        $m = strtolower(trim((string)$body['mode']));
        if ($m === 'cheque' || $m === 'check') {
            http_response_code(400);
            die(json_encode(["message" => "Cheque payment mode is disabled. Please select Cash, UPI, or Bank."]));
        }
    }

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

    // Guard soft-cancel columns individually (never skip `status` just because `is_deleted` exists)
    try {
        $existingCols = [];
        foreach ($pdo->query("SHOW COLUMNS FROM `fees`")->fetchAll(PDO::FETCH_ASSOC) as $c) {
            $existingCols[] = strtolower((string)$c['Field']);
        }
        $voidCols = [
            "status" => "VARCHAR(30) NOT NULL DEFAULT 'Paid'",
            "is_deleted" => "TINYINT(1) NOT NULL DEFAULT 0",
            "cancelled_at" => "DATETIME DEFAULT NULL",
            "cancelled_by" => "VARCHAR(190) DEFAULT NULL",
            "cancelled_reason" => "VARCHAR(255) DEFAULT NULL"
        ];
        foreach ($voidCols as $vCol => $vDef) {
            if (!in_array($vCol, $existingCols, true)) {
                $pdo->exec("ALTER TABLE `fees` ADD COLUMN `{$vCol}` {$vDef}");
            }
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

        // Block C: Void matching payment_category_balances rows
        try {
            ensurePaymentCategoryBalancesTable($pdo);
            $pdo->prepare("UPDATE payment_category_balances SET status = 'Voided', updated_at = ? WHERE fee_id = ?")
                ->execute([$now, $id]);
        } catch (Exception $e) {}

        $studentIdStr = trim((string)($feeRow['student_id'] ?? ''));
        $enquiryId = (int)($feeRow['enquiry_id'] ?? 0);
        $enrollmentId = trim((string)($feeRow['enrollment_id'] ?? ''));
        $receiptNumber = trim((string)($feeRow['receipt_number'] ?? ''));
        require_once __DIR__ . '/../helpers/FeeDuesCalculator.php';
        $voidAmount = (float)($feeRow['amount'] ?? 0);
        $voidTuitionAmount = extractTuitionAmountFromFee($feeRow);

        $newStudentBalance = null;
        $oldStudentBalance = null;
        $activeTotalPaid = 0.0;

        // 1. Recompute active total tuition paid & student balance strictly excluding voided payments and non-Course-Fee items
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
                    SELECT amount, others_description, receipt_details, category_breakdown
                    FROM fees
                    WHERE (student_id = ? OR enquiry_id = ?)
                      AND COALESCE(is_deleted, 0) = 0
                      AND (status IS NULL OR LOWER(status) <> 'cancelled')
                ");
                $sumStmt->execute([$sid, $stuRecId]);
                $activeTotalPaid = 0.0;
                while ($fr = $sumStmt->fetch(PDO::FETCH_ASSOC)) {
                    $activeTotalPaid += extractTuitionAmountFromFee($fr);
                }
                $activeTotalPaid = round($activeTotalPaid, 2);

                if ($totalFees > 0) {
                    $newStudentBalance = max(0.0, round($totalFees - $activeTotalPaid, 2));
                } else {
                    $newStudentBalance = round(max(0.0, $oldStudentBalance + $voidTuitionAmount), 2);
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
                            SELECT amount, others_description, receipt_details, category_breakdown
                            FROM fees
                            WHERE enrollment_id = ?
                              AND COALESCE(is_deleted, 0) = 0
                              AND (status IS NULL OR LOWER(status) <> 'cancelled')
                        ");
                        $enrPaidStmt->execute([$enrollmentId]);
                        $enrActivePaid = 0.0;
                        while ($efr = $enrPaidStmt->fetch(PDO::FETCH_ASSOC)) {
                            $enrActivePaid += extractTuitionAmountFromFee($efr);
                        }
                        $enrActivePaid = round($enrActivePaid, 2);
                        $newEnrBal = $enrFeeDue > 0
                            ? max(0.0, round($enrFeeDue - $enrActivePaid, 2))
                            : max(0.0, round((float)($enr['balance'] ?? 0) + $voidTuitionAmount, 2));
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
        error_log('deleteFee failed: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode(["message" => "Something went wrong while voiding this receipt. Please retry."]);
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
    $categoryBreakdown = null;
    if (!empty($row["category_breakdown"])) {
        $decodedCb = json_decode($row["category_breakdown"], true);
        if (json_last_error() === JSON_ERROR_NONE && is_array($decodedCb)) {
            $categoryBreakdown = $decodedCb;
        }
    } elseif (is_array($receiptDetails) && isset($receiptDetails["categoryLines"]) && is_array($receiptDetails["categoryLines"])) {
        $categoryBreakdown = $receiptDetails["categoryLines"];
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
        "categoryBreakdown" => $categoryBreakdown,
        "balanceDueDate"    => !empty($row["balance_due_date"]) ? $row["balance_due_date"] : ($receiptDetails["balanceDueDate"] ?? null),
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
    ensureStudentInstallmentsTable($pdo);
    require_once __DIR__ . '/../helpers/FeeDuesCalculator.php';

    try {
        $result = computeCanonicalStudentDues($pdo);
        if ($returnArray) return $result;
        echo json_encode($result);
    } catch (Throwable $e) {
        if ($returnArray) throw $e;
        error_log('getDailyDueFeeReminders failed: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode(["message" => "Something went wrong while loading fee dues. Please retry."]);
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
