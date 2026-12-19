<?php
/**
 * LBSTI Malviya Nagar Personal AI Operations Assistant - Whitelisted Tool Registry
 *
 * Security Rules:
 * 1. NEVER allow raw SQL from AI. All DB operations go strictly through these parameterized PHP functions.
 * 2. Tier 1 tools execute directly (read-only queries & internal tasks/job scheduling).
 * 3. Tier 2 tools NEVER auto-execute: they prepare structured preview cards and queue `pending_approval` rows in `ai_action_logs`.
 */

if (php_sapi_name() !== 'cli' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(403);
    exit('Forbidden');
}

date_default_timezone_set('Asia/Kolkata');

require_once __DIR__ . '/controllers/EnquiryController.php';
require_once __DIR__ . '/controllers/FeeController.php';
require_once __DIR__ . '/controllers/StudentAttendanceController.php';
require_once __DIR__ . '/controllers/BatchController.php';
require_once __DIR__ . '/controllers/TaskController.php';
require_once __DIR__ . '/controllers/BlogController.php';
require_once __DIR__ . '/controllers/StudentController.php';

function aiLoadLocalConfig(): array {
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }

    $cfg = [
        'GEMINI_API_KEY' => '',
        'CRON_SECRET_TOKEN' => '',
        'GEMINI_MODEL' => 'gemini-2.5-flash',
    ];

    $localFile = __DIR__ . '/config.local.php';
    if (is_file($localFile)) {
        $loaded = include $localFile;
        if (is_array($loaded)) {
            foreach ($loaded as $k => $v) {
                if (is_string($v) && trim($v) !== '') {
                    $cfg[$k] = trim($v);
                }
            }
        }
    }

    foreach (['GEMINI_API_KEY', 'CRON_SECRET_TOKEN', 'GEMINI_MODEL'] as $key) {
        if ($cfg[$key] === '' || strpos($cfg[$key], 'YOUR_') === 0 || strpos($cfg[$key], 'REPLACE_WITH_') === 0) {
            if (defined($key) && is_string(constant($key)) && trim(constant($key)) !== '') {
                $cfg[$key] = trim(constant($key));
            } else {
                $envVal = getenv($key);
                if (is_string($envVal) && trim($envVal) !== '') {
                    $cfg[$key] = trim($envVal);
                }
            }
        }
    }

    if ($cfg['GEMINI_MODEL'] === '') {
        $cfg['GEMINI_MODEL'] = 'gemini-2.5-flash';
    }

    $cached = $cfg;
    return $cached;
}

function ensureAiAssistantTables(PDO $pdo): void {
    static $initialized = false;
    if ($initialized) {
        return;
    }

    $pdo->exec("CREATE TABLE IF NOT EXISTS `ai_chat_history` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `user_id` BIGINT UNSIGNED NOT NULL,
        `session_id` VARCHAR(64) NOT NULL,
        `role` ENUM('user', 'assistant', 'tool') NOT NULL,
        `message` TEXT NOT NULL,
        `tool_calls_json` LONGTEXT NULL DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_ai_chat_user_created` (`user_id`, `created_at`),
        KEY `idx_ai_chat_session` (`session_id`, `id`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $pdo->exec("CREATE TABLE IF NOT EXISTS `ai_scheduled_jobs` (
        `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        `title` VARCHAR(160) NOT NULL,
        `instruction` TEXT NOT NULL,
        `tool_name` VARCHAR(80) NOT NULL,
        `params_json` LONGTEXT NULL DEFAULT NULL,
        `schedule_type` ENUM('once', 'daily', 'weekly', 'monthly') NOT NULL,
        `run_time` TIME NOT NULL,
        `day_of_week` TINYINT NULL DEFAULT NULL,
        `day_of_month` TINYINT NULL DEFAULT NULL,
        `next_run_at` DATETIME NOT NULL,
        `last_run_at` DATETIME NULL DEFAULT NULL,
        `require_approval` TINYINT(1) NOT NULL DEFAULT 0,
        `status` ENUM('active', 'paused', 'completed') NOT NULL DEFAULT 'active',
        `created_by` BIGINT UNSIGNED NULL DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (`id`),
        KEY `idx_ai_jobs_due` (`status`, `next_run_at`),
        KEY `idx_ai_jobs_created_by` (`created_by`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $pdo->exec("CREATE TABLE IF NOT EXISTS `ai_action_logs` (
        `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        `job_id` INT UNSIGNED NULL DEFAULT NULL,
        `trigger_source` ENUM('chat', 'cron') NOT NULL,
        `tool_name` VARCHAR(80) NOT NULL,
        `payload_json` LONGTEXT NULL DEFAULT NULL,
        `result_summary` TEXT NULL DEFAULT NULL,
        `status` ENUM('pending_approval', 'executed', 'rejected', 'failed') NOT NULL DEFAULT 'executed',
        `approved_by` VARCHAR(80) NULL DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `executed_at` DATETIME NULL DEFAULT NULL,
        PRIMARY KEY (`id`),
        KEY `idx_ai_logs_status` (`status`, `created_at`),
        KEY `idx_ai_logs_job` (`job_id`, `created_at`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $initialized = true;
}

function aiNormalizeRunTime(string $raw): string {
    $raw = trim($raw);
    if (preg_match('/^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/', $raw, $m)) {
        return sprintf('%02d:%02d:%02d', (int)$m[1], (int)$m[2], isset($m[3]) ? (int)$m[3] : 0);
    }
    if (preg_match('/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i', $raw, $m)) {
        $h = (int)$m[1];
        $min = isset($m[2]) ? (int)$m[2] : 0;
        $mer = strtoupper($m[3]);
        if ($h >= 1 && $h <= 12 && $min >= 0 && $min <= 59) {
            if ($mer === 'PM' && $h < 12) $h += 12;
            if ($mer === 'AM' && $h === 12) $h = 0;
            return sprintf('%02d:%02d:00', $h, $min);
        }
    }
    return '08:30:00';
}

function aiCalculateNextRunAt(string $scheduleType, string $runTime, ?int $dayOfWeek = null, ?int $dayOfMonth = null, ?int $fromTs = null): string {
    $tz = new DateTimeZone('Asia/Kolkata');
    $now = $fromTs !== null
        ? (new DateTimeImmutable('@' . $fromTs))->setTimezone($tz)
        : new DateTimeImmutable('now', $tz);

    $normTime = aiNormalizeRunTime($runTime);
    [$h, $m, $s] = array_map('intval', explode(':', $normTime));

    $type = strtolower(trim($scheduleType));
    if ($type === 'once' || $type === 'daily') {
        $candidate = $now->setTime($h, $m, $s);
        if ($candidate <= $now) {
            $candidate = $candidate->modify('+1 day');
        }
        return $candidate->format('Y-m-d H:i:s');
    }

    if ($type === 'weekly') {
        $targetDow = max(1, min(7, (int)($dayOfWeek ?: $now->format('N'))));
        $currentDow = (int)$now->format('N');
        $daysAhead = ($targetDow - $currentDow + 7) % 7;
        $candidate = $now->modify("+{$daysAhead} days")->setTime($h, $m, $s);
        if ($candidate <= $now) {
            $candidate = $candidate->modify('+7 days');
        }
        return $candidate->format('Y-m-d H:i:s');
    }

    if ($type === 'monthly') {
        $targetDom = max(1, min(28, (int)($dayOfMonth ?: $now->format('j'))));
        $year = (int)$now->format('Y');
        $month = (int)$now->format('n');
        $candidate = $now->setDate($year, $month, $targetDom)->setTime($h, $m, $s);
        if ($candidate <= $now) {
            $nextMonth = $now->modify('first day of next month');
            $candidate = $nextMonth->setDate((int)$nextMonth->format('Y'), (int)$nextMonth->format('n'), $targetDom)->setTime($h, $m, $s);
        }
        return $candidate->format('Y-m-d H:i:s');
    }

    $candidate = $now->setTime($h, $m, $s);
    if ($candidate <= $now) {
        $candidate = $candidate->modify('+1 day');
    }
    return $candidate->format('Y-m-d H:i:s');
}

function aiResolveAdminUserId(PDO $pdo, ?int $preferredId = null): int {
    if ($preferredId !== null && $preferredId > 0) {
        $chk = $pdo->prepare("SELECT id FROM portal_users WHERE id = ? AND is_active = 1 LIMIT 1");
        $chk->execute([$preferredId]);
        $found = $chk->fetchColumn();
        if ($found !== false) {
            return (int)$found;
        }
    }
    $stmt = $pdo->query("
        SELECT id FROM portal_users
        WHERE is_active = 1 AND LOWER(TRIM(role)) IN ('admin', 'manager')
        ORDER BY FIELD(LOWER(TRIM(role)), 'admin', 'manager'), id ASC
        LIMIT 1
    ");
    $id = $stmt ? $stmt->fetchColumn() : false;
    if ($id !== false) {
        return (int)$id;
    }
    $any = $pdo->query("SELECT id FROM portal_users WHERE is_active = 1 ORDER BY id ASC LIMIT 1")->fetchColumn();
    return $any !== false ? (int)$any : 1;
}

function aiNormalizeIndianPhone(string $phone): string {
    $digits = preg_replace('/\D+/', '', $phone);
    if (strlen($digits) === 10) {
        return '91' . $digits;
    }
    if (strlen($digits) === 11 && strpos($digits, '0') === 0) {
        return '91' . substr($digits, 1);
    }
    if (strlen($digits) === 12 && strpos($digits, '91') === 0) {
        return $digits;
    }
    return $digits;
}

function aiSlugifyText(string $text): string {
    $slug = strtolower(trim($text));
    $slug = preg_replace('/[^a-z0-9]+/', '-', $slug);
    $slug = trim((string)$slug, '-');
    return $slug !== '' ? substr($slug, 0, 180) : ('article-' . time());
}

/**
 * Tool Registry Definitions (Gemini Function Declarations + Tier Metadata)
 */
function getAiToolRegistry(): array {
    return [
        // ================= TIER 1: AUTO-EXECUTE =================
        'get_pending_enquiries' => [
            'tier' => 1,
            'handler' => 'aiToolGetPendingEnquiries',
            'declaration' => [
                'name' => 'get_pending_enquiries',
                'description' => 'Fetch open/pending student enquiries needing follow-up from the enquiries table, ordered by overdue follow-ups and recency.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'properties' => [
                        'days_back' => [
                            'type' => 'INTEGER',
                            'description' => 'Lookback window in days (default 30, max 365).'
                        ],
                        'status' => [
                            'type' => 'STRING',
                            'description' => 'Optional status filter such as All, New Enquiry, In Discussion, Campus Visit Booked, Verification, Deferred / Follow-up.'
                        ]
                    ]
                ]
            ]
        ],
        'get_overdue_fees' => [
            'tier' => 1,
            'handler' => 'aiToolGetOverdueFees',
            'declaration' => [
                'name' => 'get_overdue_fees',
                'description' => 'Fetch active students with pending or overdue fees using LBSTI existing 10th/20th due cycle rules and scheduled installments.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'properties' => [
                        'due_cycle' => [
                            'type' => 'STRING',
                            'description' => 'Filter cycle: all, due_today, overdue, due_soon, 10th, or 20th.'
                        ]
                    ]
                ]
            ]
        ],
        'get_absent_students' => [
            'tier' => 1,
            'handler' => 'aiToolGetAbsentStudents',
            'declaration' => [
                'name' => 'get_absent_students',
                'description' => 'Fetch active students who have been absent for N or more consecutive class days (default 5).',
                'parameters' => [
                    'type' => 'OBJECT',
                    'properties' => [
                        'min_consecutive_days' => [
                            'type' => 'INTEGER',
                            'description' => 'Minimum consecutive absent days (default 5, minimum 2).'
                        ]
                    ]
                ]
            ]
        ],
        'get_todays_batches' => [
            'tier' => 1,
            'handler' => 'aiToolGetTodaysBatches',
            'declaration' => [
                'name' => 'get_todays_batches',
                'description' => 'Fetch active/scheduled institute batches, timings, courses, student counts, and assigned faculty for today (IST).',
                'parameters' => [
                    'type' => 'OBJECT',
                    'properties' => (object)[]
                ]
            ]
        ],
        'get_pending_tasks' => [
            'tier' => 1,
            'handler' => 'aiToolGetPendingTasks',
            'declaration' => [
                'name' => 'get_pending_tasks',
                'description' => 'Fetch open and overdue internal tasks from staff_tasks, optionally filtered by assignee name or user ID.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'properties' => [
                        'assigned_to' => [
                            'type' => 'STRING',
                            'description' => 'Optional assignee name, username, or user ID filter.'
                        ]
                    ]
                ]
            ]
        ],
        'get_morning_briefing' => [
            'tier' => 1,
            'handler' => 'aiToolGetMorningBriefing',
            'declaration' => [
                'name' => 'get_morning_briefing',
                'description' => 'Get a complete daily operational morning briefing for LBSTI Malviya Nagar combining pending enquiries, 10th/20th fees due, 5-day absent students, today batches, and open/overdue tasks.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'properties' => (object)[]
                ]
            ]
        ],
        'create_internal_task' => [
            'tier' => 1,
            'handler' => 'aiToolCreateInternalTask',
            'declaration' => [
                'name' => 'create_internal_task',
                'description' => 'Create a new internal operational task in staff_tasks with title, due date, priority, and notes.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'required' => ['title'],
                    'properties' => [
                        'title' => ['type' => 'STRING', 'description' => 'Concise task title.'],
                        'due_date' => ['type' => 'STRING', 'description' => 'Due date/time in YYYY-MM-DD or YYYY-MM-DD HH:MM (IST).'],
                        'priority' => ['type' => 'STRING', 'description' => 'Low, Medium, High, or Urgent.'],
                        'notes' => ['type' => 'STRING', 'description' => 'Task notes or action details.'],
                        'assigned_to' => ['type' => 'STRING', 'description' => 'Optional staff user ID or name; defaults to current admin.']
                    ]
                ]
            ]
        ],
        'schedule_ai_job' => [
            'tier' => 1,
            'handler' => 'aiToolScheduleAiJob',
            'declaration' => [
                'name' => 'schedule_ai_job',
                'description' => 'Schedule an autonomous recurring or one-time AI job in ai_scheduled_jobs to run via Hostinger Cron in IST (Asia/Kolkata).',
                'parameters' => [
                    'type' => 'OBJECT',
                    'required' => ['title', 'tool_name', 'schedule_type', 'run_time'],
                    'properties' => [
                        'title' => ['type' => 'STRING', 'description' => 'Short job title e.g. Daily Morning Operations Briefing.'],
                        'tool_name' => ['type' => 'STRING', 'description' => 'Whitelisted tool name to execute (e.g. get_morning_briefing, get_overdue_fees, get_absent_students, get_pending_enquiries).'],
                        'params_json' => ['type' => 'STRING', 'description' => 'JSON string of tool parameters, e.g. {"min_consecutive_days":5} or {}.'],
                        'schedule_type' => ['type' => 'STRING', 'enum' => ['once', 'daily', 'weekly', 'monthly'], 'description' => 'Recurrence type.'],
                        'run_time' => ['type' => 'STRING', 'description' => 'Run time in IST 24h HH:MM format, e.g. 08:30 or 19:30.'],
                        'day_of_week' => ['type' => 'INTEGER', 'description' => 'For weekly jobs: 1=Mon .. 7=Sun.'],
                        'day_of_month' => ['type' => 'INTEGER', 'description' => 'For monthly jobs: 1 .. 28.'],
                        'instruction' => ['type' => 'STRING', 'description' => 'Optional human description of what this automation produces.']
                    ]
                ]
            ]
        ],
        'list_scheduled_jobs' => [
            'tier' => 1,
            'handler' => 'aiToolListScheduledJobs',
            'declaration' => [
                'name' => 'list_scheduled_jobs',
                'description' => 'List all configured AI scheduled automation jobs and their status and next IST run time.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'properties' => (object)[]
                ]
            ]
        ],
        'toggle_scheduled_job' => [
            'tier' => 1,
            'handler' => 'aiToolToggleScheduledJob',
            'declaration' => [
                'name' => 'toggle_scheduled_job',
                'description' => 'Pause, resume (active), or complete a scheduled AI job by job_id.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'required' => ['job_id', 'status'],
                    'properties' => [
                        'job_id' => ['type' => 'INTEGER', 'description' => 'ID of the job in ai_scheduled_jobs.'],
                        'status' => ['type' => 'STRING', 'enum' => ['active', 'paused', 'completed'], 'description' => 'New job status.']
                    ]
                ]
            ]
        ],

        // ================= TIER 2: APPROVAL-GATED =================
        'draft_whatsapp_followup' => [
            'tier' => 2,
            'handler' => 'aiToolPrepareWhatsAppDraft',
            'declaration' => [
                'name' => 'draft_whatsapp_followup',
                'description' => 'Tier 2 (Requires Admin Approval): Prepare a personalized WhatsApp follow-up message and wa.me link for a student or enquiry lead. Does NOT send automatically; queues for 1-tap approval.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'required' => ['student_or_enquiry_id', 'message_purpose'],
                    'properties' => [
                        'student_or_enquiry_id' => ['type' => 'STRING', 'description' => 'Student ID (e.g. STU1001), numeric enquiry ID, or exact name/phone.'],
                        'message_purpose' => ['type' => 'STRING', 'description' => 'Purpose e.g. fee_reminder, absence_followup, enquiry_followup, demo_invitation, or custom purpose.']
                    ]
                ]
            ]
        ],
        'create_blog_draft' => [
            'tier' => 2,
            'handler' => 'aiToolPrepareBlogDraft',
            'declaration' => [
                'name' => 'create_blog_draft',
                'description' => 'Tier 2 (Requires Admin Approval): Prepare an SEO-optimized website blog post draft with cover alt text for LBSTI blog_posts. Does NOT publish or insert until approved.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'required' => ['title', 'category', 'target_keyword'],
                    'properties' => [
                        'title' => ['type' => 'STRING', 'description' => 'Blog post headline.'],
                        'category' => ['type' => 'STRING', 'description' => 'Category such as Career Guide, IT & Programming, Accounting & GST, Data Analytics & AI, Spoken English, Beauty & Vocational, Institute Updates.'],
                        'target_keyword' => ['type' => 'STRING', 'description' => 'Primary SEO target keyword.'],
                        'excerpt' => ['type' => 'STRING', 'description' => 'Optional concise meta/excerpt summary (<=280 chars).'],
                        'cover_alt' => ['type' => 'STRING', 'description' => 'Optional accessible cover image alt text.']
                    ]
                ]
            ]
        ],
        'create_batch_draft' => [
            'tier' => 2,
            'handler' => 'aiToolPrepareBatchDraft',
            'declaration' => [
                'name' => 'create_batch_draft',
                'description' => 'Tier 2 (Requires Admin Approval): Prepare a new batch record for institute_batches for 1-tap confirmation before inserting.',
                'parameters' => [
                    'type' => 'OBJECT',
                    'required' => ['batch_name', 'course', 'timing'],
                    'properties' => [
                        'batch_name' => ['type' => 'STRING', 'description' => 'Batch title/name.'],
                        'course' => ['type' => 'STRING', 'description' => 'Course name e.g. ADCA (12 Months), Tally Prime (2 Months).'],
                        'timing' => ['type' => 'STRING', 'description' => 'Batch timing slot e.g. 10:00 AM - 11:00 AM.'],
                        'faculty' => ['type' => 'STRING', 'description' => 'Faculty/instructor name or portal_users ID.'],
                        'start_date' => ['type' => 'STRING', 'description' => 'Start date in YYYY-MM-DD format (IST).']
                    ]
                ]
            ]
        ],
    ];
}

function getGeminiFunctionDeclarations(): array {
    $registry = getAiToolRegistry();
    $decls = [];
    foreach ($registry as $tool) {
        $decls[] = $tool['declaration'];
    }
    return $decls;
}

// ==================== TIER 1 HANDLERS ====================

function aiToolGetPendingEnquiries(PDO $pdo, array $args, array $context = []): array {
    ensureEnquiriesTableSchema($pdo);
    ensureRemarksTable($pdo);

    $daysBack = isset($args['days_back']) ? max(1, min(365, (int)$args['days_back'])) : 30;
    $statusFilter = trim((string)($args['status'] ?? ''));

    $sinceDate = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))
        ->modify("-{$daysBack} days")
        ->format('Y-m-d');
    $todayIst = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');

    $sql = "
        SELECT e.id, e.name, e.phone, e.course, e.batch, e.source, e.status,
               e.assigned_to, e.follow_up_date, e.inquiry_date, e.notes, e.created_at,
               (SELECT r.text FROM remarks r WHERE r.enquiry_id = e.id ORDER BY r.id DESC LIMIT 1) AS latest_remark
        FROM enquiries e
        WHERE (COALESCE(e.inquiry_date, DATE(e.created_at)) >= ? OR (e.follow_up_date IS NOT NULL AND e.follow_up_date >= '2020-01-01' AND e.follow_up_date <= ?))
    ";
    $params = [$sinceDate, $todayIst];

    $statusLower = strtolower($statusFilter);
    if ($statusFilter !== '' && !in_array($statusLower, ['all', 'open', 'pending'], true)) {
        $sql .= " AND LOWER(TRIM(e.status)) = LOWER(TRIM(?))";
        $params[] = $statusFilter;
    } else {
        $sql .= " AND LOWER(TRIM(COALESCE(e.status, 'New Enquiry'))) NOT IN ('admission confirmed', 'confirmed', 'admitted', 'enrolled', 'lost / closed', 'lost', 'dropped', 'closed')";
    }

    $sql .= "
        ORDER BY
            CASE WHEN e.follow_up_date IS NOT NULL AND e.follow_up_date >= '2020-01-01' AND e.follow_up_date <= ? THEN 0 ELSE 1 END ASC,
            e.follow_up_date ASC,
            COALESCE(e.inquiry_date, DATE(e.created_at)) DESC,
            e.id DESC
        LIMIT 100
    ";
    $params[] = $todayIst;

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

    $overdueCount = 0;
    $todayCount = 0;
    $leads = [];
    foreach ($rows as $row) {
        $fu = trim((string)($row['follow_up_date'] ?? ''));
        $validFu = ($fu !== '' && $fu >= '2020-01-01');
        if ($validFu && $fu < $todayIst) $overdueCount++;
        elseif ($validFu && $fu === $todayIst) $todayCount++;

        if (count($leads) < 15) {
            $leads[] = [
                'id' => (int)$row['id'],
                'name' => $row['name'],
                'phone' => $row['phone'],
                'course' => $row['course'] ?: 'General',
                'status' => $row['status'] ?: 'New Enquiry',
                'assigned_to' => $row['assigned_to'] ?: 'Unassigned',
                'follow_up_date' => $validFu ? $fu : null,
                'inquiry_date' => $row['inquiry_date'] ?: substr((string)$row['created_at'], 0, 10),
                'latest_remark' => $row['latest_remark'] ?: ($row['notes'] ?: ''),
            ];
        }
    }

    return [
        'ok' => true,
        'summary_text' => sprintf(
            '%d pending enquiries (last %dd): %d overdue follow-up, %d due today.',
            count($rows),
            $daysBack,
            $overdueCount,
            $todayCount
        ),
        'total_pending' => count($rows),
        'overdue_followup_count' => $overdueCount,
        'today_followup_count' => $todayCount,
        'days_back' => $daysBack,
        'status_filter' => $statusFilter !== '' ? $statusFilter : 'Open',
        'leads' => $leads,
    ];
}

function aiToolGetOverdueFees(PDO $pdo, array $args, array $context = []): array {
    $cycle = strtolower(trim((string)($args['due_cycle'] ?? 'all')));
    $data = getDailyDueFeeReminders($pdo, true);

    $overdue = $data['overdue'] ?? [];
    $dueToday = $data['dueToday'] ?? [];
    $dueSoon = $data['dueSoon'] ?? [];
    $upcoming = $data['upcoming'] ?? [];

    $extractDueDay = static function (array $item): int {
        if (!empty($item['dueDay'])) {
            return (int)$item['dueDay'];
        }
        $dueDate = (string)($item['dueDate'] ?? '');
        if (preg_match('/^\d{4}-\d{2}-(\d{2})/', $dueDate, $m)) {
            return (int)$m[1];
        }
        return 0;
    };

    $selected = [];
    if ($cycle === '10th') {
        foreach (array_merge($overdue, $dueToday, $dueSoon, $upcoming) as $item) {
            $dueDay = $extractDueDay($item);
            if (($dueDay > 0 && $dueDay <= 10) || stripos((string)($item['slotLabel'] ?? ''), '10th') !== false) {
                $selected[] = $item;
            }
        }
    } elseif ($cycle === '20th') {
        foreach (array_merge($overdue, $dueToday, $dueSoon, $upcoming) as $item) {
            $dueDay = $extractDueDay($item);
            if (($dueDay > 10 && $dueDay <= 20) || stripos((string)($item['slotLabel'] ?? ''), '20th') !== false) {
                $selected[] = $item;
            }
        }
    } elseif (in_array($cycle, ['10th/20th', '10th_20th', '10th & 20th', '10th and 20th', 'both'], true)) {
        foreach (array_merge($overdue, $dueToday, $dueSoon, $upcoming) as $item) {
            $dueDay = $extractDueDay($item);
            $lbl = (string)($item['slotLabel'] ?? '');
            if (($dueDay > 0 && $dueDay <= 20) || stripos($lbl, '10th') !== false || stripos($lbl, '20th') !== false) {
                $selected[] = $item;
            }
        }
    } elseif ($cycle === 'due_today' || $cycle === 'today') {
        $selected = $dueToday;
    } elseif ($cycle === 'overdue') {
        $selected = $overdue;
    } elseif ($cycle === 'due_soon') {
        $selected = $dueSoon;
    } else {
        $selected = array_merge($overdue, $dueToday, $dueSoon);
    }

    $totalBalance = 0.0;
    $out = [];
    foreach ($selected as $item) {
        $bal = (float)($item['balance'] ?? $item['amountDue'] ?? 0);
        $totalBalance += $bal;
        if (count($out) < 20) {
            $out[] = [
                'studentId' => $item['studentId'] ?? '',
                'studentName' => $item['studentName'] ?? '',
                'phone' => $item['phone'] ?? '',
                'course' => $item['course'] ?? '',
                'dueDate' => $item['dueDate'] ?? '',
                'dueDay' => $item['dueDay'] ?? null,
                'urgency' => $item['urgency'] ?? '',
                'slotLabel' => $item['slotLabel'] ?? '',
                'balance' => round($bal, 2),
                'facultyName' => $item['facultyName'] ?? '',
            ];
        }
    }

    return [
        'ok' => true,
        'summary_text' => sprintf(
            'Fees due (%s): %d student(s) (Due today: %d, Overdue: %d, Due soon: %d), total pending balance Rs. %s.',
            $cycle,
            count($selected),
            count($dueToday),
            count($overdue),
            count($dueSoon),
            number_format($totalBalance, 0)
        ),
        'date' => $data['date'] ?? date('Y-m-d'),
        'month' => $data['month'] ?? date('Y-m'),
        'due_cycle' => $cycle,
        'summary' => $data['summary'] ?? [],
        'count' => count($selected),
        'total_balance_due' => round($totalBalance, 2),
        'students' => $out,
    ];
}

function aiToolGetAbsentStudents(PDO $pdo, array $args, array $context = []): array {
    $minDays = isset($args['min_consecutive_days']) ? max(2, min(60, (int)$args['min_consecutive_days'])) : 5;
    $res = getConsecutiveAbsentAlerts($pdo, $minDays, true);
    $alerts = array_slice($res['alerts'] ?? [], 0, 25);

    return [
        'ok' => true,
        'summary_text' => sprintf(
            '%d active student(s) absent for >= %d consecutive days.',
            (int)($res['count'] ?? count($alerts)),
            $minDays
        ),
        'min_consecutive_days' => $minDays,
        'count' => (int)($res['count'] ?? count($alerts)),
        'alerts' => array_map(static function ($a) {
            return [
                'studentId' => $a['studentId'] ?? '',
                'studentName' => $a['studentName'] ?? '',
                'phone' => $a['phone'] ?? '',
                'course' => $a['course'] ?? '',
                'batchTime' => $a['batchTime'] ?? '',
                'facultyName' => $a['facultyName'] ?? '',
                'consecutiveAbsentDays' => (int)($a['consecutiveAbsentDays'] ?? 0),
                'lastAbsentDate' => $a['lastAbsentDate'] ?? null,
                'lastPresentDate' => $a['lastPresentDate'] ?? null,
            ];
        }, $alerts),
    ];
}

function aiToolGetTodaysBatches(PDO $pdo, array $args, array $context = []): array {
    ensureBatchesTable($pdo);
    $todayIst = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
    $dayName = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('l');

    $stmt = $pdo->prepare("
        SELECT b.id, b.batch_code, b.batch_name, b.batch_time, b.course_name, b.topic,
               b.student_count, b.status, b.`date`,
               COALESCE(NULLIF(TRIM(u.full_name), ''), u.username, 'Unassigned') AS faculty_name
        FROM institute_batches b
        LEFT JOIN portal_users u ON u.id = b.instructor_id
        WHERE LOWER(TRIM(COALESCE(b.status, 'Ongoing'))) NOT IN ('completed', 'cancelled', 'closed', 'archived')
          AND (
              b.`date` = ?
              OR LOWER(TRIM(COALESCE(b.status, ''))) = 'ongoing'
              OR (LOWER(TRIM(COALESCE(b.status, ''))) = 'upcoming' AND b.`date` <= ?)
          )
        ORDER BY
            COALESCE(STR_TO_DATE(TRIM(SUBSTRING_INDEX(b.batch_time, '-', 1)), '%h:%i %p'), '23:59:59') ASC,
            b.batch_time ASC,
            b.id ASC
    ");
    $stmt->execute([$todayIst, $todayIst]);
    $batches = $stmt->fetchAll(PDO::FETCH_ASSOC);

    return [
        'ok' => true,
        'summary_text' => sprintf('%d active batch(es) scheduled for %s (%s).', count($batches), $todayIst, $dayName),
        'date' => $todayIst,
        'day_of_week' => $dayName,
        'count' => count($batches),
        'batches' => array_map(static function ($b) {
            return [
                'id' => (int)$b['id'],
                'batch_code' => $b['batch_code'],
                'batch_name' => $b['batch_name'] ?: ($b['topic'] ?: $b['course_name']),
                'course_name' => $b['course_name'],
                'batch_time' => $b['batch_time'],
                'faculty_name' => $b['faculty_name'],
                'status' => $b['status'],
                'start_date' => $b['date'],
                'student_count' => (int)$b['student_count'],
            ];
        }, $batches),
    ];
}

function aiToolGetPendingTasks(PDO $pdo, array $args, array $context = []): array {
    ensureTaskTables($pdo);
    $assignedTo = trim((string)($args['assigned_to'] ?? ''));
    $nowIst = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d H:i:s');

    $conditions = ["LOWER(TRIM(COALESCE(t.status, 'Pending'))) NOT IN ('completed', 'submitted', 'cancelled')"];
    $params = [];

    if ($assignedTo !== '' && strcasecmp($assignedTo, 'all') !== 0) {
        if (ctype_digit($assignedTo)) {
            $conditions[] = "t.assigned_to = ?";
            $params[] = (int)$assignedTo;
        } else {
            $like = '%' . $assignedTo . '%';
            $conditions[] = "(LOWER(COALESCE(t.assignee_name, '')) LIKE LOWER(?) OR LOWER(COALESCE(u1.full_name, '')) LIKE LOWER(?) OR LOWER(COALESCE(u1.username, '')) LIKE LOWER(?))";
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
        }
    }

    $where = 'WHERE ' . implode(' AND ', $conditions);
    $stmt = $pdo->prepare("
        SELECT t.id, t.title, t.description, t.status, t.due_date, t.remarks,
               t.assignee_type, COALESCE(NULLIF(TRIM(t.assignee_name), ''), u1.full_name, u1.username, 'Admin') AS assigned_to_name
        FROM staff_tasks t
        LEFT JOIN portal_users u1 ON u1.id = t.assigned_to
        {$where}
        ORDER BY
            CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC,
            t.due_date ASC,
            t.id DESC
        LIMIT 30
    ");
    $stmt->execute($params);
    $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

    $overdueCount = 0;
    $tasks = [];
    foreach ($rows as $r) {
        $due = $r['due_date'] ?? null;
        $isOverdue = !empty($due) && $due < $nowIst;
        if ($isOverdue) $overdueCount++;
        if (count($tasks) < 25) {
            $tasks[] = [
                'id' => (int)$r['id'],
                'title' => $r['title'],
                'description' => $r['description'] ?: '',
                'status' => $r['status'] ?: 'Pending',
                'due_date' => $due,
                'is_overdue' => $isOverdue,
                'assigned_to_name' => $r['assigned_to_name'],
                'assignee_type' => $r['assignee_type'] ?: 'user',
            ];
        }
    }

    return [
        'ok' => true,
        'summary_text' => sprintf('%d open task(s) (%d overdue).', count($rows), $overdueCount),
        'total_open' => count($rows),
        'overdue_count' => $overdueCount,
        'tasks' => $tasks,
    ];
}

function aiToolGetMorningBriefing(PDO $pdo, array $args, array $context = []): array {
    $enq = aiToolGetPendingEnquiries($pdo, ['days_back' => 30], $context);
    $fees = aiToolGetOverdueFees($pdo, ['due_cycle' => 'all'], $context);
    $abs = aiToolGetAbsentStudents($pdo, ['min_consecutive_days' => 5], $context);
    $batches = aiToolGetTodaysBatches($pdo, [], $context);
    $tasks = aiToolGetPendingTasks($pdo, [], $context);

    $dateDisplay = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('d M Y, l');
    $summary = sprintf(
        "Morning Briefing (%s): %d pending enquiries (%d overdue FU), %d fee alerts (Rs. %s due), %d students absent >=5 days, %d active batches today, %d open tasks (%d overdue).",
        $dateDisplay,
        $enq['total_pending'],
        $enq['overdue_followup_count'],
        $fees['count'],
        number_format((float)$fees['total_balance_due'], 0),
        $abs['count'],
        $batches['count'],
        $tasks['total_open'],
        $tasks['overdue_count']
    );

    return [
        'ok' => true,
        'date_display' => $dateDisplay,
        'summary_text' => $summary,
        'enquiries' => $enq,
        'fees' => $fees,
        'absent_students' => $abs,
        'todays_batches' => $batches,
        'tasks' => $tasks,
    ];
}

function aiToolCreateInternalTask(PDO $pdo, array $args, array $context = []): array {
    ensureTaskTables($pdo);

    $title = trim((string)($args['title'] ?? ''));
    if ($title === '') {
        return ['ok' => false, 'error' => 'Task title is required.'];
    }
    if (strlen($title) > 255) {
        $title = substr($title, 0, 255);
    }

    $priority = ucfirst(strtolower(trim((string)($args['priority'] ?? 'Medium'))));
    if (!in_array($priority, ['Low', 'Medium', 'High', 'Urgent'], true)) {
        $priority = 'Medium';
    }

    $notes = trim((string)($args['notes'] ?? ''));
    $rawDue = trim((string)($args['due_date'] ?? ''));
    $tz = new DateTimeZone('Asia/Kolkata');

    $formattedDue = null;
    if ($rawDue !== '') {
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawDue)) {
            $formattedDue = $rawDue . ' 18:00:00';
        } else {
            try {
                $dt = new DateTimeImmutable(str_replace('T', ' ', $rawDue), $tz);
                $formattedDue = $dt->format('Y-m-d H:i:s');
            } catch (Exception $e) {
                $formattedDue = null;
            }
        }
    }
    if ($formattedDue === null) {
        $formattedDue = (new DateTimeImmutable('now', $tz))->format('Y-m-d') . ' 18:00:00';
    }

    $actorId = aiResolveAdminUserId($pdo, isset($context['user_id']) ? (int)$context['user_id'] : null);
    $assignedToId = $actorId;

    $rawAssignee = trim((string)($args['assigned_to'] ?? ''));
    if ($rawAssignee !== '') {
        if (ctype_digit($rawAssignee)) {
            $assignedToId = aiResolveAdminUserId($pdo, (int)$rawAssignee);
        } else {
            $uStmt = $pdo->prepare("
                SELECT id FROM portal_users
                WHERE is_active = 1 AND (LOWER(full_name) LIKE LOWER(?) OR LOWER(username) LIKE LOWER(?))
                LIMIT 1
            ");
            $like = '%' . $rawAssignee . '%';
            $uStmt->execute([$like, $like]);
            $foundUid = $uStmt->fetchColumn();
            if ($foundUid !== false) {
                $assignedToId = (int)$foundUid;
            }
        }
    }

    $uMetaStmt = $pdo->prepare("SELECT id, COALESCE(NULLIF(TRIM(full_name), ''), username) AS name FROM portal_users WHERE id = ? LIMIT 1");
    $uMetaStmt->execute([$assignedToId]);
    $uMeta = $uMetaStmt->fetch(PDO::FETCH_ASSOC);
    $assigneeName = $uMeta ? $uMeta['name'] : 'Admin';

    $description = "[Priority: {$priority}]" . ($notes !== '' ? " {$notes}" : '');
    $remarks = "Created by AI Operations Assistant (Priority: {$priority})";

    $stmt = $pdo->prepare("
        INSERT INTO staff_tasks
            (assigned_to, assigned_by, title, description, due_date, status, remarks, assignee_type, assignee_name, approaching_alert_sent, overdue_alert_sent)
        VALUES (?, ?, ?, ?, ?, 'Pending', ?, 'user', ?, 0, 0)
    ");
    $stmt->execute([$assignedToId, $actorId, $title, $description, $formattedDue, $remarks, $assigneeName]);
    $taskId = (int)$pdo->lastInsertId();

    logNotification(
        $pdo,
        $taskId,
        $assigneeName,
        null,
        null,
        'assigned',
        'in_app',
        "AI Task Assigned ({$priority}): {$title}",
        "Deadline: {$formattedDue}. {$notes}"
    );

    return [
        'ok' => true,
        'summary_text' => "Created task #{$taskId}: '{$title}' (Priority: {$priority}, Due: {$formattedDue}, Assigned: {$assigneeName}).",
        'task_id' => $taskId,
        'title' => $title,
        'priority' => $priority,
        'due_date' => $formattedDue,
        'status' => 'Pending',
        'assigned_to_name' => $assigneeName,
    ];
}

function aiToolScheduleAiJob(PDO $pdo, array $args, array $context = []): array {
    ensureAiAssistantTables($pdo);
    $registry = getAiToolRegistry();

    $title = trim((string)($args['title'] ?? ''));
    $toolName = trim((string)($args['tool_name'] ?? ''));
    $scheduleType = strtolower(trim((string)($args['schedule_type'] ?? 'daily')));
    $runTime = aiNormalizeRunTime((string)($args['run_time'] ?? '08:30:00'));
    $dayOfWeek = isset($args['day_of_week']) && $args['day_of_week'] !== '' ? max(1, min(7, (int)$args['day_of_week'])) : null;
    $dayOfMonth = isset($args['day_of_month']) && $args['day_of_month'] !== '' ? max(1, min(28, (int)$args['day_of_month'])) : null;
    $instruction = trim((string)($args['instruction'] ?? $title));

    if ($title === '' || $toolName === '') {
        return ['ok' => false, 'error' => 'Job title and tool_name are required.'];
    }
    if (!isset($registry[$toolName])) {
        return ['ok' => false, 'error' => "Tool '{$toolName}' is not in the whitelisted tool registry."];
    }
    if (!in_array($scheduleType, ['once', 'daily', 'weekly', 'monthly'], true)) {
        return ['ok' => false, 'error' => "Invalid schedule_type '{$scheduleType}'."];
    }
    if ($scheduleType === 'weekly' && $dayOfWeek === null) {
        $dayOfWeek = 1;
    }
    if ($scheduleType === 'monthly' && $dayOfMonth === null) {
        $dayOfMonth = 1;
    }

    $rawParams = $args['params_json'] ?? '{}';
    if (is_array($rawParams)) {
        $paramsJson = json_encode($rawParams);
    } else {
        $decoded = json_decode((string)$rawParams, true);
        $paramsJson = is_array($decoded) ? json_encode($decoded) : '{}';
    }

    $requireApproval = ($registry[$toolName]['tier'] === 2) ? 1 : 0;
    $nextRunAt = aiCalculateNextRunAt($scheduleType, $runTime, $dayOfWeek, $dayOfMonth);
    $createdBy = aiResolveAdminUserId($pdo, isset($context['user_id']) ? (int)$context['user_id'] : null);

    $stmt = $pdo->prepare("
        INSERT INTO ai_scheduled_jobs
            (title, instruction, tool_name, params_json, schedule_type, run_time, day_of_week, day_of_month, next_run_at, require_approval, status, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
    ");
    $stmt->execute([
        substr($title, 0, 160),
        $instruction !== '' ? $instruction : $title,
        $toolName,
        $paramsJson,
        $scheduleType,
        $runTime,
        $dayOfWeek,
        $dayOfMonth,
        $nextRunAt,
        $requireApproval,
        $createdBy,
    ]);
    $jobId = (int)$pdo->lastInsertId();

    return [
        'ok' => true,
        'summary_text' => "Scheduled job #{$jobId} '{$title}' ({$scheduleType} at {$runTime} IST, tool: {$toolName}). Next run: {$nextRunAt} IST.",
        'job_id' => $jobId,
        'title' => $title,
        'tool_name' => $toolName,
        'schedule_type' => $scheduleType,
        'run_time' => $runTime,
        'next_run_at' => $nextRunAt,
        'require_approval' => (bool)$requireApproval,
        'status' => 'active',
    ];
}

function aiToolListScheduledJobs(PDO $pdo, array $args = [], array $context = []): array {
    ensureAiAssistantTables($pdo);
    $stmt = $pdo->query("
        SELECT j.*,
               (SELECT l.result_summary FROM ai_action_logs l WHERE l.job_id = j.id ORDER BY l.id DESC LIMIT 1) AS last_run_summary,
               (SELECT l.status FROM ai_action_logs l WHERE l.job_id = j.id ORDER BY l.id DESC LIMIT 1) AS last_run_status
        FROM ai_scheduled_jobs j
        ORDER BY FIELD(j.status, 'active', 'paused', 'completed'), j.next_run_at ASC, j.id DESC
    ");
    $jobs = $stmt->fetchAll(PDO::FETCH_ASSOC);

    return [
        'ok' => true,
        'summary_text' => sprintf('Found %d scheduled automation job(s).', count($jobs)),
        'count' => count($jobs),
        'jobs' => array_map(static function ($j) {
            return [
                'id' => (int)$j['id'],
                'title' => $j['title'],
                'instruction' => $j['instruction'],
                'tool_name' => $j['tool_name'],
                'params_json' => $j['params_json'] ?: '{}',
                'schedule_type' => $j['schedule_type'],
                'run_time' => $j['run_time'],
                'day_of_week' => $j['day_of_week'] !== null ? (int)$j['day_of_week'] : null,
                'day_of_month' => $j['day_of_month'] !== null ? (int)$j['day_of_month'] : null,
                'next_run_at' => $j['next_run_at'],
                'last_run_at' => $j['last_run_at'],
                'last_run_summary' => $j['last_run_summary'] ?? null,
                'last_run_status' => $j['last_run_status'] ?? null,
                'require_approval' => (int)$j['require_approval'] === 1,
                'status' => $j['status'],
            ];
        }, $jobs),
    ];
}

function aiToolToggleScheduledJob(PDO $pdo, array $args, array $context = []): array {
    ensureAiAssistantTables($pdo);
    $jobId = (int)($args['job_id'] ?? 0);
    $status = strtolower(trim((string)($args['status'] ?? '')));

    if ($jobId <= 0 || !in_array($status, ['active', 'paused', 'completed'], true)) {
        return ['ok' => false, 'error' => 'Valid job_id and status (active, paused, completed) are required.'];
    }

    $stmt = $pdo->prepare("SELECT * FROM ai_scheduled_jobs WHERE id = ? LIMIT 1");
    $stmt->execute([$jobId]);
    $job = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$job) {
        return ['ok' => false, 'error' => "Scheduled job #{$jobId} not found."];
    }

    $nextRunAt = $job['next_run_at'];
    if ($status === 'active') {
        $nowIst = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d H:i:s');
        if (empty($nextRunAt) || $nextRunAt <= $nowIst) {
            $nextRunAt = aiCalculateNextRunAt(
                $job['schedule_type'],
                $job['run_time'],
                $job['day_of_week'] !== null ? (int)$job['day_of_week'] : null,
                $job['day_of_month'] !== null ? (int)$job['day_of_month'] : null
            );
        }
    }

    $upd = $pdo->prepare("UPDATE ai_scheduled_jobs SET status = ?, next_run_at = ? WHERE id = ?");
    $upd->execute([$status, $nextRunAt, $jobId]);

    return [
        'ok' => true,
        'summary_text' => "Job #{$jobId} ('{$job['title']}') updated to '{$status}'. Next run: {$nextRunAt} IST.",
        'job_id' => $jobId,
        'status' => $status,
        'next_run_at' => $nextRunAt,
    ];
}

// ==================== TIER 2 PREPARE HANDLERS (NEVER AUTO-EXECUTE) ====================

function aiToolPrepareWhatsAppDraft(PDO $pdo, array $args, array $context = []): array {
    $identifier = trim((string)($args['student_or_enquiry_id'] ?? ''));
    $purpose = trim((string)($args['message_purpose'] ?? 'enquiry_followup'));

    if ($identifier === '') {
        return ['ok' => false, 'error' => 'student_or_enquiry_id is required.'];
    }

    $target = null;
    $targetType = null;

    if (preg_match('/^STU\d+/i', $identifier)) {
        $st = $pdo->prepare("
            SELECT s.id, s.student_id, s.name, s.phone, s.balance,
                   (SELECT e.course FROM enrollments e WHERE e.student_id = s.student_id ORDER BY e.id DESC LIMIT 1) AS course
            FROM students s WHERE LOWER(TRIM(s.student_id)) = LOWER(TRIM(?)) LIMIT 1
        ");
        $st->execute([$identifier]);
        if ($row = $st->fetch(PDO::FETCH_ASSOC)) {
            $target = $row;
            $targetType = 'student';
        }
    }

    if (!$target && ctype_digit($identifier) && strlen($identifier) < 10) {
        $eq = $pdo->prepare("SELECT id, name, phone, course, status, follow_up_date FROM enquiries WHERE id = ? LIMIT 1");
        $eq->execute([(int)$identifier]);
        if ($row = $eq->fetch(PDO::FETCH_ASSOC)) {
            $target = $row;
            $targetType = 'enquiry';
        }
    }

    if (!$target) {
        $digitsOnly = preg_replace('/\D+/', '', $identifier);
        $last10 = strlen($digitsOnly) >= 10 ? substr($digitsOnly, -10) : '';
        $like = '%' . $identifier . '%';
        $phoneLike = $last10 !== '' ? ('%' . $last10 . '%') : $like;
        $st = $pdo->prepare("
            SELECT s.id, s.student_id, s.name, s.phone, s.balance,
                   (SELECT e.course FROM enrollments e WHERE e.student_id = s.student_id ORDER BY e.id DESC LIMIT 1) AS course
            FROM students s
            WHERE LOWER(s.name) LIKE LOWER(?) OR s.phone LIKE ? OR s.phone LIKE ? OR LOWER(s.student_id) LIKE LOWER(?)
            ORDER BY s.id DESC LIMIT 1
        ");
        $st->execute([$like, $like, $phoneLike, $like]);
        if ($row = $st->fetch(PDO::FETCH_ASSOC)) {
            $target = $row;
            $targetType = 'student';
        } else {
            $eq = $pdo->prepare("
                SELECT id, name, phone, course, status, follow_up_date
                FROM enquiries
                WHERE LOWER(name) LIKE LOWER(?) OR phone LIKE ? OR phone LIKE ?
                ORDER BY id DESC LIMIT 1
            ");
            $eq->execute([$like, $like, $phoneLike]);
            if ($row = $eq->fetch(PDO::FETCH_ASSOC)) {
                $target = $row;
                $targetType = 'enquiry';
            }
        }
    }

    if (!$target) {
        return ['ok' => false, 'error' => "No student or enquiry found matching '{$identifier}'."];
    }

    $name = trim((string)($target['name'] ?? 'Student'));
    $phone = trim((string)($target['phone'] ?? ''));
    $course = trim((string)($target['course'] ?? '')) ?: 'your course';
    $waPhone = aiNormalizeIndianPhone($phone);
    $purposeLower = strtolower($purpose);

    if (strpos($purposeLower, 'fee') !== false) {
        $bal = (float)($target['balance'] ?? 0);
        $balPart = $bal > 0 ? ' (Pending balance: Rs. ' . number_format($bal, 0) . ')' : '';
        $messageText = "Hello {$name}, this is a gentle fee reminder from LBSTI Malviya Nagar for {$course}{$balPart}. Kindly submit your fee at your earliest convenience. Thank you!";
    } elseif (strpos($purposeLower, 'absen') !== false || strpos($purposeLower, 'attend') !== false) {
        $messageText = "Hello {$name}, we missed you in your {$course} classes at LBSTI Malviya Nagar. Please connect with your faculty or office so you stay on track with practical sessions. Thank you!";
    } elseif (strpos($purposeLower, 'demo') !== false || strpos($purposeLower, 'visit') !== false) {
        $messageText = "Hello {$name}, greetings from LBSTI Malviya Nagar! We would love to welcome you for a free 1:1 practical lab demo for {$course}. Please reply with a convenient time slot.";
    } else {
        $messageText = "Hello {$name}, following up from LBSTI Malviya Nagar regarding your interest in {$course}. Let us know if you would like batch timings, syllabus details, or a campus visit!";
    }

    $waUrl = strlen($waPhone) >= 10
        ? ('https://wa.me/' . $waPhone . '?text=' . rawurlencode($messageText))
        : null;

    $payload = [
        'target_type' => $targetType,
        'target_id' => (int)$target['id'],
        'student_id' => $target['student_id'] ?? null,
        'name' => $name,
        'phone' => $phone,
        'course' => $course,
        'message_purpose' => $purpose,
        'message_text' => $messageText,
        'wa_url' => $waUrl,
    ];

    $preview = [
        'title' => "WhatsApp Follow-up: {$name}",
        'subtitle' => ucfirst($targetType) . ($targetType === 'student' && !empty($target['student_id']) ? " ({$target['student_id']})" : " #{$target['id']}") . " · {$course}",
        'fields' => [
            ['label' => 'Phone', 'value' => $phone ?: 'Missing phone'],
            ['label' => 'Purpose', 'value' => $purpose],
            ['label' => 'Draft Message', 'value' => $messageText],
        ],
        'wa_url' => $waUrl,
    ];

    return [
        'ok' => true,
        'summary_text' => "Prepared WhatsApp follow-up draft for {$name} ({$purpose}) awaiting approval.",
        'payload' => $payload,
        'preview' => $preview,
    ];
}

function aiToolPrepareBlogDraft(PDO $pdo, array $args, array $context = []): array {
    $title = trim((string)($args['title'] ?? ''));
    $category = trim((string)($args['category'] ?? 'Career Guide')) ?: 'Career Guide';
    $keyword = trim((string)($args['target_keyword'] ?? $title));

    if ($title === '') {
        return ['ok' => false, 'error' => 'Blog title is required.'];
    }

    $allowedCategories = [
        'Career Guide',
        'IT & Programming',
        'Accounting & GST',
        'Data Analytics & AI',
        'Spoken English',
        'Beauty & Vocational',
        'Institute Updates'
    ];
    if (!in_array($category, $allowedCategories, true)) {
        $category = 'Career Guide';
    }

    $slugPreview = aiSlugifyText($title);
    $coverAlt = trim((string)($args['cover_alt'] ?? ''));
    if ($coverAlt === '') {
        $coverAlt = "{$title} - {$keyword} practical guide at LBSTI Malviya Nagar, South Delhi";
    }
    $coverAlt = substr($coverAlt, 0, 255);

    $excerpt = trim((string)($args['excerpt'] ?? ''));
    if ($excerpt === '') {
        $excerpt = "Practical guide to {$keyword} at LBSTI Malviya Nagar, South Delhi — syllabus highlights, 1:1 lab training, and career readiness.";
    }
    $excerpt = substr($excerpt, 0, 280);

    $safeTitle = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
    $safeKw = htmlspecialchars($keyword, ENT_QUOTES, 'UTF-8');
    $safeCat = htmlspecialchars($category, ENT_QUOTES, 'UTF-8');

    $contentHtml = '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • ' . $safeCat . '</div>'
        . '<p>Looking to build job-ready skills in <strong>' . $safeKw . '</strong>? At <a href="/courses/">LBSTI Malviya Nagar</a>, students train on 1:1 practical lab sessions with structured projects and interview readiness.</p></div>'
        . '<p>This draft article focuses on <strong>' . $safeTitle . '</strong> for South Delhi learners searching for <em>' . $safeKw . '</em>.</p>'
        . '<h2>Key Practical Skills Covered</h2>'
        . '<ul><li>Hands-on 1:1 lab practice guided by experienced faculty in Malviya Nagar.</li>'
        . '<li>Real workplace assignments, portfolio building, and doubt-clearing support.</li>'
        . '<li>Flexible batch timings from 8:00 AM to 8:00 PM.</li></ul>'
        . '<h3>Frequently Asked Questions</h3>'
        . '<p><strong>Q: How can I attend a free demo session?</strong><br>Visit LBSTI Malviya Nagar near Shani Mandir or <a href="/admission/">apply online</a> to book a practical demo.</p>';

    $tags = implode(', ', array_unique(array_filter([$keyword, $category, 'LBSTI Malviya Nagar', 'South Delhi'])));

    $payload = [
        'title' => $title,
        'slug' => $slugPreview,
        'category' => $category,
        'target_keyword' => $keyword,
        'excerpt' => $excerpt,
        'cover_alt' => $coverAlt,
        'tags' => $tags,
        'content' => $contentHtml,
        'status' => 'Draft',
        'author_name' => $context['user_name'] ?? 'LBSTI Academic Team',
    ];

    $preview = [
        'title' => "Website Blog Draft: {$title}",
        'subtitle' => "Category: {$category} · Keyword: {$keyword}",
        'fields' => [
            ['label' => 'Slug', 'value' => $slugPreview],
            ['label' => 'Cover Alt Text', 'value' => $coverAlt],
            ['label' => 'Excerpt', 'value' => $excerpt],
            ['label' => 'Target Status', 'value' => 'Draft (in Website Blog)'],
        ],
    ];

    return [
        'ok' => true,
        'summary_text' => "Prepared Website Blog Draft '{$title}' ({$category}, keyword: {$keyword}) awaiting approval.",
        'payload' => $payload,
        'preview' => $preview,
    ];
}

function aiToolPrepareBatchDraft(PDO $pdo, array $args, array $context = []): array {
    ensureBatchesTable($pdo);

    $batchName = trim((string)($args['batch_name'] ?? ''));
    $course = trim((string)($args['course'] ?? ''));
    $timing = trim((string)($args['timing'] ?? ''));
    $facultyRaw = trim((string)($args['faculty'] ?? ''));
    $startDate = trim((string)($args['start_date'] ?? ''));

    if ($batchName === '' || $course === '' || $timing === '') {
        return ['ok' => false, 'error' => 'batch_name, course, and timing are required.'];
    }

    $todayIst = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate)) {
        $startDate = $todayIst;
    }

    $instructorId = null;
    $facultyName = 'Unassigned';
    if ($facultyRaw !== '') {
        if (ctype_digit($facultyRaw)) {
            $uStmt = $pdo->prepare("SELECT id, COALESCE(NULLIF(TRIM(full_name), ''), username) AS name FROM portal_users WHERE id = ? AND is_active = 1 LIMIT 1");
            $uStmt->execute([(int)$facultyRaw]);
        } else {
            $uStmt = $pdo->prepare("
                SELECT id, COALESCE(NULLIF(TRIM(full_name), ''), username) AS name
                FROM portal_users
                WHERE is_active = 1 AND (LOWER(full_name) LIKE LOWER(?) OR LOWER(username) LIKE LOWER(?))
                ORDER BY id ASC LIMIT 1
            ");
            $like = '%' . $facultyRaw . '%';
            $uStmt->execute([$like, $like]);
        }
        if ($uRow = $uStmt->fetch(PDO::FETCH_ASSOC)) {
            $instructorId = (int)$uRow['id'];
            $facultyName = $uRow['name'];
        } else {
            $facultyName = $facultyRaw . ' (Unmatched user)';
        }
    }

    $status = ($startDate > $todayIst) ? 'Upcoming' : 'Ongoing';

    $payload = [
        'batch_name' => $batchName,
        'course_name' => $course,
        'batch_time' => $timing,
        'instructor_id' => $instructorId,
        'faculty_name' => $facultyName,
        'start_date' => $startDate,
        'status' => $status,
    ];

    $preview = [
        'title' => "New Batch Draft: {$batchName}",
        'subtitle' => "{$course} · {$timing}",
        'fields' => [
            ['label' => 'Course', 'value' => $course],
            ['label' => 'Timing', 'value' => $timing],
            ['label' => 'Faculty', 'value' => $facultyName],
            ['label' => 'Start Date', 'value' => "{$startDate} ({$status})"],
        ],
    ];

    return [
        'ok' => true,
        'summary_text' => "Prepared Batch Draft '{$batchName}' ({$course} at {$timing}, Faculty: {$facultyName}, Start: {$startDate}) awaiting approval.",
        'payload' => $payload,
        'preview' => $preview,
    ];
}

// ==================== DISPATCH & APPROVAL EXECUTION ====================

function executeWhitelistedAiTool(PDO $pdo, string $toolName, array $args = [], array $context = []): array {
    ensureAiAssistantTables($pdo);
    $registry = getAiToolRegistry();
    $triggerSource = ($context['source'] ?? 'chat') === 'cron' ? 'cron' : 'chat';
    $jobId = isset($context['job_id']) && $context['job_id'] !== null ? (int)$context['job_id'] : null;

    if (!isset($registry[$toolName])) {
        $errSummary = "Blocked non-whitelisted tool call '{$toolName}'.";
        $ins = $pdo->prepare("
            INSERT INTO ai_action_logs (job_id, trigger_source, tool_name, payload_json, result_summary, status, executed_at)
            VALUES (?, ?, ?, ?, ?, 'failed', NOW())
        ");
        $ins->execute([$jobId, $triggerSource, substr($toolName, 0, 80), json_encode($args), $errSummary]);
        return ['ok' => false, 'error' => $errSummary, 'log_id' => (int)$pdo->lastInsertId()];
    }

    $toolDef = $registry[$toolName];
    $tier = (int)$toolDef['tier'];
    $handler = $toolDef['handler'];

    try {
        $result = $handler($pdo, $args, $context);
    } catch (Throwable $e) {
        $errSummary = "Tool '{$toolName}' error: " . $e->getMessage();
        $ins = $pdo->prepare("
            INSERT INTO ai_action_logs (job_id, trigger_source, tool_name, payload_json, result_summary, status, executed_at)
            VALUES (?, ?, ?, ?, ?, 'failed', NOW())
        ");
        $ins->execute([$jobId, $triggerSource, $toolName, json_encode($args), substr($errSummary, 0, 1000)]);
        return ['ok' => false, 'error' => $errSummary, 'log_id' => (int)$pdo->lastInsertId()];
    }

    if (empty($result['ok'])) {
        $errSummary = $result['error'] ?? "Tool '{$toolName}' failed.";
        $ins = $pdo->prepare("
            INSERT INTO ai_action_logs (job_id, trigger_source, tool_name, payload_json, result_summary, status, executed_at)
            VALUES (?, ?, ?, ?, ?, 'failed', NOW())
        ");
        $ins->execute([$jobId, $triggerSource, $toolName, json_encode($args), substr($errSummary, 0, 1000)]);
        $result['log_id'] = (int)$pdo->lastInsertId();
        return $result;
    }

    if ($tier === 2) {
        $preparedPayload = $result['payload'] ?? $args;
        $previewCard = $result['preview'] ?? null;
        $summary = $result['summary_text'] ?? "Pending approval for {$toolName}.";

        $logData = [
            'args' => $args,
            'prepared' => $preparedPayload,
            'preview' => $previewCard,
        ];

        $ins = $pdo->prepare("
            INSERT INTO ai_action_logs (job_id, trigger_source, tool_name, payload_json, result_summary, status, executed_at)
            VALUES (?, ?, ?, ?, ?, 'pending_approval', NULL)
        ");
        $ins->execute([$jobId, $triggerSource, $toolName, json_encode($logData), $summary]);
        $logId = (int)$pdo->lastInsertId();

        return [
            'ok' => true,
            'tier' => 2,
            'requires_approval' => true,
            'status' => 'pending_approval',
            'log_id' => $logId,
            'tool_name' => $toolName,
            'summary_text' => $summary,
            'preview' => $previewCard,
            'payload' => $preparedPayload,
        ];
    }

    $summary = $result['summary_text'] ?? "Executed {$toolName}.";
    $ins = $pdo->prepare("
        INSERT INTO ai_action_logs (job_id, trigger_source, tool_name, payload_json, result_summary, status, executed_at)
        VALUES (?, ?, ?, ?, ?, 'executed', NOW())
    ");
    $ins->execute([$jobId, $triggerSource, $toolName, json_encode($args), $summary]);
    $result['log_id'] = (int)$pdo->lastInsertId();
    $result['tier'] = 1;
    $result['status'] = 'executed';

    return $result;
}

function executeApprovedTier2Log(PDO $pdo, int $logId, string $approverName): array {
    ensureAiAssistantTables($pdo);

    // Pre-ensure target tables outside transaction (DDL causes implicit commit in MySQL)
    ensureRemarksTable($pdo);
    ensureBlogPostsTable($pdo);
    ensureBatchesTable($pdo);

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare("SELECT * FROM ai_action_logs WHERE id = ? FOR UPDATE");
        $stmt->execute([$logId]);
        $log = $stmt->fetch(PDO::FETCH_ASSOC);

        if (!$log) {
            $pdo->rollBack();
            return ['ok' => false, 'code' => 404, 'error' => 'Action log not found.'];
        }
        if ($log['status'] !== 'pending_approval') {
            $pdo->rollBack();
            return ['ok' => false, 'code' => 409, 'error' => "Action #{$logId} is already '{$log['status']}'."];
        }

        $decoded = json_decode((string)$log['payload_json'], true);
        $prepared = is_array($decoded) && isset($decoded['prepared']) ? $decoded['prepared'] : (is_array($decoded) ? $decoded : []);
        $toolName = $log['tool_name'];
        $executionResult = [];
        $execSummary = $log['result_summary'];

        if ($toolName === 'draft_whatsapp_followup') {
            $targetType = $prepared['target_type'] ?? '';
            $targetId = (int)($prepared['target_id'] ?? 0);
            $msgText = trim((string)($prepared['message_text'] ?? ''));
            $purpose = trim((string)($prepared['message_purpose'] ?? 'follow-up'));
            if ($targetType === 'enquiry' && $targetId > 0 && $msgText !== '') {
                $remStmt = $pdo->prepare("INSERT INTO remarks (enquiry_id, text, author, created_at) VALUES (?, ?, ?, NOW())");
                $remStmt->execute([$targetId, "[AI WhatsApp Approved - {$purpose}] {$msgText}", $approverName]);
            }
            $executionResult = [
                'type' => 'whatsapp_followup',
                'name' => $prepared['name'] ?? '',
                'phone' => $prepared['phone'] ?? '',
                'wa_url' => $prepared['wa_url'] ?? null,
                'message_text' => $msgText,
            ];
            $execSummary = "Approved WhatsApp follow-up for " . ($prepared['name'] ?? 'contact') . " ({$purpose}).";
        } elseif ($toolName === 'create_blog_draft') {
            $title = substr(trim((string)($prepared['title'] ?? '')), 0, 255);
            $content = trim((string)($prepared['content'] ?? ''));
            if ($title === '' || $content === '') {
                $pdo->rollBack();
                return ['ok' => false, 'code' => 400, 'error' => 'Prepared blog draft is incomplete.'];
            }
            $category = substr(trim((string)($prepared['category'] ?? 'Career Guide')) ?: 'Career Guide', 0, 120);
            $slug = generateUniqueBlogSlug($pdo, $prepared['slug'] ?? $title);
            $coverAlt = normalizeCoverAlt($prepared['cover_alt'] ?? $title);
            $coverSvg = buildBlogCoverSvg(strtoupper($category), substr($title, 0, 48), substr((string)($prepared['excerpt'] ?? ''), 0, 64));
            $authorName = substr(trim((string)($prepared['author_name'] ?? $approverName)) ?: 'LBSTI Academic Team', 0, 150);

            $insBlog = $pdo->prepare("
                INSERT INTO `blog_posts`
                    (slug, title, excerpt, content, category, cover_image_url, cover_svg, cover_alt, layout_type, theme_preset, author_name, tags, status, published_at)
                VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 'standard', 'lbsti-navy', ?, ?, 'Draft', NULL)
            ");
            $insBlog->execute([
                $slug,
                $title,
                $prepared['excerpt'] ?? null,
                $content,
                $category,
                $coverSvg,
                $coverAlt !== '' ? $coverAlt : null,
                $authorName,
                $prepared['tags'] ?? null,
            ]);
            $blogId = (int)$pdo->lastInsertId();
            $executionResult = [
                'type' => 'blog_post',
                'blog_id' => $blogId,
                'slug' => $slug,
                'title' => $title,
                'status' => 'Draft',
            ];
            $execSummary = "Created blog draft #{$blogId} ('{$title}', slug: {$slug}).";
        } elseif ($toolName === 'create_batch_draft') {
            $batchName = substr(trim((string)($prepared['batch_name'] ?? '')), 0, 255);
            $courseName = substr(trim((string)($prepared['course_name'] ?? '')), 0, 255);
            $batchTime = substr(trim((string)($prepared['batch_time'] ?? '')), 0, 100);
            $instructorId = !empty($prepared['instructor_id']) ? (int)$prepared['instructor_id'] : null;
            if ($instructorId !== null) {
                $uChk = $pdo->prepare("SELECT id FROM portal_users WHERE id = ? LIMIT 1");
                $uChk->execute([$instructorId]);
                if ($uChk->fetchColumn() === false) {
                    $instructorId = null;
                }
            }
            $startDate = trim((string)($prepared['start_date'] ?? date('Y-m-d')));
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate)) {
                $startDate = date('Y-m-d');
            }
            $status = substr(trim((string)($prepared['status'] ?? 'Upcoming')), 0, 50);
            if ($batchName === '' || $courseName === '' || $batchTime === '') {
                $pdo->rollBack();
                return ['ok' => false, 'code' => 400, 'error' => 'Prepared batch draft is incomplete.'];
            }
            $batchCode = generateNextBatchCode($pdo);
            $insBatch = $pdo->prepare("
                INSERT INTO institute_batches
                    (batch_code, batch_name, batch_time, instructor_id, course_name, topic, student_count, students, status, `date`)
                VALUES (?, ?, ?, ?, ?, ?, 0, '', ?, ?)
            ");
            $insBatch->execute([
                $batchCode,
                $batchName,
                $batchTime,
                $instructorId,
                $courseName,
                $batchName,
                $status,
                $startDate,
            ]);
            $batchId = (int)$pdo->lastInsertId();
            $executionResult = [
                'type' => 'batch',
                'batch_id' => $batchId,
                'batch_code' => $batchCode,
                'batch_name' => $batchName,
                'course_name' => $courseName,
                'batch_time' => $batchTime,
                'status' => $status,
            ];
            $execSummary = "Created batch {$batchCode} (ID #{$batchId}): '{$batchName}' ({$courseName}, {$batchTime}).";
        } else {
            $pdo->rollBack();
            return ['ok' => false, 'code' => 400, 'error' => "Unsupported Tier 2 action '{$toolName}'."];
        }

        if (is_array($decoded)) {
            $decoded['execution_result'] = $executionResult;
        }
        $upd = $pdo->prepare("
            UPDATE ai_action_logs
            SET status = 'executed', approved_by = ?, result_summary = ?, payload_json = ?, executed_at = NOW()
            WHERE id = ?
        ");
        $upd->execute([substr($approverName, 0, 80), $execSummary, json_encode($decoded), $logId]);
        $pdo->commit();

        $fetch = $pdo->prepare("SELECT * FROM ai_action_logs WHERE id = ? LIMIT 1");
        $fetch->execute([$logId]);
        return [
            'ok' => true,
            'log' => $fetch->fetch(PDO::FETCH_ASSOC),
            'execution_result' => $executionResult,
            'summary_text' => $execSummary,
        ];
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        return ['ok' => false, 'code' => 500, 'error' => 'Execution failed: ' . $e->getMessage()];
    }
}
