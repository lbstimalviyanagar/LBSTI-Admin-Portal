<?php
/**
 * LBSTI Autonomous AI Scheduled Jobs Cron Worker
 *
 * Hostinger hPanel Cron Job (every 5 minutes):
 * /usr/bin/php /home/u807619393/domains/admin.lbstimn.com/public_html/api/cron/run_ai_jobs.php >/dev/null 2>&1
 */

date_default_timezone_set('Asia/Kolkata');

$isCli = (php_sapi_name() === 'cli');
chdir(dirname(__DIR__));

require_once __DIR__ . '/../config.php';
try {
    $pdo->exec("SET time_zone = '+05:30'");
} catch (Exception $e) {}
require_once __DIR__ . '/../migrations.php';
require_once __DIR__ . '/../ai_tools.php';

$cfg = aiLoadLocalConfig();

if (!$isCli) {
    $expectedToken = trim((string)($cfg['CRON_SECRET_TOKEN'] ?? ''));
    $providedToken = trim((string)($_GET['token'] ?? ''));
    if (
        $expectedToken === '' ||
        strpos($expectedToken, 'REPLACE_WITH_') === 0 ||
        $providedToken === '' ||
        !hash_equals($expectedToken, $providedToken)
    ) {
        http_response_code(403);
        header('Content-Type: application/json; charset=UTF-8');
        echo json_encode(['error' => true, 'message' => 'Forbidden: invalid or missing cron secret token.']);
        exit();
    }
    header('Content-Type: application/json; charset=UTF-8');
}

// Prevent overlapping cron executions
$lockPath = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'lbsti_ai_jobs_cron.lock';
$lockFp = @fopen($lockPath, 'c+');
if ($lockFp && !@flock($lockFp, LOCK_EX | LOCK_NB)) {
    $msg = 'Another AI cron run is currently in progress.';
    if ($isCli) {
        echo '[' . date('Y-m-d H:i:s') . "] {$msg}\n";
    } else {
        echo json_encode(['ok' => true, 'skipped' => true, 'message' => $msg]);
    }
    fclose($lockFp);
    exit(0);
}

$processed = [];

try {
    runDatabaseMigrations($pdo);
    ensureAiAssistantTables($pdo);
    ensureTaskTables($pdo);

    $tz = new DateTimeZone('Asia/Kolkata');
    $nowDt = new DateTimeImmutable('now', $tz);
    $nowIst = $nowDt->format('Y-m-d H:i:s');

    $dueStmt = $pdo->prepare("
        SELECT * FROM ai_scheduled_jobs
        WHERE status = 'active' AND next_run_at <= ?
        ORDER BY next_run_at ASC, id ASC
    ");
    $dueStmt->execute([$nowIst]);
    $dueJobs = $dueStmt->fetchAll(PDO::FETCH_ASSOC);

    if ($isCli) {
        echo "[{$nowIst} IST] AI Cron started. Due jobs: " . count($dueJobs) . "\n";
    }

    foreach ($dueJobs as $job) {
        $jobId = (int)$job['id'];
        $toolName = (string)$job['tool_name'];
        $params = json_decode((string)($job['params_json'] ?? '{}'), true);
        if (!is_array($params)) {
            $params = [];
        }

        $ownerId = aiResolveAdminUserId($pdo, !empty($job['created_by']) ? (int)$job['created_by'] : null);
        $ownerStmt = $pdo->prepare("SELECT COALESCE(NULLIF(TRIM(full_name), ''), username) FROM portal_users WHERE id = ? LIMIT 1");
        $ownerStmt->execute([$ownerId]);
        $ownerName = (string)($ownerStmt->fetchColumn() ?: 'Admin');

        $execRes = executeWhitelistedAiTool($pdo, $toolName, $params, [
            'source' => 'cron',
            'job_id' => $jobId,
            'user_id' => $ownerId,
            'user_name' => $ownerName,
        ]);

        // Create concise internal briefing summary in staff_tasks + task_notifications
        $summaryText = trim((string)($execRes['summary_text'] ?? ($execRes['error'] ?? 'Job completed.')));
        $isPendingApproval = !empty($execRes['requires_approval']);
        $briefingPrefix = $isPendingApproval ? '[AI Approval Needed]' : '[AI Briefing]';
        $taskTitle = substr("{$briefingPrefix} {$job['title']} (" . $nowDt->format('d M') . ')', 0, 255);
        $taskDesc = "Scheduled Tool: {$toolName}\nRun Time (IST): {$nowIst}\n\n{$summaryText}";
        if ($isPendingApproval && !empty($execRes['log_id'])) {
            $taskDesc .= "\n\nOpen the AI Assistant drawer to Approve & Execute or Reject (Log #{$execRes['log_id']}).";
        }

        try {
            $insTask = $pdo->prepare("
                INSERT INTO staff_tasks
                    (assigned_to, assigned_by, title, description, due_date, status, remarks, assignee_type, assignee_name, approaching_alert_sent, overdue_alert_sent)
                VALUES (?, ?, ?, ?, ?, 'Pending', ?, 'user', ?, 0, 0)
            ");
            $insTask->execute([
                $ownerId,
                $ownerId,
                $taskTitle,
                $taskDesc,
                $nowIst,
                "Automated via AI Cron Job #{$jobId}",
                $ownerName,
            ]);
            $taskId = (int)$pdo->lastInsertId();

            logNotification(
                $pdo,
                $taskId,
                $ownerName,
                null,
                null,
                'assigned',
                'in_app',
                $taskTitle,
                $summaryText
            );
        } catch (Throwable $taskErr) {
            error_log('AI Cron briefing task insert failed: ' . $taskErr->getMessage());
        }

        // Advance next_run_at for recurring jobs or mark 'once' completed
        $scheduleType = (string)$job['schedule_type'];
        if ($scheduleType === 'once') {
            $pdo->prepare("
                UPDATE ai_scheduled_jobs
                SET last_run_at = ?, status = 'completed'
                WHERE id = ?
            ")->execute([$nowIst, $jobId]);
            $nextRunAt = null;
            $nextStatus = 'completed';
        } else {
            $nextRunAt = aiCalculateNextRunAt(
                $scheduleType,
                (string)$job['run_time'],
                $job['day_of_week'] !== null ? (int)$job['day_of_week'] : null,
                $job['day_of_month'] !== null ? (int)$job['day_of_month'] : null,
                $nowDt->getTimestamp()
            );
            $pdo->prepare("
                UPDATE ai_scheduled_jobs
                SET last_run_at = ?, next_run_at = ?
                WHERE id = ?
            ")->execute([$nowIst, $nextRunAt, $jobId]);
            $nextStatus = 'active';
        }

        $entry = [
            'job_id' => $jobId,
            'title' => $job['title'],
            'tool_name' => $toolName,
            'ok' => !empty($execRes['ok']),
            'requires_approval' => $isPendingApproval,
            'log_id' => $execRes['log_id'] ?? null,
            'summary' => $summaryText,
            'next_status' => $nextStatus,
            'next_run_at' => $nextRunAt,
        ];
        $processed[] = $entry;

        if ($isCli) {
            echo " - Job #{$jobId} ({$job['title']}): {$summaryText} | Next: " . ($nextRunAt ?: 'completed') . "\n";
        }
    }

    if (!$isCli) {
        echo json_encode([
            'ok' => true,
            'ran_at_ist' => $nowIst,
            'processed_count' => count($processed),
            'processed' => $processed,
        ]);
    } else {
        echo '[' . date('Y-m-d H:i:s') . "] AI Cron completed.\n";
    }
} finally {
    if ($lockFp) {
        @flock($lockFp, LOCK_UN);
        @fclose($lockFp);
    }
}
