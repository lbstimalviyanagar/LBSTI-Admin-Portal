<?php
function ensureUserAvatarColumn($pdo) {
    static $checked = false;
    if ($checked) return;
    $checked = true;
    $existing = [];
    try {
        $res = $pdo->query("SHOW COLUMNS FROM portal_users");
        while ($col = $res->fetch(PDO::FETCH_ASSOC)) {
            $existing[strtolower((string)$col['Field'])] = strtolower((string)($col['Type'] ?? ''));
        }
    } catch (Exception $e) {
        return;
    }
    if (!isset($existing['avatar_url'])) {
        try {
            $pdo->exec("ALTER TABLE portal_users ADD COLUMN avatar_url LONGTEXT DEFAULT NULL");
        } catch (Exception $e) {}
    }
    if (isset($existing['profile_photo']) && strpos($existing['profile_photo'], 'varchar') !== false) {
        try {
            $pdo->exec("ALTER TABLE portal_users MODIFY COLUMN profile_photo LONGTEXT DEFAULT NULL");
        } catch (Exception $e) {}
    }
}

function normalizeUser($row) {
    $role = trim($row['role'] ?? '');
    if (empty($role)) {
        $role = strtolower($row['username'] ?? '') === 'palwasha' ? 'teacher' : 'counselor';
    }
    
    $rawPermissions = $row['menu_permissions'] ?? null;
    $permissionsConfigured = $rawPermissions !== null && trim((string)$rawPermissions) !== '';
    $permissions = [];
    if ($permissionsConfigured) {
        $decoded = json_decode($rawPermissions, true);
        if (is_array($decoded)) {
            $permissions = $decoded;
        } else {
            error_log("Invalid menu_permissions JSON for portal user " . (int)$row['id']);
        }
    }

    $avatar = trim((string)($row['avatar_url'] ?? ''));
    if ($avatar === '') {
        $avatar = trim((string)($row['profile_photo'] ?? ''));
    }

    $canTeach = array_key_exists('can_teach', $row)
        ? ((int)$row['can_teach'] === 1)
        : (in_array(strtolower($role), ['teacher', 'faculty'], true) || stripos((string)($row['full_name'] ?? ''), 'sahil') !== false);

    return [
        "id" => (int)$row['id'],
        "username" => $row['username'],
        "fullName" => $row['full_name'],
        "name" => $row['full_name'],
        "role" => $role,
        "roles" => isset($row['_roles']) && is_array($row['_roles']) ? $row['_roles'] : [strtolower($role)],
        "canTeach" => $canTeach,
        "mustChangePassword" => !empty($row['must_change_password']),
        "menuPermissions" => $permissions,
        "menuPermissionsConfigured" => $permissionsConfigured,
        "studentId" => $row['student_id'] ?? null,
        "isActive" => !array_key_exists('is_active', $row) || (int)$row['is_active'] === 1,
        "profilePhotoUrl" => $avatar !== '' ? $avatar : null,
        "avatarUrl" => $avatar !== '' ? $avatar : null,
        "lastLoginAt" => $row['last_login_at'] ?? null,
        "createdAt" => $row['created_at']
    ];
}

function hasMenuPermissionsColumn($pdo) {
    try {
        $c = $pdo->query("SHOW COLUMNS FROM `portal_users` LIKE 'menu_permissions'");
        return $c && $c->rowCount() > 0;
    } catch (Exception $e) {
        return false;
    }
}

function countAssignedRecordsForUser($pdo, $userRow) {
    $uid = (int)($userRow['id'] ?? 0);
    $fullName = trim((string)($userRow['full_name'] ?? ''));
    $username = trim((string)($userRow['username'] ?? ''));
    $openLeads = 0;
    $openBatches = 0;
    $openTasks = 0;

    if ($fullName !== '' || $username !== '') {
        try {
            $names = [];
            if ($fullName !== '') $names[] = strtolower($fullName);
            if ($username !== '') $names[] = strtolower($username);
            $names = array_values(array_unique($names));
            $placeholders = implode(',', array_fill(0, count($names), '?'));
            $stmt = $pdo->prepare("
                SELECT COUNT(*) FROM enquiries
                WHERE COALESCE(is_deleted, 0) = 0
                  AND LOWER(TRIM(COALESCE(assigned_to, ''))) IN ({$placeholders})
                  AND LOWER(TRIM(COALESCE(status, ''))) NOT IN ('admission confirmed', 'confirmed', 'admitted', 'enrolled', 'lost / closed', 'lost', 'closed', 'dropped')
            ");
            $stmt->execute($names);
            $openLeads = (int)$stmt->fetchColumn();
        } catch (Exception $e) {}
    }

    if ($uid > 0) {
        try {
            $bStmt = $pdo->prepare("
                SELECT COUNT(*) FROM institute_batches
                WHERE instructor_id = ?
                  AND LOWER(TRIM(COALESCE(status, 'ongoing'))) NOT IN ('completed', 'cancelled', 'closed', 'archived')
            ");
            $bStmt->execute([$uid]);
            $openBatches = (int)$bStmt->fetchColumn();
        } catch (Exception $e) {}

        try {
            $tStmt = $pdo->prepare("
                SELECT COUNT(*) FROM staff_tasks
                WHERE assigned_to = ?
                  AND LOWER(TRIM(COALESCE(status, 'pending'))) NOT IN ('completed', 'closed', 'cancelled')
            ");
            $tStmt->execute([$uid]);
            $openTasks = (int)$tStmt->fetchColumn();
        } catch (Exception $e) {}
    }

    return [
        "userId" => $uid,
        "openLeadsCount" => $openLeads,
        "openBatchesCount" => $openBatches,
        "openTasksCount" => $openTasks,
        "totalCount" => $openLeads + $openBatches + $openTasks
    ];
}

function getUserAssignedRecords($pdo, $id) {
    $id = (int)$id;
    $stmt = $pdo->prepare("SELECT id, username, full_name, is_active FROM portal_users WHERE id = ? LIMIT 1");
    $stmt->execute([$id]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$row) {
        http_response_code(404);
        echo json_encode(["message" => "User not found."]);
        return;
    }
    echo json_encode(countAssignedRecordsForUser($pdo, $row));
}

function reassignUserRecordsInTransaction($pdo, $fromUser, $toUser, $actorName = 'Admin') {
    $fromId = (int)$fromUser['id'];
    $toId = (int)$toUser['id'];
    $toName = trim((string)($toUser['full_name'] ?: $toUser['username']));
    $fromNames = array_values(array_unique(array_filter([
        strtolower(trim((string)($fromUser['full_name'] ?? ''))),
        strtolower(trim((string)($fromUser['username'] ?? '')))
    ])));

    $reassignedLeads = 0;
    $reassignedBatches = 0;
    $reassignedTasks = 0;
    $now = date('Y-m-d H:i:s');

    if (!empty($fromNames)) {
        $ph = implode(',', array_fill(0, count($fromNames), '?'));
        $leadRowsStmt = $pdo->prepare("
            SELECT id FROM enquiries
            WHERE COALESCE(is_deleted, 0) = 0
              AND LOWER(TRIM(COALESCE(assigned_to, ''))) IN ({$ph})
              AND LOWER(TRIM(COALESCE(status, ''))) NOT IN ('admission confirmed', 'confirmed', 'admitted', 'enrolled', 'lost / closed', 'lost', 'closed', 'dropped')
        ");
        $leadRowsStmt->execute($fromNames);
        $leadIds = $leadRowsStmt->fetchAll(PDO::FETCH_COLUMN);

        if (!empty($leadIds)) {
            $updLead = $pdo->prepare("UPDATE enquiries SET assigned_to = ?, updated_at = ? WHERE id = ?");
            $remIns = $pdo->prepare("INSERT INTO remarks (enquiry_id, text, author, created_at) VALUES (?, ?, ?, ?)");
            $oldLabel = trim((string)($fromUser['full_name'] ?: $fromUser['username']));
            foreach ($leadIds as $lid) {
                $updLead->execute([$toName, $now, (int)$lid]);
                try {
                    $remIns->execute([(int)$lid, "Lead reassigned from {$oldLabel} to {$toName} upon account deactivation.", $actorName, $now]);
                } catch (Exception $e) {}
                $reassignedLeads++;
            }
        }
    }

    $updBatch = $pdo->prepare("
        UPDATE institute_batches SET instructor_id = ?
        WHERE instructor_id = ?
          AND LOWER(TRIM(COALESCE(status, 'ongoing'))) NOT IN ('completed', 'cancelled', 'closed', 'archived')
    ");
    $updBatch->execute([$toId, $fromId]);
    $reassignedBatches = $updBatch->rowCount();

    $updTask = $pdo->prepare("
        UPDATE staff_tasks SET assigned_to = ?, assignee_name = ?
        WHERE assigned_to = ?
          AND LOWER(TRIM(COALESCE(status, 'pending'))) NOT IN ('completed', 'closed', 'cancelled')
    ");
    $updTask->execute([$toId, $toName, $fromId]);
    $reassignedTasks = $updTask->rowCount();

    return [
        "leads" => $reassignedLeads,
        "batches" => $reassignedBatches,
        "tasks" => $reassignedTasks
    ];
}

function getUsers($pdo) {
    ensureUserAvatarColumn($pdo);
    $stmt = $pdo->query("
        SELECT u.*, link.student_id
        FROM portal_users u
        LEFT JOIN student_portal_links link ON link.portal_user_id = u.id
        ORDER BY u.created_at DESC, u.id DESC
    ");
    $users = [];
    while ($row = $stmt->fetch()) {
        $users[] = normalizeUser($row);
    }
    echo json_encode($users);
}

function validateStudentPortalLink($pdo, $studentId, $portalUserId = null) {
    $studentId = trim((string)$studentId);
    if ($studentId === '' || strlen($studentId) > 50) {
        http_response_code(400);
        echo json_encode(["message" => "Select a valid student record for this account."]);
        return false;
    }

    $student = $pdo->prepare("SELECT student_id, status FROM students WHERE student_id = ? LIMIT 1");
    $student->execute([$studentId]);
    $record = $student->fetch(PDO::FETCH_ASSOC);
    if (!$record) {
        http_response_code(400);
        echo json_encode(["message" => "The selected student record does not exist."]);
        return false;
    }
    if (strtolower(trim((string)($record['status'] ?? 'active'))) !== 'active') {
        $existingLink = false;
        if ($portalUserId !== null) {
            $existing = $pdo->prepare("SELECT portal_user_id FROM student_portal_links WHERE portal_user_id = ? AND student_id = ?");
            $existing->execute([(int)$portalUserId, $studentId]);
            $existingLink = $existing->fetchColumn() !== false;
        }
        if (!$existingLink) {
            http_response_code(409);
            echo json_encode(["message" => "Inactive students cannot be linked to a new portal account."]);
            return false;
        }
    }

    $duplicate = $pdo->prepare("
        SELECT portal_user_id
        FROM student_portal_links
        WHERE student_id = ? AND portal_user_id <> ?
        LIMIT 1
    ");
    $duplicate->execute([$studentId, (int)($portalUserId ?? 0)]);
    if ($duplicate->fetchColumn() !== false) {
        http_response_code(409);
        echo json_encode(["message" => "This student already has a linked portal account."]);
        return false;
    }

    return $studentId;
}

function createUser($pdo, $body) {
    $username = trim((string)($body['username'] ?? ''));
    $fullName = trim((string)($body['fullName'] ?? ''));
    $role = strtolower(trim((string)($body['role'] ?? '')));
    $password = (string)($body['password'] ?? '');
    $profilePhoto = $body['profilePhotoUrl'] ?? null;
    $menuPermissions = isset($body['menuPermissions']) && is_array($body['menuPermissions']) 
        ? json_encode(array_values(array_unique($body['menuPermissions']))) 
        : null;

    $allowedRoles = ['admin', 'faculty', 'teacher', 'receptionist', 'counselor', 'social_media', 'accountant', 'viewer', 'staff', 'user', 'student'];
    if ($username === '' || $fullName === '' || $role === '' || $password === '') {
        http_response_code(400);
        echo json_encode(["message" => "Username, full name, role, and password are required."]);
        return;
    }
    if (strlen($username) > 100 || strlen($fullName) > 190) {
        http_response_code(400);
        echo json_encode(["message" => "Username or full name exceeds the allowed length."]);
        return;
    }
    if (!in_array($role, $allowedRoles, true)) {
        http_response_code(400);
        echo json_encode(["message" => "Select a valid account role."]);
        return;
    }
    if (strlen($password) < 8) {
        http_response_code(400);
        echo json_encode(["message" => "Passwords must contain at least 8 characters."]);
        return;
    }

    $studentId = null;
    if ($role === 'student') {
        $studentId = validateStudentPortalLink($pdo, $body['studentId'] ?? '');
        if ($studentId === false) return;
    }

    $stmt = $pdo->prepare("SELECT id FROM portal_users WHERE username = ?");
    $stmt->execute([$username]);
    if ($stmt->fetch()) {
        http_response_code(409);
        echo json_encode(["message" => "User already exists."]);
        return;
    }

    $hash = password_hash($password, PASSWORD_DEFAULT);
    $now = date('Y-m-d H:i:s');

    $pdo->beginTransaction();
    try {
        if (hasMenuPermissionsColumn($pdo)) {
            $stmt = $pdo->prepare("INSERT INTO portal_users (username, full_name, password_hash, role, menu_permissions, profile_photo, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)");
            $stmt->execute([$username, $fullName, $hash, $role, $role === 'student' ? null : $menuPermissions, $profilePhoto, $now]);
        } else {
            $stmt = $pdo->prepare("INSERT INTO portal_users (username, full_name, password_hash, role, profile_photo, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)");
            $stmt->execute([$username, $fullName, $hash, $role, $profilePhoto, $now]);
        }
        $id = (int)$pdo->lastInsertId();
        if ($role === 'student') {
            $link = $pdo->prepare("INSERT INTO student_portal_links (portal_user_id, student_id) VALUES (?, ?)");
            $link->execute([$id, $studentId]);
        }
        $stmt = $pdo->prepare("
            SELECT u.*, link.student_id
            FROM portal_users u
            LEFT JOIN student_portal_links link ON link.portal_user_id = u.id
            WHERE u.id = ?
        ");
        $stmt->execute([$id]);
        $createdRow = $stmt->fetch(PDO::FETCH_ASSOC);
        // Save optional can_teach & multi-role assignments (Block B & H)
        try {
            if (array_key_exists('canTeach', $body)) {
                $ctVal = filter_var($body['canTeach'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
                $pdo->prepare("UPDATE portal_users SET can_teach = ? WHERE id = ?")->execute([$ctVal, $id]);
                $createdRow['can_teach'] = $ctVal;
            }
            if (isset($body['roles']) && is_array($body['roles'])) {
                $insUR = $pdo->prepare("INSERT IGNORE INTO user_roles (user_id, role_key, assigned_by) VALUES (?, ?, 'Admin')");
                foreach ($body['roles'] as $rk) {
                    $rkClean = strtolower(trim((string)$rk));
                    if ($rkClean !== '') $insUR->execute([$id, $rkClean]);
                }
            } else {
                $pdo->prepare("INSERT IGNORE INTO user_roles (user_id, role_key, assigned_by) VALUES (?, ?, 'Admin')")->execute([$id, $role]);
            }
        } catch (Throwable $e) {}
        require_once __DIR__ . '/../helpers/AuditLogger.php';
        $createdRow['_roles'] = getUserRolesList($pdo, $id, $role);
        $created = normalizeUser($createdRow);
        logPortalAudit($pdo, null, 'user_created', 'portal_user', $id, "Created user {$username} ({$role})", null, ['username' => $username, 'role' => $role, 'roles' => $createdRow['_roles']]);
        $pdo->commit();

        http_response_code(201);
        echo json_encode($created);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        if ($e instanceof PDOException && (string)$e->getCode() === '23000') {
            http_response_code(409);
            echo json_encode(["message" => "The username or student record is already linked to another account."]);
            return;
        }
        throw $e;
    }
}

function updateUser($pdo, $id, $body, $actor = null) {
    $id = (int)$id;
    if ($id < 1) {
        http_response_code(400);
        echo json_encode(["message" => "A valid user ID is required."]);
        return;
    }

    $currentStmt = $pdo->prepare("
        SELECT u.*, link.student_id
        FROM portal_users u
        LEFT JOIN student_portal_links link ON link.portal_user_id = u.id
        WHERE u.id = ?
    ");
    $currentStmt->execute([$id]);
    $current = $currentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$current) {
        http_response_code(404);
        echo json_encode(["message" => "User not found."]);
        return;
    }

    $fullName = $body['fullName'] ?? null;
    $role = array_key_exists('role', $body) ? strtolower(trim((string)$body['role'])) : $current['role'];
    $password = $body['password'] ?? null;
    $profilePhoto = $body['profilePhotoUrl'] ?? null;
    $menuPermissions = array_key_exists('menuPermissions', $body) 
        ? (is_array($body['menuPermissions']) ? json_encode(array_values(array_unique($body['menuPermissions']))) : null) 
        : null;

    $allowedRoles = ['admin', 'faculty', 'teacher', 'receptionist', 'counselor', 'social_media', 'accountant', 'viewer', 'staff', 'user', 'student'];
    if (!in_array($role, $allowedRoles, true)) {
        http_response_code(400);
        echo json_encode(["message" => "Select a valid account role."]);
        return;
    }
    if ($fullName !== null && (trim((string)$fullName) === '' || strlen(trim((string)$fullName)) > 190)) {
        http_response_code(400);
        echo json_encode(["message" => "Enter a full name of 1 to 190 characters."]);
        return;
    }
    if ($password !== null && $password !== '' && strlen((string)$password) < 8) {
        http_response_code(400);
        echo json_encode(["message" => "Passwords must contain at least 8 characters."]);
        return;
    }
    $isActive = null;
    if (array_key_exists('isActive', $body)) {
        $isActive = filter_var($body['isActive'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
        if ($isActive === null) {
            http_response_code(400);
            echo json_encode(["message" => "Account status must be true or false."]);
            return;
        }
        if (!$isActive && $actor && (int)($actor['sub'] ?? 0) === $id) {
            http_response_code(400);
            echo json_encode(["message" => "You cannot deactivate your own account."]);
            return;
        }
    }

    $studentId = null;
    if ($role === 'student') {
        $studentId = validateStudentPortalLink($pdo, $body['studentId'] ?? ($current['student_id'] ?? ''), $id);
        if ($studentId === false) return;
    }
    
    $updates = [];
    $params = [];
    
    if ($fullName !== null) {
        $updates[] = "full_name = ?";
        $params[] = $fullName;
    }
    $updates[] = "role = ?";
    $params[] = $role;
    if ((array_key_exists('menuPermissions', $body) || in_array($role, ['admin', 'student'], true))
        && hasMenuPermissionsColumn($pdo)) {
        $updates[] = "menu_permissions = ?";
        $params[] = $role === 'admin' || $role === 'student' ? null : $menuPermissions;
    }
    if ($password !== null && $password !== '') {
        $updates[] = "password_hash = ?";
        $params[] = password_hash($password, PASSWORD_DEFAULT);
    }
    if (array_key_exists('profilePhotoUrl', $body)) {
        $updates[] = "profile_photo = ?";
        $params[] = $profilePhoto;
    }
    if (array_key_exists('isActive', $body)) {
        $updates[] = "is_active = ?";
        $params[] = $isActive ? 1 : 0;
    }

    $params[] = $id;
    $deactivatingNow = ($isActive === false && (int)($current['is_active'] ?? 1) === 1);
    $reassignToUser = null;
    $assignedCounts = null;

    if ($deactivatingNow) {
        $assignedCounts = countAssignedRecordsForUser($pdo, $current);
        if ($assignedCounts['totalCount'] > 0) {
            $reassignToId = (int)($body['reassignToUserId'] ?? $body['reassign_to_user_id'] ?? 0);
            if ($reassignToId < 1 || $reassignToId === $id) {
                http_response_code(409);
                echo json_encode([
                    "error" => true,
                    "conflict" => true,
                    "reassignmentRequired" => true,
                    "openLeadsCount" => $assignedCounts['openLeadsCount'],
                    "openBatchesCount" => $assignedCounts['openBatchesCount'],
                    "openTasksCount" => $assignedCounts['openTasksCount'],
                    "totalCount" => $assignedCounts['totalCount'],
                    "message" => "Reassign {$assignedCounts['openLeadsCount']} open lead(s), {$assignedCounts['openBatchesCount']} active batch(es), and {$assignedCounts['openTasksCount']} open task(s) before deactivating this user."
                ]);
                return;
            }
            $targetStmt = $pdo->prepare("SELECT id, username, full_name, is_active FROM portal_users WHERE id = ? AND is_active = 1 LIMIT 1");
            $targetStmt->execute([$reassignToId]);
            $reassignToUser = $targetStmt->fetch(PDO::FETCH_ASSOC);
            if (!$reassignToUser) {
                http_response_code(400);
                echo json_encode(["message" => "Select an active replacement staff account for reassignment."]);
                return;
            }
        }
    }

    $pdo->beginTransaction();
    try {
        $reassignedSummary = null;
        if ($deactivatingNow && $reassignToUser) {
            $actorName = trim((string)($actor['name'] ?? $actor['username'] ?? 'Admin'));
            $reassignedSummary = reassignUserRecordsInTransaction($pdo, $current, $reassignToUser, $actorName);
        }

        $sql = "UPDATE portal_users SET " . implode(', ', $updates) . " WHERE id = ?";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);

        if ($role === 'student') {
            if (($current['student_id'] ?? null) !== $studentId) {
                $pdo->prepare("DELETE FROM student_portal_links WHERE portal_user_id = ?")->execute([$id]);
                $pdo->prepare("INSERT INTO student_portal_links (portal_user_id, student_id) VALUES (?, ?)")->execute([$id, $studentId]);
            }
        } else {
            $pdo->prepare("DELETE FROM student_portal_links WHERE portal_user_id = ?")->execute([$id]);
        }

        $stmt = $pdo->prepare("
            SELECT u.*, link.student_id
            FROM portal_users u
            LEFT JOIN student_portal_links link ON link.portal_user_id = u.id
            WHERE u.id = ?
        ");
        $stmt->execute([$id]);
        $updated = $stmt->fetch(PDO::FETCH_ASSOC);
        try {
            if (array_key_exists('canTeach', $body)) {
                $ctVal = filter_var($body['canTeach'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
                $pdo->prepare("UPDATE portal_users SET can_teach = ? WHERE id = ?")->execute([$ctVal, $id]);
                $updated['can_teach'] = $ctVal;
            }
            if (array_key_exists('mustChangePassword', $body)) {
                $mcpVal = filter_var($body['mustChangePassword'], FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
                $pdo->prepare("UPDATE portal_users SET must_change_password = ? WHERE id = ?")->execute([$mcpVal, $id]);
                $updated['must_change_password'] = $mcpVal;
            }
            if (isset($body['roles']) && is_array($body['roles'])) {
                $cleanRoles = array_values(array_unique(array_filter(array_map(function($rk) {
                    return strtolower(trim((string)$rk));
                }, $body['roles']))));
                if (!empty($cleanRoles)) {
                    $pdo->prepare("DELETE FROM user_roles WHERE user_id = ?")->execute([$id]);
                    $insUR = $pdo->prepare("INSERT IGNORE INTO user_roles (user_id, role_key, assigned_by) VALUES (?, ?, ?)");
                    $actorNameForRole = trim((string)($actor['name'] ?? $actor['username'] ?? 'Admin'));
                    foreach ($cleanRoles as $rk) {
                        $insUR->execute([$id, $rk, $actorNameForRole]);
                    }
                }
            }
        } catch (Throwable $e) {}
        require_once __DIR__ . '/../helpers/AuditLogger.php';
        $updated['_roles'] = getUserRolesList($pdo, $id, $updated['role'] ?? $role);
        if ($deactivatingNow) {
            logPortalAudit($pdo, $actor, 'user_deactivated', 'portal_user', $id, "Deactivated {$current['username']}", ['isActive' => true, 'role' => $current['role']], ['isActive' => false, 'reassigned' => $reassignedSummary]);
        } elseif (strtolower((string)$current['role']) !== strtolower((string)$role) || isset($body['roles'])) {
            logPortalAudit($pdo, $actor, 'user_role_changed', 'portal_user', $id, "Updated roles for {$current['username']}", ['role' => $current['role']], ['role' => $role, 'roles' => $updated['_roles']]);
        }
        $pdo->commit();
        echo json_encode(normalizeUser($updated));
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        if ($e instanceof PDOException && (string)$e->getCode() === '23000') {
            http_response_code(409);
            echo json_encode(["message" => "This student record is already linked to another account."]);
            return;
        }
        throw $e;
    }
}

function deleteUser($pdo, $id, $actor = null, $body = null) {
    $id = (int)$id;
    if ($id < 1) {
        http_response_code(400);
        echo json_encode(["message" => "A valid user ID is required."]);
        return;
    }
    if ($actor && (int)($actor['sub'] ?? 0) === $id) {
        http_response_code(400);
        echo json_encode(["message" => "You cannot deactivate your own account."]);
        return;
    }
    $uStmt = $pdo->prepare("SELECT id, username, full_name, is_active FROM portal_users WHERE id = ? LIMIT 1");
    $uStmt->execute([$id]);
    $current = $uStmt->fetch(PDO::FETCH_ASSOC);
    if (!$current) {
        http_response_code(404);
        echo json_encode(["message" => "User not found."]);
        return;
    }

    $assignedCounts = countAssignedRecordsForUser($pdo, $current);
    $reassignToUser = null;
    if ($assignedCounts['totalCount'] > 0) {
        $reassignToId = (int)($body['reassignToUserId'] ?? $body['reassign_to_user_id'] ?? 0);
        if ($reassignToId < 1 || $reassignToId === $id) {
            http_response_code(409);
            echo json_encode([
                "error" => true,
                "conflict" => true,
                "reassignmentRequired" => true,
                "openLeadsCount" => $assignedCounts['openLeadsCount'],
                "openBatchesCount" => $assignedCounts['openBatchesCount'],
                "openTasksCount" => $assignedCounts['openTasksCount'],
                "totalCount" => $assignedCounts['totalCount'],
                "message" => "Reassign {$assignedCounts['openLeadsCount']} open lead(s), {$assignedCounts['openBatchesCount']} active batch(es), and {$assignedCounts['openTasksCount']} open task(s) before deactivating this user."
            ]);
            return;
        }
        $targetStmt = $pdo->prepare("SELECT id, username, full_name, is_active FROM portal_users WHERE id = ? AND is_active = 1 LIMIT 1");
        $targetStmt->execute([$reassignToId]);
        $reassignToUser = $targetStmt->fetch(PDO::FETCH_ASSOC);
        if (!$reassignToUser) {
            http_response_code(400);
            echo json_encode(["message" => "Select an active replacement staff account for reassignment."]);
            return;
        }
    }

    $pdo->beginTransaction();
    try {
        if ($reassignToUser) {
            $actorName = trim((string)($actor['name'] ?? $actor['username'] ?? 'Admin'));
            reassignUserRecordsInTransaction($pdo, $current, $reassignToUser, $actorName);
        }
        $stmt = $pdo->prepare("UPDATE portal_users SET is_active = 0 WHERE id = ?");
        $stmt->execute([$id]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    echo json_encode(["message" => "User account deactivated. Historical records were preserved."]);
}

function updateMyAvatar($pdo, $body, $actor) {
    ensureUserAvatarColumn($pdo);
    $userId = (int)($actor['sub'] ?? 0);
    if ($userId < 1) {
        http_response_code(401);
        echo json_encode(["message" => "Unauthorized."]);
        return;
    }

    $remove = !empty($body['remove']);
    $rawData = '';
    if (!$remove) {
        $rawData = trim((string)($body['avatarUrl'] ?? ($body['dataUrl'] ?? ($body['avatarData'] ?? ($body['profilePhotoUrl'] ?? '')))));
        if ($rawData === '' && empty($_FILES['avatar'])) {
            $remove = true;
        }
    }

    $savedUrl = null;
    if (!$remove) {
        if (!empty($_FILES['avatar']) && is_uploaded_file($_FILES['avatar']['tmp_name'])) {
            $size = (int)($_FILES['avatar']['size'] ?? 0);
            if ($size <= 0 || $size > 2 * 1024 * 1024) {
                http_response_code(400);
                echo json_encode(["message" => "Avatar image must be 2MB or smaller."]);
                return;
            }
            $mime = mime_content_type($_FILES['avatar']['tmp_name']);
            $allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
            if (!in_array($mime, $allowedMimes, true)) {
                http_response_code(400);
                echo json_encode(["message" => "Only JPG, PNG, and WebP images are supported."]);
                return;
            }
            $bytes = file_get_contents($_FILES['avatar']['tmp_name']);
            $savedUrl = 'data:' . $mime . ';base64,' . base64_encode($bytes);
        } else {
            if (!preg_match('/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+\/=\s]+)$/i', $rawData, $m)) {
                http_response_code(400);
                echo json_encode(["message" => "Invalid image format. Upload a JPG, PNG, or WebP photo up to 2MB."]);
                return;
            }
            $decoded = base64_decode(preg_replace('/\s+/', '', $m[2]), true);
            if ($decoded === false || strlen($decoded) > 2 * 1024 * 1024) {
                http_response_code(400);
                echo json_encode(["message" => "Avatar image exceeds the 2MB size limit."]);
                return;
            }
            $ext = strtolower($m[1]) === 'jpeg' ? 'jpg' : strtolower($m[1]);
            // Save optimized file in uploads/avatars/ when small disk storage is writable, otherwise store compact optimized data URL
            $savedDiskUrl = null;
            if (strlen($decoded) > 150000) {
                $dir = dirname(__DIR__) . '/uploads/avatars';
                if ((is_dir($dir) || @mkdir($dir, 0755, true)) && is_writable($dir)) {
                    $fileName = 'avatar_' . $userId . '_' . time() . '.' . $ext;
                    $fullPath = $dir . '/' . $fileName;
                    if (@file_put_contents($fullPath, $decoded) !== false) {
                        $basePrefix = rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? ''), '/\\');
                        $savedDiskUrl = ($basePrefix !== '' && $basePrefix !== '.' ? $basePrefix : '/api') . '/uploads/avatars/' . $fileName;
                    }
                }
            }
            $savedUrl = $savedDiskUrl ?: $rawData;
        }
    }

    try {
        $stmt = $pdo->prepare("UPDATE portal_users SET avatar_url = ?, profile_photo = ? WHERE id = ?");
        $stmt->execute([$savedUrl, $savedUrl, $userId]);
    } catch (Exception $e) {
        $stmt = $pdo->prepare("UPDATE portal_users SET avatar_url = ? WHERE id = ?");
        $stmt->execute([$savedUrl, $userId]);
    }

    $fetch = $pdo->prepare("
        SELECT u.*, link.student_id
        FROM portal_users u
        LEFT JOIN student_portal_links link ON link.portal_user_id = u.id
        WHERE u.id = ?
        LIMIT 1
    ");
    $fetch->execute([$userId]);
    $updated = $fetch->fetch(PDO::FETCH_ASSOC);

    echo json_encode([
        "ok" => true,
        "avatarUrl" => $savedUrl,
        "profilePhotoUrl" => $savedUrl,
        "message" => $remove ? "Profile photo removed." : "Profile photo updated.",
        "user" => $updated ? normalizeUser($updated) : null
    ]);
}
