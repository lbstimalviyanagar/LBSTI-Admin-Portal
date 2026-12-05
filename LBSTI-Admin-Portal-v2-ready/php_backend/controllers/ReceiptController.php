<?php
require_once __DIR__ . '/FeeController.php';

function getReceipt($pdo, $id) {
    ensureFeesTable($pdo);

    if (!$id || !ctype_digit((string)$id)) {
        http_response_code(400);
        echo json_encode(["message" => "A valid payment ID is required."]);
        return;
    }

    $stmt = $pdo->prepare("SELECT * FROM fees WHERE id = ?");
    $stmt->execute([(int)$id]);
    $payment = $stmt->fetch();
    if (!$payment) {
        http_response_code(404);
        echo json_encode(["message" => "Payment record not found."]);
        return;
    }

    echo json_encode(normalizeFee($payment));
}

function issueReceipt($pdo, $body) {
    ensureFeesTable($pdo);

    $paymentId = isset($body["paymentId"]) ? (int)$body["paymentId"] : 0;
    if ($paymentId <= 0) {
        http_response_code(400);
        echo json_encode(["message" => "A valid payment ID is required."]);
        return;
    }

    $stmt = $pdo->prepare("SELECT id, payment_date, receipt_number, transaction_id FROM fees WHERE id = ?");
    $stmt->execute([$paymentId]);
    $payment = $stmt->fetch();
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

        $stmt = $pdo->prepare("SELECT receipt_number, transaction_id FROM fees WHERE id = ?");
        $stmt->execute([$paymentId]);
        $issued = $stmt->fetch();
        $receiptNumber = trim((string)($issued["receipt_number"] ?? ""));
        $payment["transaction_id"] = $issued["transaction_id"] ?? $payment["transaction_id"];
    }

    if ($receiptNumber === "") {
        http_response_code(500);
        echo json_encode(["message" => "The receipt number could not be saved."]);
        return;
    }

    echo json_encode([
        "ok" => true,
        "paymentId" => $paymentId,
        "receiptNumber" => $receiptNumber,
        "transactionId" => $payment["transaction_id"] ?? ""
    ]);
}
