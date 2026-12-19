<?php

function ensurePortalSettingsTable($pdo) {
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS `portal_settings` (
            `setting_key` VARCHAR(100) NOT NULL,
            `setting_value` TEXT DEFAULT NULL,
            `updated_by` VARCHAR(190) DEFAULT NULL,
            `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (`setting_key`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
        $seed = $pdo->prepare("INSERT IGNORE INTO `portal_settings` (`setting_key`, `setting_value`, `updated_by`) VALUES (?, ?, 'system')");
        $seed->execute(['lead_assignment_mode', 'single']);
        $seed->execute(['lead_default_assignee', 'Sahil Choudhary']);
        $seed->execute(['lead_round_robin_index', '0']);
    } catch (Exception $e) {}
}

function getPortalSetting($pdo, $key, $default = '') {
    ensurePortalSettingsTable($pdo);
    try {
        $stmt = $pdo->prepare("SELECT setting_value FROM portal_settings WHERE setting_key = ? LIMIT 1");
        $stmt->execute([$key]);
        $val = $stmt->fetchColumn();
        return ($val !== false && $val !== null) ? (string)$val : $default;
    } catch (Exception $e) {
        return $default;
    }
}

function setPortalSetting($pdo, $key, $value, $actorName = 'Admin') {
    ensurePortalSettingsTable($pdo);
    $stmt = $pdo->prepare("
        INSERT INTO portal_settings (setting_key, setting_value, updated_by, updated_at)
        VALUES (?, ?, ?, NOW())
        ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by), updated_at = NOW()
    ");
    $stmt->execute([$key, (string)$value, $actorName]);
}

function getActiveCounselorsList($pdo) {
    try {
        $stmt = $pdo->query("
            SELECT id, username, full_name, role
            FROM portal_users
            WHERE is_active = 1
              AND LOWER(TRIM(role)) IN ('counselor', 'receptionist', 'admin')
            ORDER BY id ASC
        ");
        return $stmt ? $stmt->fetchAll(PDO::FETCH_ASSOC) : [];
    } catch (Exception $e) {
        return [];
    }
}

/**
 * Resolves the next lead assignee according to portal_settings:
 *  - 'single' (default): returns lead_default_assignee (default 'Sahil Choudhary').
 *  - 'round_robin': rotates across active counselors (falling back to admins if none).
 */
function resolveNextLeadAssignee($pdo) {
    $mode = strtolower(trim(getPortalSetting($pdo, 'lead_assignment_mode', 'single')));
    $defaultAssignee = trim(getPortalSetting($pdo, 'lead_default_assignee', 'Sahil Choudhary')) ?: 'Sahil Choudhary';

    if ($mode !== 'round_robin') {
        return $defaultAssignee;
    }

    $candidates = getActiveCounselorsList($pdo);
    $counselorsOnly = array_values(array_filter($candidates, function($u) {
        return strtolower(trim($u['role'] ?? '')) === 'counselor';
    }));
    $pool = !empty($counselorsOnly) ? $counselorsOnly : $candidates;
    if (empty($pool)) {
        return $defaultAssignee;
    }

    $idx = (int)getPortalSetting($pdo, 'lead_round_robin_index', '0');
    $pick = $pool[$idx % count($pool)];
    $nextIdx = ($idx + 1) % count($pool);
    setPortalSetting($pdo, 'lead_round_robin_index', (string)$nextIdx, 'round_robin');

    return trim((string)($pick['full_name'] ?: $pick['username'])) ?: $defaultAssignee;
}

function getLeadAssignmentSettings($pdo) {
    ensurePortalSettingsTable($pdo);
    $mode = strtolower(trim(getPortalSetting($pdo, 'lead_assignment_mode', 'single')));
    $defaultAssignee = trim(getPortalSetting($pdo, 'lead_default_assignee', 'Sahil Choudhary')) ?: 'Sahil Choudhary';
    $rrIndex = (int)getPortalSetting($pdo, 'lead_round_robin_index', '0');

    $candidates = getActiveCounselorsList($pdo);
    $counselorPool = array_values(array_map(function($u) {
        return [
            'id' => (int)$u['id'],
            'name' => trim((string)($u['full_name'] ?: $u['username'])),
            'role' => $u['role']
        ];
    }, $candidates));

    echo json_encode([
        'mode' => $mode === 'round_robin' ? 'round_robin' : 'single',
        'defaultAssignee' => $defaultAssignee,
        'roundRobinIndex' => $rrIndex,
        'activeCandidates' => $counselorPool
    ]);
}

function updateLeadAssignmentSettings($pdo, $body, $actor = null) {
    if (strtolower(trim((string)($actor['role'] ?? ''))) !== 'admin') {
        http_response_code(403);
        echo json_encode(['message' => 'Only administrators can change lead assignment settings.']);
        return;
    }

    $mode = strtolower(trim((string)($body['mode'] ?? 'single')));
    if (!in_array($mode, ['single', 'round_robin'], true)) {
        http_response_code(400);
        echo json_encode(['message' => "Assignment mode must be 'single' or 'round_robin'."]);
        return;
    }

    $defaultAssignee = trim((string)($body['defaultAssignee'] ?? 'Sahil Choudhary'));
    if ($defaultAssignee === '') {
        $defaultAssignee = 'Sahil Choudhary';
    }

    $actorName = trim((string)($actor['name'] ?? $actor['username'] ?? 'Admin'));
    setPortalSetting($pdo, 'lead_assignment_mode', $mode, $actorName);
    setPortalSetting($pdo, 'lead_default_assignee', $defaultAssignee, $actorName);

    getLeadAssignmentSettings($pdo);
}
