<?php
/**
 * LBSTI Daily Fee Reminder Cron Job
 * Schedule daily at 9:30 AM IST in Hostinger Cron Jobs:
 * php /home/u807619393/domains/admin.lbstimn.com/public_html/api/cron/fee_reminder_monitor.php
 */
chdir(__DIR__ . '/..');
require_once 'config.php';
require_once 'controllers/FeeController.php';

date_default_timezone_set('Asia/Kolkata');
echo "[" . date("Y-m-d H:i:s") . "] LBSTI Daily Fee Reminder Monitor starting...\n";
$data = getDailyDueFeeReminders($pdo, true);
$targets = array_values(array_filter(
    array_merge($data['dueToday'] ?? [], $data['overdue'] ?? [], $data['dueSoon'] ?? []),
    function ($item) {
        return empty($item['feeCompleted']);
    }
));
echo "Found " . count($targets) . " student(s) due today, due soon, or overdue.\n";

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
