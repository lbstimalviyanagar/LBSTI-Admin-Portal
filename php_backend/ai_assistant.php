<?php
/**
 * LBSTI Malviya Nagar Personal AI Operations Assistant API
 *
 * Endpoints:
 *  - POST ?action=chat
 *  - GET  ?action=history
 *  - GET  ?action=jobs
 *  - POST ?action=toggle_job
 *  - POST ?action=delete_job
 *  - POST ?action=run_job_now
 *  - POST ?action=approve_log
 *  - POST ?action=reject_log
 */

date_default_timezone_set('Asia/Kolkata');

if (!defined('LBSTI_AI_ROUTED_VIA_INDEX')) {
    error_reporting(E_ALL);
    ini_set('display_errors', 0);
    ini_set('log_errors', 1);

    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Content-Type: application/json; charset=UTF-8');

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
        http_response_code(200);
        exit();
    }

    set_exception_handler(function ($e) {
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: application/json; charset=UTF-8');
        }
        echo json_encode([
            'error' => true,
            'message' => $e->getMessage(),
            'file' => basename($e->getFile()),
            'line' => $e->getLine(),
        ]);
        exit();
    });

    require_once __DIR__ . '/config.php';
    try {
        $pdo->exec("SET time_zone = '+05:30'");
    } catch (Exception $e) {}
    require_once __DIR__ . '/JwtHandler.php';
    require_once __DIR__ . '/migrations.php';
    runDatabaseMigrations($pdo);
}

require_once __DIR__ . '/ai_tools.php';
ensureAiAssistantTables($pdo);

function aiRequireAdminOrManager(PDO $pdo, string $secret): array {
    $jwtUser = JwtHandler::getAuthUser($secret);
    if (!$jwtUser) {
        http_response_code(401);
        echo json_encode(['error' => true, 'message' => 'Unauthorized']);
        exit();
    }

    $stmt = $pdo->prepare("SELECT id, username, full_name, role, is_active FROM portal_users WHERE id = ? LIMIT 1");
    $stmt->execute([(int)($jwtUser['sub'] ?? 0)]);
    $account = $stmt->fetch(PDO::FETCH_ASSOC);

    if (!$account || (int)$account['is_active'] !== 1) {
        http_response_code(401);
        echo json_encode(['error' => true, 'message' => 'Account unavailable.']);
        exit();
    }

    $role = strtolower(trim((string)$account['role']));
    if (!in_array($role, ['admin', 'manager'], true)) {
        http_response_code(403);
        echo json_encode(['error' => true, 'message' => 'Forbidden: AI Operations Assistant is restricted to Admin and Manager accounts.']);
        exit();
    }

    return [
        'id' => (int)$account['id'],
        'username' => (string)$account['username'],
        'name' => trim((string)$account['full_name']) ?: (string)$account['username'],
        'role' => $role,
    ];
}

function aiFormatLogRow(array $row): array {
    $payload = json_decode((string)($row['payload_json'] ?? ''), true);
    if (!is_array($payload)) {
        $payload = [];
    }
    return [
        'id' => (int)$row['id'],
        'job_id' => $row['job_id'] !== null ? (int)$row['job_id'] : null,
        'trigger_source' => $row['trigger_source'],
        'tool_name' => $row['tool_name'],
        'status' => $row['status'],
        'result_summary' => $row['result_summary'] ?? '',
        'approved_by' => $row['approved_by'] ?? null,
        'created_at' => $row['created_at'],
        'executed_at' => $row['executed_at'],
        'preview' => $payload['preview'] ?? null,
        'prepared' => $payload['prepared'] ?? null,
        'execution_result' => $payload['execution_result'] ?? null,
    ];
}

function aiNormalizeGeminiContent(array $content): array {
    if (empty($content['role'])) {
        $content['role'] = 'model';
    }
    if (isset($content['parts']) && is_array($content['parts'])) {
        foreach ($content['parts'] as $idx => $part) {
            if (!is_array($part)) continue;
            if (isset($part['functionCall']) && is_array($part['functionCall'])) {
                $args = $part['functionCall']['args'] ?? [];
                // Ensure empty {} round-trips as JSON object {} rather than PHP array []
                $content['parts'][$idx]['functionCall']['args'] = is_array($args) ? (object)$args : (object)[];
            }
        }
    }
    return $content;
}

function aiCallGeminiApi(string $apiKey, string $model, array $payload): array {
    if (!function_exists('curl_init')) {
        throw new RuntimeException('PHP cURL extension is not enabled on the server.');
    }
    $url = 'https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($model) . ':generateContent';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 25,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'x-goog-api-key: ' . $apiKey,
        ],
        CURLOPT_POSTFIELDS => json_encode($payload),
    ]);

    $raw = curl_exec($ch);
    $curlErr = curl_error($ch);
    $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($raw === false) {
        throw new RuntimeException('Gemini API connection error: ' . ($curlErr ?: 'Unknown cURL error'));
    }

    $decoded = json_decode($raw, true);
    if (!is_array($decoded)) {
        throw new RuntimeException("Invalid response from Gemini API (HTTP {$httpCode}).");
    }
    if ($httpCode < 200 || $httpCode >= 300) {
        $msg = $decoded['error']['message'] ?? "Gemini API returned HTTP {$httpCode}.";
        throw new RuntimeException($msg);
    }

    return $decoded;
}

function aiExtractGeminiTextAndCalls(array $response): array {
    $candidate = $response['candidates'][0] ?? null;
    $content = is_array($candidate) ? ($candidate['content'] ?? null) : null;
    $parts = is_array($content) && isset($content['parts']) && is_array($content['parts']) ? $content['parts'] : [];

    $textChunks = [];
    $functionCalls = [];

    foreach ($parts as $part) {
        if (!is_array($part)) continue;
        if (!empty($part['functionCall']) && is_array($part['functionCall'])) {
            $functionCalls[] = [
                'name' => (string)($part['functionCall']['name'] ?? ''),
                'args' => isset($part['functionCall']['args']) && is_array($part['functionCall']['args'])
                    ? $part['functionCall']['args']
                    : [],
            ];
        } elseif (isset($part['text']) && is_string($part['text']) && empty($part['thought'])) {
            $textChunks[] = $part['text'];
        }
    }

    return [
        'content' => is_array($content) ? aiNormalizeGeminiContent($content) : null,
        'text' => trim(implode("\n", $textChunks)),
        'functionCalls' => $functionCalls,
    ];
}

function aiBuildFallbackSummaryFromTools(array $toolResults): string {
    if (empty($toolResults)) {
        return 'No operational data returned.';
    }
    $lines = ['Here is the operational summary from LBSTI data:'];
    foreach ($toolResults as $tr) {
        $name = $tr['tool_name'] ?? 'tool';
        $res = $tr['result'] ?? [];
        $summary = $res['summary_text'] ?? ($res['error'] ?? 'Completed');
        $lines[] = "- **{$name}**: {$summary}";
    }
    return implode("\n", $lines);
}

$authUser = aiRequireAdminOrManager($pdo, $authSecret);
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$rawInput = file_get_contents('php://input');
$body = json_decode($rawInput ?: '{}', true);
if (!is_array($body)) {
    $body = [];
}

$action = trim((string)($_GET['action'] ?? ($body['action'] ?? 'history')));

// -------------------- GET ?action=history --------------------
if ($method === 'GET' && $action === 'history') {
    $requestedSession = trim((string)($_GET['session_id'] ?? ''));

    if ($requestedSession === '') {
        $latestStmt = $pdo->prepare("
            SELECT session_id FROM ai_chat_history
            WHERE user_id = ?
            ORDER BY id DESC
            LIMIT 1
        ");
        $latestStmt->execute([$authUser['id']]);
        $requestedSession = (string)($latestStmt->fetchColumn() ?: '');
    }

    $messages = [];
    if ($requestedSession !== '') {
        $msgStmt = $pdo->prepare("
            SELECT id, session_id, role, message, tool_calls_json, created_at
            FROM ai_chat_history
            WHERE user_id = ? AND session_id = ?
            ORDER BY id DESC
            LIMIT 50
        ");
        $msgStmt->execute([$authUser['id'], $requestedSession]);
        $rows = array_reverse($msgStmt->fetchAll(PDO::FETCH_ASSOC));
        foreach ($rows as $r) {
            $meta = json_decode((string)($r['tool_calls_json'] ?? ''), true);
            $messages[] = [
                'id' => (int)$r['id'],
                'session_id' => $r['session_id'],
                'role' => $r['role'],
                'message' => $r['message'],
                'tool_results' => is_array($meta['tool_results'] ?? null) ? $meta['tool_results'] : [],
                'pending_approvals' => is_array($meta['pending_approvals'] ?? null) ? $meta['pending_approvals'] : [],
                'created_at' => $r['created_at'],
            ];
        }
    }

    $pendingStmt = $pdo->query("
        SELECT * FROM ai_action_logs
        WHERE status = 'pending_approval'
        ORDER BY created_at DESC, id DESC
        LIMIT 30
    ");
    $pendingApprovals = array_map('aiFormatLogRow', $pendingStmt->fetchAll(PDO::FETCH_ASSOC));

    echo json_encode([
        'ok' => true,
        'session_id' => $requestedSession,
        'messages' => $messages,
        'pending_approvals' => $pendingApprovals,
        'pending_count' => count($pendingApprovals),
    ]);
    exit();
}

// -------------------- GET ?action=jobs --------------------
if ($method === 'GET' && $action === 'jobs') {
    $jobsRes = aiToolListScheduledJobs($pdo);
    $logsStmt = $pdo->query("
        SELECT * FROM ai_action_logs
        ORDER BY created_at DESC, id DESC
        LIMIT 20
    ");
    $logs = array_map('aiFormatLogRow', $logsStmt->fetchAll(PDO::FETCH_ASSOC));

    echo json_encode([
        'ok' => true,
        'jobs' => $jobsRes['jobs'] ?? [],
        'logs' => $logs,
    ]);
    exit();
}

// -------------------- POST ?action=toggle_job --------------------
if ($method === 'POST' && $action === 'toggle_job') {
    $jobId = (int)($body['job_id'] ?? 0);
    $status = trim((string)($body['status'] ?? ''));
    $res = aiToolToggleScheduledJob($pdo, ['job_id' => $jobId, 'status' => $status]);
    if (empty($res['ok'])) {
        http_response_code(400);
        echo json_encode(['error' => true, 'message' => $res['error'] ?? 'Unable to update job.']);
        exit();
    }
    echo json_encode($res);
    exit();
}

// -------------------- POST ?action=delete_job --------------------
if ($method === 'POST' && $action === 'delete_job') {
    $jobId = (int)($body['job_id'] ?? 0);
    if ($jobId <= 0) {
        http_response_code(400);
        echo json_encode(['error' => true, 'message' => 'Valid job_id is required.']);
        exit();
    }
    $del = $pdo->prepare("DELETE FROM ai_scheduled_jobs WHERE id = ?");
    $del->execute([$jobId]);
    if ($del->rowCount() === 0) {
        http_response_code(404);
        echo json_encode(['error' => true, 'message' => 'Scheduled job not found.']);
        exit();
    }
    echo json_encode(['ok' => true, 'deleted_id' => $jobId, 'message' => "Deleted scheduled job #{$jobId}."]);
    exit();
}

// -------------------- POST ?action=run_job_now --------------------
if ($method === 'POST' && $action === 'run_job_now') {
    $jobId = (int)($body['job_id'] ?? 0);
    if ($jobId <= 0) {
        http_response_code(400);
        echo json_encode(['error' => true, 'message' => 'Valid job_id is required.']);
        exit();
    }
    $stmt = $pdo->prepare("SELECT * FROM ai_scheduled_jobs WHERE id = ? LIMIT 1");
    $stmt->execute([$jobId]);
    $job = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$job) {
        http_response_code(404);
        echo json_encode(['error' => true, 'message' => 'Scheduled job not found.']);
        exit();
    }

    $params = json_decode((string)($job['params_json'] ?? '{}'), true);
    if (!is_array($params)) {
        $params = [];
    }

    $execRes = executeWhitelistedAiTool($pdo, $job['tool_name'], $params, [
        'source' => 'chat',
        'job_id' => $jobId,
        'user_id' => $authUser['id'],
        'user_name' => $authUser['name'],
    ]);

    $nowIst = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d H:i:s');
    if ($job['schedule_type'] === 'once') {
        $pdo->prepare("UPDATE ai_scheduled_jobs SET last_run_at = ?, status = 'completed' WHERE id = ?")
            ->execute([$nowIst, $jobId]);
    } else {
        $pdo->prepare("UPDATE ai_scheduled_jobs SET last_run_at = ? WHERE id = ?")
            ->execute([$nowIst, $jobId]);
    }

    $logRow = null;
    if (!empty($execRes['log_id'])) {
        $lStmt = $pdo->prepare("SELECT * FROM ai_action_logs WHERE id = ? LIMIT 1");
        $lStmt->execute([(int)$execRes['log_id']]);
        $r = $lStmt->fetch(PDO::FETCH_ASSOC);
        if ($r) $logRow = aiFormatLogRow($r);
    }

    echo json_encode([
        'ok' => !empty($execRes['ok']),
        'job_id' => $jobId,
        'result' => $execRes,
        'log' => $logRow,
        'message' => $execRes['summary_text'] ?? ($execRes['error'] ?? 'Job executed.'),
    ]);
    exit();
}

// -------------------- POST ?action=approve_log --------------------
if ($method === 'POST' && $action === 'approve_log') {
    $logId = (int)($body['log_id'] ?? 0);
    if ($logId <= 0) {
        http_response_code(400);
        echo json_encode(['error' => true, 'message' => 'Valid log_id is required.']);
        exit();
    }
    $res = executeApprovedTier2Log($pdo, $logId, $authUser['name']);
    if (empty($res['ok'])) {
        http_response_code((int)($res['code'] ?? 400));
        echo json_encode(['error' => true, 'message' => $res['error'] ?? 'Approval failed.']);
        exit();
    }
    echo json_encode([
        'ok' => true,
        'message' => $res['summary_text'] ?? 'Action approved and executed.',
        'execution_result' => $res['execution_result'] ?? null,
        'log' => aiFormatLogRow($res['log']),
    ]);
    exit();
}

// -------------------- POST ?action=reject_log --------------------
if ($method === 'POST' && $action === 'reject_log') {
    $logId = (int)($body['log_id'] ?? 0);
    $reason = trim((string)($body['reason'] ?? 'Rejected by admin'));
    if ($logId <= 0) {
        http_response_code(400);
        echo json_encode(['error' => true, 'message' => 'Valid log_id is required.']);
        exit();
    }

    $chk = $pdo->prepare("SELECT * FROM ai_action_logs WHERE id = ? LIMIT 1");
    $chk->execute([$logId]);
    $row = $chk->fetch(PDO::FETCH_ASSOC);
    if (!$row) {
        http_response_code(404);
        echo json_encode(['error' => true, 'message' => 'Action log not found.']);
        exit();
    }
    if ($row['status'] !== 'pending_approval') {
        http_response_code(409);
        echo json_encode(['error' => true, 'message' => "Action #{$logId} is already '{$row['status']}'."]);
        exit();
    }

    $summary = trim((string)$row['result_summary']) . " [Rejected: {$reason}]";
    $upd = $pdo->prepare("
        UPDATE ai_action_logs
        SET status = 'rejected', approved_by = ?, result_summary = ?, executed_at = NOW()
        WHERE id = ? AND status = 'pending_approval'
    ");
    $upd->execute([substr($authUser['name'], 0, 80), substr($summary, 0, 1000), $logId]);

    $chk->execute([$logId]);
    echo json_encode([
        'ok' => true,
        'message' => "Action #{$logId} rejected.",
        'log' => aiFormatLogRow($chk->fetch(PDO::FETCH_ASSOC)),
    ]);
    exit();
}

// -------------------- POST ?action=chat --------------------
if ($method === 'POST' && $action === 'chat') {
    @set_time_limit(95);
    $message = trim((string)($body['message'] ?? ''));
    if ($message === '') {
        http_response_code(400);
        echo json_encode(['error' => true, 'message' => 'Message cannot be empty.']);
        exit();
    }
    if (strlen($message) > 4000) {
        $message = substr($message, 0, 4000);
    }

    $sessionId = trim((string)($body['session_id'] ?? ''));
    if ($sessionId === '' || !preg_match('/^[a-zA-Z0-9_\-]{6,64}$/', $sessionId)) {
        $sessionId = 'ai_' . bin2hex(random_bytes(12));
    }

    $cfg = aiLoadLocalConfig();
    $apiKey = $cfg['GEMINI_API_KEY'];
    $model = $cfg['GEMINI_MODEL'] ?: 'gemini-2.5-flash';
    if ($apiKey === '' || strpos($apiKey, 'YOUR_') === 0) {
        http_response_code(503);
        echo json_encode([
            'error' => true,
            'message' => 'Gemini API key is not configured on the server yet. Create api/config.local.php from api/config.local.example.php.'
        ]);
        exit();
    }

    // Load prior messages for session context BEFORE inserting current message
    $histStmt = $pdo->prepare("
        SELECT role, message FROM ai_chat_history
        WHERE user_id = ? AND session_id = ? AND role IN ('user', 'assistant')
        ORDER BY id DESC
        LIMIT 12
    ");
    $histStmt->execute([$authUser['id'], $sessionId]);
    $priorRows = array_reverse($histStmt->fetchAll(PDO::FETCH_ASSOC));

    // Persist incoming user message
    $insUser = $pdo->prepare("
        INSERT INTO ai_chat_history (user_id, session_id, role, message)
        VALUES (?, ?, 'user', ?)
    ");
    $insUser->execute([$authUser['id'], $sessionId, $message]);

    $contents = [];
    foreach ($priorRows as $pr) {
        $contents[] = [
            'role' => $pr['role'] === 'assistant' ? 'model' : 'user',
            'parts' => [['text' => (string)$pr['message']]],
        ];
    }
    // Gemini requires contents to start with a 'user' turn
    while (!empty($contents) && $contents[0]['role'] !== 'user') {
        array_shift($contents);
    }
    $contents[] = [
        'role' => 'user',
        'parts' => [['text' => $message]],
    ];

    $nowIstDisplay = (new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d H:i:s (l)');
    $systemInstruction = implode("\n", [
        "You are the Personal AI Operations Assistant for LBSTI Malviya Nagar (Lal Bahadur Shastri Training Institute, South Delhi).",
        "Current IST date/time: {$nowIstDisplay}. Logged-in operator: {$authUser['name']} ({$authUser['role']}).",
        "Strict Rules:",
        "1. NEVER invent student names, phone numbers, fees, attendance counts, or batch schedules. Always call the whitelisted tools to read live portal data.",
        "2. NEVER write or propose raw SQL. Use ONLY the declared function tools.",
        "3. For Morning Briefings or general status checks, prefer get_morning_briefing or the specific Tier 1 read tools.",
        "4. When scheduling recurring briefings via schedule_ai_job, use tool_name='get_morning_briefing' unless the admin explicitly requested a specific tool (e.g. get_overdue_fees, get_absent_students, get_pending_enquiries).",
        "5. Tier 2 tools (draft_whatsapp_followup, create_blog_draft, create_batch_draft) NEVER execute immediately — they queue an approval card for 1-tap admin confirmation. Tell the user clearly that the draft is ready in the approval card below.",
        "6. Keep responses concise, structured with clear markdown bullets/tables, and use INR (Rs. / ₹) and IST timings.",
    ]);

    $declarations = getGeminiFunctionDeclarations();
    $toolResults = [];
    $pendingApprovals = [];
    $replyText = '';

    for ($turn = 0; $turn < 3; $turn++) {
        $geminiReq = [
            'systemInstruction' => ['parts' => [['text' => $systemInstruction]]],
            'contents' => $contents,
            'tools' => [['functionDeclarations' => $declarations]],
            'generationConfig' => [
                'temperature' => 0.2,
                'maxOutputTokens' => 4096,
            ],
        ];

        $resp = aiCallGeminiApi($apiKey, $model, $geminiReq);
        $parsed = aiExtractGeminiTextAndCalls($resp);

        if (empty($parsed['functionCalls'])) {
            $replyText = $parsed['text'];
            break;
        }

        if (is_array($parsed['content'])) {
            $contents[] = $parsed['content'];
        }

        $fnResponseParts = [];
        foreach ($parsed['functionCalls'] as $fc) {
            $fnName = $fc['name'];
            $fnArgs = $fc['args'];
            $execOut = executeWhitelistedAiTool($pdo, $fnName, $fnArgs, [
                'source' => 'chat',
                'user_id' => $authUser['id'],
                'user_name' => $authUser['name'],
            ]);

            $toolResults[] = [
                'tool_name' => $fnName,
                'args' => $fnArgs,
                'result' => $execOut,
            ];

            if (!empty($execOut['requires_approval']) && !empty($execOut['log_id'])) {
                $pendingApprovals[] = [
                    'id' => (int)$execOut['log_id'],
                    'log_id' => (int)$execOut['log_id'],
                    'tool_name' => $fnName,
                    'status' => 'pending_approval',
                    'result_summary' => $execOut['summary_text'] ?? '',
                    'preview' => $execOut['preview'] ?? null,
                    'prepared' => $execOut['payload'] ?? null,
                ];
            }

            $fnResponseParts[] = [
                'functionResponse' => [
                    'name' => $fnName,
                    'response' => ['result' => $execOut],
                ],
            ];
        }

        $contents[] = [
            'role' => 'user',
            'parts' => $fnResponseParts,
        ];
    }

    if ($replyText === '' && !empty($toolResults)) {
        try {
            $finalResp = aiCallGeminiApi($apiKey, $model, [
                'systemInstruction' => ['parts' => [['text' => $systemInstruction]]],
                'contents' => $contents,
                'generationConfig' => [
                    'temperature' => 0.2,
                    'maxOutputTokens' => 4096,
                ],
            ]);
            $finalParsed = aiExtractGeminiTextAndCalls($finalResp);
            $replyText = $finalParsed['text'];
        } catch (Throwable $e) {
            $replyText = '';
        }
        if ($replyText === '') {
            $replyText = aiBuildFallbackSummaryFromTools($toolResults);
        }
    }

    if ($replyText === '') {
        $replyText = 'Done. Please check the tool output above.';
    }

    $toolCallsMeta = [
        'tool_results' => array_map(static function ($tr) {
            return [
                'tool_name' => $tr['tool_name'],
                'summary_text' => $tr['result']['summary_text'] ?? ($tr['result']['error'] ?? ''),
                'status' => $tr['result']['status'] ?? (!empty($tr['result']['ok']) ? 'executed' : 'failed'),
                'log_id' => $tr['result']['log_id'] ?? null,
            ];
        }, $toolResults),
        'pending_approvals' => $pendingApprovals,
    ];

    $insAssistant = $pdo->prepare("
        INSERT INTO ai_chat_history (user_id, session_id, role, message, tool_calls_json)
        VALUES (?, ?, 'assistant', ?, ?)
    ");
    $insAssistant->execute([
        $authUser['id'],
        $sessionId,
        $replyText,
        json_encode($toolCallsMeta),
    ]);

    echo json_encode([
        'ok' => true,
        'session_id' => $sessionId,
        'reply' => $replyText,
        'tool_results' => $toolCallsMeta['tool_results'],
        'pending_approvals' => $pendingApprovals,
    ]);
    exit();
}

http_response_code(400);
echo json_encode(['error' => true, 'message' => 'Unknown AI assistant action or HTTP method.']);
