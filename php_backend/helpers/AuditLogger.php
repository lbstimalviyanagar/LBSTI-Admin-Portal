<?php

/**
 * Shared Audit Logger & Multi-Role RBAC Helpers (Phase 8 — Block H)
 *
 * Strictly safe rollout:
 * - logPortalAudit() never throws or breaks the main request if audit table is unavailable.
 * - getUserRoles() reads user_roles (falls back to portal_users.role).
 * - isRbacEnforced() checks portal_settings.rbac_enforce === '1' (defaults to false for safe rollout!).
 */

function logPortalAudit($pdo, $user, $action, $entityType, $entityId = null, $summary = '', $oldValue = null, $newValue = null) {
    try {
        $actorId = isset($user['sub']) ? (int)$user['sub'] : (isset($user['id']) ? (int)$user['id'] : null);
        $actorName = trim((string)($user['name'] ?? ($user['fullName'] ?? ($user['username'] ?? 'System'))));
        $actorRole = strtolower(trim((string)($user['role'] ?? '')));
        $ip = $_SERVER['HTTP_X_FORWARDED_FOR'] ?? ($_SERVER['REMOTE_ADDR'] ?? null);
        if ($ip !== null) $ip = substr(trim(explode(',', (string)$ip)[0]), 0, 64);

        $stmt = $pdo->prepare("
            INSERT INTO `portal_audit_logs`
                (`actor_id`, `actor_name`, `actor_role`, `action`, `entity_type`, `entity_id`, `summary`, `old_value_json`, `new_value_json`, `ip_address`)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $stmt->execute([
            $actorId ?: null,
            $actorName ?: 'System',
            $actorRole ?: null,
            substr((string)$action, 0, 80),
            substr((string)$entityType, 0, 60),
            $entityId !== null ? substr((string)$entityId, 0, 80) : null,
            substr((string)$summary, 0, 255),
            $oldValue !== null ? json_encode($oldValue, JSON_UNESCAPED_UNICODE) : null,
            $newValue !== null ? json_encode($newValue, JSON_UNESCAPED_UNICODE) : null,
            $ip
        ]);
    } catch (Throwable $e) {
        error_log('Audit log write skipped: ' . $e->getMessage());
    }
}

function getUserRolesList($pdo, $userId, $fallbackRole = 'counselor') {
    $roles = [];
    try {
        $stmt = $pdo->prepare("SELECT role_key FROM `user_roles` WHERE user_id = ?");
        $stmt->execute([(int)$userId]);
        $roles = array_values(array_filter(array_map('strtolower', array_map('trim', $stmt->fetchAll(PDO::FETCH_COLUMN)))));
    } catch (Throwable $e) {}
    if (empty($roles)) {
        $r = strtolower(trim((string)$fallbackRole));
        if ($r === 'faculty') $r = 'teacher';
        if ($r !== '') $roles = [$r];
    }
    return array_values(array_unique($roles));
}

function isRbacEnforced($pdo) {
    try {
        $stmt = $pdo->prepare("SELECT setting_value FROM `portal_settings` WHERE setting_key = 'rbac_enforce' LIMIT 1");
        $stmt->execute();
        return trim((string)$stmt->fetchColumn()) === '1';
    } catch (Throwable $e) {
        return false;
    }
}

function userHasAnyRole($user, array $allowedRoles) {
    $primary = strtolower(trim((string)($user['role'] ?? '')));
    if ($primary === 'admin') return true;
    $roles = is_array($user['roles'] ?? null) ? array_map('strtolower', $user['roles']) : [];
    if ($primary !== '' && !in_array($primary, $roles, true)) {
        $roles[] = $primary;
    }
    if (in_array('admin', $roles, true)) return true;
    foreach ($allowedRoles as $allowed) {
        $a = strtolower(trim($allowed));
        if ($a === 'faculty') $a = 'teacher';
        if (in_array($a, $roles, true)) return true;
        if ($a === 'teacher' && in_array('faculty', $roles, true)) return true;
    }
    return false;
}

function requireRoleForAction($pdo, $user, array $allowedRoles, $message = 'You do not have permission for this action.') {
    if (!isRbacEnforced($pdo)) return; // Safe rollout: shadow mode until admin flips rbac_enforce=1
    if (!userHasAnyRole($user, $allowedRoles)) {
        http_response_code(403);
        echo json_encode(["error" => true, "message" => $message]);
        exit();
    }
}

function listAuditLogs($pdo, $limit = 150) {
    $limit = max(1, min(500, (int)($_GET['limit'] ?? $limit)));
    $entity = trim((string)($_GET['entity'] ?? ''));
    $action = trim((string)($_GET['action'] ?? ''));
    $where = [];
    $params = [];
    if ($entity !== '') {
        $where[] = "entity_type = ?";
        $params[] = $entity;
    }
    if ($action !== '') {
        $where[] = "action = ?";
        $params[] = $action;
    }
    $wSql = !empty($where) ? ("WHERE " . implode(" AND ", $where)) : "";
    try {
        $stmt = $pdo->prepare("SELECT * FROM `portal_audit_logs` {$wSql} ORDER BY id DESC LIMIT {$limit}");
        $stmt->execute($params);
        echo json_encode(["logs" => $stmt->fetchAll(PDO::FETCH_ASSOC)]);
    } catch (Throwable $e) {
        echo json_encode(["logs" => [], "warning" => "Audit log table not initialized yet."]);
    }
}
