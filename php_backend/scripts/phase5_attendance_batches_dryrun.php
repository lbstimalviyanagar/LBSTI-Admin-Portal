<?php

/**
 * Phase 5 — Attendance & Batches Audit / Safe Cleanup Script (DRY-RUN BY DEFAULT)
 *
 * Usage (CLI ONLY — returns HTTP 403 if accessed via web):
 *   php php_backend/scripts/phase5_attendance_batches_dryrun.php
 *   php php_backend/scripts/phase5_attendance_batches_dryrun.php --apply --backup-confirmed
 *
 * Safety guarantees:
 * - Dry-run by default: prints exact rows and changes WITHOUT writing anything.
 * - With --apply --backup-confirmed, ONLY moves clearly-named placeholder batches
 *   with ZERO roster and ZERO attendance history to status = 'Draft' inside a transaction.
 * - NEVER hard-deletes batches, NEVER merges duplicate students automatically,
 *   and NEVER alters attendance or financial records.
 */

if (php_sapi_name() !== 'cli') {
    http_response_code(403);
    header('Content-Type: application/json');
    echo json_encode(['error' => 'CLI execution only.']);
    exit(1);
}

$args = array_slice($argv ?? [], 1);
$apply = in_array('--apply', $args, true);
$backupConfirmed = in_array('--backup-confirmed', $args, true);

if ($apply && !$backupConfirmed) {
    fwrite(STDERR, "REFUSED: --apply requires --backup-confirmed after taking a Hostinger MySQL backup.\n");
    exit(2);
}

require_once __DIR__ . '/../config.php';
require_once __DIR__ . '/../helpers/StudentIdentity.php';

echo "=== LBSTIMN Phase 5 Attendance & Batches Audit (" . ($apply ? "APPLY MODE" : "DRY-RUN") . ") ===\n\n";

$isPlaceholderBatch = function($name, $topic) {
    $haystack = strtolower(trim($name . ' ' . $topic));
    $patterns = [
        'we can start new batch',
        'start new batch',
        'new batch tbd',
        'placeholder',
        'test batch',
        'demo batch',
        'dummy batch',
        'tbd',
        'to be decided'
    ];
    foreach ($patterns as $p) {
        if ($p !== '' && strpos($haystack, $p) !== false) {
            return true;
        }
    }
    return false;
};

// 1. Placeholder batches (candidate for Draft status)
$batches = $pdo->query("
    SELECT b.id, b.batch_code, b.batch_name, b.course_name, b.topic, b.batch_time, b.status,
           b.student_count, b.students, b.instructor_id,
           COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, 'Unassigned') AS instructor_name,
           (SELECT COUNT(*) FROM student_attendance sa WHERE sa.batch_id = b.id) AS att_rows,
           (SELECT COUNT(*) FROM enrollments e WHERE e.batch_id = b.id AND LOWER(TRIM(COALESCE(e.status,'Active'))) = 'active') AS active_enrs
    FROM institute_batches b
    LEFT JOIN portal_users u ON u.id = b.instructor_id
    WHERE COALESCE(b.is_deleted, 0) = 0
    ORDER BY b.id ASC
")->fetchAll(PDO::FETCH_ASSOC);

$placeholderToDraft = [];
$emptyOngoing = [];
$singleStudentOngoing = [];
$teacherLoad = [];

foreach ($batches as $b) {
    $status = strtolower(trim((string)($b['status'] ?? '')));
    $teacher = (string)$b['instructor_name'];
    if (!in_array($status, ['completed', 'cancelled', 'closed', 'archived', 'draft', 'inactive'], true)) {
        $teacherLoad[$teacher] = ($teacherLoad[$teacher] ?? 0) + 1;
    }

    $rosterRaw = trim((string)($b['students'] ?? ''));
    $rosterCount = $rosterRaw !== ''
        ? count(array_filter(array_map('trim', preg_split('/[\r\n,]+/', $rosterRaw))))
        : 0;
    $effectiveCount = max((int)$b['active_enrs'], $rosterCount, (int)$b['student_count']);

    if ($isPlaceholderBatch((string)$b['batch_name'], (string)$b['topic'])
        && !in_array($status, ['draft', 'inactive', 'completed', 'cancelled'], true)
        && (int)$b['att_rows'] === 0
        && (int)$b['active_enrs'] === 0) {
        $placeholderToDraft[] = $b;
    }

    if ($status === 'ongoing' && $effectiveCount === 0) {
        $emptyOngoing[] = $b;
    } elseif ($status === 'ongoing' && $effectiveCount === 1) {
        $singleStudentOngoing[] = $b;
    }
}

echo "1) Placeholder Batches -> Proposed status='Draft' (" . count($placeholderToDraft) . ")\n";
foreach ($placeholderToDraft as $b) {
    echo sprintf("   id=%d | code=%s | old_status=%s -> new_status=Draft | name=\"%s\" | teacher=%s\n",
        (int)$b['id'], $b['batch_code'] ?? '', $b['status'] ?? '', $b['batch_name'] ?? '', $b['instructor_name']);
}

echo "\n2) Ongoing Batches with Empty Roster — FLAG ONLY (" . count($emptyOngoing) . ")\n";
foreach ($emptyOngoing as $b) {
    echo sprintf("   id=%d | code=%s | course=%s | time=%s | teacher=%s | att_rows=%d | name=\"%s\"\n",
        (int)$b['id'], $b['batch_code'] ?? '', $b['course_name'] ?? '', $b['batch_time'] ?? '',
        $b['instructor_name'], (int)$b['att_rows'], $b['batch_name'] ?? '');
}

echo "\n3) Ongoing Single-Student Batches — FLAG ONLY (" . count($singleStudentOngoing) . ")\n";
foreach (array_slice($singleStudentOngoing, 0, 50) as $b) {
    echo sprintf("   id=%d | code=%s | course=%s | time=%s | teacher=%s\n",
        (int)$b['id'], $b['batch_code'] ?? '', $b['course_name'] ?? '', $b['batch_time'] ?? '', $b['instructor_name']);
}

echo "\n4) Active Batch Load by Teacher — FLAG ONLY\n";
arsort($teacherLoad);
foreach ($teacherLoad as $tName => $cnt) {
    echo sprintf("   %s: %d active/upcoming batch(es)\n", $tName, $cnt);
}

// 5. Active students missing faculty assignment
$unassignedStu = $pdo->query("
    SELECT s.id, s.student_id, s.name, s.phone,
           GROUP_CONCAT(DISTINCT e.course ORDER BY e.course SEPARATOR ', ') AS courses
    FROM students s
    LEFT JOIN enrollments e ON e.student_id = s.student_id AND LOWER(TRIM(COALESCE(e.status,'Active'))) = 'active'
    LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id
    LEFT JOIN institute_batches b ON b.id = e.batch_id
    WHERE LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
    GROUP BY s.id, s.student_id, s.name, s.phone
    HAVING SUM(CASE WHEN COALESCE(a.faculty_id, b.instructor_id, 0) > 0 THEN 1 ELSE 0 END) = 0
    ORDER BY s.student_id ASC
")->fetchAll(PDO::FETCH_ASSOC);

echo "\n5) Active Students Missing Faculty Assignment — FLAG ONLY (" . count($unassignedStu) . ")\n";
foreach (array_slice($unassignedStu, 0, 50) as $s) {
    echo sprintf("   id=%d | student_id=%s | name=\"%s\" | phone=%s | courses=%s\n",
        (int)$s['id'], $s['student_id'], $s['name'], $s['phone'] ?? '', $s['courses'] ?? 'None');
}

// 6. Duplicate student candidates (REPORT ONLY — ZERO AUTO-MERGE)
$students = $pdo->query("SELECT id, student_id, name, phone, status FROM students ORDER BY id ASC")->fetchAll(PDO::FETCH_ASSOC);
$byNamePhone = [];
$byPhone = [];
foreach ($students as $s) {
    $normName = normalizeStudentIdentityName($s['name'] ?? '');
    $normPhone = normalizeStudentIdentityPhone($s['phone'] ?? '');
    if ($normPhone !== '' && strlen($normPhone) === 10) {
        $byPhone[$normPhone][] = $s;
        if ($normName !== '') {
            $byNamePhone[$normName . '||' . $normPhone][] = $s;
        }
    }
}

$sameNamePhoneGroups = array_filter($byNamePhone, function($g) { return count($g) > 1; });
$samePhoneGroups = array_filter($byPhone, function($g) { return count($g) > 1; });

echo "\n6) Duplicate Students (Same Name + Phone) — REPORT ONLY, NO AUTO-MERGE (" . count($sameNamePhoneGroups) . " groups)\n";
foreach ($sameNamePhoneGroups as $key => $members) {
    $ids = array_map(function($m) { return $m['student_id'] . ' ("' . $m['name'] . '")'; }, $members);
    echo "   " . implode(' <-> ', $ids) . "\n";
}

echo "\n7) Duplicate Students (Same Phone) — REPORT ONLY, NO AUTO-MERGE (" . count($samePhoneGroups) . " groups)\n";
foreach ($samePhoneGroups as $phone => $members) {
    $ids = array_map(function($m) { return $m['student_id'] . ' ("' . $m['name'] . '")'; }, $members);
    echo "   phone={$phone}: " . implode(' <-> ', $ids) . "\n";
}

// 8. General / General Batch attendance rows
$genRows = (int)$pdo->query("
    SELECT COUNT(*) FROM student_attendance
    WHERE LOWER(TRIM(COALESCE(course, ''))) = 'general'
       OR LOWER(TRIM(COALESCE(batch_time, ''))) = 'general batch'
       OR batch_id IS NULL
")->fetchColumn();
echo "\n8) Unlinked / 'General Batch' Attendance Rows — FLAG ONLY: {$genRows}\n";

// 9. Active students missing/invalid phone or invalid email
$badContact = [];
foreach ($students as $s) {
    if (strtolower(trim((string)($s['status'] ?? 'Active'))) !== 'active') continue;
    $rawPhone = preg_replace('/\D+/', '', (string)($s['phone'] ?? ''));
    if (strlen($rawPhone) === 12 && strpos($rawPhone, '91') === 0) $rawPhone = substr($rawPhone, 2);
    if (strlen($rawPhone) !== 10 || !preg_match('/^[6-9]\d{9}$/', $rawPhone)) {
        $badContact[] = $s;
    }
}
echo "\n9) Active Students Missing/Invalid 10-digit Mobile — FLAG ONLY (" . count($badContact) . ")\n";
foreach (array_slice($badContact, 0, 50) as $s) {
    echo sprintf("   id=%d | student_id=%s | name=\"%s\" | phone=\"%s\"\n",
        (int)$s['id'], $s['student_id'], $s['name'], $s['phone'] ?? '');
}

if (!$apply) {
    echo "\nDRY-RUN COMPLETE. Zero rows modified.\n";
    echo "To apply ONLY the approved placeholder batch -> 'Draft' updates after Hostinger backup:\n";
    echo "  php php_backend/scripts/phase5_attendance_batches_dryrun.php --apply --backup-confirmed\n";
    exit(0);
}

if (empty($placeholderToDraft)) {
    echo "\nNo eligible placeholder batches to move to Draft.\n";
    exit(0);
}

$pdo->beginTransaction();
try {
    $upd = $pdo->prepare("UPDATE institute_batches SET status = 'Draft', updated_at = NOW() WHERE id = ?");
    $updatedIds = [];
    foreach ($placeholderToDraft as $b) {
        $upd->execute([(int)$b['id']]);
        $updatedIds[] = (int)$b['id'];
    }
    $pdo->commit();
    echo "\nAPPLIED: Moved " . count($updatedIds) . " placeholder batch(es) to status='Draft': " . implode(', ', $updatedIds) . "\n";
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    fwrite(STDERR, "ROLLBACK: " . $e->getMessage() . "\n");
    exit(3);
}
