<?php
require_once __DIR__ . '/FeeController.php';

function getReceipt($pdo, $id) {
    ensureFeesTable($pdo);
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);

    if (!$id || !ctype_digit((string)$id)) {
        http_response_code(400);
        echo json_encode(["message" => "A valid payment ID is required."]);
        return;
    }

    $stmt = $pdo->prepare("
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
        WHERE f.id = ?
        LIMIT 1
    ");
    $stmt->execute([(int)$id]);
    $payment = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$payment) {
        http_response_code(404);
        echo json_encode(["message" => "Payment record not found."]);
        return;
    }

    echo json_encode(normalizeFee($payment));
}

function issueReceipt($pdo, $body) {
    ensureFeesTable($pdo);
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);

    $paymentId = isset($body["paymentId"]) ? (int)$body["paymentId"] : 0;
    if ($paymentId <= 0) {
        http_response_code(400);
        echo json_encode(["message" => "A valid payment ID is required."]);
        return;
    }

    $stmt = $pdo->prepare("
        SELECT f.id, f.payment_date, f.receipt_number, f.transaction_id, f.student_id, f.enrollment_id, f.student_name,
               COALESCE(f.status, 'Paid') AS status, COALESCE(f.is_deleted, 0) AS is_deleted,
               s.student_id AS joined_student_id,
               s.name AS joined_student_name,
               s.phone AS joined_student_phone,
               s.alt_phone AS joined_student_alt_phone
        FROM fees f
        LEFT JOIN enrollments enr
          ON (f.enrollment_id IS NOT NULL AND f.enrollment_id <> '' AND UPPER(TRIM(f.enrollment_id)) <> 'BULK'
              AND LOWER(TRIM(enr.enrollment_id)) = LOWER(TRIM(f.enrollment_id)))
        LEFT JOIN students s
          ON LOWER(TRIM(s.student_id)) = LOWER(TRIM(COALESCE(NULLIF(TRIM(f.student_id), ''), enr.student_id)))
        WHERE f.id = ?
        LIMIT 1
    ");
    $stmt->execute([$paymentId]);
    $payment = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$payment) {
        http_response_code(404);
        echo json_encode(["message" => "Payment record not found."]);
        return;
    }
    if ((int)($payment["is_deleted"] ?? 0) === 1 || strtolower(trim((string)($payment["status"] ?? ""))) === "cancelled") {
        http_response_code(409);
        echo json_encode(["message" => "This payment receipt has been voided and cannot be re-issued."]);
        return;
    }

    $receiptNumber = trim((string)($payment["receipt_number"] ?? ""));
    if ($receiptNumber === "") {
        $paymentYear = !empty($payment["payment_date"]) && preg_match('/^\d{4}/', $payment["payment_date"], $matches)
            ? (int)$matches[0]
            : (int)date("Y");

        $pdo->exec("CREATE TABLE IF NOT EXISTS `receipt_sequences` (
            `receipt_year` SMALLINT UNSIGNED NOT NULL,
            `last_number` INT UNSIGNED NOT NULL DEFAULT 0,
            `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (`receipt_year`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        $pdo->beginTransaction();
        try {
            $lockFee = $pdo->prepare("SELECT receipt_number FROM fees WHERE id = ? FOR UPDATE");
            $lockFee->execute([$paymentId]);
            $currentRec = trim((string)($lockFee->fetchColumn() ?: ""));

            if ($currentRec !== "") {
                $receiptNumber = $currentRec;
            } else {
                $seqRow = $pdo->prepare("SELECT last_number FROM receipt_sequences WHERE receipt_year = ? FOR UPDATE");
                $seqRow->execute([$paymentYear]);
                $lastNum = $seqRow->fetchColumn();
                if ($lastNum === false) {
                    $maxStmt = $pdo->prepare("
                        SELECT MAX(CAST(SUBSTRING_INDEX(receipt_number, '-', -1) AS UNSIGNED))
                        FROM fees
                        WHERE receipt_number LIKE ?
                    ");
                    $maxStmt->execute(["LBSTI-{$paymentYear}-%"]);
                    $lastNum = (int)($maxStmt->fetchColumn() ?: 0);
                    $pdo->prepare("INSERT INTO receipt_sequences (receipt_year, last_number) VALUES (?, ?)")
                        ->execute([$paymentYear, $lastNum]);
                } else {
                    $lastNum = (int)$lastNum;
                }

                $nextNum = $lastNum + 1;
                $receiptNumber = "LBSTI-" . $paymentYear . "-" . str_pad((string)$nextNum, 6, "0", STR_PAD_LEFT);
                $pdo->prepare("UPDATE receipt_sequences SET last_number = ? WHERE receipt_year = ?")
                    ->execute([$nextNum, $paymentYear]);
                $pdo->prepare("UPDATE fees SET receipt_number = ? WHERE id = ?")
                    ->execute([$receiptNumber, $paymentId]);
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            http_response_code(500);
            echo json_encode(["message" => "Failed to allocate sequential receipt number: " . $e->getMessage()]);
            return;
        }
    }

    if ($receiptNumber === "") {
        http_response_code(500);
        echo json_encode(["message" => "The receipt number could not be saved."]);
        return;
    }

    $resolvedStudentId = trim((string)($payment["joined_student_id"] ?? ($payment["student_id"] ?? "")));
    $resolvedPhone = trim((string)($payment["joined_student_phone"] ?? ""));
    $resolvedAltPhone = trim((string)($payment["joined_student_alt_phone"] ?? ""));
    $resolvedName = trim((string)($payment["joined_student_name"] ?? ($payment["student_name"] ?? "")));

    echo json_encode([
        "ok" => true,
        "paymentId" => $paymentId,
        "receiptNumber" => $receiptNumber,
        "transactionId" => $payment["transaction_id"] ?? "",
        "studentId" => $resolvedStudentId,
        "studentPhone" => $resolvedPhone,
        "studentAltPhone" => $resolvedAltPhone,
        "studentName" => $resolvedName
    ]);
}

function getReceiptSequenceAudit($pdo) {
    ensureFeesTable($pdo);
    $rows = $pdo->query("
        SELECT id, receipt_number, payment_date, amount, COALESCE(status, 'Completed') AS status,
               COALESCE(is_deleted, 0) AS is_deleted, cancelled_at, cancelled_by, cancelled_reason
        FROM fees
        WHERE receipt_number IS NOT NULL AND TRIM(receipt_number) <> ''
        ORDER BY receipt_number ASC
    ")->fetchAll(PDO::FETCH_ASSOC);

    $byYear = [];
    $cancelled = [];
    foreach ($rows as $r) {
        if ((int)$r['is_deleted'] === 1 || strtolower($r['status']) === 'cancelled') {
            $cancelled[] = [
                'id' => (int)$r['id'],
                'receiptNumber' => $r['receipt_number'],
                'amount' => (float)$r['amount'],
                'paymentDate' => $r['payment_date'],
                'cancelledAt' => $r['cancelled_at'],
                'cancelledBy' => $r['cancelled_by'],
                'cancelledReason' => $r['cancelled_reason']
            ];
        }
        if (preg_match('/^LBSTI-(\d{4})-(\d+)$/', trim($r['receipt_number']), $m)) {
            $byYear[$m[1]][] = (int)$m[2];
        }
    }

    $years = [];
    foreach ($byYear as $yr => $nums) {
        sort($nums);
        $gaps = [];
        for ($i = 1; $i < count($nums); $i++) {
            $prev = $nums[$i - 1];
            $curr = $nums[$i];
            if ($curr - $prev > 1) {
                $gaps[] = ($prev + 1) === ($curr - 1) ? (string)($prev + 1) : ($prev + 1) . '-' . ($curr - 1);
            }
        }
        $years[] = [
            'year' => $yr,
            'count' => count($nums),
            'min' => $nums[0],
            'max' => end($nums),
            'gapCount' => count($gaps),
            'gaps' => $gaps
        ];
    }

    echo json_encode([
        'years' => $years,
        'cancelledCount' => count($cancelled),
        'cancelledReceipts' => $cancelled
    ]);
}
