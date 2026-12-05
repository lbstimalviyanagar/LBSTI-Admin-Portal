<?php

date_default_timezone_set('Asia/Kolkata');

function ensureCalendarTables($pdo) {
    static $initialized = false;
    if ($initialized) return;

    $pdo->exec("CREATE TABLE IF NOT EXISTS `calendar_events` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `event_type` VARCHAR(30) NOT NULL,
        `title` VARCHAR(255) NOT NULL,
        `description` TEXT NULL,
        `event_date` DATE NOT NULL,
        `start_time` TIME NULL,
        `end_time` TIME NULL,
        `location` VARCHAR(255) NULL,
        `created_by_id` BIGINT UNSIGNED NULL,
        `created_by_name` VARCHAR(190) NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_calendar_event_date` (`event_date`),
        KEY `idx_calendar_event_type` (`event_type`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $pdo->exec("CREATE TABLE IF NOT EXISTS `calendar_event_updates` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `event_id` BIGINT UNSIGNED NULL,
        `event_title` VARCHAR(255) NOT NULL,
        `event_date` DATE NOT NULL,
        `event_type` VARCHAR(30) NOT NULL,
        `action` VARCHAR(10) NOT NULL,
        `summary` VARCHAR(500) NOT NULL,
        `changed_by_id` BIGINT UNSIGNED NULL,
        `changed_by_name` VARCHAR(190) NULL,
        `changed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_calendar_update_time` (`changed_at`),
        KEY `idx_calendar_update_event` (`event_id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $initialized = true;
}

function normalizeCalendarTime($value) {
    if (!is_scalar($value)) return false;
    $time = trim((string)$value);
    if ($time === '') return null;
    if (!preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/', $time)) return false;
    return strlen($time) === 5 ? $time . ':00' : $time;
}

function normalizeCalendarEventPayload($body, $existing = null) {
    $field = function($key, $default = '') use ($body, $existing) {
        if (array_key_exists($key, $body)) {
            return is_scalar($body[$key]) ? trim((string)$body[$key]) : '';
        }
        return $existing[$key] ?? $default;
    };

    $eventType = $field('event_type', 'Event');
    $title = $field('title');
    $description = $field('description');
    $eventDate = $field('event_date');
    $startTime = normalizeCalendarTime($field('start_time'));
    $endTime = normalizeCalendarTime($field('end_time'));
    $location = $field('location');
    $allowedTypes = ['Event', 'Meeting', 'Class', 'Deadline', 'Holiday'];

    if (!in_array($eventType, $allowedTypes, true)) {
        return ['error' => 'Select a valid event type.'];
    }
    if ($title === '' || strlen($title) > 255) {
        return ['error' => 'Enter an event title of 1 to 255 characters.'];
    }
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $eventDate)
        || !checkdate((int)substr($eventDate, 5, 2), (int)substr($eventDate, 8, 2), (int)substr($eventDate, 0, 4))) {
        return ['error' => 'Enter a valid event date.'];
    }
    if ($startTime === false || $endTime === false || (($startTime === null) !== ($endTime === null))) {
        return ['error' => 'Enter both start and end times, or leave both blank for an all-day event.'];
    }
    if ($startTime !== null && $endTime <= $startTime) {
        return ['error' => 'The end time must be later than the start time.'];
    }
    if (strlen($description) > 10000) {
        return ['error' => 'The event description cannot exceed 10,000 characters.'];
    }
    if (strlen($location) > 255) {
        return ['error' => 'The event location cannot exceed 255 characters.'];
    }

    return [
        'values' => [
            'event_type' => $eventType,
            'title' => $title,
            'description' => $description,
            'event_date' => $eventDate,
            'start_time' => $startTime,
            'end_time' => $endTime,
            'location' => $location
        ]
    ];
}

function calendarAdminOnly($user) {
    if (strtolower(trim($user['role'] ?? '')) === 'admin') return true;
    http_response_code(403);
    echo json_encode(['message' => 'Only administrators can change calendar events.']);
    return false;
}

function calendarActorName($user) {
    return trim($user['name'] ?? $user['username'] ?? 'Staff member');
}

function logCalendarEventChange($pdo, $event, $action, $summary, $user) {
    $stmt = $pdo->prepare("
        INSERT INTO calendar_event_updates
            (event_id, event_title, event_date, event_type, action, summary, changed_by_id, changed_by_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ");
    $stmt->execute([
        $event['id'] ?? null,
        $event['title'],
        $event['event_date'],
        $event['event_type'],
        $action,
        $summary,
        isset($user['sub']) ? (int)$user['sub'] : null,
        calendarActorName($user)
    ]);
}

function getCalendarEvents($pdo) {
    ensureCalendarTables($pdo);

    $conditions = [];
    $params = [];
    if (!empty($_GET['upcoming']) && $_GET['upcoming'] === '1') {
        $conditions[] = 'event_date >= ?';
        $params[] = date('Y-m-d');
    }
    foreach (['from' => '>=', 'to' => '<='] as $key => $operator) {
        if (!empty($_GET[$key])) {
            $date = trim((string)$_GET[$key]);
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)
                || !checkdate((int)substr($date, 5, 2), (int)substr($date, 8, 2), (int)substr($date, 0, 4))) {
                http_response_code(400);
                echo json_encode(['message' => 'Calendar date filters must use a valid YYYY-MM-DD date.']);
                return;
            }
            $conditions[] = "event_date {$operator} ?";
            $params[] = $date;
        }
    }

    $where = $conditions ? 'WHERE ' . implode(' AND ', $conditions) : '';
    $limit = isset($_GET['limit']) ? max(1, min(1000, (int)$_GET['limit'])) : 1000;
    $stmt = $pdo->prepare("
        SELECT * FROM calendar_events
        {$where}
        ORDER BY event_date ASC, start_time ASC, id ASC
        LIMIT {$limit}
    ");
    $stmt->execute($params);
    echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
}

function getCalendarEventUpdates($pdo) {
    ensureCalendarTables($pdo);
    $stmt = $pdo->query("
        SELECT * FROM calendar_event_updates
        ORDER BY changed_at DESC, id DESC
        LIMIT 20
    ");
    echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
}

function createCalendarEvent($pdo, $user, $body) {
    ensureCalendarTables($pdo);
    if (!calendarAdminOnly($user)) return;

    $result = normalizeCalendarEventPayload($body);
    if (isset($result['error'])) {
        http_response_code(400);
        echo json_encode(['message' => $result['error']]);
        return;
    }

    $values = $result['values'];
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare("
            INSERT INTO calendar_events
                (event_type, title, description, event_date, start_time, end_time, location, created_by_id, created_by_name)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $stmt->execute([
            $values['event_type'],
            $values['title'],
            $values['description'],
            $values['event_date'],
            $values['start_time'],
            $values['end_time'],
            $values['location'],
            isset($user['sub']) ? (int)$user['sub'] : null,
            calendarActorName($user)
        ]);
        $values['id'] = (int)$pdo->lastInsertId();
        logCalendarEventChange($pdo, $values, 'created', 'Event created.', $user);
        $pdo->commit();

        http_response_code(201);
        echo json_encode($values);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function updateCalendarEvent($pdo, $user, $id, $body) {
    ensureCalendarTables($pdo);
    if (!calendarAdminOnly($user)) return;

    $id = (int)$id;
    if ($id < 1) {
        http_response_code(400);
        echo json_encode(['message' => 'A valid calendar event ID is required.']);
        return;
    }

    $pdo->beginTransaction();
    try {
        $currentStmt = $pdo->prepare('SELECT * FROM calendar_events WHERE id = ? FOR UPDATE');
        $currentStmt->execute([$id]);
        $current = $currentStmt->fetch(PDO::FETCH_ASSOC);
        if (!$current) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(['message' => 'Calendar event not found.']);
            return;
        }

        $result = normalizeCalendarEventPayload($body, $current);
        if (isset($result['error'])) {
            $pdo->rollBack();
            http_response_code(400);
            echo json_encode(['message' => $result['error']]);
            return;
        }
        $values = $result['values'];
        $labels = [
            'event_type' => 'type',
            'title' => 'title',
            'description' => 'description',
            'event_date' => 'date',
            'start_time' => 'start time',
            'end_time' => 'end time',
            'location' => 'location'
        ];
        $changed = [];
        foreach ($values as $key => $value) {
            $oldValue = $current[$key] === null ? null : (string)$current[$key];
            $newValue = $value === null ? null : (string)$value;
            if ($oldValue !== $newValue) $changed[] = $labels[$key];
        }

        if ($changed) {
            $update = $pdo->prepare("
                UPDATE calendar_events
                SET event_type = ?, title = ?, description = ?, event_date = ?,
                    start_time = ?, end_time = ?, location = ?
                WHERE id = ?
            ");
            $update->execute([
                $values['event_type'],
                $values['title'],
                $values['description'],
                $values['event_date'],
                $values['start_time'],
                $values['end_time'],
                $values['location'],
                $id
            ]);
            $values['id'] = $id;
            logCalendarEventChange($pdo, $values, 'updated', 'Updated ' . implode(', ', $changed) . '.', $user);
        }

        $pdo->commit();
        echo json_encode(array_merge($current, $values));
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

function deleteCalendarEvent($pdo, $user, $id) {
    ensureCalendarTables($pdo);
    if (!calendarAdminOnly($user)) return;

    $id = (int)$id;
    if ($id < 1) {
        http_response_code(400);
        echo json_encode(['message' => 'A valid calendar event ID is required.']);
        return;
    }

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('SELECT * FROM calendar_events WHERE id = ? FOR UPDATE');
        $stmt->execute([$id]);
        $event = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$event) {
            $pdo->rollBack();
            http_response_code(404);
            echo json_encode(['message' => 'Calendar event not found.']);
            return;
        }

        $pdo->prepare('DELETE FROM calendar_events WHERE id = ?')->execute([$id]);
        logCalendarEventChange($pdo, $event, 'deleted', 'Event deleted.', $user);
        $pdo->commit();
        echo json_encode(['ok' => true, 'message' => 'Calendar event deleted.']);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}
