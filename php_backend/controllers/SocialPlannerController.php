<?php

date_default_timezone_set('Asia/Kolkata');

function ensureSocialPlannerTable($pdo) {
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS `social_media_planner` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `title` VARCHAR(255) NOT NULL,
            `platform` VARCHAR(50) NOT NULL DEFAULT 'Instagram',
            `content_type` VARCHAR(50) NOT NULL DEFAULT 'Post',
            `scheduled_date` DATE NOT NULL,
            `scheduled_time` VARCHAR(20) DEFAULT '10:00 AM',
            `status` VARCHAR(50) NOT NULL DEFAULT 'Draft',
            `caption_text` LONGTEXT DEFAULT NULL,
            `hashtags` TEXT DEFAULT NULL,
            `media_url` LONGTEXT DEFAULT NULL,
            `assigned_to` VARCHAR(190) DEFAULT NULL,
            `notes` TEXT DEFAULT NULL,
            `created_by` VARCHAR(190) DEFAULT 'Admin',
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            KEY `idx_scheduled_date` (`scheduled_date`),
            KEY `idx_platform` (`platform`),
            KEY `idx_status` (`status`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        $cols = $pdo->query("SHOW COLUMNS FROM `social_media_planner`")->fetchAll(PDO::FETCH_COLUMN);
        if (!in_array('cta', $cols, true)) {
            $pdo->exec("ALTER TABLE `social_media_planner` ADD COLUMN `cta` VARCHAR(255) DEFAULT NULL AFTER `hashtags`");
        }
    } catch (Exception $e) {}
}

function getSocialPosts($pdo) {
    ensureSocialPlannerTable($pdo);
    try {
        $platform = $_GET['platform'] ?? null;
        $status = $_GET['status'] ?? null;
        $month = $_GET['month'] ?? null;
        $q = $_GET['q'] ?? null;

        $conditions = ["NOT (created_by = ? AND title IN (?, ?, ?))"];
        $params = [
            "System",
            "New Batch Announcement: Full Stack & Python",
            "Student Achievement Spotlight: ADCA Certified",
            "Top 5 Excel Hacks Every Accountant Must Know"
        ];

        if (!empty($platform) && strtolower($platform) !== 'all') {
            $conditions[] = "LOWER(TRIM(platform)) = LOWER(TRIM(?))";
            $params[] = $platform;
        }

        if (!empty($status) && strtolower($status) !== 'all') {
            $conditions[] = "LOWER(TRIM(status)) = LOWER(TRIM(?))";
            $params[] = $status;
        }

        if (!empty($month) && strtolower($month) !== 'all') {
            $conditions[] = "DATE_FORMAT(scheduled_date, '%Y-%m') = ?";
            $params[] = $month;
        }

        if (!empty($q)) {
            $like = "%" . trim($q) . "%";
            $conditions[] = "(title LIKE ? OR caption_text LIKE ? OR hashtags LIKE ? OR assigned_to LIKE ?)";
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
        }

        $whereClause = !empty($conditions) ? "WHERE " . implode(" AND ", $conditions) : "";

        $stmt = $pdo->prepare("SELECT * FROM social_media_planner {$whereClause} ORDER BY scheduled_date ASC, id ASC");
        $stmt->execute($params);
        echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function createSocialPost($pdo, $body, $user = null) {
    ensureSocialPlannerTable($pdo);
    $title = trim($body['title'] ?? '');
    $rawScheduledAt = trim($body['scheduled_at'] ?? $body['scheduledAt'] ?? '');
    $date = trim($body['scheduled_date'] ?? $body['scheduledDate'] ?? '');
    $time = trim($body['scheduled_time'] ?? $body['scheduledTime'] ?? '');
    if ($rawScheduledAt !== '' && ($date === '' || $time === '')) {
        $ts = strtotime(str_replace('T', ' ', $rawScheduledAt));
        if ($ts !== false) {
            if ($date === '') $date = date('Y-m-d', $ts);
            if ($time === '') $time = date('g:i A', $ts);
        }
    }
    if ($date === '') $date = date('Y-m-d');
    if ($time === '') $time = '10:00 AM';

    if (!$title) {
        http_response_code(400);
        echo json_encode(["message" => "Post title is required."]);
        return;
    }

    $platform = trim($body['platform'] ?? 'Instagram');
    $contentType = trim($body['content_type'] ?? $body['contentType'] ?? 'Post');
    $status = trim($body['status'] ?? 'Idea');
    $allowedStatuses = ['Idea', 'Draft', 'Scheduled', 'Published', 'Archived'];
    if (!in_array($status, $allowedStatuses, true)) $status = 'Draft';
    $caption = trim($body['caption_text'] ?? $body['captionText'] ?? $body['caption'] ?? '');
    $hashtags = trim($body['hashtags'] ?? '');
    $cta = trim($body['cta'] ?? '');
    $mediaUrl = trim($body['media_url'] ?? $body['mediaUrl'] ?? '');
    $assignedTo = trim($body['assigned_to'] ?? $body['assignedTo'] ?? '');
    $notes = trim($body['notes'] ?? '');
    $createdBy = !empty($user['name']) ? $user['name'] : (!empty($user['username']) ? $user['username'] : 'Admin');

    try {
        $stmt = $pdo->prepare("INSERT INTO social_media_planner 
            (title, platform, content_type, scheduled_date, scheduled_time, status, caption_text, hashtags, cta, media_url, assigned_to, notes, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        $stmt->execute([$title, $platform, $contentType, $date, $time, $status, $caption, $hashtags, $cta !== '' ? $cta : null, $mediaUrl, $assignedTo, $notes, $createdBy]);
        $id = $pdo->lastInsertId();

        $fetchStmt = $pdo->prepare("SELECT * FROM social_media_planner WHERE id = ?");
        $fetchStmt->execute([$id]);
        echo json_encode($fetchStmt->fetch(PDO::FETCH_ASSOC));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function updateSocialPost($pdo, $id, $body) {
    ensureSocialPlannerTable($pdo);
    $id = (int)$id;
    if (!$id) {
        http_response_code(400);
        echo json_encode(["message" => "Invalid post ID."]);
        return;
    }

    $fields = [];
    $params = [];

    if (isset($body['title'])) {
        $fields[] = "title = ?";
        $params[] = trim($body['title']);
    }
    if (isset($body['platform'])) {
        $fields[] = "platform = ?";
        $params[] = trim($body['platform']);
    }
    if (isset($body['content_type']) || isset($body['contentType'])) {
        $fields[] = "content_type = ?";
        $params[] = trim($body['content_type'] ?? $body['contentType']);
    }
    if (isset($body['scheduled_date']) || isset($body['scheduledDate'])) {
        $fields[] = "scheduled_date = ?";
        $params[] = trim($body['scheduled_date'] ?? $body['scheduledDate']);
    }
    if (isset($body['scheduled_time']) || isset($body['scheduledTime'])) {
        $fields[] = "scheduled_time = ?";
        $params[] = trim($body['scheduled_time'] ?? $body['scheduledTime']);
    }
    if (isset($body['scheduled_at']) || isset($body['scheduledAt'])) {
        $ts = strtotime(str_replace('T', ' ', trim($body['scheduled_at'] ?? $body['scheduledAt'])));
        if ($ts !== false) {
            if (!isset($body['scheduled_date']) && !isset($body['scheduledDate'])) {
                $fields[] = "scheduled_date = ?";
                $params[] = date('Y-m-d', $ts);
            }
            if (!isset($body['scheduled_time']) && !isset($body['scheduledTime'])) {
                $fields[] = "scheduled_time = ?";
                $params[] = date('g:i A', $ts);
            }
        }
    }
    if (isset($body['status'])) {
        $st = trim($body['status']);
        if (in_array($st, ['Idea', 'Draft', 'Scheduled', 'Published', 'Archived'], true)) {
            $fields[] = "status = ?";
            $params[] = $st;
        }
    }
    if (isset($body['caption_text']) || isset($body['captionText']) || isset($body['caption'])) {
        $fields[] = "caption_text = ?";
        $params[] = trim($body['caption_text'] ?? $body['captionText'] ?? $body['caption']);
    }
    if (isset($body['hashtags'])) {
        $fields[] = "hashtags = ?";
        $params[] = trim($body['hashtags']);
    }
    if (isset($body['cta'])) {
        $ctaVal = trim($body['cta']);
        $fields[] = "cta = ?";
        $params[] = $ctaVal !== '' ? $ctaVal : null;
    }
    if (isset($body['media_url']) || isset($body['mediaUrl'])) {
        $fields[] = "media_url = ?";
        $params[] = trim($body['media_url'] ?? $body['mediaUrl']);
    }
    if (isset($body['assigned_to']) || isset($body['assignedTo'])) {
        $fields[] = "assigned_to = ?";
        $params[] = trim($body['assigned_to'] ?? $body['assignedTo']);
    }
    if (isset($body['notes'])) {
        $fields[] = "notes = ?";
        $params[] = trim($body['notes']);
    }

    if (empty($fields)) {
        http_response_code(400);
        echo json_encode(["message" => "No fields to update."]);
        return;
    }

    $params[] = $id;
    try {
        $sql = "UPDATE social_media_planner SET " . implode(", ", $fields) . " WHERE id = ?";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);

        $fetchStmt = $pdo->prepare("SELECT * FROM social_media_planner WHERE id = ?");
        $fetchStmt->execute([$id]);
        echo json_encode($fetchStmt->fetch(PDO::FETCH_ASSOC));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function deleteSocialPost($pdo, $id) {
    ensureSocialPlannerTable($pdo);
    $id = (int)$id;
    try {
        $pdo->prepare("DELETE FROM social_media_planner WHERE id = ?")->execute([$id]);
        echo json_encode(["message" => "Post deleted."]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}
