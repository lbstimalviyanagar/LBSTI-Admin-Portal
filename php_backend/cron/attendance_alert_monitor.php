<?php
/**
 * LBSTI 5-Day Consecutive Absence Alert Cron Job
 * Schedule daily at 7:30 PM IST in Hostinger Cron Jobs:
 * php /home/u807619393/domains/admin.lbstimn.com/public_html/api/cron/attendance_alert_monitor.php
 */
chdir(__DIR__ . '/..');
require_once 'config.php';
require_once 'controllers/StudentAttendanceController.php';

echo "[" . date("Y-m-d H:i:s") . "] LBSTI 5-Day Absence Alert Monitor starting...\n";
$data = getConsecutiveAbsentAlerts($pdo, 5, true);
echo "Found " . count($data['alerts']) . " student(s) absent >= 5 consecutive days.\n";

foreach ($data['alerts'] as $item) {
    ob_start();
    sendAbsentAlertNotification($pdo, [
        'studentName' => $item['studentName'],
        'email' => $item['email'],
        'phone' => $item['phone'],
        'course' => $item['course'],
        'consecutiveAbsentDays' => $item['consecutiveAbsentDays'],
        'message' => $item['whatsappMessage']
    ]);
    $res = ob_get_clean();
    echo " - {$item['studentName']} ({$item['consecutiveAbsentDays']} days): {$res}\n";
}
echo "[" . date("Y-m-d H:i:s") . "] Done.\n";
