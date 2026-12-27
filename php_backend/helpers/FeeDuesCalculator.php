<?php
/**
 * Single Shared Canonical Fee Dues & FIFO Installment Matching Engine (Issue 4)
 *
 * Rules:
 * 1. Fee Due / Overdue = ONLY unpaid/partially-paid installments with due_date <= today (IST).
 *    Future installments (due_date > today) are strictly Upcoming (never Due or Overdue).
 * 2. Paid registration/enrolment fees never appear as recurring tuition due.
 * 3. Payments allocate to the explicit installmentId if provided, otherwise oldest unpaid
 *    installment first (FIFO), supporting partial payments.
 * 4. Active students with balance > 0 and NO installment schedule are separated into
 *    `scheduleNotSet` — never mixed into Due/Overdue with a guessed due date.
 * 5. Dropped / Completed / Inactive students are excluded from active dues and reported
 *    separately under `nonActiveCount` / `nonActiveTotal`.
 * 6. Students with total_fees = 0, balance = 0, and 0 active payments are labeled `feeNotSet`,
 *    never Overdue or Settled.
 */

function extractTuitionAmountFromFee(array $feeRow): float {
    $totalAmt = max(0.0, (float)($feeRow['amount'] ?? 0));
    if ($totalAmt <= 0) return 0.0;

    // Block C Manual Slip: ONLY 'Course Fee' paidNow counts toward tuition balance & installments
    $rawBreakdown = $feeRow['category_breakdown'] ?? null;
    $breakdown = is_array($rawBreakdown)
        ? $rawBreakdown
        : (is_string($rawBreakdown) && $rawBreakdown !== '' ? json_decode($rawBreakdown, true) : null);
    if (!is_array($breakdown)) {
        $rawDetailsCheck = $feeRow['receipt_details'] ?? null;
        $decCheck = is_array($rawDetailsCheck)
            ? $rawDetailsCheck
            : (is_string($rawDetailsCheck) && $rawDetailsCheck !== '' ? json_decode($rawDetailsCheck, true) : null);
        if (is_array($decCheck) && isset($decCheck['categoryLines']) && is_array($decCheck['categoryLines'])) {
            $breakdown = $decCheck['categoryLines'];
        }
    }
    if (is_array($breakdown) && !empty($breakdown)) {
        $courseFeePaid = 0.0;
        foreach ($breakdown as $line) {
            if (!is_array($line)) continue;
            $catKey = strtolower(trim((string)($line['key'] ?? '')));
            $catName = strtolower(trim((string)($line['category'] ?? '')));
            if ($catKey === 'coursefee' || $catName === 'course fee') {
                $courseFeePaid += max(0.0, (float)($line['paidNow'] ?? ($line['paid_amount'] ?? 0)));
            }
        }
        return round($courseFeePaid, 2);
    }

    $rawDetails = $feeRow['receipt_details'] ?? null;
    $details = is_array($rawDetails) ? $rawDetails : (is_string($rawDetails) && $rawDetails !== '' ? json_decode($rawDetails, true) : null);
    if (is_array($details) && isset($details['items']) && is_array($details['items'])) {
        $regKeys = ['registrationfee', 'enrollmentfee', 'admissionfee', 'regfee'];
        $regTotal = 0.0;
        $otherTotal = 0.0;
        foreach ($details['items'] as $itemKey => $breakdown) {
            if (!is_array($breakdown)) continue;
            $sum = (float)($breakdown['cash'] ?? 0) + (float)($breakdown['cheque'] ?? 0) + (float)($breakdown['online'] ?? 0);
            if ($sum <= 0) continue;
            $normKey = strtolower(preg_replace('/[^a-z]/i', '', (string)$itemKey));
            if (in_array($normKey, $regKeys, true)) {
                $regTotal += $sum;
            } else {
                $otherTotal += $sum;
            }
        }
        // Only subtract registration/enrollment fee when tuition/other items are also broken out
        if ($regTotal > 0 && $otherTotal > 0) {
            return round($otherTotal, 2);
        }
    }

    // Check pure registration/enrolment fee note
    $othersDesc = strtolower(trim((string)($feeRow['others_description'] ?? '')));
    if ($othersDesc !== '' && preg_match('/^(registration|enrol(l)?ment|admission)\s*(fee)?$/i', $othersDesc)) {
        return 0.0;
    }

    return round($totalAmt, 2);
}

/**
 * Allocates a payment to an explicit installment (if passed) or FIFO oldest-unpaid installments.
 * Supports partial installment payments cleanly.
 */
function allocatePaymentToInstallmentsFifo(
    PDO $pdo,
    string $studentId,
    float $paymentAmount,
    string $paymentDate,
    string $receiptRef,
    int $explicitInstallmentId = 0,
    ?string $todayStr = null
): array {
    if ($todayStr === null) {
        date_default_timezone_set('Asia/Kolkata');
        $todayStr = date('Y-m-d');
    }
    $remaining = round(max(0.0, $paymentAmount), 2);
    $studentId = trim($studentId);
    if ($remaining <= 0 || $studentId === '') {
        return ['allocated' => 0.0, 'remainingUnallocated' => $remaining, 'updatedInstallmentIds' => []];
    }

    $updatedIds = [];
    $allocated = 0.0;

    if ($explicitInstallmentId > 0) {
        $stmt = $pdo->prepare("SELECT * FROM student_installments WHERE id = ? LIMIT 1");
        $stmt->execute([$explicitInstallmentId]);
        $inst = $stmt->fetch(PDO::FETCH_ASSOC);
        if ($inst && strcasecmp(trim((string)$inst['status']), 'Paid') !== 0) {
            $dueAmt = (float)($inst['due_amount'] ?? 0);
            $prevPaid = (float)($inst['paid_amount'] ?? 0);
            $owed = max(0.0, round($dueAmt - $prevPaid, 2));
            $take = min($remaining, $owed > 0 ? $owed : $remaining);
            $newPaid = round($prevPaid + $take, 2);
            $isNowPaid = $newPaid >= ($dueAmt - 0.01);
            $nextStatus = $isNowPaid ? 'Paid' : (($inst['due_date'] ?? '') < $todayStr ? 'Overdue' : 'Pending');

            $pdo->prepare("
                UPDATE student_installments
                SET status = ?, paid_amount = ?, paid_date = ?, receipt_ref = COALESCE(NULLIF(receipt_ref, ''), ?)
                WHERE id = ?
            ")->execute([$nextStatus, $isNowPaid ? $dueAmt : $newPaid, $paymentDate, $receiptRef, $explicitInstallmentId]);
            $updatedIds[] = $explicitInstallmentId;
            $allocated += $take;
            $remaining = round($remaining - $take, 2);
        }
        return ['allocated' => round($allocated, 2), 'remainingUnallocated' => $remaining, 'updatedInstallmentIds' => $updatedIds];
    }

    // FIFO: oldest unpaid/partially-paid installment first
    $stmt = $pdo->prepare("
        SELECT * FROM student_installments
        WHERE student_id = ?
          AND status <> 'Paid'
        ORDER BY due_date ASC, installment_no ASC, id ASC
    ");
    $stmt->execute([$studentId]);
    $unpaidRows = $stmt->fetchAll(PDO::FETCH_ASSOC);

    $upd = $pdo->prepare("
        UPDATE student_installments
        SET status = ?, paid_amount = ?, paid_date = ?, receipt_ref = COALESCE(NULLIF(receipt_ref, ''), ?)
        WHERE id = ?
    ");

    foreach ($unpaidRows as $inst) {
        if ($remaining <= 0.009) break;
        $dueAmt = (float)($inst['due_amount'] ?? 0);
        $prevPaid = (float)($inst['paid_amount'] ?? 0);
        $owed = max(0.0, round($dueAmt - $prevPaid, 2));
        if ($owed <= 0) continue;

        $take = min($remaining, $owed);
        $newPaid = round($prevPaid + $take, 2);
        $isNowPaid = $newPaid >= ($dueAmt - 0.01);
        $nextStatus = $isNowPaid ? 'Paid' : (($inst['due_date'] ?? '') < $todayStr ? 'Overdue' : 'Pending');

        $upd->execute([$nextStatus, $isNowPaid ? $dueAmt : $newPaid, $paymentDate, $receiptRef, (int)$inst['id']]);
        $updatedIds[] = (int)$inst['id'];
        $allocated += $take;
        $remaining = round($remaining - $take, 2);
    }

    return ['allocated' => round($allocated, 2), 'remainingUnallocated' => $remaining, 'updatedInstallmentIds' => $updatedIds];
}

/**
 * Pure computation helper (also easy to mirror & unit-test in JS).
 */
function computeStudentInstallmentDues(array $installments, float $activeTuitionPaid, string $todayStr): array {
    // Sort oldest due_date first
    usort($installments, function ($a, $b) {
        $cmp = strcmp((string)($a['due_date'] ?? ''), (string)($b['due_date'] ?? ''));
        if ($cmp !== 0) return $cmp;
        return ((int)($a['installment_no'] ?? 0)) <=> ((int)($b['installment_no'] ?? 0));
    });

    // Determine unlinked historical tuition paid (safety net for pre-FIFO payments)
    $linkedPaidSum = 0.0;
    foreach ($installments as $inst) {
        $isPaid = strcasecmp(trim((string)($inst['status'] ?? '')), 'Paid') === 0;
        $paidVal = (float)($inst['paid_amount'] ?? 0);
        if ($isPaid && $paidVal <= 0) {
            $paidVal = (float)($inst['due_amount'] ?? 0);
        }
        $linkedPaidSum += max(0.0, $paidVal);
    }
    $virtualCredit = max(0.0, round($activeTuitionPaid - $linkedPaidSum, 2));

    $overdue = [];
    $dueToday = [];
    $dueSoon = [];
    $upcoming = [];
    $totalDueNow = 0.0;
    $tz = new DateTimeZone('Asia/Kolkata');
    $todayDt = new DateTime($todayStr, $tz);

    foreach ($installments as $inst) {
        $dueAmt = round((float)($inst['due_amount'] ?? 0), 2);
        $isPaid = strcasecmp(trim((string)($inst['status'] ?? '')), 'Paid') === 0;
        $paidAmt = $isPaid && (float)($inst['paid_amount'] ?? 0) <= 0 ? $dueAmt : round((float)($inst['paid_amount'] ?? 0), 2);
        $owed = max(0.0, round($dueAmt - $paidAmt, 2));

        // Apply any unlinked historical tuition payment oldest-first (FIFO)
        if ($owed > 0 && $virtualCredit > 0) {
            $applied = min($owed, $virtualCredit);
            $owed = round($owed - $applied, 2);
            $paidAmt = round($paidAmt + $applied, 2);
            $virtualCredit = round($virtualCredit - $applied, 2);
        }

        if ($owed <= 0.01) continue; // Fully paid

        $dueDateStr = substr(trim((string)($inst['due_date'] ?? '')), 0, 10);
        $daysLeft = null;
        if ($dueDateStr !== '') {
            try {
                $dDt = new DateTime($dueDateStr, $tz);
                $daysLeft = (int)$todayDt->diff($dDt)->format('%r%a');
            } catch (Exception $e) {}
        }

        $rowOut = [
            'installment' => $inst,
            'dueDate' => $dueDateStr,
            'daysLeft' => $daysLeft,
            'dueAmount' => $dueAmt,
            'paidAmount' => $paidAmt,
            'amountDue' => $owed
        ];

        if ($daysLeft !== null && $daysLeft < 0) {
            $overdue[] = $rowOut;
            $totalDueNow += $owed;
        } elseif ($daysLeft === 0) {
            $dueToday[] = $rowOut;
            $totalDueNow += $owed;
        } elseif ($daysLeft !== null && $daysLeft <= 3) {
            $dueSoon[] = $rowOut;
        } else {
            $upcoming[] = $rowOut;
        }
    }

    return [
        'overdue' => $overdue,
        'dueToday' => $dueToday,
        'dueSoon' => $dueSoon,
        'upcoming' => $upcoming,
        'totalDueNow' => round($totalDueNow, 2)
    ];
}

function computeCanonicalStudentDues(PDO $pdo, ?string $todayStr = null): array {
    date_default_timezone_set('Asia/Kolkata');
    if ($todayStr === null) $todayStr = date('Y-m-d');
    $curYm = substr($todayStr, 0, 7);

    // 1. Active students
    $stuStmt = $pdo->query("
        SELECT id, student_id, name, phone, alt_phone, email, status, total_fees, balance, created_at
        FROM students
        WHERE LOWER(TRIM(COALESCE(status, 'Active'))) = 'active'
        ORDER BY name ASC
    ");
    $activeStudents = $stuStmt->fetchAll(PDO::FETCH_ASSOC);

    // 2. Non-active students holding balance > 0 (report only; excluded from active dues)
    $nonActRow = $pdo->query("
        SELECT COUNT(*) AS cnt, COALESCE(SUM(balance), 0) AS total_bal
        FROM students
        WHERE LOWER(TRIM(COALESCE(status, 'Active'))) <> 'active'
          AND COALESCE(balance, 0) > 0
    ")->fetch(PDO::FETCH_ASSOC) ?: ['cnt' => 0, 'total_bal' => 0];

    // 3. Active enrollments metadata
    $enrBySid = [];
    try {
        $enrStmt = $pdo->query("
            SELECT e.id AS enrollment_record_id, e.enrollment_id, e.student_id, e.course, e.doa,
                   e.balance, e.fee_due, COALESCE(e.fee_completed, 0) AS fee_completed,
                   e.fee_completed_at, e.fee_completed_by, e.fee_completed_note,
                   COALESCE(a.batch_time, b.batch_time) AS batch_time,
                   COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, NULLIF(TRIM(bu.full_name), ''), bu.username) AS faculty_name
            FROM enrollments e
            LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
            LEFT JOIN portal_users u ON u.id = a.faculty_id
            LEFT JOIN institute_batches b ON b.id = e.batch_id
            LEFT JOIN portal_users bu ON bu.id = b.instructor_id
            WHERE LOWER(TRIM(COALESCE(e.status, 'Active'))) = 'active'
            ORDER BY e.id DESC
        ");
        while ($er = $enrStmt->fetch(PDO::FETCH_ASSOC)) {
            $k = strtolower(trim((string)($er['student_id'] ?? '')));
            if ($k !== '') $enrBySid[$k][] = $er;
        }
    } catch (Exception $e) {}

    // 4. Active (non-voided) payments indexed by student_id and enquiry_id
    $paidBySid = [];
    $tuitionPaidBySid = [];
    $lastPayBySid = [];
    $sidByRecordId = [];
    foreach ($activeStudents as $s) {
        $sidByRecordId[(int)$s['id']] = strtolower(trim((string)$s['student_id']));
    }
    try {
        $feeStmt = $pdo->query("
            SELECT id, enquiry_id, student_id, amount, payment_date, others_description, receipt_details, category_breakdown
            FROM fees
            WHERE COALESCE(is_deleted, 0) = 0
              AND (status IS NULL OR LOWER(status) <> 'cancelled')
            ORDER BY payment_date DESC, id DESC
        ");
        while ($fr = $feeStmt->fetch(PDO::FETCH_ASSOC)) {
            $k = strtolower(trim((string)($fr['student_id'] ?? '')));
            if ($k === '' && !empty($fr['enquiry_id'])) {
                $k = $sidByRecordId[(int)$fr['enquiry_id']] ?? '';
            }
            if ($k === '') continue;
            $amt = (float)($fr['amount'] ?? 0);
            $tuitionAmt = extractTuitionAmountFromFee($fr);
            $paidBySid[$k] = ($paidBySid[$k] ?? 0.0) + $amt;
            $tuitionPaidBySid[$k] = ($tuitionPaidBySid[$k] ?? 0.0) + $tuitionAmt;
            if (!isset($lastPayBySid[$k])) {
                $lastPayBySid[$k] = ['date' => (string)($fr['payment_date'] ?? ''), 'amount' => $amt];
            }
        }
    } catch (Exception $e) {}

    // 5. Installment schedules grouped by student_id
    $instBySid = [];
    try {
        $instStmt = $pdo->query("
            SELECT * FROM student_installments
            ORDER BY due_date ASC, installment_no ASC, id ASC
        ");
        while ($ir = $instStmt->fetch(PDO::FETCH_ASSOC)) {
            $k = strtolower(trim((string)($ir['student_id'] ?? '')));
            if ($k !== '') $instBySid[$k][] = $ir;
        }
    } catch (Exception $e) {}

    // 5b. Block C Manual Slip category balances (only unpaid, non-voided, active fee)
    $catBalBySid = [];
    try {
        $cbStmt = $pdo->query("
            SELECT pcb.*, f.receipt_number, f.course AS fee_course
            FROM payment_category_balances pcb
            INNER JOIN fees f ON f.id = pcb.fee_id
            WHERE pcb.status NOT IN ('Paid', 'Voided')
              AND pcb.balance_amount > 0
              AND COALESCE(f.is_deleted, 0) = 0
              AND (f.status IS NULL OR LOWER(f.status) <> 'cancelled')
            ORDER BY pcb.balance_due_date ASC, pcb.id ASC
        ");
        while ($cbr = $cbStmt->fetch(PDO::FETCH_ASSOC)) {
            $k = strtolower(trim((string)($cbr['student_id'] ?? '')));
            if ($k !== '') $catBalBySid[$k][] = $cbr;
        }
    } catch (Exception $e) {}

    $overdue = [];
    $dueToday = [];
    $dueSoon = [];
    $upcoming = [];
    $scheduleNotSet = [];
    $feeCompleted = [];
    $feeNotSetCount = 0;
    $settledCount = 0;
    $totalDueAmount = 0.0;
    $scheduleNotSetTotal = 0.0;

    $tz = new DateTimeZone('Asia/Kolkata');
    $todayDt = new DateTime($todayStr, $tz);

    foreach ($activeStudents as $s) {
        $sid = trim((string)$s['student_id']);
        $k = strtolower($sid);
        $enrs = $enrBySid[$k] ?? [];
        $primaryEnr = $enrs[0] ?? null;
        $courseName = $primaryEnr['course'] ?? 'Course';
        $allEnrDone = !empty($enrs) && count(array_filter($enrs, fn($e) => (int)($e['fee_completed'] ?? 0) === 1)) >= count($enrs);
        $activePaid = round((float)($paidBySid[$k] ?? 0.0), 2);
        $tuitionPaid = round((float)($tuitionPaidBySid[$k] ?? 0.0), 2);
        $lastPay = $lastPayBySid[$k] ?? null;
        $stuBal = max(0.0, (float)($s['balance'] ?? 0));
        $totalFees = max(0.0, (float)($s['total_fees'] ?? 0));
        $insts = $instBySid[$k] ?? [];
        $catBals = $catBalBySid[$k] ?? [];
        $hasCourseFeeCatBal = false;
        $hasOpenCatBal = false;

        // Track unpaid manual-slip category balances strictly by balance_due_date <= today
        foreach ($catBals as $cb) {
            $catLabel = trim((string)($cb['category'] ?? 'Fee'));
            $isCourseCat = strcasecmp($catLabel, 'Course Fee') === 0;
            // Prevent double-counting Course Fee when structured installments exist
            if ($isCourseCat && !empty($insts)) {
                continue;
            }
            $cbBal = round((float)($cb['balance_amount'] ?? 0), 2);
            if ($cbBal <= 0.01) continue;
            if ($isCourseCat) $hasCourseFeeCatBal = true;
            $hasOpenCatBal = true;

            $dueDateStr = substr(trim((string)($cb['balance_due_date'] ?? '')), 0, 10);
            if ($dueDateStr === '') continue; // No due date = never guess Due/Overdue
            $daysLeft = null;
            try {
                $dDt = new DateTime($dueDateStr, $tz);
                $daysLeft = (int)$todayDt->diff($dDt)->format('%r%a');
            } catch (Exception $e) {}

            $urgency = ($daysLeft !== null && $daysLeft < 0)
                ? 'overdue'
                : (($daysLeft === 0) ? 'due_today' : (($daysLeft !== null && $daysLeft <= 3) ? 'due_soon' : 'upcoming'));

            $dueHuman = date('d M Y', strtotime($dueDateStr));
            $amtStr = number_format($cbBal, 0);
            $courseLbl = trim((string)($cb['fee_course'] ?? '')) ?: $courseName;
            $rowOut = [
                'sourceType' => 'category_balance',
                'categoryBalanceId' => (int)($cb['id'] ?? 0),
                'category' => $catLabel,
                'feeId' => (int)($cb['fee_id'] ?? 0),
                'receiptNumber' => $cb['receipt_number'] ?? null,
                'studentRecordId' => (int)$s['id'],
                'studentId' => $sid,
                'enrollmentId' => $cb['enrollment_id'] ?? ($primaryEnr['enrollment_id'] ?? ''),
                'studentName' => $s['name'],
                'phone' => $s['phone'] ?? '',
                'altPhone' => $s['alt_phone'] ?? '',
                'email' => $s['email'] ?? '',
                'course' => $courseLbl,
                'dueDate' => $dueDateStr,
                'daysLeft' => $daysLeft,
                'slotLabel' => $catLabel . ' Balance',
                'urgency' => $urgency,
                'balance' => $cbBal,
                'amountDue' => $cbBal,
                'totalFees' => $totalFees,
                'lastPaymentDate' => $lastPay ? $lastPay['date'] : null,
                'lastPaymentAmount' => $lastPay ? $lastPay['amount'] : null,
                'facultyName' => $primaryEnr['faculty_name'] ?? '',
                'batchTime' => $primaryEnr['batch_time'] ?? '',
                'feeCompleted' => false,
                'whatsappMessage' => "Hello {$s['name']}, gentle reminder from LBSTI Malviya Nagar: {$catLabel} balance of Rs. {$amtStr} for {$courseLbl} is due on {$dueHuman}. Kindly clear it on time. Thank you!"
            ];

            if ($urgency === 'overdue') {
                $overdue[] = $rowOut;
                $totalDueAmount += $cbBal;
            } elseif ($urgency === 'due_today') {
                $dueToday[] = $rowOut;
                $totalDueAmount += $cbBal;
            } elseif ($urgency === 'due_soon') {
                $dueSoon[] = $rowOut;
            } else {
                $upcoming[] = $rowOut;
            }
        }

        if ($allEnrDone && empty($insts) && !$hasOpenCatBal) {
            $feeCompleted[] = [
                'studentRecordId' => (int)$s['id'],
                'studentId' => $sid,
                'enrollmentId' => $primaryEnr['enrollment_id'] ?? '',
                'studentName' => $s['name'],
                'phone' => $s['phone'] ?? '',
                'altPhone' => $s['alt_phone'] ?? '',
                'email' => $s['email'] ?? '',
                'course' => $courseName,
                'dueDate' => !empty($primaryEnr['fee_completed_at']) ? substr((string)$primaryEnr['fee_completed_at'], 0, 10) : $todayStr,
                'daysLeft' => 0,
                'slotLabel' => 'Fee Completed',
                'urgency' => 'fee_completed',
                'balance' => 0,
                'amountDue' => 0,
                'totalFees' => $totalFees,
                'lastPaymentDate' => $lastPay ? $lastPay['date'] : null,
                'lastPaymentAmount' => $lastPay ? $lastPay['amount'] : null,
                'facultyName' => $primaryEnr['faculty_name'] ?? '',
                'batchTime' => $primaryEnr['batch_time'] ?? '',
                'feeCompleted' => true,
                'feeCompletedBy' => $primaryEnr['fee_completed_by'] ?? null,
                'whatsappMessage' => ''
            ];
            $settledCount++;
            continue;
        }

        // Case A: Student has structured installment schedule (ONLY schedule due_date <= today is Due/Overdue!)
        if (!empty($insts)) {
            $calc = computeStudentInstallmentDues($insts, $tuitionPaid, $todayStr);
            $makeRow = function (array $item, string $urgency) use ($s, $sid, $primaryEnr, $courseName, $totalFees, $lastPay) {
                $inst = $item['installment'];
                $instNo = (int)($inst['installment_no'] ?? 1);
                $dueHuman = $item['dueDate'] ? date('d M Y', strtotime($item['dueDate'])) : 'soon';
                $amtStr = number_format($item['amountDue'], 0);
                $courseLbl = trim((string)($inst['course'] ?? '')) ?: $courseName;
                $waMsg = "Hello {$s['name']}, this is a fee reminder from LBSTI Malviya Nagar for {$courseLbl}. Installment #{$instNo} remaining balance Rs. {$amtStr} is due on {$dueHuman}. Kindly pay on time. Thank you!";
                return [
                    'sourceType' => 'installment',
                    'installmentId' => (int)($inst['id'] ?? 0),
                    'installmentNo' => $instNo,
                    'studentRecordId' => (int)$s['id'],
                    'studentId' => $sid,
                    'enrollmentId' => $inst['enrollment_id'] ?? ($primaryEnr['enrollment_id'] ?? ''),
                    'studentName' => $s['name'],
                    'phone' => $s['phone'] ?? '',
                    'altPhone' => $s['alt_phone'] ?? '',
                    'email' => $s['email'] ?? '',
                    'course' => $courseLbl,
                    'dueDate' => $item['dueDate'],
                    'daysLeft' => $item['daysLeft'],
                    'slotLabel' => "Installment #{$instNo}" . ($item['paidAmount'] > 0 ? " (₹" . number_format($item['paidAmount'], 0) . " paid)" : ''),
                    'urgency' => $urgency,
                    'balance' => $item['amountDue'],
                    'amountDue' => $item['amountDue'],
                    'totalFees' => $totalFees,
                    'lastPaymentDate' => $lastPay ? $lastPay['date'] : null,
                    'lastPaymentAmount' => $lastPay ? $lastPay['amount'] : null,
                    'facultyName' => $primaryEnr['faculty_name'] ?? '',
                    'batchTime' => $primaryEnr['batch_time'] ?? '',
                    'feeCompleted' => false,
                    'whatsappMessage' => $waMsg
                ];
            };

            foreach ($calc['overdue'] as $it) {
                $overdue[] = $makeRow($it, 'overdue');
                $totalDueAmount += $it['amountDue'];
            }
            foreach ($calc['dueToday'] as $it) {
                $dueToday[] = $makeRow($it, 'due_today');
                $totalDueAmount += $it['amountDue'];
            }
            foreach ($calc['dueSoon'] as $it) {
                $dueSoon[] = $makeRow($it, 'due_soon');
            }
            foreach ($calc['upcoming'] as $it) {
                $upcoming[] = $makeRow($it, 'upcoming');
            }
            if (empty($calc['overdue']) && empty($calc['dueToday']) && empty($calc['dueSoon']) && empty($calc['upcoming'])) {
                $settledCount++;
            }
            continue;
        }

        // Case B: Student has NO installment schedule
        if ($hasCourseFeeCatBal) {
            // Course Fee balance is already tracked with a real Balance Due Date via Manual Slip category balances
            continue;
        }
        if ($stuBal > 0) {
            $scheduleNotSet[] = [
                'sourceType' => 'schedule_not_set',
                'studentRecordId' => (int)$s['id'],
                'studentId' => $sid,
                'enrollmentId' => $primaryEnr['enrollment_id'] ?? '',
                'studentName' => $s['name'],
                'phone' => $s['phone'] ?? '',
                'altPhone' => $s['alt_phone'] ?? '',
                'email' => $s['email'] ?? '',
                'course' => $courseName,
                'dueDate' => null,
                'daysLeft' => null,
                'slotLabel' => 'Schedule not set',
                'urgency' => 'schedule_not_set',
                'balance' => $stuBal,
                'amountDue' => $stuBal,
                'totalFees' => $totalFees,
                'lastPaymentDate' => $lastPay ? $lastPay['date'] : null,
                'lastPaymentAmount' => $lastPay ? $lastPay['amount'] : null,
                'facultyName' => $primaryEnr['faculty_name'] ?? '',
                'batchTime' => $primaryEnr['batch_time'] ?? '',
                'feeCompleted' => false,
                'whatsappMessage' => "Hello {$s['name']}, your pending balance for {$courseName} is Rs. " . number_format($stuBal, 0) . ". Please contact LBSTI Malviya Nagar office for your installment schedule. Thank you!"
            ];
            $scheduleNotSetTotal += $stuBal;
        } elseif ($totalFees <= 0 && $activePaid <= 0) {
            $feeNotSetCount++;
        } else {
            $settledCount++;
        }
    }

    // Unique active students with due now (overdue + dueToday)
    $dueStudentIds = [];
    foreach (array_merge($overdue, $dueToday) as $row) {
        $dueStudentIds[strtolower($row['studentId'])] = true;
    }

    return [
        'date' => $todayStr,
        'month' => $curYm,
        'summary' => [
            'dueTodayCount' => count($dueToday),
            'overdueCount' => count($overdue),
            'dueSoonCount' => count($dueSoon),
            'upcomingCount' => count($upcoming),
            'scheduleNotSetCount' => count($scheduleNotSet),
            'scheduleNotSetTotal' => round($scheduleNotSetTotal, 2),
            'feeCompletedCount' => count($feeCompleted),
            'feeNotSetCount' => $feeNotSetCount,
            'settledCount' => $settledCount,
            'dueStudentCount' => count($dueStudentIds),
            'totalDueAmount' => round($totalDueAmount, 2),
            'nonActiveCount' => (int)($nonActRow['cnt'] ?? 0),
            'nonActiveTotal' => round((float)($nonActRow['total_bal'] ?? 0), 2),
            'scheduledDueTodayCount' => count($dueToday),
            'scheduledOverdueCount' => count($overdue),
            'totalActionable' => count($dueToday) + count($overdue) + count($dueSoon)
        ],
        'dueToday' => $dueToday,
        'overdue' => $overdue,
        'dueSoon' => $dueSoon,
        'upcoming' => $upcoming,
        'scheduleNotSet' => $scheduleNotSet,
        'feeCompleted' => $feeCompleted,
        'installmentAlerts' => array_merge($dueToday, $overdue)
    ];
}
