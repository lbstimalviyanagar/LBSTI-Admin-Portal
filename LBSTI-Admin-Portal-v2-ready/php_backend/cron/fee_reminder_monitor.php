<?php
/**
 * LBSTI Daily Fee Reminder Cron Job
 * Schedule daily at 9:30 AM IST in Hostinger Cron Jobs:
 * php /home/u807619393/domains/admin.lbstimn.com/public_html/api/cron/fee_reminder_monitor.php
 */
chdir(__DIR__ . '/..');
require_once 'config.php';
require_once 'controllers/FeeController.php';

echo "[" . date("Y-m-d H:i:s") . "] LBSTI Daily Fee Reminder Monitor starting...\n";
$data = getDailyDueFeeReminders($pdo, true);
$targets = array_merge($data['overdue'], $data['dueSoon']);
echo "Found " . count($targets) . " student(s) due or overdue today.\n";

foreach ($targets as $item) {
    if (empty($item['email']) && empty(getenv('WHATSAPP_WEBHOOK_URL'))) continue;
    ob_start();
    sendFeeReminderNotification($pdo, [
        'studentName' => $item['studentName'],
        'email' => $item['email'],
        'phone' => $item['phone'],
        'course' => $item['course'],
        'dueDate' => $item['dueDate'],
        'message' => $item['whatsappMessage']
    ]);
    $res = ob_get_clean();
    echo " - {$item['studentName']} ({$item['course']} | Due: {$item['dueDate']}): {$res}\n";
}
echo "[" . date("Y-m-d H:i:s") . "] Done.\n";
