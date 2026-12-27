<?php
// Enforce IST (Asia/Kolkata, UTC+5:30) for all date/time operations
// regardless of the hosting server's default timezone setting.
date_default_timezone_set('Asia/Kolkata');

error_reporting(E_ALL);
ini_set("display_errors", 0);
ini_set("log_errors", 1);

header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Authorization");
header("Content-Type: application/json");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit();
}

// Global exception & fatal-shutdown handlers — log full error server-side, never leak raw SQLSTATE to users
set_exception_handler(function($e) {
    error_log('Uncaught API exception: ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    if (!headers_sent()) {
        http_response_code(500);
        header("Content-Type: application/json");
    }
    $msg = $e->getMessage();
    $isSql = stripos($msg, 'SQLSTATE') !== false || stripos($msg, 'PDO') !== false || stripos($msg, 'Unknown column') !== false;
    echo json_encode([
        "error"   => true,
        "message" => $isSql ? "Something went wrong while loading data. Please retry." : $msg
    ]);
    exit();
});

register_shutdown_function(function() {
    $err = error_get_last();
    if ($err && in_array($err['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR], true)) {
        if (!headers_sent()) {
            http_response_code(500);
            header("Content-Type: application/json");
        }
        echo json_encode([
            "error"   => true,
            "message" => $err['message'],
            "file"    => basename($err['file']),
            "line"    => $err['line']
        ]);
    }
});

require 'config.php';
try {
    $pdo->exec("SET time_zone = '+05:30'");
} catch (Exception $e) {}
require 'JwtHandler.php';
require_once 'migrations.php';
runDatabaseMigrations($pdo);

$route = isset($_GET['route']) ? $_GET['route'] : '';
$method = $_SERVER['REQUEST_METHOD'];
$body = json_decode(file_get_contents('php://input'), true);

if ($method !== 'GET' && $method !== 'OPTIONS') {
    register_shutdown_function(function() use ($route) {
        $prefixes = ['fees', 'expenses', 'admissions', 'students', 'enrollments', 'enquiries', 'student-attendance', 'attendance', 'tasks', 'batches', 'installments'];
        foreach ($prefixes as $p) {
            if (strpos($route, $p) === 0) {
                $dashCtrl = __DIR__ . '/controllers/DashboardController.php';
                if (file_exists($dashCtrl)) {
                    require_once $dashCtrl;
                    if (function_exists('invalidateDashboardSummaryCache')) {
                        invalidateDashboardSummaryCache();
                    }
                }
                break;
            }
        }
    });
}

if ($route === 'dashboard/summary' && $method === 'GET') {
    $user = requireAuth($authSecret);
    if (strtolower(trim($user['role'] ?? '')) === 'student') {
        http_response_code(403);
        echo json_encode(["message" => "Dashboard summary is only available to staff accounts."]);
        exit();
    }
    require_once __DIR__ . '/controllers/DashboardController.php';
    getDashboardSummary($pdo, $user);
    exit();
}

function requireAuth($secret) {
    global $pdo;
    $user = JwtHandler::getAuthUser($secret);
    if (!$user) {
        http_response_code(401);
        echo json_encode(["message" => "Unauthorized"]);
        exit();
    }

    $stmt = $pdo->prepare("SELECT id, username, full_name, role, is_active FROM portal_users WHERE id = ?");
    $stmt->execute([(int)($user['sub'] ?? 0)]);
    $account = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$account || (int)$account['is_active'] !== 1) {
        http_response_code(401);
        echo json_encode(["message" => "This account is unavailable. Please contact an administrator."]);
        exit();
    }

    $user['username'] = $account['username'];
    $user['name'] = $account['full_name'];
    $user['role'] = strtolower(trim($account['role']));
    $user['is_active'] = (int)$account['is_active'];
    require_once __DIR__ . '/helpers/AuditLogger.php';
    $user['roles'] = getUserRolesList($pdo, (int)$account['id'], $user['role']);
    return $user;
}

function resolveMenuPermissions($dbUser) {
    $role = strtolower(trim($dbUser['role'] ?? ''));
    $permissions = [];
    $permissionsConfigured = isset($dbUser['menu_permissions'])
        && trim((string)$dbUser['menu_permissions']) !== '';
    if ($permissionsConfigured) {
        $decoded = json_decode($dbUser['menu_permissions'], true);
        if (is_array($decoded)) {
            $permissions = $decoded;
        } else {
            error_log("Invalid menu_permissions JSON for portal user " . (int)$dbUser['id']);
        }
    } else {
        if ($role === 'teacher' || $role === 'faculty') {
            $permissions = ['attendance', 'student_attendance', 'batches', 'tasks', 'course_content'];
        } elseif (in_array($role, ['counselor', 'receptionist', 'user', 'staff'], true)) {
            $permissions = ['enquiries', 'payments', 'students', 'student_attendance', 'attendance', 'tasks', 'batches', 'course_content', 'social_planner'];
        }
    }
    return $permissions;
}

function getPermissionUser($user, $pdo) {
    $stmt = $pdo->prepare("SELECT * FROM portal_users WHERE id = ?");
    $stmt->execute([(int)($user['sub'] ?? 0)]);
    return $stmt->fetch(PDO::FETCH_ASSOC);
}

function isStrictTeacherOnly($user) {
    if (!is_array($user)) return false;
    $role = strtolower(trim((string)($user['role'] ?? '')));
    if ($role === 'admin') return false;
    $roles = array_map('strtolower', is_array($user['roles'] ?? null) ? $user['roles'] : [$role]);
    if (in_array('admin', $roles, true) || in_array('counselor', $roles, true) || in_array('accountant', $roles, true)) {
        return false;
    }
    return in_array('teacher', $roles, true) || in_array('faculty', $roles, true);
}

function denyIfTeacherOnly($user, $resourceLabel) {
    if (isStrictTeacherOnly($user)) {
        http_response_code(403);
        echo json_encode(["message" => "Forbidden: {$resourceLabel} are not available to faculty accounts."]);
        exit();
    }
}

function requireMenuPermission($user, $requiredMenu, $pdo) {
    if (isset($user['role']) && strtolower($user['role']) === 'admin') {
        return;
    }

    $dbUser = getPermissionUser($user, $pdo);
    if (!$dbUser) {
        http_response_code(403);
        echo json_encode(["message" => "Access denied. User account not found."]);
        exit();
    }

    $role = strtolower(trim($dbUser['role'] ?? ''));
    if ($role === 'admin') return;
    if ($role === 'student') {
        http_response_code(403);
        echo json_encode(["message" => "Student accounts can only access their own student portal."]);
        exit();
    }

    $permissions = resolveMenuPermissions($dbUser);
    if (!in_array($requiredMenu, $permissions, true)) {
        http_response_code(403);
        echo json_encode([
            "message" => "Forbidden: You do not have permission to access the '{$requiredMenu}' resource."
        ]);
        exit();
    }
}

function requireAnyMenuPermission($user, $requiredMenus, $pdo) {
    if (strtolower($user['role'] ?? '') === 'admin') return;
    $dbUser = getPermissionUser($user, $pdo);
    if (!$dbUser) {
        http_response_code(403);
        echo json_encode(["message" => "Access denied. User account not found."]);
        exit();
    }

    $role = strtolower(trim($dbUser['role'] ?? ''));
    $permissions = $role === 'admin' ? $requiredMenus : resolveMenuPermissions($dbUser);
    if ($role === 'student' || !array_intersect($requiredMenus, $permissions)) {
        http_response_code(403);
        echo json_encode(["message" => "Forbidden: This resource requires student or payment access."]);
        exit();
    }
}

if (strpos($route, 'public/courses') === 0 && $method === 'GET') {
    require 'controllers/CourseContentController.php';
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $identifier = $parts[2] ?? null;
    if ($identifier !== null && $identifier !== '') {
        getPublicCourseDetail($pdo, $identifier);
    } else {
        getPublicCourses($pdo);
    }
} elseif ($route === 'public/admission' && $method === 'POST') {
    require 'controllers/AdmissionApplicationController.php';
    submitPublicAdmission($pdo, is_array($body) ? $body : []);
} elseif ($route === 'public/enquiry' && $method === 'POST') {
    require_once 'controllers/EnquiryController.php';
    ensureEnquiriesTableSchema($pdo);
    if (!empty($body['website_url'])) {
        echo json_encode(['ok' => true]);
        exit();
    }

    $name = trim((string)($body['name'] ?? ''));
    $rawPhone = preg_replace('/[^0-9+\-\s]/', '', trim((string)($body['phone'] ?? '')));
    $digits = preg_replace('/\D/', '', $rawPhone);
    if (strlen($digits) === 12 && strpos($digits, '91') === 0) {
        $digits = substr($digits, 2);
    } elseif (strlen($digits) === 11 && strpos($digits, '0') === 0) {
        $digits = substr($digits, 1);
    }

    $course = trim((string)($body['course'] ?? 'General Counseling'));
    if ($course === '') $course = 'General Counseling';
    $email = trim((string)($body['email'] ?? ''));
    $city = trim((string)($body['city'] ?? 'Malviya Nagar / Delhi'));
    if ($city === '') $city = 'Malviya Nagar / Delhi';
    $batch = trim((string)($body['batch'] ?? ($body['time_slot'] ?? '')));
    $source = trim((string)($body['source'] ?? ''));
    if ($source === '') $source = 'Website Enquiry';
    $source = substr($source, 0, 100);
    $notes = trim((string)($body['notes'] ?? ($body['message'] ?? '')));

    if ($name === '' || strlen($digits) < 10) {
        http_response_code(400);
        echo json_encode(["ok" => false, "message" => "Please provide a valid name and 10-digit phone number."]);
        exit();
    }

    try {
        require_once __DIR__ . '/controllers/SettingsController.php';
        $autoAssignee = resolveNextLeadAssignee($pdo);
        $defaultFu = new DateTimeImmutable('tomorrow', new DateTimeZone('Asia/Kolkata'));
        if ($defaultFu->format('N') === '7') {
            $defaultFu = $defaultFu->modify('+1 day');
        }
        $defaultFuStr = $defaultFu->format('Y-m-d');
        $stmt = $pdo->prepare("
            INSERT INTO enquiries (name, phone, email, city, course, batch, source, status, assigned_to, follow_up_date, inquiry_date, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'New Enquiry', ?, ?, CURDATE(), ?, NOW(), NOW())
        ");
        $stmt->execute([
            substr($name, 0, 190),
            substr($digits, -10),
            $email !== '' ? substr($email, 0, 190) : null,
            substr($city, 0, 190),
            substr($course, 0, 190),
            $batch !== '' ? substr($batch, 0, 100) : null,
            $source,
            $autoAssignee,
            $defaultFuStr,
            $notes !== '' ? $notes : null
        ]);
        http_response_code(201);
        echo json_encode([
            "ok" => true,
            "id" => (int)$pdo->lastInsertId(),
            "message" => "Enquiry submitted successfully."
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["ok" => false, "message" => "Unable to save enquiry."]);
    }
} elseif (($route === 'public/sitemap' || $route === 'public/sitemap.xml') && $method === 'GET') {
    require 'controllers/BlogController.php';
    getPublicSitemapXml($pdo);
} elseif (($route === 'public/rss' || $route === 'public/rss.xml') && $method === 'GET') {
    require 'controllers/BlogController.php';
    getPublicRssXml($pdo);
} elseif ($route === 'public/sitemap' && $method === 'GET') {
    require 'controllers/BlogController.php';
    getPublicSitemapXml($pdo);
} elseif ($route === 'public/rss' && $method === 'GET') {
    require 'controllers/BlogController.php';
    getPublicRssXml($pdo);
} elseif ($route === 'audit-logs' && $method === 'GET') {
    $user = requireAuth($authSecret);
    if (strtolower(trim($user['role'] ?? '')) !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Audit logs are restricted to administrators."]);
        exit();
    }
    require_once __DIR__ . '/helpers/AuditLogger.php';
    listAuditLogs($pdo);
} elseif (strpos($route, 'public/blogs') === 0 && $method === 'POST') {
    require 'controllers/BlogController.php';
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $identifier = $parts[2] ?? '';
    $sub = $parts[3] ?? '';
    if ($identifier !== '' && $sub === 'view') {
        recordPublicBlogView($pdo, $identifier);
    } else {
        http_response_code(404);
        echo json_encode(["message" => "Blog public endpoint not found."]);
    }
} elseif (strpos($route, 'public/blogs') === 0 && $method === 'GET') {
    require 'controllers/BlogController.php';
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $identifier = $parts[2] ?? null;
    if ($identifier !== null && $identifier !== '') {
        getPublicBlogDetail($pdo, $identifier);
    } else {
        getPublicBlogs($pdo);
    }
} elseif ($route === 'blogs' || strpos($route, 'blogs/') === 0) {
    require 'controllers/BlogController.php';
    $user = requireAuth($authSecret);
    if (strtolower(trim($user['role'] ?? '')) === 'student') {
        http_response_code(403);
        echo json_encode(["message" => "Blog manager is only available to Admin and Staff accounts."]);
        exit();
    }
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $id = $parts[1] ?? null;
    if ($method === 'POST' && $id === 'upload-image') {
        define('LBSTI_BLOG_UPLOAD_INCLUDED', true);
        require_once __DIR__ . '/upload_blog_image.php';
        processBlogImageUpload();
    } elseif ($method === 'GET' && ($id === null || $id === '')) {
        getAdminBlogs($pdo);
    } elseif ($method === 'POST' && ($id === null || $id === '')) {
        createBlogPost($pdo, is_array($body) ? $body : [], $user);
    } elseif (($method === 'PUT' || $method === 'PATCH') && is_numeric($id)) {
        updateBlogPost($pdo, $id, is_array($body) ? $body : [], $user);
    } elseif ($method === 'DELETE' && is_numeric($id)) {
        deleteBlogPost($pdo, $id);
    } else {
        http_response_code(404);
        echo json_encode(["message" => "Blog endpoint not found."]);
    }
} elseif (strpos($route, 'admissions') === 0) {
    require 'controllers/AdmissionApplicationController.php';
    $user = requireAuth($authSecret);
    denyIfTeacherOnly($user, 'Online admissions');
    requireAnyMenuPermission($user, ['students', 'enquiries'], $pdo);
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $id = $parts[1] ?? null;
    $act = $parts[2] ?? null;
    if ($method === 'GET' && ($id === null || $id === '')) {
        getAdminAdmissions($pdo);
    } elseif ($method === 'GET' && is_numeric($id) && ($act === null || $act === '')) {
        getAdminAdmissionById($pdo, $id);
    } elseif ($method === 'POST' && is_numeric($id) && $act === 'approve') {
        approveAdminAdmission($pdo, $id, $user, is_array($body) ? $body : []);
    } elseif ($method === 'POST' && is_numeric($id) && $act === 'reject') {
        rejectAdminAdmission($pdo, $id, $user, is_array($body) ? $body : []);
    } elseif (($method === 'PATCH' || $method === 'PUT') && is_numeric($id) && ($act === null || $act === '')) {
        updateAdminAdmission($pdo, $id, $user, is_array($body) ? $body : []);
    } elseif ($method === 'DELETE' && is_numeric($id) && ($act === null || $act === '')) {
        deleteAdminAdmission($pdo, $id, $user);
    } else {
        http_response_code(404);
        echo json_encode(["message" => "Admission endpoint not found."]);
    }
} elseif ($route === 'auth/login') {
    require 'controllers/AuthController.php';
    login($pdo, $body, $authSecret);
} elseif ($route === 'auth/me') {
    $user = requireAuth($authSecret);
    $stmt = $pdo->prepare("SELECT * FROM portal_users WHERE id = ?");
    $stmt->execute([$user['sub']]);
    $dbUser = $stmt->fetch();
    if ($dbUser) {
        $avatar = trim((string)($dbUser['avatar_url'] ?? '')) ?: ($dbUser['profile_photo'] ?? null);
        $user['name'] = $dbUser['full_name'];
        $user['fullName'] = $dbUser['full_name'];
        $user['role'] = $dbUser['role'];
        $user['profilePhotoUrl'] = $avatar;
        $user['avatarUrl'] = $avatar;
        
        $permissionsConfigured = isset($dbUser['menu_permissions'])
            && trim((string)$dbUser['menu_permissions']) !== '';
        $permissions = [];
        if ($permissionsConfigured) {
            $decoded = json_decode($dbUser['menu_permissions'], true);
            if (is_array($decoded)) {
                $permissions = $decoded;
            } else {
                error_log("Invalid menu_permissions JSON for portal user " . (int)$dbUser['id']);
            }
        }
        $user['menuPermissions'] = $permissions;
        $user['menuPermissionsConfigured'] = $permissionsConfigured;
        $linkStmt = $pdo->prepare("SELECT student_id FROM student_portal_links WHERE portal_user_id = ?");
        $linkStmt->execute([(int)$user['sub']]);
        $user['studentId'] = $linkStmt->fetchColumn() ?: null;
    }
    echo json_encode(["ok" => true, "user" => $user]);
} elseif ($route === 'admin/backup-db' && $method === 'GET') {
    require 'controllers/BackupController.php';
    $user = requireAuth($authSecret);
    exportDatabaseBackup($pdo, $user);
} elseif (strpos($route, 'enquiries') === 0) {
    require 'controllers/EnquiryController.php';
    $user = requireAuth($authSecret);
    denyIfTeacherOnly($user, 'Enquiries');
    requireMenuPermission($user, 'enquiries', $pdo);
    
    $parts = explode('/', trim($route, '/'));
    $id = isset($parts[1]) && $parts[1] !== '' ? $parts[1] : (isset($_GET['id']) ? $_GET['id'] : null);
    $subAction = isset($parts[2]) && $parts[2] !== '' ? $parts[2] : (isset($_GET['resource']) ? $_GET['resource'] : null);
    
    if ($id === 'check-phone' && $method === 'GET') {
        checkPhone($pdo, $_GET['phone'] ?? '');
    } elseif ($id === 'bulk-action' && $method === 'POST') {
        bulkActionEnquiries($pdo, is_array($body) ? $body : [], $user);
    } elseif ($id === 'bulk' && $method === 'POST') {
        bulkCreateEnquiries($pdo, $body);
    } elseif ($id && $subAction === 'outcomes') {
        if ($method === 'GET') {
            getLeadOutcomes($pdo, $id);
        } elseif ($method === 'POST') {
            logLeadOutcome($pdo, $id, is_array($body) ? $body : [], $user);
        } else {
            http_response_code(405);
            echo json_encode(["message" => "Method not allowed"]);
        }
    } elseif ($id && $subAction === 'confirm' && $method === 'POST') {
        confirmEnquiry($pdo, $id, $user);
    } elseif ($id && $subAction === 'remarks') {
        if ($method === 'GET') {
            getRemarks($pdo, $id);
        } elseif ($method === 'POST') {
            addRemark($pdo, $id, $body, $user);
        } else {
            http_response_code(405);
            echo json_encode(["message" => "Method not allowed"]);
        }
    } elseif ($id && ($method === 'PUT' || $method === 'PATCH')) {
        updateEnquiry($pdo, $id, $body);
    } elseif ($id && $method === 'DELETE') {
        deleteEnquiry($pdo, $id, $user);
    } elseif ($id && $method === 'GET') {
        getEnquiries($pdo, $id, $subAction);
    } elseif (!$id && $method === 'POST') {
        createEnquiry($pdo, $body);
    } elseif (!$id && $method === 'GET') {
        getEnquiries($pdo);
    } else {
        http_response_code(405);
        echo json_encode(["message" => "Method not allowed"]);
    }
} elseif (strpos($route, 'users') === 0) {
    require 'controllers/UserController.php';
    $user = requireAuth($authSecret);
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $id = isset($parts[1]) ? $parts[1] : null;
    $sub = isset($parts[2]) ? $parts[2] : null;

    if ($id === 'me' && $sub === 'avatar' && ($method === 'POST' || $method === 'PUT' || $method === 'DELETE')) {
        $payload = is_array($body) ? $body : [];
        if ($method === 'DELETE') $payload['remove'] = true;
        updateMyAvatar($pdo, $payload, $user);
    } else {
        if (strtolower($user['role'] ?? '') !== 'admin') {
            http_response_code(403);
            die(json_encode(["message" => "Forbidden"]));
        }

        if ($id && $sub === 'assigned-records' && $method === 'GET') getUserAssignedRecords($pdo, $id);
        elseif ($method === 'GET') getUsers($pdo);
        elseif ($method === 'POST') createUser($pdo, $body);
        elseif ($method === 'PUT' || $method === 'PATCH') updateUser($pdo, $id, $body, $user);
        elseif ($method === 'DELETE') deleteUser($pdo, $id, $user, $body);
    }
} elseif (strpos($route, 'fees') === 0) {
    require 'controllers/FeeController.php';
    $user = requireAuth($authSecret);
    denyIfTeacherOnly($user, 'Fees and payments');
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $id = isset($parts[1]) ? $parts[1] : null;

    if ($method === 'POST' && $id === 'mark-complete') {
        requireAnyMenuPermission($user, ['students', 'payments'], $pdo);
        markFeeComplete($pdo, is_array($body) ? $body : [], $user);
    } elseif ($id === 'installments') {
        requireAnyMenuPermission($user, ['students', 'payments'], $pdo);
        $instId = isset($parts[2]) && is_numeric($parts[2]) ? (int)$parts[2] : null;
        if ($method === 'GET') getStudentInstallments($pdo);
        elseif ($method === 'POST') saveStudentInstallments($pdo, is_array($body) ? $body : [], $user);
        elseif (($method === 'PUT' || $method === 'PATCH') && $instId) updateStudentInstallment($pdo, $instId, is_array($body) ? $body : [], $user);
        elseif ($method === 'DELETE' && $instId) deleteStudentInstallment($pdo, $instId);
    } else {
        requireMenuPermission($user, 'payments', $pdo);
        if ($method === 'GET' && $id === 'due-reminders') getDailyDueFeeReminders($pdo);
        elseif ($method === 'POST' && $id === 'send-reminder') sendFeeReminderNotification($pdo, is_array($body) ? $body : []);
        elseif ($method === 'POST' && is_numeric($id) && ($parts[2] ?? null) === 'void') {
            if (strtolower(trim($user['role'] ?? '')) !== 'admin') {
                http_response_code(403);
                echo json_encode(["message" => "Forbidden: Only administrators can void payment receipts."]);
                exit();
            }
            deleteFee($pdo, $id, $user, is_array($body) ? $body : []);
        }
        elseif ($method === 'GET') getFees($pdo, $id);
        elseif ($method === 'POST') createFee($pdo, $body, $user);
        elseif ($method === 'PUT' || $method === 'PATCH') updateFee($pdo, $id, $body);
        elseif ($method === 'DELETE') {
            if (strtolower(trim($user['role'] ?? '')) !== 'admin') {
                http_response_code(403);
                echo json_encode(["message" => "Forbidden: Only administrators can void payment receipts."]);
                exit();
            }
            deleteFee($pdo, $id, $user, is_array($body) ? $body : []);
        }
    }
} elseif (strpos($route, 'installments') === 0) {
    require 'controllers/FeeController.php';
    $user = requireAuth($authSecret);
    denyIfTeacherOnly($user, 'Fee installments');
    requireAnyMenuPermission($user, ['students', 'payments'], $pdo);
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $id = isset($parts[1]) && is_numeric($parts[1]) ? (int)$parts[1] : null;
    if ($method === 'GET') getStudentInstallments($pdo);
    elseif ($method === 'POST') saveStudentInstallments($pdo, is_array($body) ? $body : [], $user);
    elseif (($method === 'PUT' || $method === 'PATCH') && $id) updateStudentInstallment($pdo, $id, is_array($body) ? $body : [], $user);
    elseif ($method === 'DELETE' && $id) deleteStudentInstallment($pdo, $id);
    else {
        http_response_code(404);
        echo json_encode(["message" => "Installment endpoint not found."]);
    }
} elseif (strpos($route, 'receipts') === 0) {
    require 'controllers/ReceiptController.php';
    $user = requireAuth($authSecret);
    denyIfTeacherOnly($user, 'Fee receipts');
    requireMenuPermission($user, 'payments', $pdo);
    
    $parts = explode('/', $route);
    $id = isset($parts[1]) ? $parts[1] : null;
    
    if ($id === 'audit' && $method === 'GET') getReceiptSequenceAudit($pdo);
    elseif ($method === 'GET') getReceipt($pdo, $id);
    elseif ($method === 'POST') issueReceipt($pdo, $body);

} elseif (strpos($route, 'expenses') === 0) {
    require 'controllers/ExpenseController.php';
    $user = requireAuth($authSecret);
    if (strtolower($user['role'] ?? '') !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Access denied. Expense management is limited to administrators."]);
        exit();
    }

    ensureExpenseTables($pdo);
    $parts = array_values(array_filter(explode('/', trim($route, '/')), 'strlen'));
    $isCategoryRoute = isset($parts[1]) && $parts[1] === 'categories';
    $idPart = $isCategoryRoute ? ($parts[2] ?? null) : ($parts[1] ?? null);
    $id = validExpenseId($idPart);

    if ($isCategoryRoute && count($parts) === 2 && $method === 'GET') {
        getExpenseCategories($pdo);
    } elseif ($isCategoryRoute && count($parts) === 2 && $method === 'POST') {
        createExpenseCategory($pdo, is_array($body) ? $body : []);
    } elseif ($isCategoryRoute && count($parts) === 3 && $id !== null && ($method === 'PUT' || $method === 'PATCH')) {
        updateExpenseCategory($pdo, $id, is_array($body) ? $body : []);
    } elseif ($isCategoryRoute && count($parts) === 3 && $id !== null && $method === 'DELETE') {
        deleteExpenseCategory($pdo, $id);
    } elseif (!$isCategoryRoute && count($parts) === 1 && $method === 'GET') {
        getExpenses($pdo);
    } elseif (!$isCategoryRoute && count($parts) === 1 && $method === 'POST') {
        createExpense($pdo, $body, $user);
    } elseif (!$isCategoryRoute && count($parts) === 2 && $id !== null && $method === 'GET') {
        getExpenses($pdo, $id);
    } elseif (!$isCategoryRoute && count($parts) === 2 && $id !== null && ($method === 'PUT' || $method === 'PATCH')) {
        updateExpense($pdo, $id, is_array($body) ? $body : []);
    } elseif (!$isCategoryRoute && count($parts) === 2 && $id !== null && $method === 'DELETE') {
        deleteExpense($pdo, $id);
    } elseif (!$isCategoryRoute && count($parts) === 3 && $parts[2] === 'receipt' && $id !== null && $method === 'GET') {
        getExpenseReceipt($pdo, $id);
    } else {
        http_response_code(404);
        echo json_encode(["message" => "Expense endpoint not found."]);
    }
} elseif ($route === "student-portal") {
    require "controllers/StudentPortalController.php";
    $user = requireAuth($authSecret);
    if (strtolower($user['role'] ?? '') !== 'student') {
        http_response_code(403);
        echo json_encode(["message" => "This endpoint is reserved for linked student accounts."]);
        exit();
    }
    if ($method === 'GET') getStudentPortalData($pdo, $user);
    else {
        http_response_code(405);
        echo json_encode(["message" => "Method not allowed"]);
    }
} elseif (strpos($route, "students") === 0) {
    require "controllers/StudentController.php";
    $user = requireAuth($authSecret);
    $parts = array_values(array_filter(explode("/", trim($route, "/")), 'strlen'));
    $id = isset($parts[1]) ? $parts[1] : null;
    if ($id !== null && ($parts[2] ?? null) === "fee-ledger" && $method === "GET") {
        denyIfTeacherOnly($user, 'Student fee ledgers');
        requireAnyMenuPermission($user, ['students', 'payments'], $pdo);
        getStudentFeeLedger($pdo, $id);
    } else {
        requireMenuPermission($user, 'students', $pdo);
        if ($id === "duplicates" && $method === "GET") {
            findPossibleDuplicateStudents($pdo);
        } elseif ($id === "merge" && $method === "POST") {
            mergeDuplicateStudent($pdo, is_array($body) ? $body : [], $user);
        } elseif ($id === "import-csv" && $method === "POST") {
            if (strtolower($user['role'] ?? '') !== 'admin') {
                http_response_code(403);
                echo json_encode(["message" => "Only administrators can import student CSV data."]);
            } else {
                require "controllers/CsvImportController.php";
                $sub = $parts[2] ?? 'preview';
                if ($sub === "commit") {
                    commitCsvStudentImport($pdo, is_array($body) ? $body : [], $user);
                } else {
                    previewCsvStudentImport($pdo, is_array($body) ? $body : [], $user);
                }
            }
        }
        elseif ($id === "bulk" && $method === "POST") bulkCreateStudents($pdo, $body);
        elseif (count($parts) === 3 && $parts[2] === "batch-assignment" && ($method === "PUT" || $method === "PATCH")) {
            if (strtolower($user['role'] ?? '') !== 'admin') {
                http_response_code(403);
                echo json_encode(["message" => "Only administrators can change student batch assignments."]);
            } else {
                updateStudentBatchAssignment($pdo, $id, is_array($body) ? $body : [], $user);
            }
        }
        elseif ($method === "GET") getStudents($pdo, $user);
        elseif ($method === "POST") createStudent($pdo, $body);
        elseif ($method === "PUT" || $method === "PATCH") updateStudent($pdo, $id, $body);
        elseif ($method === "DELETE") deleteStudent($pdo, $id);
    }
} elseif (strpos($route, "enrollments") === 0) {
    require "controllers/EnrollmentController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'students', $pdo);
    $parts = array_values(array_filter(explode("/", trim($route, "/")), 'strlen'));
    $id = isset($parts[1]) ? $parts[1] : null;
    if ($id === "batch-assignments" && ($parts[2] ?? null) === "import" && $method === "POST") {
        if (strtolower($user['role'] ?? '') !== 'admin') {
            http_response_code(403);
            echo json_encode(["message" => "Only administrators can import enrollment schedule assignments."]);
        } else {
            importEnrollmentScheduleAssignments($pdo, is_array($body) ? $body : [], $user);
        }
    } elseif (isset($parts[2]) && $parts[2] === "schedule-assignment" && is_numeric($id) && ($method === "PUT" || $method === "PATCH")) {
        if (strtolower($user['role'] ?? '') !== 'admin') {
            http_response_code(403);
            echo json_encode(["message" => "Only administrators can change enrollment schedule assignments."]);
        } else {
            updateEnrollmentScheduleAssignment($pdo, $id, is_array($body) ? $body : [], $user);
        }
    } elseif ($id === "bulk" && $method === "POST") bulkCreateEnrollments($pdo, $body);
    elseif ($method === "GET") getEnrollments($pdo, $user);
    elseif ($method === "POST") createEnrollment($pdo, $body);
    elseif ($method === "PUT" || $method === "PATCH") updateEnrollment($pdo, $id, $body, $user);
    elseif ($method === "DELETE") deleteEnrollment($pdo, $id);
} elseif (strpos($route, "attendance") === 0) {
    require "controllers/AttendanceController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'attendance', $pdo);
    $parts = explode("/", $route);
    $action = isset($parts[1]) ? $parts[1] : null;
    $subAction = isset($parts[2]) ? $parts[2] : null;

    if ($method === "GET" && $action === "monthly-report") {
        getStaffMonthlyAttendanceReport($pdo, $user);
    } elseif ($method === "GET" && ($action === "options" || $action === "filters")) {
        getAttendanceFilterOptions($pdo, $user);
    } elseif ($method === "GET" && $action === "audit-logs") {
        getAttendanceAuditLogs($pdo, $user, $subAction);
    } elseif ($action === "leave-requests" && $method === "GET") {
        getStaffLeaveRequests($pdo, $user);
    } elseif ($action === "leave-requests" && $method === "POST" && $subAction === null) {
        submitStaffLeaveRequest($pdo, $user, is_array($body) ? $body : []);
    } elseif ($action === "leave-requests" && $method === "POST" && is_numeric($subAction) && ($parts[3] ?? null) === "review") {
        reviewStaffLeaveRequest($pdo, $user, $subAction, is_array($body) ? $body : []);
    } elseif ($method === "POST" && $action === "assign-leave") {
        assignStaffLeave($pdo, $user, is_array($body) ? $body : []);
    } elseif ($method === "GET") {
        getAttendance($pdo, $user);
    } elseif ($method === "POST" && $action === "clock-in") {
        clockIn($pdo, $user);
    } elseif ($method === "PUT" && $action === "clock-out") {
        clockOut($pdo, $user, $body);
    } elseif ($method === "POST" && $action === "leave") {
        markStaffLeave($pdo, $user, $body);
    } elseif ($method === "POST" && ($action === "admin-record" || $action === "record")) {
        adminAddAttendance($pdo, $user, $body);
    } elseif (($method === "PUT" || $method === "PATCH") && ($action === "admin-update" || is_numeric($action))) {
        $targetId = is_numeric($action) ? $action : $subAction;
        adminUpdateAttendance($pdo, $targetId, $user, $body);
    } else {
        http_response_code(404);
        echo json_encode(["message" => "Attendance endpoint not found."]);
    }
} elseif (strpos($route, "tasks") === 0) {
    require "controllers/TaskController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'tasks', $pdo);
    $parts = explode("/", $route);
    $id = isset($parts[1]) ? $parts[1] : null;
    $subAction = isset($parts[2]) ? $parts[2] : null;
    if ($method === "GET" && ($id === "options" || $id === "filters")) getTaskFilterOptions($pdo);
    elseif (($method === "GET" || $method === "POST") && $id === "check-deadlines") checkTaskDeadlines($pdo, $user);
    elseif ($method === "GET" && $id === "notifications") getTaskNotifications($pdo, $user);
    elseif ($method === "POST" && $id && $subAction === "submit") submitTask($pdo, $user, $id, $body);
    elseif ($method === "GET") getTasks($pdo, $user);
    elseif ($method === "POST") createTask($pdo, $user, $body);
    elseif ($method === "PUT" || $method === "PATCH") updateTask($pdo, $user, $id, $body);
    elseif ($method === "DELETE") deleteTask($pdo, $user, $id);
} elseif (strpos($route, "batches") === 0) {
    require "controllers/BatchController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'batches', $pdo);
    $parts = array_values(array_filter(explode("/", trim($route, "/")), 'strlen'));
    $id = isset($parts[1]) ? $parts[1] : null;
    $sub = isset($parts[2]) ? $parts[2] : null;
    if ($method === "GET" && ($id === "options" || $id === "filters")) getBatchFilterOptions($pdo);
    elseif ($method === "GET" && $id && $sub === "students") getBatchStudents($pdo, $id, $user);
    elseif ($method === "GET") getBatches($pdo, $user);
    elseif ($method === "POST") createBatch($pdo, $user, $body);
    elseif ($method === "PUT" || $method === "PATCH") updateBatch($pdo, $user, $id, $body);
    elseif ($method === "DELETE") deleteBatch($pdo, $user, $id);
} elseif (strpos($route, "courses") === 0) {
    require "controllers/CourseContentController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'course_content', $pdo);
    $parts = explode("/", $route);
    $id = isset($parts[1]) ? $parts[1] : null;
    if ($method === "GET") getCourses($pdo);
    elseif ($method === "POST") createCourse($pdo, $body, $user);
    elseif ($method === "PUT" || $method === "PATCH") updateCourse($pdo, $id, $body);
    elseif ($method === "DELETE") deleteCourse($pdo, $id);
} elseif (strpos($route, "course-resources") === 0) {
    require "controllers/CourseContentController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'course_content', $pdo);
    $parts = array_values(array_filter(explode("/", trim($route, "/")), 'strlen'));
    $resourceId = isset($parts[1]) && is_numeric($parts[1]) ? (int)$parts[1] : null;
    if ($method === "GET" && !$resourceId) getCourseResources($pdo);
    elseif ($method === "POST" && ($parts[1] ?? null) === "upload") uploadCourseResource($pdo, $user);
    elseif ($method === "GET" && $resourceId && ($parts[2] ?? null) === "file") getCourseResourceFile($pdo, $resourceId);
    elseif ($method === "DELETE" && $resourceId) deleteCourseResource($pdo, $user, $resourceId);
    else {
        http_response_code(404);
        echo json_encode(["message" => "Course material endpoint not found."]);
    }
} elseif (strpos($route, "course-content") === 0) {
    require "controllers/CourseContentController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'course_content', $pdo);
    $parts = explode("/", $route);
    $id = isset($parts[1]) ? $parts[1] : null;
    if ($method === "GET") getCourseContent($pdo);
    elseif ($method === "POST") createCourseContent($pdo, $body, $user);
    elseif ($method === "PUT" || $method === "PATCH") updateCourseContent($pdo, $id, $body);
    elseif ($method === "DELETE") deleteCourseContent($pdo, $id);
} elseif (strpos($route, "course-syllabus") === 0) {
    require "controllers/CourseContentController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'course_content', $pdo);
    $parts = explode("/", $route);
    $id = isset($parts[1]) ? $parts[1] : null;
    if ($method === "GET") getCourseSyllabus($pdo);
    elseif ($method === "POST") createCourseSyllabus($pdo, $body, $user);
    elseif ($method === "PUT" || $method === "PATCH") updateCourseSyllabus($pdo, $id, $body);
    elseif ($method === "DELETE") deleteCourseSyllabus($pdo, $id);
} elseif (strpos($route, "course-notes") === 0) {
    require "controllers/CourseContentController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'course_content', $pdo);
    $parts = explode("/", $route);
    $id = isset($parts[1]) ? $parts[1] : null;
    if ($method === "GET") getCourseNotes($pdo);
    elseif ($method === "POST") createCourseNotes($pdo, $body, $user);
    elseif ($method === "PUT" || $method === "PATCH") updateCourseNotes($pdo, $id, $body);
    elseif ($method === "DELETE") deleteCourseNotes($pdo, $id);
} elseif (strpos($route, "student-attendance") === 0) {
    require "controllers/StudentAttendanceController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'student_attendance', $pdo);
    $parts = explode("/", $route);
    $id = isset($parts[1]) ? $parts[1] : null;
    if ($method === "GET" && $id === "roster") getStudentAttendanceRoster($pdo, $user);
    elseif ($method === "GET" && $id === "unmarked-batches") getUnmarkedBatchesToday($pdo, $user);
    elseif ($method === "GET" && $id === "absent-alerts") getConsecutiveAbsentAlerts($pdo);
    elseif ($method === "POST" && $id === "send-absent-alert") sendAbsentAlertNotification($pdo, is_array($body) ? $body : []);
    elseif ($method === "GET" && $id === "history") getStudentAttendanceHistory($pdo);
    elseif ($method === "GET" && $id === "summary") getStudentAttendanceSummary($pdo);
    elseif ($method === "GET") getStudentAttendance($pdo);
    elseif ($method === "POST") recordStudentAttendance($pdo, $body, $user);
    elseif ($method === "PUT" || $method === "PATCH") updateStudentAttendance($pdo, $id, $body, $user);
} elseif (strpos($route, "social-planner") === 0) {
    require "controllers/SocialPlannerController.php";
    $user = requireAuth($authSecret);
    requireMenuPermission($user, 'social_planner', $pdo);
    $parts = explode("/", $route);
    $id = isset($parts[1]) ? $parts[1] : null;
    if ($method === "GET") getSocialPosts($pdo);
    elseif ($method === "POST") createSocialPost($pdo, $body, $user);
    elseif ($method === "PUT" || $method === "PATCH") updateSocialPost($pdo, $id, $body);
    elseif ($method === "DELETE") deleteSocialPost($pdo, $id);
} elseif (strpos($route, "calendar") === 0) {
    require "controllers/CalendarController.php";
    $user = requireAuth($authSecret);
    if (strtolower(trim($user['role'] ?? '')) === 'student') {
        http_response_code(403);
        echo json_encode(["message" => "The staff calendar is not available to student accounts."]);
        exit();
    }
    $parts = array_values(array_filter(explode("/", trim($route, "/")), 'strlen'));
    $id = $parts[1] ?? null;

    if ($method === "GET" && $id === "updates") getCalendarEventUpdates($pdo);
    elseif ($method === "GET" && ($id === null || $id === "")) getCalendarEvents($pdo);
    elseif ($method === "POST" && ($id === null || $id === "")) createCalendarEvent($pdo, $user, is_array($body) ? $body : []);
    elseif (($method === "PUT" || $method === "PATCH") && is_numeric($id)) updateCalendarEvent($pdo, $user, $id, is_array($body) ? $body : []);
    elseif ($method === "DELETE" && is_numeric($id)) deleteCalendarEvent($pdo, $user, $id);
    else {
        http_response_code(404);
        echo json_encode(["message" => "Calendar endpoint not found."]);
    }
} elseif ($route === "search-students") {
    require_once 'controllers/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);

    $user = requireAuth($authSecret);
    if (strtolower($user['role'] ?? '') === 'student') {
        http_response_code(403);
        echo json_encode(["message" => "Student accounts can only access their own student portal."]);
        exit();
    }
    denyIfTeacherOnly($user, 'Student fee search');

    requireAnyMenuPermission($user, ['students', 'payments'], $pdo);

    $q = isset($_GET['q']) ? trim($_GET['q']) : '';
    if (strlen($q) < 1) {
        echo json_encode([]);
        exit();
    }
    $like = "%{$q}%";
    $sql = "SELECT s.id, s.student_id, s.name, s.guardian_name, s.phone, s.email,
                   COALESCE(s.balance, 0) AS balance,
                   COALESCE(s.total_fees, 0) AS total_fees,
                   GROUP_CONCAT(DISTINCT e.course ORDER BY e.doa DESC SEPARATOR ', ') AS courses,
                   GROUP_CONCAT(DISTINCT CONCAT(e.course, ' (', e.status, ')') ORDER BY e.doa DESC SEPARATOR ', ') AS course_details,
                   MAX(e.doa) AS last_enrollment_date,
                   COUNT(e.id) AS enrollment_count
            FROM students s
            LEFT JOIN enrollments e ON e.student_id = s.student_id
            WHERE s.name LIKE ? OR s.student_id LIKE ? OR s.phone LIKE ?
            GROUP BY s.id, s.student_id, s.name, s.guardian_name, s.phone, s.email, s.balance, s.total_fees
            ORDER BY s.name ASC
            LIMIT 30";
    $stmt = $pdo->prepare($sql);
    $stmt->execute([$like, $like, $like]);
    $results = [];

    $enrStmt = $pdo->prepare("SELECT id, enrollment_id, course, status, doa, balance, fee_due FROM enrollments WHERE student_id = ? ORDER BY doa DESC, id DESC");

    while ($row = $stmt->fetch()) {
        $studentId = $row["student_id"];
        $enrolledCourses = [];

        if (!empty($studentId)) {
            $enrStmt->execute([$studentId]);
            while ($er = $enrStmt->fetch()) {
                $c = trim($er["course"] ?? "");
                if ($c !== "") {
                    $enrolledCourses[] = [
                        "id" => (int)$er["id"],
                        "enrollmentId" => $er["enrollment_id"],
                        "course" => $c,
                        "status" => $er["status"] ?? "Active",
                        "doa" => $er["doa"],
                        "balance" => (float)($er["balance"] ?? 0),
                        "feeDue" => (float)($er["fee_due"] ?? 0)
                    ];
                }
            }
        }

        // Fallback: If no rows found in enrollments table yet, split comma string into individual isolated courses
        if (empty($enrolledCourses) && !empty($row["courses"])) {
            $splits = array_filter(array_map('trim', explode(',', $row["courses"])));
            $idx = 1;
            foreach ($splits as $sc) {
                $enrolledCourses[] = [
                    "id" => $idx,
                    "enrollmentId" => "ENR-" . ($studentId ?: $row["id"]) . "-" . $idx,
                    "course" => $sc,
                    "status" => "Active",
                    "doa" => null,
                    "balance" => 0,
                    "feeDue" => 0
                ];
                $idx++;
            }
        }

        $results[] = [
            "id" => (int)$row["id"],
            "studentId" => $row["student_id"],
            "name" => $row["name"],
            "guardianName" => $row["guardian_name"],
            "phone" => $row["phone"],
            "email" => $row["email"],
            "balance" => (float)($row["balance"] ?? 0),
            "totalFees" => (float)($row["total_fees"] ?? 0),
            "courses" => $row["courses"] ?: "",
            "courseDetails" => $row["course_details"] ?: "",
            "lastEnrollmentDate" => $row["last_enrollment_date"],
            "enrollmentCount" => (int)$row["enrollment_count"],
            "enrolledCourses" => $enrolledCourses
        ];
    }

    // Also check enquiries for students or confirmed leads matching the criteria
    try {
        $enqSql = "SELECT id, name, phone, email, course, batch, notes FROM enquiries WHERE name LIKE ? OR phone LIKE ? LIMIT 15";
        $enqStmt = $pdo->prepare($enqSql);
        $enqStmt->execute([$like, $like]);
        $existingKeys = [];
        foreach ($results as $r) {
            $existingKeys[strtolower(trim($r["name"]))] = true;
            if (!empty($r["phone"])) $existingKeys[trim($r["phone"])] = true;
            if (!empty($r["studentId"])) $existingKeys[strtolower(trim($r["studentId"]))] = true;
        }

        while ($er = $enqStmt->fetch()) {
            $cleanN = strtolower(trim($er["name"]));
            $cleanP = trim($er["phone"] ?? "");
            if (!isset($existingKeys[$cleanN]) && (!empty($cleanP) && !isset($existingKeys[$cleanP]))) {
                $enqId = (int)$er["id"];
                $sId = "S" . (1000 + $enqId);
                $courseName = trim($er["course"] ?: ($er["batch"] ?: ""));
                $results[] = [
                    "id" => $enqId,
                    "studentId" => $sId,
                    "name" => $er["name"],
                    "guardianName" => "",
                    "phone" => $er["phone"],
                    "email" => $er["email"],
                    "balance" => 0,
                    "totalFees" => 0,
                    "courses" => $courseName,
                    "courseDetails" => $courseName ? "{$courseName} (Active)" : "",
                    "lastEnrollmentDate" => null,
                    "enrollmentCount" => $courseName ? 1 : 0,
                    "enrolledCourses" => $courseName ? [[
                        "id" => $enqId,
                        "enrollmentId" => "ENR-{$sId}-1",
                        "course" => $courseName,
                        "status" => "Active",
                        "doa" => null,
                        "balance" => 0,
                        "feeDue" => 0
                    ]] : []
                ];
            }
        }
    } catch (Exception $e) {}

    echo json_encode($results);
} elseif (strpos($route, 'settings/lead-assignment') === 0) {
    require 'controllers/SettingsController.php';
    $user = requireAuth($authSecret);
    if ($method === 'GET') {
        getLeadAssignmentSettings($pdo);
    } elseif ($method === 'PUT' || $method === 'PATCH' || $method === 'POST') {
        updateLeadAssignmentSettings($pdo, is_array($body) ? $body : [], $user);
    } else {
        http_response_code(405);
        echo json_encode(["message" => "Method not allowed"]);
    }
} elseif ($route === "ai-assistant" || $route === "ai_assistant") {
    define('LBSTI_AI_ROUTED_VIA_INDEX', true);
    require __DIR__ . '/ai_assistant.php';
} else {
    http_response_code(404);
    echo json_encode(["message" => "Endpoint not found"]);
}
