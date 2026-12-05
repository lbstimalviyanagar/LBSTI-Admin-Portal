<?php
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

    return [
        "id" => (int)$row['id'],
        "username" => $row['username'],
        "fullName" => $row['full_name'],
        "role" => $role,
        "menuPermissions" => $permissions,
        "menuPermissionsConfigured" => $permissionsConfigured,
        "studentId" => $row['student_id'] ?? null,
        "isActive" => !array_key_exists('is_active', $row) || (int)$row['is_active'] === 1,
        "profilePhotoUrl" => $row['profile_photo'] ?? null,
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

function getUsers($pdo) {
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

    $allowedRoles = ['admin', 'faculty', 'teacher', 'receptionist', 'counselor', 'staff', 'user', 'student'];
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
        $created = normalizeUser($stmt->fetch(PDO::FETCH_ASSOC));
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

    $allowedRoles = ['admin', 'faculty', 'teacher', 'receptionist', 'counselor', 'staff', 'user', 'student'];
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
    $pdo->beginTransaction();
    try {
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

function deleteUser($pdo, $id, $actor = null) {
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
    $stmt = $pdo->prepare("UPDATE portal_users SET is_active = 0 WHERE id = ?");
    $stmt->execute([$id]);
    if ($stmt->rowCount() === 0) {
        $exists = $pdo->prepare("SELECT id FROM portal_users WHERE id = ?");
        $exists->execute([$id]);
        if (!$exists->fetchColumn()) {
            http_response_code(404);
            echo json_encode(["message" => "User not found."]);
            return;
        }
    }
    echo json_encode(["message" => "User account deactivated. Historical records were preserved."]);
}
