<?php
/**
 * Authenticated Blog Image Upload Endpoint
 * Direct endpoint: /api/upload_blog_image.php (also routed via /api/blogs/upload-image)
 * Validates JPG, PNG, and WebP images up to 3 MB via finfo_file and saves to /uploads/blog/YYYY/MM/
 */

date_default_timezone_set('Asia/Kolkata');

error_reporting(E_ALL);
ini_set('display_errors', 0);
ini_set('log_errors', 1);

if (!defined('LBSTI_BLOG_UPLOAD_INCLUDED')) {
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Content-Type: application/json');

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
        http_response_code(200);
        exit();
    }

    require_once __DIR__ . '/config.php';
    try {
        $pdo->exec("SET time_zone = '+05:30'");
    } catch (Exception $e) {}
    require_once __DIR__ . '/JwtHandler.php';

    $authUser = JwtHandler::getAuthUser($authSecret);
    if (!$authUser) {
        http_response_code(401);
        echo json_encode(['ok' => false, 'message' => 'Unauthorized']);
        exit();
    }

    $stmt = $pdo->prepare('SELECT id, username, full_name, role, is_active FROM portal_users WHERE id = ?');
    $stmt->execute([(int)($authUser['sub'] ?? 0)]);
    $account = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$account || (int)$account['is_active'] !== 1) {
        http_response_code(401);
        echo json_encode(['ok' => false, 'message' => 'This account is unavailable. Please contact an administrator.']);
        exit();
    }

    $role = strtolower(trim((string)($account['role'] ?? '')));
    if ($role === 'student') {
        http_response_code(403);
        echo json_encode(['ok' => false, 'message' => 'Only Admin and Staff accounts can upload blog media.']);
        exit();
    }

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
        http_response_code(405);
        echo json_encode(['ok' => false, 'message' => 'Method not allowed. Use POST.']);
        exit();
    }

    processBlogImageUpload();
}

function lbstiResolveUploadOrigin() {
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || ((int)($_SERVER['SERVER_PORT'] ?? 80) === 443)
        || (strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https');
    $scheme = $isHttps ? 'https' : 'http';
    $host = trim((string)($_SERVER['HTTP_HOST'] ?? 'admin.lbstimn.com'));
    if ($host === '') {
        $host = 'admin.lbstimn.com';
    }
    return $scheme . '://' . $host;
}

function processBlogImageUpload() {
    $maxBytes = 3 * 1024 * 1024; // 3 MB strict cap
    $allowedMimes = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
    ];

    $tmpPath = null;
    $cleanupTemp = false;
    $rawSize = 0;

    if (isset($_FILES['image']) && is_array($_FILES['image'])) {
        $file = $_FILES['image'];
        $errCode = (int)($file['error'] ?? UPLOAD_ERR_NO_FILE);
        if ($errCode !== UPLOAD_ERR_OK) {
            $errMap = [
                UPLOAD_ERR_INI_SIZE => 'Uploaded image exceeds server upload limit.',
                UPLOAD_ERR_FORM_SIZE => 'Uploaded image exceeds 3 MB limit.',
                UPLOAD_ERR_PARTIAL => 'Image upload was interrupted. Please try again.',
                UPLOAD_ERR_NO_FILE => 'No image file was provided.',
            ];
            http_response_code(400);
            echo json_encode(['ok' => false, 'message' => $errMap[$errCode] ?? 'Upload failed.']);
            return;
        }
        $tmpPath = (string)($file['tmp_name'] ?? '');
        $rawSize = (int)($file['size'] ?? 0);
    } else {
        // Optional JSON base64 payload fallback (used by Canvas Auto-Cover when Multipart is bypassed)
        $rawBody = file_get_contents('php://input');
        $json = $rawBody ? json_decode($rawBody, true) : null;
        if (is_array($json) && !empty($json['data_url'])) {
            $dataUrl = trim((string)$json['data_url']);
            if (!preg_match('/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+\/=]+)$/', $dataUrl, $matches)) {
                http_response_code(400);
                echo json_encode(['ok' => false, 'message' => 'Invalid base64 image payload. Use PNG, JPG, or WebP.']);
                return;
            }
            $binary = base64_decode($matches[2], true);
            if ($binary === false || strlen($binary) === 0) {
                http_response_code(400);
                echo json_encode(['ok' => false, 'message' => 'Unable to decode uploaded image data.']);
                return;
            }
            $rawSize = strlen($binary);
            if ($rawSize > $maxBytes) {
                http_response_code(400);
                echo json_encode(['ok' => false, 'message' => 'Image size must be 3 MB or less.']);
                return;
            }
            $tmpFile = tempnam(sys_get_temp_dir(), 'lbsti_blog_');
            if ($tmpFile === false || file_put_contents($tmpFile, $binary) === false) {
                http_response_code(500);
                echo json_encode(['ok' => false, 'message' => 'Unable to buffer uploaded image on server.']);
                return;
            }
            $tmpPath = $tmpFile;
            $cleanupTemp = true;
        }
    }

    try {
        if (!$tmpPath || !is_file($tmpPath)) {
            http_response_code(400);
            echo json_encode(['ok' => false, 'message' => 'No image file found in request.']);
            return;
        }

        if ($rawSize <= 0) {
            $rawSize = (int)filesize($tmpPath);
        }
        if ($rawSize <= 0 || $rawSize > $maxBytes) {
            http_response_code(400);
            echo json_encode(['ok' => false, 'message' => 'Image size must be between 1 byte and 3 MB.']);
            return;
        }

        if (!function_exists('finfo_open')) {
            http_response_code(500);
            echo json_encode(['ok' => false, 'message' => 'PHP fileinfo extension is required to verify image type.']);
            return;
        }

        $finfo = finfo_open(FILEINFO_MIME_TYPE);
        $detectedMime = $finfo ? finfo_file($finfo, $tmpPath) : '';
        if ($finfo) {
            finfo_close($finfo);
        }

        if (!isset($allowedMimes[$detectedMime])) {
            http_response_code(400);
            echo json_encode(['ok' => false, 'message' => 'Unsupported image type. Allowed formats: JPG, PNG, WebP.']);
            return;
        }

        $imgInfo = @getimagesize($tmpPath);
        if ($imgInfo === false || empty($imgInfo[0]) || empty($imgInfo[1])) {
            http_response_code(400);
            echo json_encode(['ok' => false, 'message' => 'Uploaded file is not a valid raster image.']);
            return;
        }

        $ext = $allowedMimes[$detectedMime];
        $year = date('Y');
        $month = date('m');
        $rand = bin2hex(random_bytes(8));
        $fileName = "blog-{$year}{$month}-{$rand}.{$ext}";

        // Prefer top-level webroot /uploads/blog/YYYY/MM/, fallback to /api/uploads/blog/YYYY/MM/ if webroot is read-only
        $webRoot = dirname(__DIR__);
        $targets = [
            ['dir' => $webRoot . "/uploads/blog/{$year}/{$month}", 'urlPath' => "/uploads/blog/{$year}/{$month}/{$fileName}"],
            ['dir' => __DIR__ . "/uploads/blog/{$year}/{$month}", 'urlPath' => "/api/uploads/blog/{$year}/{$month}/{$fileName}"],
        ];

        $savedUrl = null;
        $savedRelUrl = null;

        foreach ($targets as $candidate) {
            $dir = $candidate['dir'];
            if (!is_dir($dir) && !@mkdir($dir, 0755, true)) {
                continue;
            }
            if (!is_writable($dir)) {
                continue;
            }
            $destPath = $dir . '/' . $fileName;
            $moved = false;
            if (!$cleanupTemp && is_uploaded_file($tmpPath)) {
                $moved = @move_uploaded_file($tmpPath, $destPath);
            } else {
                $moved = @rename($tmpPath, $destPath);
                if (!$moved) {
                    $moved = @copy($tmpPath, $destPath);
                }
            }
            if ($moved && is_file($destPath)) {
                @chmod($destPath, 0644);
                $savedRelUrl = $candidate['urlPath'];
                $savedUrl = lbstiResolveUploadOrigin() . $savedRelUrl;
                break;
            }
        }

        if ($savedUrl === null) {
            http_response_code(500);
            echo json_encode(['ok' => false, 'message' => 'Upload directory (/uploads/blog/) is not writable on the server.']);
            return;
        }

        http_response_code(201);
        echo json_encode([
            'ok' => true,
            'url' => $savedUrl,
            'relative_url' => $savedRelUrl,
            'filename' => $fileName,
            'mime_type' => $detectedMime,
            'width' => (int)$imgInfo[0],
            'height' => (int)$imgInfo[1],
            'size_bytes' => $rawSize,
        ]);
    } finally {
        if ($cleanupTemp && $tmpPath && is_file($tmpPath)) {
            @unlink($tmpPath);
        }
    }
}
