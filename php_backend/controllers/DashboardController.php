<?php
/**
 * Fast SQL-Aggregated Dashboard Summary Controller
 * Computes KPIs strictly in MySQL (SUM / COUNT / GROUP BY) — never fetches full tables into PHP.
 * Uses a short 90-second file cache keyed by month + course + role scope, invalidated on writes.
 */

function dashboardSummaryCacheDir() {
    $dir = rtrim(sys_get_temp_dir(), '/\\') . '/lbsti_dash_cache_' . md5(__DIR__);
    if (!@is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    return $dir;
}

function invalidateDashboardSummaryCache() {
    $dir = dashboardSummaryCacheDir();
    $files = @glob($dir . '/*.json');
    if (is_array($files)) {
        foreach ($files as $f) {
            @unlink($f);
        }
    }
}

function getDashboardSummary($pdo, $user) {
    date_default_timezone_set('Asia/Kolkata');
    $todayStr = date('Y-m-d');
    $month = trim((string)($_GET['month'] ?? date('Y-m')));
    if (!preg_match('/^\d{4}-\d{2}$/', $month)) {
        $month = date('Y-m');
    }
    $course = trim((string)($_GET['course'] ?? 'All'));
    $hasCourse = $course !== '' && strtolower($course) !== 'all';

    $role = strtolower(trim((string)($user['role'] ?? '')));
    $roles = array_map('strtolower', is_array($user['roles'] ?? null) ? $user['roles'] : [$role]);
    $isAdmin = $role === 'admin' || in_array('admin', $roles, true);
    $isTeacherOnly = !$isAdmin
        && !in_array('counselor', $roles, true)
        && !in_array('accountant', $roles, true)
        && (in_array('teacher', $roles, true) || in_array('faculty', $roles, true));
    $uid = (int)($user['sub'] ?? 0);

    $scopeKey = $isTeacherOnly ? "teacher_{$uid}" : ($isAdmin ? 'admin' : "staff_{$role}");
    $cacheFile = dashboardSummaryCacheDir() . '/' . md5("{$month}|{$course}|{$todayStr}|{$scopeKey}") . '.json';
    $bypassCache = isset($_GET['nocache']) && $_GET['nocache'] === '1';

    if (!$bypassCache && @is_file($cacheFile) && (time() - (int)@filemtime($cacheFile)) < 90) {
        $cached = @file_get_contents($cacheFile);
        if ($cached !== false && $cached !== '') {
            echo $cached;
            return;
        }
    }

    $monthStart = $month . '-01';
    $monthEnd = date('Y-m-d', strtotime($monthStart . ' +1 month'));
    $prevMonthStart = date('Y-m-d', strtotime($monthStart . ' -1 month'));

    $out = [
        'ok' => true,
        'month' => $month,
        'today' => $todayStr,
        'course' => $hasCourse ? $course : 'All',
        'cached' => false,
        'students' => [
            'activeStudents' => 0,
            'activeEnrollments' => 0,
            'completedEnrollments' => 0,
            'droppedEnrollments' => 0,
            'newAdmissionsMonth' => 0,
            'feePendingCount' => 0,
            'feePendingTotal' => 0.0,
            'unassignedFacultyActive' => 0,
            'unassignedBatchActive' => 0
        ],
        'finance' => null,
        'enquiries' => null,
        'admissions' => ['pendingCount' => 0],
        'attendance' => [
            'presentToday' => 0,
            'absentToday' => 0,
            'leaveToday' => 0,
            'markedToday' => 0,
            'staffPresentToday' => 0
        ],
        'tasks' => ['pendingCount' => 0]
    ];

    // 1. Students & Enrollments aggregates
    try {
        if ($isTeacherOnly) {
            $sStmt = $pdo->prepare("
                SELECT COUNT(DISTINCT e.student_id) AS active_stu,
                       COUNT(DISTINCT CASE WHEN COALESCE(e.status, 'Active') = 'Active' THEN e.id END) AS active_enr,
                       COUNT(DISTINCT CASE WHEN e.status = 'Completed' THEN e.id END) AS completed_enr,
                       COUNT(DISTINCT CASE WHEN e.status = 'Dropped' THEN e.id END) AS dropped_enr
                FROM enrollments e
                LEFT JOIN enrollment_schedule_assignments esa ON esa.enrollment_record_id = e.id
                LEFT JOIN institute_batches b ON b.id = e.batch_id
                WHERE (esa.faculty_id = ? OR b.instructor_id = ?)
                " . ($hasCourse ? "AND e.course = ?" : "") . "
            ");
            $sParams = [$uid, $uid];
            if ($hasCourse) $sParams[] = $course;
            $sStmt->execute($sParams);
            $sr = $sStmt->fetch(PDO::FETCH_ASSOC) ?: [];
            $out['students']['activeStudents'] = (int)($sr['active_stu'] ?? 0);
            $out['students']['activeEnrollments'] = (int)($sr['active_enr'] ?? 0);
            $out['students']['completedEnrollments'] = (int)($sr['completed_enr'] ?? 0);
            $out['students']['droppedEnrollments'] = (int)($sr['dropped_enr'] ?? 0);
        } else {
            $activeStu = (int)$pdo->query("SELECT COUNT(*) FROM students WHERE status = 'Active' OR status IS NULL OR status = ''")->fetchColumn();
            $out['students']['activeStudents'] = $activeStu;

            $eSql = "
                SELECT
                    SUM(CASE WHEN status = 'Active' OR status IS NULL OR status = '' THEN 1 ELSE 0 END) AS active_enr,
                    SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed_enr,
                    SUM(CASE WHEN status = 'Dropped' THEN 1 ELSE 0 END) AS dropped_enr,
                    SUM(CASE WHEN doa >= ? AND doa < ? THEN 1 ELSE 0 END) AS new_adm_month,
                    SUM(CASE WHEN (status = 'Active' OR status IS NULL OR status = '') AND batch_id IS NULL THEN 1 ELSE 0 END) AS unassigned_batch
                FROM enrollments
                " . ($hasCourse ? "WHERE course = ?" : "") . "
            ";
            $eParams = [$monthStart, $monthEnd];
            if ($hasCourse) $eParams[] = $course;
            $eStmt = $pdo->prepare($eSql);
            $eStmt->execute($eParams);
            $er = $eStmt->fetch(PDO::FETCH_ASSOC) ?: [];
            $out['students']['activeEnrollments'] = (int)($er['active_enr'] ?? 0);
            $out['students']['completedEnrollments'] = (int)($er['completed_enr'] ?? 0);
            $out['students']['droppedEnrollments'] = (int)($er['dropped_enr'] ?? 0);
            $out['students']['newAdmissionsMonth'] = (int)($er['new_adm_month'] ?? 0);
            $out['students']['unassignedBatchActive'] = (int)($er['unassigned_batch'] ?? 0);

            $ufSql = "
                SELECT COUNT(*) FROM enrollments e
                LEFT JOIN enrollment_schedule_assignments esa ON esa.enrollment_record_id = e.id
                LEFT JOIN institute_batches b ON b.id = e.batch_id
                WHERE (e.status = 'Active' OR e.status IS NULL OR e.status = '')
                  AND esa.faculty_id IS NULL
                  AND (b.instructor_id IS NULL OR b.instructor_id = 0)
            ";
            $out['students']['unassignedFacultyActive'] = (int)$pdo->query($ufSql)->fetchColumn();

            $duesHelper = __DIR__ . '/../helpers/FeeDuesCalculator.php';
            if (file_exists($duesHelper)) {
                require_once $duesHelper;
                $canonicalDues = computeCanonicalStudentDues($pdo, $todayStr);
                $out['students']['feePendingCount'] = (int)($canonicalDues['summary']['dueStudentCount'] ?? 0);
                $out['students']['feePendingTotal'] = round((float)($canonicalDues['summary']['totalDueAmount'] ?? 0), 2);
                $out['students']['scheduleNotSetCount'] = (int)($canonicalDues['summary']['scheduleNotSetCount'] ?? 0);
                $out['students']['scheduleNotSetTotal'] = round((float)($canonicalDues['summary']['scheduleNotSetTotal'] ?? 0), 2);
                $out['students']['feeNotSetCount'] = (int)($canonicalDues['summary']['feeNotSetCount'] ?? 0);
            } else {
                $fpRow = $pdo->query("
                    SELECT COUNT(*) AS cnt, COALESCE(SUM(balance), 0) AS total_bal
                    FROM students
                    WHERE (status = 'Active' OR status IS NULL OR status = '')
                      AND balance > 0
                ")->fetch(PDO::FETCH_ASSOC) ?: [];
                $out['students']['feePendingCount'] = (int)($fpRow['cnt'] ?? 0);
                $out['students']['feePendingTotal'] = round((float)($fpRow['total_bal'] ?? 0), 2);
            }
        }
    } catch (Throwable $e) {
        error_log('Dashboard summary students error: ' . $e->getMessage());
    }

    // 2. Finance aggregates (hidden from teacher-only accounts)
    if (!$isTeacherOnly) {
        try {
            $fSql = "
                SELECT
                    COALESCE(SUM(CASE WHEN payment_date >= ? AND payment_date < ? THEN amount ELSE 0 END), 0) AS month_income,
                    SUM(CASE WHEN payment_date >= ? AND payment_date < ? THEN 1 ELSE 0 END) AS month_count,
                    COALESCE(SUM(CASE WHEN payment_date >= ? AND payment_date < ? THEN amount ELSE 0 END), 0) AS prev_income
                FROM fees
                WHERE payment_date >= ? AND payment_date < ?
                  AND COALESCE(is_deleted, 0) = 0
                  AND (status IS NULL OR LOWER(status) <> 'cancelled')
                  " . ($hasCourse ? "AND course = ?" : "") . "
            ";
            $fParams = [$monthStart, $monthEnd, $monthStart, $monthEnd, $prevMonthStart, $monthStart, $prevMonthStart, $monthEnd];
            if ($hasCourse) $fParams[] = $course;
            $fStmt = $pdo->prepare($fSql);
            $fStmt->execute($fParams);
            $fr = $fStmt->fetch(PDO::FETCH_ASSOC) ?: [];

            $monthIncome = round((float)($fr['month_income'] ?? 0), 2);
            $prevIncome = round((float)($fr['prev_income'] ?? 0), 2);
            $monthExp = 0.0;
            $monthExpCount = 0;
            $monthUpcomingExp = 0.0;
            $monthUpcomingCount = 0;

            if ($isAdmin) {
                $exStmt = $pdo->prepare("
                    SELECT
                        COALESCE(SUM(CASE WHEN LOWER(payment_status) = 'paid' AND expense_date <= ? THEN amount ELSE 0 END), 0) AS actual_exp,
                        SUM(CASE WHEN LOWER(payment_status) = 'paid' AND expense_date <= ? THEN 1 ELSE 0 END) AS actual_cnt,
                        COALESCE(SUM(CASE WHEN LOWER(payment_status) = 'pending' OR expense_date > ? THEN amount ELSE 0 END), 0) AS up_exp,
                        SUM(CASE WHEN LOWER(payment_status) = 'pending' OR expense_date > ? THEN 1 ELSE 0 END) AS up_cnt
                    FROM expenses
                    WHERE expense_date >= ? AND expense_date < ?
                      AND COALESCE(is_deleted, 0) = 0
                ");
                $exStmt->execute([$todayStr, $todayStr, $todayStr, $todayStr, $monthStart, $monthEnd]);
                $exr = $exStmt->fetch(PDO::FETCH_ASSOC) ?: [];
                $monthExp = round((float)($exr['actual_exp'] ?? 0), 2);
                $monthExpCount = (int)($exr['actual_cnt'] ?? 0);
                $monthUpcomingExp = round((float)($exr['up_exp'] ?? 0), 2);
                $monthUpcomingCount = (int)($exr['up_cnt'] ?? 0);
            }

            $out['finance'] = [
                'monthIncome' => $monthIncome,
                'monthIncomeCount' => (int)($fr['month_count'] ?? 0),
                'prevMonthIncome' => $prevIncome,
                'momDeltaPct' => $prevIncome > 0 ? (int)round((($monthIncome - $prevIncome) / $prevIncome) * 100) : ($monthIncome > 0 ? 100 : 0),
                'monthActualExpenses' => $monthExp,
                'monthActualExpenseCount' => $monthExpCount,
                'monthUpcomingPendingExpenses' => $monthUpcomingExp,
                'monthUpcomingPendingCount' => $monthUpcomingCount,
                'monthNetCashflow' => round($monthIncome - $monthExp, 2)
            ];
        } catch (Throwable $e) {
            error_log('Dashboard summary finance error: ' . $e->getMessage());
            $out['finance'] = null;
        }
    }

    // 3. Enquiries & Admissions aggregates (hidden from teacher-only accounts)
    if (!$isTeacherOnly) {
        try {
            $eqRow = $pdo->query("
                SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) NOT IN ('admission confirmed', 'confirmed', 'admitted', 'enrolled', 'lost / closed', 'lost', 'closed', 'dropped') THEN 1 ELSE 0 END) AS active_pipeline,
                    SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) IN ('admission confirmed', 'confirmed', 'admitted', 'enrolled') THEN 1 ELSE 0 END) AS confirmed,
                    SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) NOT IN ('admission confirmed', 'confirmed', 'admitted', 'enrolled', 'lost / closed', 'lost', 'closed', 'dropped') AND (assigned_to IS NULL OR TRIM(assigned_to) = '') THEN 1 ELSE 0 END) AS unassigned_active,
                    SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) NOT IN ('admission confirmed', 'confirmed', 'admitted', 'enrolled', 'lost / closed', 'lost', 'closed', 'dropped', 'verification') AND follow_up_date >= '2020-01-01' AND follow_up_date < '{$todayStr}' THEN 1 ELSE 0 END) AS overdue_fu,
                    SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) NOT IN ('admission confirmed', 'confirmed', 'admitted', 'enrolled', 'lost / closed', 'lost', 'closed', 'dropped', 'verification') AND follow_up_date = '{$todayStr}' THEN 1 ELSE 0 END) AS due_today_fu
                FROM enquiries
                WHERE COALESCE(is_deleted, 0) = 0
            ")->fetch(PDO::FETCH_ASSOC) ?: [];
            $out['enquiries'] = [
                'total' => (int)($eqRow['total'] ?? 0),
                'activePipeline' => (int)($eqRow['active_pipeline'] ?? 0),
                'confirmed' => (int)($eqRow['confirmed'] ?? 0),
                'unassignedActive' => (int)($eqRow['unassigned_active'] ?? 0),
                'overdueFollowUps' => (int)($eqRow['overdue_fu'] ?? 0),
                'dueTodayFollowUps' => (int)($eqRow['due_today_fu'] ?? 0)
            ];
        } catch (Throwable $e) {
            error_log('Dashboard summary enquiries error: ' . $e->getMessage());
        }

        try {
            $out['admissions']['pendingCount'] = (int)$pdo->query("SELECT COUNT(*) FROM admission_applications WHERE status = 'Pending Approval'")->fetchColumn();
        } catch (Throwable $e) {}
    }

    // 4. Today's Attendance & Tasks aggregates (Active students in Active enrollments only)
    try {
        $attStmt = $pdo->prepare("
            SELECT
                SUM(CASE WHEN sa.status = 'Present' THEN 1 ELSE 0 END) AS present_cnt,
                SUM(CASE WHEN sa.status = 'Absent' THEN 1 ELSE 0 END) AS absent_cnt,
                SUM(CASE WHEN sa.status = 'Leave' THEN 1 ELSE 0 END) AS leave_cnt
            FROM student_attendance sa
            INNER JOIN students s ON s.student_id = sa.student_id
            WHERE sa.`date` = ?
              AND LOWER(TRIM(COALESCE(s.status, 'Active'))) = 'active'
              AND EXISTS (
                  SELECT 1 FROM enrollments ae
                  LEFT JOIN institute_batches ab ON ab.id = ae.batch_id
                  WHERE ae.student_id = sa.student_id
                    AND LOWER(TRIM(COALESCE(ae.status, 'Active'))) = 'active'
                    AND (ae.batch_id IS NULL OR (COALESCE(ab.is_deleted, 0) = 0 AND LOWER(TRIM(COALESCE(ab.status, 'Ongoing'))) IN ('ongoing', 'upcoming', 'active')))
              )
        ");
        $attStmt->execute([$todayStr]);
        $ar = $attStmt->fetch(PDO::FETCH_ASSOC) ?: [];
        $p = (int)($ar['present_cnt'] ?? 0);
        $a = (int)($ar['absent_cnt'] ?? 0);
        $l = (int)($ar['leave_cnt'] ?? 0);
        $out['attendance']['presentToday'] = $p;
        $out['attendance']['absentToday'] = $a;
        $out['attendance']['leaveToday'] = $l;
        $out['attendance']['markedToday'] = $p + $a + $l;
    } catch (Throwable $e) {}

    try {
        $stAtt = $pdo->prepare("SELECT COUNT(*) FROM staff_attendance WHERE `date` = ? AND (status = 'Present' OR clock_in IS NOT NULL)");
        $stAtt->execute([$todayStr]);
        $out['attendance']['staffPresentToday'] = (int)$stAtt->fetchColumn();
    } catch (Throwable $e) {}

    try {
        $out['tasks']['pendingCount'] = (int)$pdo->query("SELECT COUNT(*) FROM staff_tasks WHERE LOWER(COALESCE(status, 'pending')) NOT IN ('completed', 'cancelled', 'submitted')")->fetchColumn();
    } catch (Throwable $e) {}

    $json = json_encode($out);
    @file_put_contents($cacheFile, $json);
    echo $json;
}
