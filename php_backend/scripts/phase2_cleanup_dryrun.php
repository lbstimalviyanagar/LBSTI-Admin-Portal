<?php
/**
 * LBSTIMN Admin Portal — Phase 2 Data Cleanup Script (DRY-RUN BY DEFAULT)
 *
 * SAFETY:
 *  - Strictly CLI-only (returns HTTP 403 if invoked over the web).
 *  - Defaults to DRY-RUN mode: prints every exact row (id, old value, new value).
 *  - Refuses to write unless BOTH flags are passed:
 *      php php_backend/scripts/phase2_cleanup_dryrun.php --apply --backup-confirmed
 *  - Runs all approved writes inside ONE transaction and saves a JSON rollback
 *    snapshot outside public_html (or php_backend/scripts/rollback_*.json).
 *  - NEVER hard-deletes any row, NEVER alters financial amounts or dates.
 *  - Keeps NTC, PTC, and NPTC as three distinct courses.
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
    fwrite(STDERR, "REFUSED: --apply requires --backup-confirmed after taking a verified Hostinger MySQL backup.\n");
    exit(1);
}

require_once __DIR__ . '/../config.php';
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

echo "=== LBSTIMN PHASE 2 CLEANUP (" . ($apply ? "APPLY MODE" : "DRY-RUN ONLY — NO CHANGES") . ") ===\n";
echo "Timestamp (IST): " . date('Y-m-d H:i:s') . "\n\n";

// 0. Baseline row counts
echo "--- 0. TABLE ROW COUNTS ---\n";
$tables = $pdo->query("SHOW TABLES")->fetchAll(PDO::FETCH_COLUMN);
$countsBefore = [];
foreach ($tables as $t) {
    $safe = str_replace('`', '``', $t);
    $cnt = (int)$pdo->query("SELECT COUNT(*) FROM `{$safe}`")->fetchColumn();
    $countsBefore[$t] = $cnt;
    printf("  %-38s %d\n", $t, $cnt);
}
echo "\n";

// 1. Check for stored 1899-* or 0000-00-00 dates
echo "--- 1. STORED 1899 / 0000-00-00 DATE AUDIT ---\n";
$dateChecks = [
    ['enquiries', 'follow_up_date'],
    ['enquiries', 'inquiry_date'],
    ['students', 'dob'],
    ['enrollments', 'doa'],
    ['fees', 'payment_date'],
    ['expenses', 'expense_date'],
    ['admission_applications', 'created_at'],
];
foreach ($dateChecks as [$tbl, $col]) {
    try {
        $stmt = $pdo->query("SELECT id, `{$col}` AS dt FROM `{$tbl}` WHERE `{$col}` LIKE '1899-%' OR `{$col}` LIKE '0000-00-00%' LIMIT 50");
        $bad = $stmt->fetchAll(PDO::FETCH_ASSOC);
        if (!empty($bad)) {
            echo "  [FOUND] {$tbl}.{$col}: " . count($bad) . " row(s): " . json_encode($bad) . "\n";
        } else {
            echo "  [OK] {$tbl}.{$col}: 0 invalid rows\n";
        }
    } catch (Exception $e) {
        echo "  [SKIP] {$tbl}.{$col}: " . $e->getMessage() . "\n";
    }
}
echo "\n";

// 2. Three approved Expense category corrections (amounts & dates strictly UNCHANGED)
echo "--- 2. EXPENSE CATEGORY CORRECTIONS (DRY-RUN LIST) ---\n";
$expenseFixes = [
    ['title_like' => '%electricity bill library%', 'amount' => 5650.00, 'from' => 'Miscellaneous',     'to' => 'Electricity Bills'],
    ['title_like' => '%house rent%',               'amount' => 10000.00,'from' => 'Employee Salaries', 'to' => 'Office Rent'],
    ['title_like' => '%rachna salary%',            'amount' => 13000.00,'from' => 'Electricity Bills', 'to' => 'Employee Salaries'],
];
$catMap = [];
foreach ($pdo->query("SELECT id, name FROM expense_categories")->fetchAll(PDO::FETCH_ASSOC) as $c) {
    $catMap[strtolower(trim($c['name']))] = (int)$c['id'];
}
$plannedExpenseUpdates = [];
foreach ($expenseFixes as $fix) {
    $stmt = $pdo->prepare("
        SELECT e.id, e.title, e.amount, e.expense_date, e.category_id, c.name AS category_name
        FROM expenses e
        INNER JOIN expense_categories c ON c.id = e.category_id
        WHERE LOWER(e.title) LIKE ? AND ABS(e.amount - ?) < 0.01
    ");
    $stmt->execute([$fix['title_like'], $fix['amount']]);
    $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
    if (empty($rows)) {
        echo "  [NOT FOUND] '{$fix['title_like']}' Rs. {$fix['amount']} (may already be renamed or corrected)\n";
        continue;
    }
    foreach ($rows as $row) {
        $toId = $catMap[strtolower($fix['to'])] ?? null;
        if (strtolower(trim($row['category_name'])) === strtolower($fix['to'])) {
            echo "  [ALREADY OK] id={$row['id']} '{$row['title']}' Rs. {$row['amount']} -> already '{$row['category_name']}'\n";
            continue;
        }
        if (!$toId) {
            echo "  [ERROR] Target category '{$fix['to']}' missing in expense_categories!\n";
            continue;
        }
        echo "  [CHANGE] expenses.id={$row['id']} | '{$row['title']}' | Rs. {$row['amount']} | date={$row['expense_date']} | old='{$row['category_name']}' -> new='{$fix['to']}'\n";
        $plannedExpenseUpdates[] = ['id' => (int)$row['id'], 'old_category_id' => (int)$row['category_id'], 'old_category' => $row['category_name'], 'new_category_id' => $toId, 'new_category' => $fix['to']];
    }
}
echo "\n";

// 3. Candidate "Test" lead(s) for soft-delete (is_deleted = 1)
echo "--- 3. CANDIDATE TEST LEADS FOR SOFT-DELETE ---\n";
$testLeads = $pdo->query("
    SELECT id, name, phone, course, status, inquiry_date
    FROM enquiries
    WHERE COALESCE(is_deleted, 0) = 0
      AND (LOWER(TRIM(name)) IN ('test', 'test lead', 'demo test', 'dummy') OR LOWER(name) LIKE '%test lead%')
")->fetchAll(PDO::FETCH_ASSOC);
$plannedLeadSoftDeletes = [];
if (empty($testLeads)) {
    echo "  [NONE FOUND] No obvious test leads pending soft-delete.\n";
} else {
    foreach ($testLeads as $l) {
        echo "  [SOFT-DELETE] enquiries.id={$l['id']} | name='{$l['name']}' | phone='{$l['phone']}' | status='{$l['status']}' | old is_deleted=0 -> new is_deleted=1\n";
        $plannedLeadSoftDeletes[] = ['id' => (int)$l['id'], 'old_is_deleted' => 0, 'name' => $l['name']];
    }
}
echo "\n";

// 4. ADCA developer test text inside course_content -> move to draft (never delete)
echo "--- 4. COURSE CONTENT TEST TEXT -> DRAFT ---\n";
$draftCandidates = $pdo->query("
    SELECT cc.id, c.name AS course_name, cc.module_title, cc.topic_title, cc.description, COALESCE(cc.publish_status, 'published') AS publish_status
    FROM course_content cc
    JOIN courses c ON c.id = cc.course_id
    WHERE COALESCE(cc.publish_status, 'published') = 'published'
      AND (
        LOWER(cc.module_title) REGEXP '(test|dummy|lorem|sample|asdf|placeholder)'
        OR LOWER(COALESCE(cc.topic_title, '')) REGEXP '(test|dummy|lorem|sample|asdf|placeholder)'
        OR LOWER(COALESCE(cc.description, '')) REGEXP '(lorem ipsum|dummy text|test content|asdf|developer test|placeholder)'
      )
")->fetchAll(PDO::FETCH_ASSOC);
$plannedDraftMoves = [];
if (empty($draftCandidates)) {
    echo "  [NONE FOUND] No obvious test/placeholder course_content rows currently published.\n";
} else {
    foreach ($draftCandidates as $cc) {
        echo "  [MOVE TO DRAFT] course_content.id={$cc['id']} | course='{$cc['course_name']}' | module='{$cc['module_title']}' | old='published' -> new='draft'\n";
        $plannedDraftMoves[] = ['id' => (int)$cc['id'], 'old_publish_status' => 'published', 'module_title' => $cc['module_title']];
    }
}
echo "\n";

// 5. Course catalog duplicates & variant check (NTC, PTC, NPTC strictly kept separate!)
echo "--- 5. COURSE CATALOG & VARIANT AUDIT (NTC / PTC / NPTC DISTINCT) ---\n";
$courses = $pdo->query("SELECT id, name, code, is_active FROM courses ORDER BY name ASC")->fetchAll(PDO::FETCH_ASSOC);
echo "  Courses table rows: " . count($courses) . "\n";
$byCode = [];
foreach ($courses as $c) {
    $code = strtoupper(trim((string)($c['code'] ?? '')));
    if (in_array($code, ['NTC', 'PTC', 'NPTC'], true)) {
        echo "  [KEEP DISTINCT] id={$c['id']} code={$code} name='{$c['name']}' active={$c['is_active']}\n";
    }
    $norm = preg_replace('/[^a-z0-9]+/', '', strtolower((string)$c['name']));
    $byCode[$norm][] = $c;
}
foreach ($byCode as $norm => $group) {
    if (count($group) > 1) {
        echo "  [POTENTIAL DUPLICATE] " . json_encode($group) . "\n";
    }
}
echo "\n";

if (!$apply) {
    echo "=== DRY-RUN COMPLETE — 0 ROWS MODIFIED ===\n";
    echo "To apply after Sahil approves this exact output AND confirms Hostinger MySQL backup:\n";
    echo "  php php_backend/scripts/phase2_cleanup_dryrun.php --apply --backup-confirmed\n";
    exit(0);
}

// APPLY INSIDE SINGLE TRANSACTION WITH ROLLBACK SNAPSHOT
$rollback = [
    'timestamp' => date('c'),
    'expense_updates' => $plannedExpenseUpdates,
    'lead_soft_deletes' => $plannedLeadSoftDeletes,
    'course_content_drafts' => $plannedDraftMoves,
];
$rollbackPath = __DIR__ . '/rollback_phase2_' . date('Ymd_His') . '.json';
file_put_contents($rollbackPath, json_encode($rollback, JSON_PRETTY_PRINT));

$pdo->beginTransaction();
try {
    $updExp = $pdo->prepare("UPDATE expenses SET category_id = ? WHERE id = ?");
    foreach ($plannedExpenseUpdates as $u) {
        $updExp->execute([$u['new_category_id'], $u['id']]);
    }
    $updLead = $pdo->prepare("UPDATE enquiries SET is_deleted = 1, deleted_at = NOW(), deleted_by = 'phase2_cleanup' WHERE id = ? AND COALESCE(is_deleted, 0) = 0");
    foreach ($plannedLeadSoftDeletes as $l) {
        $updLead->execute([$l['id']]);
    }
    $updCc = $pdo->prepare("UPDATE course_content SET publish_status = 'draft' WHERE id = ?");
    foreach ($plannedDraftMoves as $d) {
        $updCc->execute([$d['id']]);
    }
    $pdo->commit();
    echo "=== APPLY COMPLETE ===\n";
    echo "Expense category updates: " . count($plannedExpenseUpdates) . "\n";
    echo "Enquiry soft-deletes: " . count($plannedLeadSoftDeletes) . "\n";
    echo "Course content moved to draft: " . count($plannedDraftMoves) . "\n";
    echo "Rollback snapshot saved: {$rollbackPath}\n";
} catch (Throwable $e) {
    $pdo->rollBack();
    fwrite(STDERR, "ROLLED BACK DUE TO ERROR: " . $e->getMessage() . "\n");
    exit(1);
}
