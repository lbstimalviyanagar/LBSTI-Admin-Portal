<?php

// Ensure IST is always used for all date/time operations in this controller,
// regardless of the hosting server's default timezone.
date_default_timezone_set('Asia/Kolkata');

function formatStaffCode($staffId) {
    return 'STF-' . str_pad((string)(int)$staffId, 5, '0', STR_PAD_LEFT);
}

function isValidAttendanceDate($date) {
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)
        && checkdate((int)substr($date, 5, 2), (int)substr($date, 8, 2), (int)substr($date, 0, 4));
}

function normalizeStaffLeaveTime($time) {
    $time = trim((string)$time);
    if ($time === '') return null;
    if (!preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/', $time)) return false;
    return strlen($time) === 5 ? $time . ':00' : $time;
}

function normalizeAttendanceTimestamp($date, $time) {
    $time = trim((string)$time);
    if ($time === '') return null;
    if (preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/', $time)) {
        return $date . ' ' . (strlen($time) === 5 ? $time . ':00' : $time);
    }

    $parsed = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', $time);
    if (!$parsed || $parsed->format('Y-m-d H:i:s') !== $time || $parsed->format('Y-m-d') !== $date) {
        return false;
    }
    return $parsed->format('Y-m-d H:i:s');
}

function fetchStaffAttendanceRecord($pdo, $attendanceId) {
    $stmt = $pdo->prepare("
        SELECT a.*,
               u.full_name AS staff_name,
               u.username AS staff_username,
               u.role AS staff_role,
               CONCAT('STF-', LPAD(u.id, 5, '0')) AS staff_code,
               (SELECT lr.start_time
                FROM staff_leave_requests lr
                WHERE lr.staff_id = a.staff_id AND lr.status = 'Approved'
                  AND a.`date` BETWEEN lr.start_date AND lr.end_date
                ORDER BY lr.id DESC LIMIT 1) AS approved_leave_start_time,
               (SELECT lr.end_time
                FROM staff_leave_requests lr
                WHERE lr.staff_id = a.staff_id AND lr.status = 'Approved'
                  AND a.`date` BETWEEN lr.start_date AND lr.end_date
                ORDER BY lr.id DESC LIMIT 1) AS approved_leave_end_time,
               (SELECT lr.reason
                FROM staff_leave_requests lr
                WHERE lr.staff_id = a.staff_id AND lr.status = 'Approved'
                  AND a.`date` BETWEEN lr.start_date AND lr.end_date
                ORDER BY lr.id DESC LIMIT 1) AS approved_leave_reason
        FROM staff_attendance a
        LEFT JOIN portal_users u ON u.id = a.staff_id
        WHERE a.id = ?
    ");
    $stmt->execute([$attendanceId]);
    return $stmt->fetch(PDO::FETCH_ASSOC);
}

function calculateNetStaffHours($pdo, $staffId, $date, $clockIn, $clockOut) {
    $start = strtotime($clockIn);
    $end = strtotime($clockOut);
    if ($start === false || $end === false || $end <= $start) return null;

    $secondsWorked = $end - $start;
    $leaveStmt = $pdo->prepare("
        SELECT start_time, end_time
        FROM staff_leave_requests
        WHERE staff_id = ? AND status = 'Approved'
          AND start_date <= ? AND end_date >= ?
    ");
    $leaveStmt->execute([$staffId, $date, $date]);
    foreach ($leaveStmt->fetchAll(PDO::FETCH_ASSOC) as $leave) {
        if (empty($leave['start_time']) || empty($leave['end_time'])) return 0.00;
        $leaveStart = strtotime($date . ' ' . $leave['start_time']);
        $leaveEnd = strtotime($date . ' ' . $leave['end_time']);
        if ($leaveStart !== false && $leaveEnd !== false && $leaveEnd > $leaveStart) {
            $secondsWorked -= max(0, min($end, $leaveEnd) - max($start, $leaveStart));
        }
    }

    return round(max(0, $secondsWorked) / 3600, 2);
}

function ensureStaffAttendanceTables($pdo) {
    static $initialized = false;
    if ($initialized) return;
    try {
        // Ensure staff_attendance base table exists
        $pdo->exec("CREATE TABLE IF NOT EXISTS `staff_attendance` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `staff_id` BIGINT UNSIGNED NOT NULL,
            `date` DATE NOT NULL,
            `clock_in` DATETIME DEFAULT NULL,
            `clock_out` DATETIME DEFAULT NULL,
            `total_hours` DECIMAL(5,2) DEFAULT 0.00,
            `status` VARCHAR(50) DEFAULT 'Present',
            `leave_type` VARCHAR(80) NULL DEFAULT NULL,
            `is_admin_modified` TINYINT(1) DEFAULT 0,
            `last_modified_by` VARCHAR(150) NULL DEFAULT NULL,
            `last_modified_at` DATETIME NULL DEFAULT NULL,
            `modification_reason` TEXT NULL DEFAULT NULL,
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            KEY `idx_staff_date` (`staff_id`, `date`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // Relax clock_in to allow NULL if it was originally NOT NULL
        try {
            $pdo->exec("ALTER TABLE `staff_attendance` MODIFY `clock_in` DATETIME NULL DEFAULT NULL;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `staff_attendance` MODIFY `status` VARCHAR(50) DEFAULT 'Present';");
        } catch (Exception $e) {}

        // Add admin modification tracking columns if not already present
        try {
            $pdo->exec("ALTER TABLE `staff_attendance` ADD COLUMN `leave_type` VARCHAR(80) NULL DEFAULT NULL;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `staff_attendance` ADD COLUMN `is_admin_modified` TINYINT(1) DEFAULT 0;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `staff_attendance` ADD COLUMN `last_modified_by` VARCHAR(150) NULL DEFAULT NULL;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `staff_attendance` ADD COLUMN `last_modified_at` DATETIME NULL DEFAULT NULL;");
        } catch (Exception $e) {}
        try {
            $pdo->exec("ALTER TABLE `staff_attendance` ADD COLUMN `modification_reason` TEXT NULL DEFAULT NULL;");
        } catch (Exception $e) {}

        // Ensure audit log table exists
        $pdo->exec("CREATE TABLE IF NOT EXISTS `staff_attendance_audit_logs` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `attendance_id` BIGINT UNSIGNED NOT NULL,
            `staff_id` BIGINT UNSIGNED NOT NULL,
            `admin_id` BIGINT UNSIGNED NOT NULL,
            `admin_name` VARCHAR(150) NOT NULL,
            `action` VARCHAR(50) NOT NULL DEFAULT 'UPDATE',
            `previous_data` JSON DEFAULT NULL,
            `updated_data` JSON DEFAULT NULL,
            `reason` TEXT NOT NULL,
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            KEY `idx_audit_attendance` (`attendance_id`),
            KEY `idx_audit_staff` (`staff_id`),
            KEY `idx_audit_created` (`created_at`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        $pdo->exec("CREATE TABLE IF NOT EXISTS `staff_leave_requests` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `staff_id` BIGINT UNSIGNED NOT NULL,
            `leave_type` VARCHAR(80) NOT NULL,
            `start_date` DATE NOT NULL,
            `end_date` DATE NOT NULL,
            `start_time` TIME DEFAULT NULL,
            `end_time` TIME DEFAULT NULL,
            `reason` TEXT NOT NULL,
            `status` ENUM('Pending', 'Approved', 'Rejected') NOT NULL DEFAULT 'Pending',
            `reviewed_by` BIGINT UNSIGNED DEFAULT NULL,
            `reviewed_by_name` VARCHAR(150) DEFAULT NULL,
            `reviewed_at` DATETIME DEFAULT NULL,
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            KEY `idx_leave_staff_dates` (`staff_id`, `start_date`, `end_date`),
            KEY `idx_leave_status` (`status`, `created_at`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        $leaveColumns = $pdo->query("SHOW COLUMNS FROM `staff_leave_requests`")->fetchAll(PDO::FETCH_COLUMN);
        if (!in_array('start_time', $leaveColumns, true)) {
            $pdo->exec("ALTER TABLE `staff_leave_requests` ADD COLUMN `start_time` TIME DEFAULT NULL AFTER `end_date`");
        }
        if (!in_array('end_time', $leaveColumns, true)) {
            $pdo->exec("ALTER TABLE `staff_leave_requests` ADD COLUMN `end_time` TIME DEFAULT NULL AFTER `start_time`");
        }

        $initialized = true;
    } catch (Exception $e) {
        error_log("Staff attendance table setup warning: " . $e->getMessage());
    }
}

function getAttendance($pdo, $user) {
    ensureStaffAttendanceTables($pdo);
    try {
        $staffId = $_GET['staff_id'] ?? null;
        $date = $_GET['date'] ?? null;
        $status = $_GET['status'] ?? null;
        $q = $_GET['q'] ?? null;

        $conditions = [];
        $params = [];

        // Role-based staff filtering: non-admins can only see their own attendance
        if (strtolower($user['role'] ?? '') !== 'admin') {
            $conditions[] = "a.staff_id = ?";
            $params[] = $user['sub'];
        } else {
            if (!empty($staffId) && strtolower($staffId) !== 'all') {
                $conditions[] = "a.staff_id = ?";
                $params[] = $staffId;
            }
        }

        // Status filter
        if (!empty($status) && strtolower($status) !== 'all') {
            $conditions[] = "LOWER(TRIM(a.status)) = LOWER(TRIM(?))";
            $params[] = $status;
        }

        // Date filter
        if (!empty($date) && strtolower($date) !== 'all') {
            if ($date === 'today') {
                $conditions[] = "a.`date` = CURDATE()";
            } elseif ($date === 'yesterday') {
                $conditions[] = "a.`date` = DATE_SUB(CURDATE(), INTERVAL 1 DAY)";
            } elseif ($date === 'this_week') {
                $conditions[] = "a.`date` >= DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY)";
            } elseif ($date === 'this_month') {
                $conditions[] = "a.`date` >= DATE_FORMAT(CURDATE(), '%Y-%m-01')";
            } else {
                $conditions[] = "a.`date` = ?";
                $params[] = $date;
            }
        }

        // Dynamic search across staff name, date, status, clock_in, clock_out, total_hours, modification_reason
        if (!empty($q)) {
            $like = "%" . trim($q) . "%";
            $conditions[] = "(u.full_name LIKE ? OR a.`date` LIKE ? OR a.status LIKE ? OR a.clock_in LIKE ? OR a.clock_out LIKE ? OR CAST(a.total_hours AS CHAR) LIKE ? OR a.modification_reason LIKE ? OR a.last_modified_by LIKE ?)";
            for ($i = 0; $i < 8; $i++) {
                $params[] = $like;
            }
        }

        $whereClause = !empty($conditions) ? "WHERE " . implode(" AND ", $conditions) : "";

        $stmt = $pdo->prepare("
            SELECT a.*, 
                   u.full_name as staff_name,
                   u.username as staff_username,
                   u.role as staff_role,
                   CONCAT('STF-', LPAD(u.id, 5, '0')) AS staff_code,
                   (SELECT lr.start_time FROM staff_leave_requests lr
                    WHERE lr.staff_id = a.staff_id AND lr.status = 'Approved'
                      AND a.`date` BETWEEN lr.start_date AND lr.end_date
                    ORDER BY lr.id DESC LIMIT 1) AS approved_leave_start_time,
                   (SELECT lr.end_time FROM staff_leave_requests lr
                    WHERE lr.staff_id = a.staff_id AND lr.status = 'Approved'
                      AND a.`date` BETWEEN lr.start_date AND lr.end_date
                    ORDER BY lr.id DESC LIMIT 1) AS approved_leave_end_time,
                   (SELECT lr.reason FROM staff_leave_requests lr
                    WHERE lr.staff_id = a.staff_id AND lr.status = 'Approved'
                      AND a.`date` BETWEEN lr.start_date AND lr.end_date
                    ORDER BY lr.id DESC LIMIT 1) AS approved_leave_reason
            FROM staff_attendance a 
            LEFT JOIN portal_users u ON u.id = a.staff_id 
            {$whereClause}
            ORDER BY a.`date` DESC, a.clock_in DESC, a.id DESC
        ");
        $stmt->execute($params);
        echo json_encode($stmt->fetchAll());
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getAttendanceFilterOptions($pdo, $user) {
    ensureStaffAttendanceTables($pdo);
    try {
        $staff = [];
        $statuses = ['Present', 'Half Day', 'Leave', 'On Leave', 'Absent'];

        if (strtolower($user['role'] ?? '') === 'admin') {
            try {
                $stmt = $pdo->query("SELECT id, full_name, username, role FROM portal_users WHERE (full_name IS NOT NULL AND TRIM(full_name) != '') OR (username IS NOT NULL AND TRIM(username) != '') ORDER BY full_name ASC");
                while ($row = $stmt->fetch()) {
                    $name = trim($row['full_name'] ?: $row['username']);
                    if ($name) {
                        $staff[] = [
                            'id' => (int)$row['id'],
                            'staff_code' => formatStaffCode($row['id']),
                            'name' => $name,
                            'role' => $row['role'] ?? 'staff'
                        ];
                    }
                }
            } catch (Exception $e) {}
        } else {
            $name = trim($user['name'] ?? $user['username'] ?? 'Me');
            $staff[] = [
                'id' => (int)$user['sub'],
                'staff_code' => formatStaffCode($user['sub']),
                'name' => $name,
                'role' => $user['role'] ?? 'staff'
            ];
        }

        $dates = [];
        try {
            $dateStmt = $pdo->query("SELECT DISTINCT `date` FROM staff_attendance ORDER BY `date` DESC LIMIT 60");
            while ($dRow = $dateStmt->fetch()) {
                if (!empty($dRow['date'])) {
                    $dates[] = $dRow['date'];
                }
            }
        } catch (Exception $e) {}

        echo json_encode([
            "staff" => $staff,
            "statuses" => $statuses,
            "dates" => $dates
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function clockIn($pdo, $user) {
    ensureStaffAttendanceTables($pdo);
    try {
        date_default_timezone_set('Asia/Kolkata');

        $staffId = (int)($user['sub'] ?? 0);
        $date    = date('Y-m-d');           // Today in IST
        $now     = date('Y-m-d H:i:s');     // Current time in IST
        if (!$staffId) {
            http_response_code(401);
            echo json_encode(["message" => "A valid staff account is required."]);
            return;
        }

        $pdo->beginTransaction();
        $staffLock = $pdo->prepare("SELECT id FROM portal_users WHERE id = ? FOR UPDATE");
        $staffLock->execute([$staffId]);
        if (!$staffLock->fetchColumn()) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "Staff member not found."]);
            return;
        }

        $existingStmt = $pdo->prepare("SELECT * FROM staff_attendance WHERE staff_id = ? AND `date` = ? ORDER BY id DESC FOR UPDATE");
        $existingStmt->execute([$staffId, $date]);
        $existingRows = $existingStmt->fetchAll(PDO::FETCH_ASSOC);
        if (count($existingRows) > 1) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "Multiple attendance records already exist for today. Ask an administrator to review them before clocking in."]);
            return;
        }
        if ($existingRows) {
            $existing = $existingRows[0];
            if (!empty($existing['clock_in']) || in_array(strtolower(trim($existing['status'] ?? '')), ['absent', 'leave', 'on leave'], true)) {
                $pdo->rollBack();
                http_response_code(409);
                echo json_encode(["message" => !empty($existing['clock_in'])
                    ? "Attendance has already been clocked in for today."
                    : "Attendance is already marked as leave or absent for today."]);
                return;
            }
            if (!empty($existing['clock_out']) || (float)($existing['total_hours'] ?? 0) > 0) {
                $pdo->rollBack();
                http_response_code(409);
                echo json_encode(["message" => "Attendance already contains work-time data for today. Ask an administrator to review it before clocking in."]);
                return;
            }
            $id = (int)$existing['id'];
            $update = $pdo->prepare("UPDATE staff_attendance SET clock_in = ?, clock_out = NULL, status = 'Present', total_hours = 0.00 WHERE id = ?");
            $update->execute([$now, $id]);
        } else {
            $insert = $pdo->prepare("INSERT INTO staff_attendance (staff_id, `date`, clock_in, status) VALUES (?, ?, ?, 'Present')");
            $insert->execute([$staffId, $date, $now]);
            $id = (int)$pdo->lastInsertId();
        }
        $pdo->commit();
        echo json_encode(fetchStaffAttendanceRecord($pdo, $id));
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function clockOut($pdo, $user, $body) {
    ensureStaffAttendanceTables($pdo);
    try {
        date_default_timezone_set('Asia/Kolkata');

        $staffId = (int)($user['sub'] ?? 0);
        $date    = date('Y-m-d');           // Today in IST
        $now     = date('Y-m-d H:i:s');     // Current time in IST
        if (!$staffId) {
            http_response_code(401);
            echo json_encode(["message" => "A valid staff account is required."]);
            return;
        }

        $pdo->beginTransaction();
        $staffLock = $pdo->prepare("SELECT id FROM portal_users WHERE id = ? FOR UPDATE");
        $staffLock->execute([$staffId]);
        if (!$staffLock->fetchColumn()) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "Staff member not found."]);
            return;
        }

        $stmt = $pdo->prepare("SELECT * FROM staff_attendance WHERE staff_id = ? AND `date` = ? AND clock_in IS NOT NULL AND clock_out IS NULL AND LOWER(TRIM(status)) NOT IN ('absent', 'leave', 'on leave') ORDER BY clock_in DESC FOR UPDATE");
        $stmt->execute([$staffId, $date]);
        $openRecords = $stmt->fetchAll(PDO::FETCH_ASSOC);
        if (count($openRecords) > 1) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "Multiple open clock-in records exist for today. Ask an administrator to correct the records before clocking out."]);
            return;
        }
        $record = $openRecords[0] ?? null;

        if (!$record) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "No active clock-in found for today."]);
            return;
        }

        if (strtotime($now) <= strtotime($record['clock_in'])) {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode(["message" => "Clock-out time must be later than clock-in time."]);
            return;
        }
        $hours = calculateNetStaffHours($pdo, $staffId, $date, $record['clock_in'], $now);
        if ($hours === null) {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode(["message" => "Unable to calculate working hours from the saved timestamps."]);
            return;
        }

        $stmt = $pdo->prepare("UPDATE staff_attendance SET clock_out = ?, total_hours = ? WHERE id = ?");
        $stmt->execute([$now, $hours, $record['id']]);
        $pdo->commit();
        echo json_encode(fetchStaffAttendanceRecord($pdo, $record['id']));
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function markStaffLeave($pdo, $user, $body) {
    ensureStaffAttendanceTables($pdo);
    try {
        date_default_timezone_set('Asia/Kolkata');

        $isAdmin = strtolower($user['role'] ?? '') === 'admin';
        if (!$isAdmin) {
            http_response_code(403);
            echo json_encode(["message" => "Staff must submit a leave request for administrator approval."]);
            return;
        }
        $staffId = $isAdmin
            ? (int)($body['staff_id'] ?? 0)
            : (int)($user['sub'] ?? 0);
        $date = trim($body['date'] ?? '');
        $leaveType = trim($body['leave_type'] ?? '');
        $reason = trim($body['reason'] ?? '');
        $allowedLeaveTypes = ['Sick', 'Casual', 'Paid', 'Unpaid', 'Other'];

        if (!$staffId) {
            http_response_code(400);
            echo json_encode(["message" => "Please select a valid staff member."]);
            return;
        }
        if (!$isAdmin && isset($body['staff_id']) && (int)$body['staff_id'] !== $staffId) {
            http_response_code(403);
            echo json_encode(["message" => "Staff members can only mark leave for themselves."]);
            return;
        }
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || !checkdate((int)substr($date, 5, 2), (int)substr($date, 8, 2), (int)substr($date, 0, 4))) {
            http_response_code(400);
            echo json_encode(["message" => "A valid leave date in YYYY-MM-DD format is required."]);
            return;
        }
        if (!in_array($leaveType, $allowedLeaveTypes, true)) {
            http_response_code(400);
            echo json_encode(["message" => "Please select a valid leave type."]);
            return;
        }
        if ($reason === '' || strlen($reason) > 2000) {
            http_response_code(400);
            echo json_encode(["message" => "A leave reason of 1 to 2000 characters is required."]);
            return;
        }

        $userStmt = $pdo->prepare("SELECT id, full_name, username FROM portal_users WHERE id = ?");
        $userStmt->execute([$staffId]);
        $staffUser = $userStmt->fetch();
        if (!$staffUser) {
            http_response_code(404);
            echo json_encode(["message" => "Staff member not found in the database."]);
            return;
        }

        $existingStmt = $pdo->prepare("SELECT id FROM staff_attendance WHERE staff_id = ? AND `date` = ? LIMIT 1");
        $existingStmt->execute([$staffId, $date]);
        if ($existingStmt->fetch()) {
            http_response_code(409);
            echo json_encode(["message" => "An attendance record already exists for this staff member on that date."]);
            return;
        }

        $actorId = (int)($user['sub'] ?? 0);
        $actorName = trim($user['name'] ?? $user['username'] ?? ($isAdmin ? 'Admin' : 'Staff'));
        $pdo->beginTransaction();
        $insertStmt = $pdo->prepare("
            INSERT INTO staff_attendance
                (staff_id, `date`, clock_in, clock_out, total_hours, status, leave_type, is_admin_modified, last_modified_by, last_modified_at, modification_reason)
            VALUES (?, ?, NULL, NULL, 0.00, 'On Leave', ?, ?, ?, NOW(), ?)
        ");
        $insertStmt->execute([$staffId, $date, $leaveType, $isAdmin ? 1 : 0, $actorName, $reason]);
        $attendanceId = $pdo->lastInsertId();

        $updatedData = [
            'staff_id' => $staffId,
            'staff_name' => $staffUser['full_name'] ?: $staffUser['username'],
            'date' => $date,
            'status' => 'On Leave',
            'leave_type' => $leaveType,
            'total_hours' => 0,
            'reason' => $reason
        ];
        $auditStmt = $pdo->prepare("
            INSERT INTO staff_attendance_audit_logs
                (attendance_id, staff_id, admin_id, admin_name, action, previous_data, updated_data, reason, created_at)
            VALUES (?, ?, ?, ?, 'CREATE', NULL, ?, ?, NOW())
        ");
        $auditStmt->execute([
            $attendanceId,
            $staffId,
            $actorId,
            $actorName,
            json_encode($updatedData, JSON_UNESCAPED_UNICODE),
            $reason
        ]);
        $pdo->commit();

        $fetchStmt = $pdo->prepare("
            SELECT a.*, u.full_name AS staff_name, u.username AS staff_username, u.role AS staff_role
            FROM staff_attendance a
            LEFT JOIN portal_users u ON u.id = a.staff_id
            WHERE a.id = ?
        ");
        $fetchStmt->execute([$attendanceId]);
        http_response_code(201);
        echo json_encode([
            "ok" => true,
            "message" => "Leave marked successfully.",
            "record" => $fetchStmt->fetch()
        ]);
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getStaffLeaveRequests($pdo, $user) {
    ensureStaffAttendanceTables($pdo);
    try {
        $isAdmin = strtolower($user['role'] ?? '') === 'admin';
        $params = [];
        $where = '';
        if (!$isAdmin) {
            $where = 'WHERE lr.staff_id = ?';
            $params[] = (int)$user['sub'];
        } elseif (!empty($_GET['status']) && in_array($_GET['status'], ['Pending', 'Approved', 'Rejected'], true)) {
            $where = 'WHERE lr.status = ?';
            $params[] = $_GET['status'];
        }

        $stmt = $pdo->prepare("
            SELECT lr.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS staff_name
            FROM staff_leave_requests lr
            LEFT JOIN portal_users u ON u.id = lr.staff_id
            {$where}
            ORDER BY CASE WHEN lr.status = 'Pending' THEN 0 ELSE 1 END, lr.created_at DESC, lr.id DESC
        ");
        $stmt->execute($params);
        echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function assignStaffLeave($pdo, $user, $body) {
    ensureStaffAttendanceTables($pdo);
    if (strtolower($user['role'] ?? '') !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Only administrators can assign leave to staff."]);
        return;
    }

    $staffId = (int)($body['staff_id'] ?? 0);
    $date = trim($body['date'] ?? '');
    $leaveType = trim($body['leave_type'] ?? '');
    $reason = trim($body['reason'] ?? '');
    $startTime = normalizeStaffLeaveTime($body['start_time'] ?? '');
    $endTime = normalizeStaffLeaveTime($body['end_time'] ?? '');
    $allowedLeaveTypes = ['Sick', 'Casual', 'Paid', 'Unpaid', 'Other'];

    if (!$staffId) {
        http_response_code(400);
        echo json_encode(["message" => "Please select a valid staff member."]);
        return;
    }
    if (!isValidAttendanceDate($date)) {
        http_response_code(400);
        echo json_encode(["message" => "A valid leave date in YYYY-MM-DD format is required."]);
        return;
    }
    if (!in_array($leaveType, $allowedLeaveTypes, true)) {
        http_response_code(400);
        echo json_encode(["message" => "Please select a valid leave type."]);
        return;
    }
    if ($startTime === false || $endTime === false || (($startTime === null) !== ($endTime === null))) {
        http_response_code(400);
        echo json_encode(["message" => "Enter both leave times in 24-hour format, or leave both blank for a full-day leave."]);
        return;
    }
    if ($startTime !== null && $endTime <= $startTime) {
        http_response_code(400);
        echo json_encode(["message" => "Leave end time must be later than leave start time."]);
        return;
    }
    if ($reason === '' || strlen($reason) > 2000) {
        http_response_code(400);
        echo json_encode(["message" => "A leave reason of 1 to 2000 characters is required."]);
        return;
    }

    try {
        date_default_timezone_set('Asia/Kolkata');
        $pdo->beginTransaction();

        $staffStmt = $pdo->prepare("SELECT id, full_name, username FROM portal_users WHERE id = ? FOR UPDATE");
        $staffStmt->execute([$staffId]);
        $staff = $staffStmt->fetch(PDO::FETCH_ASSOC);
        if (!$staff) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "Staff member not found."]);
            return;
        }

        $overlapStmt = $pdo->prepare("
            SELECT start_time, end_time
            FROM staff_leave_requests
            WHERE staff_id = ? AND status IN ('Pending', 'Approved')
              AND start_date <= ? AND end_date >= ?
            FOR UPDATE
        ");
        $overlapStmt->execute([$staffId, $date, $date]);
        foreach ($overlapStmt->fetchAll(PDO::FETCH_ASSOC) as $existingLeave) {
            $existingStart = $existingLeave['start_time'];
            $existingEnd = $existingLeave['end_time'];
            $conflicts = $startTime === null || $existingStart === null || $existingEnd === null
                || ($startTime < $existingEnd && $endTime > $existingStart);
            if ($conflicts) {
                $pdo->rollBack();
                http_response_code(409);
                echo json_encode(["message" => "This leave period overlaps a pending or approved leave period for the selected staff member."]);
                return;
            }
        }

        $attendanceStmt = $pdo->prepare("SELECT * FROM staff_attendance WHERE staff_id = ? AND `date` = ? ORDER BY id DESC FOR UPDATE");
        $attendanceStmt->execute([$staffId, $date]);
        $attendanceRows = $attendanceStmt->fetchAll(PDO::FETCH_ASSOC);
        if (count($attendanceRows) > 1) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "Multiple attendance records exist for this staff member and date. Resolve them before assigning leave."]);
            return;
        }

        $attendance = $attendanceRows[0] ?? null;
        $isFullDay = $startTime === null;
        if ($attendance && $isFullDay && (
            !empty($attendance['clock_in']) ||
            !empty($attendance['clock_out']) ||
            (float)($attendance['total_hours'] ?? 0) > 0
        )) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "Full-day leave cannot replace existing working-time data."]);
            return;
        }
        if ($attendance && !$isFullDay && in_array(strtolower(trim($attendance['status'] ?? '')), ['absent', 'leave', 'on leave'], true)) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "A partial leave period cannot be assigned over an absent or full-day leave attendance record."]);
            return;
        }
        if ($attendance && !$isFullDay && empty($attendance['clock_in']) && empty($attendance['clock_out']) && (float)($attendance['total_hours'] ?? 0) > 0) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "Add the staff member's clock-in and clock-out times before assigning partial leave so working hours can be calculated correctly."]);
            return;
        }

        $adminId = (int)($user['sub'] ?? 0);
        $adminName = trim($user['name'] ?? $user['username'] ?? 'Admin');
        $leaveInsert = $pdo->prepare("
            INSERT INTO staff_leave_requests
                (staff_id, leave_type, start_date, end_date, start_time, end_time, reason, status, reviewed_by, reviewed_by_name, reviewed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'Approved', ?, ?, NOW())
        ");
        $leaveInsert->execute([
            $staffId, $leaveType, $date, $date, $startTime, $endTime, $reason, $adminId, $adminName
        ]);
        $leaveRequestId = (int)$pdo->lastInsertId();

        $attendanceStatus = $isFullDay ? 'On Leave' : 'Present';
        $totalHours = 0.00;
        if ($attendance && !empty($attendance['clock_in']) && !empty($attendance['clock_out'])) {
            $totalHours = calculateNetStaffHours(
                $pdo,
                $staffId,
                $date,
                $attendance['clock_in'],
                $attendance['clock_out']
            );
            if ($totalHours === null) {
                throw new RuntimeException("Saved clock-in and clock-out times are invalid.");
            }
        }

        if ($attendance) {
            $attendanceId = (int)$attendance['id'];
            $updateAttendance = $pdo->prepare("
                UPDATE staff_attendance
                SET status = ?, leave_type = ?, total_hours = ?, is_admin_modified = 1,
                    last_modified_by = ?, last_modified_at = NOW(), modification_reason = ?
                WHERE id = ?
            ");
            $updateAttendance->execute([
                $attendanceStatus, $leaveType, $totalHours, $adminName, $reason, $attendanceId
            ]);
        } else {
            $insertAttendance = $pdo->prepare("
                INSERT INTO staff_attendance
                    (staff_id, `date`, clock_in, clock_out, total_hours, status, leave_type,
                     is_admin_modified, last_modified_by, last_modified_at, modification_reason)
                VALUES (?, ?, NULL, NULL, 0.00, ?, ?, 1, ?, NOW(), ?)
            ");
            $insertAttendance->execute([$staffId, $date, $attendanceStatus, $leaveType, $adminName, $reason]);
            $attendanceId = (int)$pdo->lastInsertId();
        }

        $updatedData = [
            'staff_id' => $staffId,
            'staff_name' => $staff['full_name'] ?: $staff['username'],
            'date' => $date,
            'status' => $attendanceStatus,
            'leave_type' => $leaveType,
            'start_time' => $startTime,
            'end_time' => $endTime,
            'total_hours' => $totalHours,
            'leave_request_id' => $leaveRequestId
        ];
        $auditStmt = $pdo->prepare("
            INSERT INTO staff_attendance_audit_logs
                (attendance_id, staff_id, admin_id, admin_name, action, previous_data, updated_data, reason, created_at)
            VALUES (?, ?, ?, ?, 'LEAVE_ASSIGNED', ?, ?, ?, NOW())
        ");
        $auditStmt->execute([
            $attendanceId,
            $staffId,
            $adminId,
            $adminName,
            $attendance ? json_encode($attendance, JSON_UNESCAPED_UNICODE) : null,
            json_encode($updatedData, JSON_UNESCAPED_UNICODE),
            $reason
        ]);
        $pdo->commit();

        $leaveFetch = $pdo->prepare("
            SELECT lr.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS staff_name,
                   CONCAT('STF-', LPAD(u.id, 5, '0')) AS staff_code
            FROM staff_leave_requests lr
            LEFT JOIN portal_users u ON u.id = lr.staff_id
            WHERE lr.id = ?
        ");
        $leaveFetch->execute([$leaveRequestId]);
        http_response_code(201);
        echo json_encode([
            "ok" => true,
            "message" => "Approved staff leave assigned successfully.",
            "leave" => $leaveFetch->fetch(PDO::FETCH_ASSOC),
            "record" => fetchStaffAttendanceRecord($pdo, $attendanceId)
        ]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Unable to assign staff leave: " . $e->getMessage()]);
    }
}

function submitStaffLeaveRequest($pdo, $user, $body) {
    ensureStaffAttendanceTables($pdo);
    try {
        $isAdmin = strtolower($user['role'] ?? '') === 'admin';
        if ($isAdmin) {
            http_response_code(403);
            echo json_encode(["message" => "Administrators cannot submit staff leave requests."]);
            return;
        }
        $staffId = (int)($user['sub'] ?? 0);
        $startDate = trim($body['start_date'] ?? '');
        $endDate = trim($body['end_date'] ?? '');
        $leaveType = trim($body['leave_type'] ?? '');
        $reason = trim($body['reason'] ?? '');
        $allowedLeaveTypes = ['Sick', 'Casual', 'Paid', 'Unpaid', 'Other'];
        $isValidDate = function($date) {
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) return false;
            return checkdate((int)substr($date, 5, 2), (int)substr($date, 8, 2), (int)substr($date, 0, 4));
        };

        if (!$staffId) {
            http_response_code(401);
            echo json_encode(["message" => "A valid staff account is required."]);
            return;
        }
        if (!$isValidDate($startDate) || !$isValidDate($endDate) || $endDate < $startDate) {
            http_response_code(400);
            echo json_encode(["message" => "Enter a valid leave start and end date; the end date cannot be before the start date."]);
            return;
        }
        if (!in_array($leaveType, $allowedLeaveTypes, true)) {
            http_response_code(400);
            echo json_encode(["message" => "Please select a valid leave type."]);
            return;
        }
        if ($reason === '' || strlen($reason) > 2000) {
            http_response_code(400);
            echo json_encode(["message" => "A leave reason of 1 to 2000 characters is required."]);
            return;
        }

        $pdo->beginTransaction();
        $overlap = $pdo->prepare("
            SELECT id FROM staff_leave_requests
            WHERE staff_id = ? AND status IN ('Pending', 'Approved')
              AND start_date <= ? AND end_date >= ?
            LIMIT 1
        ");
        $overlap->execute([$staffId, $endDate, $startDate]);
        if ($overlap->fetch()) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "A pending or approved leave request already overlaps these dates."]);
            return;
        }

        $staffStmt = $pdo->prepare("SELECT id FROM portal_users WHERE id = ?");
        $staffStmt->execute([$staffId]);
        if (!$staffStmt->fetch()) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "Staff member not found."]);
            return;
        }

        $stmt = $pdo->prepare("
            INSERT INTO staff_leave_requests (staff_id, leave_type, start_date, end_date, reason, status)
            VALUES (?, ?, ?, ?, ?, 'Pending')
        ");
        $stmt->execute([$staffId, $leaveType, $startDate, $endDate, $reason]);
        $requestId = (int)$pdo->lastInsertId();
        $pdo->commit();

        $fetch = $pdo->prepare("
            SELECT lr.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS staff_name
            FROM staff_leave_requests lr
            LEFT JOIN portal_users u ON u.id = lr.staff_id
            WHERE lr.id = ?
        ");
        $fetch->execute([$requestId]);
        http_response_code(201);
        echo json_encode($fetch->fetch(PDO::FETCH_ASSOC));
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function reviewStaffLeaveRequest($pdo, $user, $id, $body) {
    ensureStaffAttendanceTables($pdo);
    if (strtolower($user['role'] ?? '') !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Only administrators can review staff leave requests."]);
        return;
    }

    $requestId = (int)$id;
    $decision = trim($body['status'] ?? '');
    if (!$requestId || !in_array($decision, ['Approved', 'Rejected'], true)) {
        http_response_code(400);
        echo json_encode(["message" => "A valid request ID and Approved or Rejected decision are required."]);
        return;
    }

    try {
        $pdo->beginTransaction();
        $requestStmt = $pdo->prepare("SELECT * FROM staff_leave_requests WHERE id = ? FOR UPDATE");
        $requestStmt->execute([$requestId]);
        $request = $requestStmt->fetch(PDO::FETCH_ASSOC);
        if (!$request) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(["message" => "Leave request not found."]);
            return;
        }
        if ($request['status'] !== 'Pending') {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "This leave request has already been reviewed."]);
            return;
        }

        if ($decision === 'Approved') {
            $workStmt = $pdo->prepare("
                SELECT id FROM staff_attendance
                WHERE staff_id = ? AND `date` BETWEEN ? AND ?
                  AND (clock_in IS NOT NULL OR clock_out IS NOT NULL OR total_hours > 0)
                LIMIT 1 FOR UPDATE
            ");
            $workStmt->execute([(int)$request['staff_id'], $request['start_date'], $request['end_date']]);
            if ($workStmt->fetchColumn()) {
                $pdo->rollBack();
                http_response_code(409);
                echo json_encode(["message" => "This leave period conflicts with saved clock-in or clock-out data. Resolve the attendance record before approving the request."]);
                return;
            }
        }

        $adminId = (int)($user['sub'] ?? 0);
        $adminName = trim($user['name'] ?? $user['username'] ?? 'Admin');
        $review = $pdo->prepare("
            UPDATE staff_leave_requests
            SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = NOW()
            WHERE id = ? AND status = 'Pending'
        ");
        $review->execute([$decision, $adminId, $adminName, $requestId]);

        if ($decision === 'Approved') {
            $staffStmt = $pdo->prepare("SELECT full_name, username FROM portal_users WHERE id = ?");
            $staffStmt->execute([(int)$request['staff_id']]);
            $staff = $staffStmt->fetch(PDO::FETCH_ASSOC);
            if (!$staff) {
                throw new RuntimeException("Staff member for this leave request no longer exists.");
            }
            $staffName = $staff['full_name'] ?: $staff['username'];
            $start = new DateTimeImmutable($request['start_date']);
            $end = new DateTimeImmutable($request['end_date']);
            $day = new DateInterval('P1D');
            $period = new DatePeriod($start, $day, $end->modify('+1 day'));

            foreach ($period as $date) {
                $dateValue = $date->format('Y-m-d');
                $existingStmt = $pdo->prepare("SELECT * FROM staff_attendance WHERE staff_id = ? AND `date` = ?");
                $existingStmt->execute([(int)$request['staff_id'], $dateValue]);
                $existingRows = $existingStmt->fetchAll(PDO::FETCH_ASSOC);
                $previousData = $existingRows
                    ? json_encode($existingRows, JSON_UNESCAPED_UNICODE)
                    : null;

                if ($existingRows) {
                    $updateAttendance = $pdo->prepare("
                        UPDATE staff_attendance
                        SET clock_in = NULL, clock_out = NULL, total_hours = 0.00, status = 'On Leave',
                            leave_type = ?, is_admin_modified = 1, last_modified_by = ?,
                            last_modified_at = NOW(), modification_reason = ?
                        WHERE staff_id = ? AND `date` = ?
                    ");
                    $updateAttendance->execute([
                        $request['leave_type'], $adminName, $request['reason'],
                        (int)$request['staff_id'], $dateValue
                    ]);
                    $ids = array_column($existingRows, 'id');
                } else {
                    $insertAttendance = $pdo->prepare("
                        INSERT INTO staff_attendance
                            (staff_id, `date`, clock_in, clock_out, total_hours, status, leave_type,
                             is_admin_modified, last_modified_by, last_modified_at, modification_reason)
                        VALUES (?, ?, NULL, NULL, 0.00, 'On Leave', ?, 1, ?, NOW(), ?)
                    ");
                    $insertAttendance->execute([
                        (int)$request['staff_id'], $dateValue, $request['leave_type'],
                        $adminName, $request['reason']
                    ]);
                    $ids = [(int)$pdo->lastInsertId()];
                }

                foreach ($ids as $attendanceId) {
                    $updatedData = [
                        'staff_id' => (int)$request['staff_id'],
                        'staff_name' => $staffName,
                        'date' => $dateValue,
                        'status' => 'On Leave',
                        'leave_type' => $request['leave_type'],
                        'total_hours' => 0,
                        'leave_request_id' => $requestId
                    ];
                    $audit = $pdo->prepare("
                        INSERT INTO staff_attendance_audit_logs
                            (attendance_id, staff_id, admin_id, admin_name, action, previous_data, updated_data, reason, created_at)
                        VALUES (?, ?, ?, ?, 'LEAVE_APPROVED', ?, ?, ?, NOW())
                    ");
                    $audit->execute([
                        (int)$attendanceId, (int)$request['staff_id'], $adminId, $adminName,
                        $previousData, json_encode($updatedData, JSON_UNESCAPED_UNICODE),
                        "Leave request #{$requestId} approved. " . $request['reason']
                    ]);
                }
            }
        }

        $pdo->commit();
        $fetch = $pdo->prepare("
            SELECT lr.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS staff_name
            FROM staff_leave_requests lr
            LEFT JOIN portal_users u ON u.id = lr.staff_id
            WHERE lr.id = ?
        ");
        $fetch->execute([$requestId]);
        echo json_encode($fetch->fetch(PDO::FETCH_ASSOC));
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Unable to review leave request: " . $e->getMessage()]);
    }
}

function adminAddAttendance($pdo, $user, $body) {
    ensureStaffAttendanceTables($pdo);
    if (strtolower($user['role'] ?? '') !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Access denied: Only administrators can add staff attendance."]);
        return;
    }

    try {
        date_default_timezone_set('Asia/Kolkata');

        $staffId = !empty($body['staff_id']) ? (int)$body['staff_id'] : 0;
        $date = trim($body['date'] ?? '');
        $status = trim($body['status'] ?? 'Present');
        $rawClockIn = trim($body['clock_in'] ?? '');
        $rawClockOut = trim($body['clock_out'] ?? '');
        $totalHours = isset($body['total_hours']) && $body['total_hours'] !== '' ? (float)$body['total_hours'] : null;
        $reason = trim($body['reason'] ?? '');

        if (!$staffId) {
            http_response_code(400);
            echo json_encode(["message" => "Please select a valid staff member."]);
            return;
        }

        if (!isValidAttendanceDate($date)) {
            http_response_code(400);
            echo json_encode(["message" => "A valid date in YYYY-MM-DD format is required."]);
            return;
        }
        if (!in_array($status, ['Present', 'Half Day', 'Leave', 'On Leave', 'Absent'], true)) {
            http_response_code(400);
            echo json_encode(["message" => "Select a valid attendance status."]);
            return;
        }

        if (empty($reason)) {
            http_response_code(400);
            echo json_encode(["message" => "A reason for adding this attendance record is required."]);
            return;
        }

        // Verify staff exists in database
        $userStmt = $pdo->prepare("SELECT id, full_name, username FROM portal_users WHERE id = ?");
        $userStmt->execute([$staffId]);
        $staffUser = $userStmt->fetch();
        if (!$staffUser) {
            http_response_code(404);
            echo json_encode(["message" => "Staff member not found in the database."]);
            return;
        }

        $clockIn = normalizeAttendanceTimestamp($date, $rawClockIn);
        $clockOut = normalizeAttendanceTimestamp($date, $rawClockOut);
        if ($clockIn === false || $clockOut === false || ($clockOut && !$clockIn)) {
            http_response_code(400);
            echo json_encode(["message" => "Enter valid clock-in and clock-out times for the selected date."]);
            return;
        }
        if ($clockIn && $clockOut && strtotime($clockOut) <= strtotime($clockIn)) {
            http_response_code(400);
            echo json_encode(["message" => "Clock-out time must be later than clock-in time."]);
            return;
        }
        if ($totalHours !== null && (!is_numeric($body['total_hours']) || $totalHours < 0 || $totalHours > 24)) {
            http_response_code(400);
            echo json_encode(["message" => "Total hours must be between 0 and 24."]);
            return;
        }

        if (in_array($status, ['Absent', 'Leave', 'On Leave'], true)) {
            $clockIn = null;
            $clockOut = null;
            $totalHours = 0.00;
        } elseif ($clockIn && $clockOut) {
            $calculatedHours = calculateNetStaffHours($pdo, $staffId, $date, $clockIn, $clockOut);
            if ($calculatedHours === null) {
                http_response_code(400);
                echo json_encode(["message" => "Unable to calculate working hours from the supplied timestamps."]);
                return;
            }
            $totalHours = $calculatedHours;
        } elseif ($clockIn) {
            $totalHours = 0.00;
        } else {
            $totalHours = $totalHours !== null
                ? $totalHours
                : ($status === 'Half Day' ? 4.00 : 0.00);
        }

        $adminId = (int)($user['sub'] ?? 0);
        $adminName = trim($user['name'] ?? $user['username'] ?? 'Admin');

        $pdo->beginTransaction();
        $staffLock = $pdo->prepare("SELECT id FROM portal_users WHERE id = ? FOR UPDATE");
        $staffLock->execute([$staffId]);
        $duplicateStmt = $pdo->prepare("SELECT id FROM staff_attendance WHERE staff_id = ? AND `date` = ? LIMIT 1 FOR UPDATE");
        $duplicateStmt->execute([$staffId, $date]);
        if ($duplicateStmt->fetchColumn()) {
            $pdo->rollBack();
            http_response_code(409);
            echo json_encode(["message" => "An attendance record already exists for this staff member on that date. Edit the existing record instead."]);
            return;
        }

        $stmt = $pdo->prepare("
            INSERT INTO staff_attendance (staff_id, `date`, clock_in, clock_out, total_hours, status, is_admin_modified, last_modified_by, last_modified_at, modification_reason)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?, NOW(), ?)
        ");
        $stmt->execute([
            $staffId,
            $date,
            $clockIn,
            $clockOut,
            $totalHours !== null ? $totalHours : 0.00,
            $status,
            $adminName,
            $reason
        ]);

        $attendanceId = $pdo->lastInsertId();

        // Write Audit Log
        $updatedData = [
            'staff_id' => $staffId,
            'staff_name' => $staffUser['full_name'] ?: $staffUser['username'],
            'date' => $date,
            'status' => $status,
            'clock_in' => $clockIn,
            'clock_out' => $clockOut,
            'total_hours' => $totalHours
        ];

        $auditStmt = $pdo->prepare("
            INSERT INTO staff_attendance_audit_logs (attendance_id, staff_id, admin_id, admin_name, action, previous_data, updated_data, reason, created_at)
            VALUES (?, ?, ?, ?, 'CREATE', NULL, ?, ?, NOW())
        ");
        $auditStmt->execute([
            $attendanceId,
            $staffId,
            $adminId,
            $adminName,
            json_encode($updatedData, JSON_UNESCAPED_UNICODE),
            $reason
        ]);

        // Return newly created record
        $pdo->commit();
        $record = fetchStaffAttendanceRecord($pdo, $attendanceId);

        http_response_code(201);
        echo json_encode([
            "ok" => true,
            "message" => "Staff attendance added successfully.",
            "record" => $record
        ]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        http_response_code(500);
        echo json_encode(["message" => "Unable to add staff attendance: " . $e->getMessage()]);
    }
}

function adminUpdateAttendance($pdo, $id, $user, $body) {
    ensureStaffAttendanceTables($pdo);
    if (strtolower($user['role'] ?? '') !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Access denied: Only administrators can modify staff attendance."]);
        return;
    }

    try {
        date_default_timezone_set('Asia/Kolkata');

        $id = (int)$id;
        if (!$id) {
            http_response_code(400);
            echo json_encode(["message" => "Invalid attendance ID."]);
            return;
        }

        // Fetch current record
        $currStmt = $pdo->prepare("
            SELECT a.*, u.full_name as staff_name, u.username as staff_username
            FROM staff_attendance a
            LEFT JOIN portal_users u ON u.id = a.staff_id
            WHERE a.id = ?
        ");
        $currStmt->execute([$id]);
        $existing = $currStmt->fetch();

        if (!$existing) {
            http_response_code(404);
            echo json_encode(["message" => "Attendance record not found."]);
            return;
        }

        $reason = trim($body['reason'] ?? '');
        if (empty($reason)) {
            http_response_code(400);
            echo json_encode(["message" => "A reason for modification is required."]);
            return;
        }

        $staffId = !empty($body['staff_id']) ? (int)$body['staff_id'] : (int)$existing['staff_id'];
        $date = trim($body['date'] ?? $existing['date']);
        $status = trim($body['status'] ?? $existing['status']);
        $rawClockIn = isset($body['clock_in']) ? trim($body['clock_in']) : null;
        $rawClockOut = isset($body['clock_out']) ? trim($body['clock_out']) : null;
        $totalHours = isset($body['total_hours']) && $body['total_hours'] !== '' ? (float)$body['total_hours'] : null;

        if (!isValidAttendanceDate($date)) {
            http_response_code(400);
            echo json_encode(["message" => "A valid date in YYYY-MM-DD format is required."]);
            return;
        }
        if (!in_array($status, ['Present', 'Half Day', 'Leave', 'On Leave', 'Absent'], true)) {
            http_response_code(400);
            echo json_encode(["message" => "Select a valid attendance status."]);
            return;
        }

        $clockIn = $rawClockIn === null
            ? $existing['clock_in']
            : normalizeAttendanceTimestamp($date, $rawClockIn);
        $clockOut = $rawClockOut === null
            ? $existing['clock_out']
            : normalizeAttendanceTimestamp($date, $rawClockOut);
        if ($clockIn === false || $clockOut === false || ($clockOut && !$clockIn)) {
            http_response_code(400);
            echo json_encode(["message" => "Enter valid clock-in and clock-out times for the selected date."]);
            return;
        }
        if ($clockIn && $clockOut && strtotime($clockOut) <= strtotime($clockIn)) {
            http_response_code(400);
            echo json_encode(["message" => "Clock-out time must be later than clock-in time."]);
            return;
        }
        if ($totalHours !== null && (!is_numeric($body['total_hours']) || $totalHours < 0 || $totalHours > 24)) {
            http_response_code(400);
            echo json_encode(["message" => "Total hours must be between 0 and 24."]);
            return;
        }

        if (in_array($status, ['Absent', 'Leave', 'On Leave'], true)) {
            $clockIn = null;
            $clockOut = null;
            $totalHours = 0.00;
        } elseif ($clockIn && $clockOut) {
            $calculatedHours = calculateNetStaffHours($pdo, $staffId, $date, $clockIn, $clockOut);
            if ($calculatedHours === null) {
                http_response_code(400);
                echo json_encode(["message" => "Unable to calculate working hours from the supplied timestamps."]);
                return;
            }
            $totalHours = $calculatedHours;
        } elseif ($clockIn) {
            $totalHours = 0.00;
        } else {
            $totalHours = $totalHours !== null
                ? $totalHours
                : (float)($existing['total_hours'] ?? 0.00);
        }

        $adminId = (int)($user['sub'] ?? 0);
        $adminName = trim($user['name'] ?? $user['username'] ?? 'Admin');

        $staffExists = $pdo->prepare("SELECT id FROM portal_users WHERE id = ?");
        $staffExists->execute([$staffId]);
        if (!$staffExists->fetchColumn()) {
            http_response_code(404);
            echo json_encode(["message" => "Staff member not found."]);
            return;
        }
        $duplicateStmt = $pdo->prepare("SELECT id FROM staff_attendance WHERE staff_id = ? AND `date` = ? AND id <> ? LIMIT 1");
        $duplicateStmt->execute([$staffId, $date, $id]);
        if ($duplicateStmt->fetchColumn()) {
            http_response_code(409);
            echo json_encode(["message" => "Another attendance record already exists for this staff member on that date."]);
            return;
        }

        // Snapshot previous data for audit
        $previousData = [
            'staff_id' => $existing['staff_id'],
            'staff_name' => $existing['staff_name'] ?: $existing['staff_username'],
            'date' => $existing['date'],
            'status' => $existing['status'],
            'clock_in' => $existing['clock_in'],
            'clock_out' => $existing['clock_out'],
            'total_hours' => $existing['total_hours'],
            'is_admin_modified' => $existing['is_admin_modified'] ?? 0,
            'last_modified_by' => $existing['last_modified_by'] ?? null,
            'modification_reason' => $existing['modification_reason'] ?? null
        ];

        $updatedData = [
            'staff_id' => $staffId,
            'date' => $date,
            'status' => $status,
            'clock_in' => $clockIn,
            'clock_out' => $clockOut,
            'total_hours' => $totalHours
        ];

        // Perform update
        $stmt = $pdo->prepare("
            UPDATE staff_attendance
            SET staff_id = ?,
                `date` = ?,
                clock_in = ?,
                clock_out = ?,
                total_hours = ?,
                status = ?,
                is_admin_modified = 1,
                last_modified_by = ?,
                last_modified_at = NOW(),
                modification_reason = ?
            WHERE id = ?
        ");
        $stmt->execute([
            $staffId,
            $date,
            $clockIn,
            $clockOut,
            $totalHours !== null ? $totalHours : 0.00,
            $status,
            $adminName,
            $reason,
            $id
        ]);

        // Insert audit log
        $auditStmt = $pdo->prepare("
            INSERT INTO staff_attendance_audit_logs (attendance_id, staff_id, admin_id, admin_name, action, previous_data, updated_data, reason, created_at)
            VALUES (?, ?, ?, ?, 'UPDATE', ?, ?, ?, NOW())
        ");
        $auditStmt->execute([
            $id,
            $staffId,
            $adminId,
            $adminName,
            json_encode($previousData, JSON_UNESCAPED_UNICODE),
            json_encode($updatedData, JSON_UNESCAPED_UNICODE),
            $reason
        ]);

        // Fetch and return the updated record
        $updatedRecord = fetchStaffAttendanceRecord($pdo, $id);

        echo json_encode([
            "ok" => true,
            "message" => "Attendance record updated successfully and audit log created.",
            "record" => $updatedRecord
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getAttendanceAuditLogs($pdo, $user, $attendanceId = null) {
    ensureStaffAttendanceTables($pdo);
    if (strtolower($user['role'] ?? '') !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Access denied: Only administrators can view attendance audit logs."]);
        return;
    }

    try {
        $attId = $attendanceId ?: ($_GET['attendance_id'] ?? null);
        $staffId = $_GET['staff_id'] ?? null;

        $conditions = [];
        $params = [];

        if (!empty($attId) && is_numeric($attId)) {
            $conditions[] = "l.attendance_id = ?";
            $params[] = (int)$attId;
        }

        if (!empty($staffId) && is_numeric($staffId)) {
            $conditions[] = "l.staff_id = ?";
            $params[] = (int)$staffId;
        }

        $whereClause = !empty($conditions) ? "WHERE " . implode(" AND ", $conditions) : "";

        $stmt = $pdo->prepare("
            SELECT l.*,
                   s.full_name as staff_name,
                   s.username as staff_username,
                   adm.full_name as admin_full_name,
                   adm.username as admin_username
            FROM staff_attendance_audit_logs l
            LEFT JOIN portal_users s ON s.id = l.staff_id
            LEFT JOIN portal_users adm ON adm.id = l.admin_id
            {$whereClause}
            ORDER BY l.created_at DESC, l.id DESC
            LIMIT 200
        ");
        $stmt->execute($params);
        $logs = $stmt->fetchAll();

        // Decode JSON fields if not auto-decoded
        foreach ($logs as &$log) {
            if (!empty($log['previous_data']) && is_string($log['previous_data'])) {
                $log['previous_data'] = json_decode($log['previous_data'], true);
            }
            if (!empty($log['updated_data']) && is_string($log['updated_data'])) {
                $log['updated_data'] = json_decode($log['updated_data'], true);
            }
        }

        echo json_encode($logs);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}


function getStaffMonthlyAttendanceReport($pdo, $user) {
    date_default_timezone_set('Asia/Kolkata');
    ensureStaffAttendanceTables($pdo);
    $month = trim($_GET['month'] ?? date('Y-m'));
    if (!preg_match('/^\d{4}-\d{2}$/', $month)) {
        $month = date('Y-m');
    }
    $isAdmin = strtolower(trim($user['role'] ?? '')) === 'admin';
    $staffIdFilter = isset($_GET['staff_id']) && is_numeric($_GET['staff_id']) ? (int)$_GET['staff_id'] : null;

    try {
        $userWhere = "WHERE is_active = 1";
        $userParams = [];
        if (!$isAdmin) {
            $userWhere .= " AND id = ?";
            $userParams[] = (int)$user['sub'];
        } elseif ($staffIdFilter) {
            $userWhere .= " AND id = ?";
            $userParams[] = $staffIdFilter;
        }

        $uStmt = $pdo->prepare("SELECT id, username, COALESCE(NULLIF(TRIM(full_name), ''), username) AS full_name, role FROM portal_users {$userWhere} ORDER BY full_name ASC");
        $uStmt->execute($userParams);
        $staffUsers = $uStmt->fetchAll(PDO::FETCH_ASSOC);

        $aStmt = $pdo->prepare("
            SELECT staff_id, date, status, total_hours, leave_type
            FROM staff_attendance
            WHERE DATE_FORMAT(date, '%Y-%m') = ?
        ");
        $aStmt->execute([$month]);
        $attByStaff = [];
        $distinctWorkingDates = [];
        while ($row = $aStmt->fetch(PDO::FETCH_ASSOC)) {
            $sid = (int)$row['staff_id'];
            $attByStaff[$sid][] = $row;
            $distinctWorkingDates[$row['date']] = true;
        }

        $report = [];
        $totPresent = 0; $totHalf = 0; $totLeave = 0; $totAbsent = 0; $totHours = 0.0;
        foreach ($staffUsers as $su) {
            $sid = (int)$su['id'];
            $rows = $attByStaff[$sid] ?? [];
            $present = 0; $half = 0; $leave = 0; $absent = 0; $hours = 0.0;
            foreach ($rows as $r) {
                $st = strtolower(trim($r['status'] ?? ''));
                if ($st === 'present' || $st === 'late') $present++;
                elseif (strpos($st, 'half') !== false) $half++;
                elseif (strpos($st, 'leave') !== false) $leave++;
                elseif ($st === 'absent') $absent++;
                else $present++;
                $hours += (float)($r['total_hours'] ?? 0);
            }
            $marked = count($rows);
            $effectivePresent = $present + ($half * 0.5);
            $rate = $marked > 0 ? round(($effectivePresent / $marked) * 100, 1) : 0.0;
            $avgHrs = ($present + $half) > 0 ? round($hours / ($present + $half), 2) : 0.0;

            $totPresent += $present; $totHalf += $half; $totLeave += $leave; $totAbsent += $absent; $totHours += $hours;
            $report[] = [
                "staffId" => $sid,
                "staffCode" => formatStaffCode($sid),
                "staffName" => $su['full_name'],
                "username" => $su['username'],
                "role" => $su['role'],
                "presentDays" => $present,
                "halfDays" => $half,
                "leaveDays" => $leave,
                "absentDays" => $absent,
                "totalDaysMarked" => $marked,
                "totalHours" => round($hours, 2),
                "avgHours" => $avgHrs,
                "attendanceRate" => $rate
            ];
        }

        echo json_encode([
            "month" => $month,
            "summary" => [
                "totalStaff" => count($report),
                "workingDaysLogged" => count($distinctWorkingDates),
                "totalPresent" => $totPresent,
                "totalHalfDay" => $totHalf,
                "totalLeave" => $totLeave,
                "totalAbsent" => $totAbsent,
                "totalHours" => round($totHours, 2)
            ],
            "staff" => $report
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}
