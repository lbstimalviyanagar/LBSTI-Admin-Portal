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

    $receiptNumber = trim((string)($payment["receipt_number"] ?? ""));
    if ($receiptNumber === "") {
        $paymentYear = !empty($payment["payment_date"]) && preg_match('/^\d{4}/', $payment["payment_date"], $matches)
            ? $matches[0]
            : date("Y");
        $receiptNumber = "LBSTI-" . $paymentYear . "-" . str_pad((string)$paymentId, 6, "0", STR_PAD_LEFT);

        $update = $pdo->prepare(
            "UPDATE fees SET receipt_number = ? WHERE id = ? AND (receipt_number IS NULL OR TRIM(receipt_number) = '')"
        );
        $update->execute([$receiptNumber, $paymentId]);

        $recheck = $pdo->prepare("SELECT receipt_number, transaction_id FROM fees WHERE id = ?");
        $recheck->execute([$paymentId]);
        $issued = $recheck->fetch(PDO::FETCH_ASSOC);
        $receiptNumber = trim((string)($issued["receipt_number"] ?? ""));
        $payment["transaction_id"] = $issued["transaction_id"] ?? $payment["transaction_id"];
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
