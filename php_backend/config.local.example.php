<?php
/**
 * Local/Server-Only AI Assistant & Cron Configuration Template
 *
 * Copy this file to `config.local.php` in the same folder (`api/config.local.php` on Hostinger)
 * and fill in your real secrets. NEVER commit `config.local.php` to Git.
 */
if (php_sapi_name() !== 'cli' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(403);
    exit('Forbidden');
}

return [
    'GEMINI_API_KEY' => 'YOUR_GOOGLE_GEMINI_API_KEY_HERE',
    'CRON_SECRET_TOKEN' => 'REPLACE_WITH_LONG_RANDOM_SECRET_TOKEN',
    'GEMINI_MODEL' => 'gemini-2.5-flash'
];
