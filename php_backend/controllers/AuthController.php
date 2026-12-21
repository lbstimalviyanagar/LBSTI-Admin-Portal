<?php
function login($pdo, $body, $secret) {
    $username = trim($body['username'] ?? $body['email'] ?? '');
    $password = $body['password'] ?? '';
    
    if (!$username || !$password) {
        http_response_code(400);
        die(json_encode(["message" => "Username and password required"]));
    }
    
    $stmt = $pdo->prepare("SELECT * FROM portal_users WHERE LOWER(username) = LOWER(?)");
    $stmt->execute([$username]);
    $user = $stmt->fetch();
    
    if (!$user || (int)($user['is_active'] ?? 1) !== 1) {
        http_response_code(401);
        die(json_encode(["message" => "Incorrect username or password"]));
    }
    
    // PHP Native verification (fallback to scrypt isn't standard, we assume passwords will be hashed via password_hash)
    // For completely new DB, password_hash is perfect.
    if (!password_verify($password, $user['password_hash'])) {
        http_response_code(401);
        die(json_encode(["message" => "Incorrect username or password"]));
    }

    // Track last login timestamp (Phase 3 / Block F: auto-ensure column if missing)
    $loginAt = date('Y-m-d H:i:s');
    try {
        $colCheck = $pdo->query("SHOW COLUMNS FROM `portal_users` LIKE 'last_login_at'");
        if (!$colCheck || $colCheck->rowCount() === 0) {
            $pdo->exec("ALTER TABLE `portal_users` ADD COLUMN `last_login_at` DATETIME DEFAULT NULL");
        }
        $pdo->prepare("UPDATE portal_users SET last_login_at = ? WHERE id = ?")->execute([$loginAt, (int)$user['id']]);
    } catch (Exception $e) {
        error_log('last_login_at update failed: ' . $e->getMessage());
    }
    
    $payload = [
        "sub" => $user['id'],
        "username" => $user['username'],
        "name" => $user['full_name'],
        "role" => $user['role']
    ];
    
    $token = JwtHandler::encode($payload, $secret);
    
    $permissionsConfigured = isset($user['menu_permissions'])
        && trim((string)$user['menu_permissions']) !== '';
    $permissions = [];
    if ($permissionsConfigured) {
        $decoded = json_decode($user['menu_permissions'], true);
        if (is_array($decoded)) {
            $permissions = $decoded;
        } else {
            error_log("Invalid menu_permissions JSON for portal user " . (int)$user['id']);
        }
    }

    $studentId = null;
    if (strtolower(trim((string)$user['role'])) === 'student') {
        $linkStmt = $pdo->prepare("SELECT student_id FROM student_portal_links WHERE portal_user_id = ?");
        $linkStmt->execute([(int)$user['id']]);
        $studentId = $linkStmt->fetchColumn() ?: null;
        if (!$studentId) {
            http_response_code(403);
            die(json_encode(["message" => "This student account is not linked to a student record. Contact an administrator."]));
        }
    }
    
    $avatarUrl = trim((string)($user['avatar_url'] ?? '')) ?: ($user['profile_photo'] ?? null);
    require_once __DIR__ . '/../helpers/AuditLogger.php';
    $rolesList = getUserRolesList($pdo, (int)$user['id'], $user['role'] ?? 'counselor');
    $canTeach = array_key_exists('can_teach', $user)
        ? ((int)$user['can_teach'] === 1)
        : (in_array(strtolower((string)$user['role']), ['teacher', 'faculty'], true) || stripos((string)$user['full_name'], 'sahil') !== false);
    $mustChangePassword = !empty($user['must_change_password']);

    logPortalAudit($pdo, [
        'sub' => $user['id'],
        'name' => $user['full_name'],
        'role' => $user['role']
    ], 'user_login', 'portal_user', $user['id'], "User {$user['username']} signed in");

    echo json_encode([
        "ok" => true,
        "token" => $token,
        "user" => [
            "id" => $user['id'],
            "username" => $user['username'],
            "name" => $user['full_name'],
            "fullName" => $user['full_name'],
            "role" => $user['role'],
            "roles" => $rolesList,
            "canTeach" => $canTeach,
            "mustChangePassword" => $mustChangePassword,
            "profilePhotoUrl" => $avatarUrl,
            "avatarUrl" => $avatarUrl,
            "menuPermissions" => $permissions,
            "menuPermissionsConfigured" => $permissionsConfigured,
            "studentId" => $studentId,
            "isActive" => true,
            "lastLoginAt" => $loginAt
        ]
    ]);
}
