<?php
/**
 * LBSTIMN Admin Portal — Phase 4 Finance Opening-Installment & Receipt Gap Audit (DRY-RUN DEFAULT)
 *
 * SAFETY:
 *  - Strictly CLI-only (returns HTTP 403 over web).
 *  - Never changes existing fees.amount, fees.payment_date, or historical receipts.
 *  - Refuses writes unless invoked with:
 *      php php_backend/scripts/phase4_finance_dryrun.php --apply --backup-confirmed
 */

if (php_sapi_name() !== 'cli') {
    http_response_code(403);
    header('Content-Type: application/json');
    echo json_encode(['error' => 'CLI execution only.']);
    exit(1);
}

date_default_timezone_set('Asia/Kolkata');
$args = $argv ?? [];
$apply = in_array('--apply', $args, true);
$backupConfirmed = in_array('--backup-confirmed', $args, true);

if ($apply && !$backupConfirmed) {
    fwrite(STDERR, "REFUSED: --apply requires --backup-confirmed after a verified Hostinger MySQL backup.\n");
    exit(1);
}

require_once __DIR__ . '/../config.php';
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

echo "=== LBSTIMN PHASE 4 FINANCE DRY-RUN (" . ($apply ? "APPLY MODE" : "DRY-RUN ONLY — NO CHANGES") . ") ===\n\n";

// 1. Audit Receipt Number Gaps & Cancelled Receipts
echo "--- 1. RECEIPT NUMBER GAP AUDIT ---\n";
$receipts = $pdo->query("
    SELECT id, receipt_number, payment_date, amount, COALESCE(status, 'Completed') AS status, COALESCE(is_deleted, 0) AS is_deleted
    FROM fees
    WHERE receipt_number IS NOT NULL AND TRIM(receipt_number) <> ''
    ORDER BY receipt_number ASC
")->fetchAll(PDO::FETCH_ASSOC);

$byYear = [];
$cancelledCount = 0;
foreach ($receipts as $r) {
    if ((int)$r['is_deleted'] === 1 || strtolower($r['status']) === 'cancelled') {
        $cancelledCount++;
    }
    if (preg_match('/^LBSTI-(\d{4})-(\d+)$/', trim($r['receipt_number']), $m)) {
        $byYear[$m[1]][] = (int)$m[2];
    }
}
foreach ($byYear as $yr => $nums) {
    sort($nums);
    $gaps = [];
    for ($i = 1; $i < count($nums); $i++) {
        $prev = $nums[$i - 1];
        $curr = $nums[$i];
        if ($curr - $prev > 1) {
            $gaps[] = ($prev + 1) === ($curr - 1)
                ? (string)($prev + 1)
                : ($prev + 1) . '-' . ($curr - 1);
        }
    }
    echo "  Year {$yr}: " . count($nums) . " numbered receipts | min=" . $nums[0] . " max=" . end($nums) . " | gaps=" . (empty($gaps) ? 'none' : implode(', ', array_slice($gaps, 0, 30))) . "\n";
}
echo "  Cancelled/soft-deleted receipts preserved for audit: {$cancelledCount}\n\n";

// 2. Plan Opening Installments for active students with balance > 0 and 0 existing installments
echo "--- 2. OPENING INSTALLMENT MIGRATION PLAN ---\n";
$stuRows = $pdo->query("
    SELECT s.id, s.student_id, s.name, s.balance, s.status,
           (SELECT e.course FROM enrollments e WHERE e.student_id = s.student_id AND LOWER(COALESCE(e.status, 'active')) = 'active' ORDER BY e.id DESC LIMIT 1) AS active_course,
           (SELECT COUNT(*) FROM student_installments i WHERE LOWER(TRIM(i.student_id)) = LOWER(TRIM(s.student_id))) AS inst_count
    FROM students s
    WHERE LOWER(TRIM(COALESCE(s.status, 'active'))) = 'active'
      AND COALESCE(s.balance, 0) > 0
")->fetchAll(PDO::FETCH_ASSOC);

$planned = [];
$prevTotal = 0.0;
$plannedTotal = 0.0;
foreach ($stuRows as $s) {
    $bal = round((float)$s['balance'], 2);
    $prevTotal += $bal;
    if ((int)$s['inst_count'] > 0) {
        echo "  [SKIP - HAS SCHEDULE] {$s['student_id']} {$s['name']} bal=Rs. {$bal} ({$s['inst_count']} installments exist)\n";
        continue;
    }
    $planned[] = [
        'student_id' => $s['student_id'],
        'course' => $s['active_course'] ?: 'Opening Balance',
        'due_amount' => $bal,
        'due_date' => date('Y-m-d'),
        'label' => 'Opening balance',
    ];
    $plannedTotal += $bal;
    echo "  [INSERT] {$s['student_id']} {$s['name']} | Opening balance = Rs. {$bal} | course='{$s['active_course']}'\n";
}
echo "\n  Total active student balances reviewed: Rs. " . number_format($prevTotal, 2) . "\n";
echo "  New opening installments planned: " . count($planned) . " (sum Rs. " . number_format($plannedTotal, 2) . ")\n";

if (!$apply) {
    echo "\n=== DRY-RUN COMPLETE — 0 ROWS MODIFIED ===\n";
    exit(0);
}

$pdo->beginTransaction();
try {
    $ins = $pdo->prepare("
        INSERT INTO student_installments
            (student_id, installment_no, due_amount, paid_amount, due_date, status, label, notes, created_at)
        VALUES (?, 1, ?, 0, ?, 'Pending', 'Opening balance', 'Migrated opening balance (Phase 4)', NOW())
    ");
    foreach ($planned as $p) {
        $ins->execute([$p['student_id'], $p['due_amount'], $p['due_date']]);
    }
    $pdo->commit();
    echo "\n=== APPLY COMPLETE: Inserted " . count($planned) . " opening installment(s) ===\n";
} catch (Throwable $e) {
    $pdo->rollBack();
    fwrite(STDERR, "ROLLED BACK: " . $e->getMessage() . "\n");
    exit(1);
}
