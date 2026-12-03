<?php
function normalizeEnrollmentStatus($status) {
    $value = trim((string)($status ?? ""));
    if ($value === "") return "Active";
    $canonicalStatuses = [
        "active" => "Active",
        "completed" => "Completed",
        "dropped" => "Dropped",
        "archived" => "Archived"
    ];
    $key = strtolower($value);
    return $canonicalStatuses[$key] ?? $value;
}

function normalizeEnrollment($row) {
    return [
        "id" => (int)$row["id"],
        "enrollmentId" => $row["enrollment_id"],
        "studentId" => $row["student_id"],
        "doa" => $row["doa"],
        "course" => $row["course"],
        "status" => normalizeEnrollmentStatus($row["status"] ?? null),
        "balance" => isset($row["balance"]) ? (float)$row["balance"] : 0,
        "feeDue" => isset($row["fee_due"]) ? (float)$row["fee_due"] : 0,
        "createdAt" => $row["created_at"],
        "updatedAt" => $row["updated_at"],
        "studentName" => $row["student_name"] ?? ""
    ];
}

function getEnrollments($pdo) {
    require_once __DIR__ . '/StudentController.php';
    ensureStudentsAndEnrollmentsTables($pdo);
    $stmt = $pdo->query("SELECT e.*, s.name as student_name FROM enrollments e LEFT JOIN students s ON s.student_id = e.student_id ORDER BY e.created_at DESC");
    $data = [];
    while ($row = $stmt->fetch()) {
        $data[] = normalizeEnrollment($row);
    }
    echo json_encode($data);
}

function createEnrollment($pdo, $body) {
    $enrollmentId = trim((string)($body["enrollmentId"] ?? ""));
    $studentId = trim((string)($body["studentId"] ?? ""));
    if (!$enrollmentId || !$studentId) {
        http_response_code(400);
        die(json_encode(["message" => "Enrollment ID and Student ID required."]));
    }

    $studentStmt = $pdo->prepare("SELECT id, status FROM students WHERE student_id = ? LIMIT 1");
    $studentStmt->execute([$studentId]);
    $student = $studentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$student) {
        http_response_code(400);
        die(json_encode(["message" => "The selected student record does not exist."]));
    }
    if (strtolower(trim((string)($student["status"] ?? "active"))) !== "active") {
        http_response_code(409);
        die(json_encode(["message" => "New enrollments cannot be assigned to an inactive student."]));
    }
    
    $stmt = $pdo->prepare("SELECT id FROM enrollments WHERE enrollment_id = ?");
    $stmt->execute([$enrollmentId]);
    if ($stmt->fetch()) {
        http_response_code(409);
        die(json_encode(["message" => "Enrollment ID already exists."]));
    }
    
    $now = date("Y-m-d H:i:s");
    $stmt = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    $stmt->execute([$enrollmentId, $studentId, ($body["doa"] ?? "") !== "" ? $body["doa"] : null, $body["course"] ?? "", $body["status"] ?? "Active", $now, $now]);
    
    $id = $pdo->lastInsertId();
    $stmt = $pdo->prepare("SELECT e.*, s.name as student_name FROM enrollments e LEFT JOIN students s ON s.student_id = e.student_id WHERE e.id = ?");
    $stmt->execute([$id]);
    http_response_code(201);
    echo json_encode(normalizeEnrollment($stmt->fetch()));
}

function updateEnrollment($pdo, $id, $body) {
    $currentStmt = $pdo->prepare("SELECT enrollment_id, student_id FROM enrollments WHERE id = ? LIMIT 1");
    $currentStmt->execute([(int)$id]);
    $current = $currentStmt->fetch(PDO::FETCH_ASSOC);
    if (!$current) {
        http_response_code(404);
        echo json_encode(["message" => "Enrollment not found."]);
        return;
    }

    foreach (["enrollmentId" => "enrollment_id", "studentId" => "student_id"] as $jsonKey => $dbKey) {
        if (array_key_exists($jsonKey, $body)
            && trim((string)$body[$jsonKey]) !== (string)$current[$dbKey]) {
            http_response_code(409);
            echo json_encode(["message" => "Enrollment ID and Student ID cannot be changed because historical payment and attendance records may reference them."]);
            return;
        }
    }

    $updates = [];
    $params = [];
    $now = date("Y-m-d H:i:s");
    
    $fields = ["doa" => "doa", "course" => "course", "status" => "status"];
    foreach ($fields as $jsonKey => $dbKey) {
        if (array_key_exists($jsonKey, $body)) {
            $updates[] = "$dbKey = ?";
            $params[] = $jsonKey === "doa" && $body[$jsonKey] === "" ? null : $body[$jsonKey];
        }
    }
    
    if (count($updates) > 0) {
        $updates[] = "updated_at = ?";
        $params[] = $now;
        $params[] = $id;
        $sql = "UPDATE enrollments SET " . implode(", ", $updates) . " WHERE id = ?";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
    }
    
    $stmt = $pdo->prepare("SELECT e.*, s.name as student_name FROM enrollments e LEFT JOIN students s ON s.student_id = e.student_id WHERE e.id = ?");
    $stmt->execute([$id]);
    $updated = $stmt->fetch();
    if (!$updated) {
        http_response_code(404);
        echo json_encode(["message" => "Enrollment not found."]);
        return;
    }
    echo json_encode(normalizeEnrollment($updated));
}

function deleteEnrollment($pdo, $id) {
    $stmt = $pdo->prepare("UPDATE enrollments SET status = 'Archived', updated_at = NOW() WHERE id = ?");
    $stmt->execute([$id]);
    if ($stmt->rowCount() === 0) {
        $exists = $pdo->prepare("SELECT id FROM enrollments WHERE id = ?");
        $exists->execute([$id]);
        if (!$exists->fetchColumn()) {
            http_response_code(404);
            echo json_encode(["message" => "Enrollment not found."]);
            return;
        }
    }
    echo json_encode(["message" => "Enrollment archived. Historical records were preserved."]);
}

function bulkCreateEnrollments($pdo, $body) {
    $enrollments = $body["enrollments"] ?? [];
    if (!is_array($enrollments) || empty($enrollments)) {
        http_response_code(400);
        die(json_encode(["message" => "No valid data provided."]));
    }
    $success = 0;
    $skipped = 0;
    $errors = [];
    $now = date("Y-m-d H:i:s");
    $existingEnrollment = $pdo->prepare("SELECT id FROM enrollments WHERE enrollment_id = ? LIMIT 1");
    $studentExists = $pdo->prepare("SELECT id, status FROM students WHERE student_id = ? LIMIT 1");
    $insertEnrollment = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
    $pdo->beginTransaction();
    foreach ($enrollments as $en) {
        if (!is_array($en) || empty($en["enrollmentId"]) || empty($en["studentId"])) {
            $skipped++;
            $errors[] = "An enrollment row is missing an Enrollment ID or Student ID.";
            continue;
        }
        try {
            $enrollmentId = trim((string)$en["enrollmentId"]);
            $studentId = trim((string)$en["studentId"]);
            $existingEnrollment->execute([$enrollmentId]);
            $studentExists->execute([$studentId]);
            $student = $studentExists->fetch(PDO::FETCH_ASSOC);
            if ($enrollmentId === "" || $studentId === "" || $existingEnrollment->fetchColumn() !== false
                || !$student || strtolower(trim((string)($student["status"] ?? "active"))) !== "active") {
                $skipped++;
                continue;
            }
            $doa = $en["doa"] ?? "";
            $insertEnrollment->execute([$enrollmentId, $studentId, $doa !== "" ? $doa : null, $en["course"] ?? "", $en["status"] ?? "Active", $now, $now]);
            $success++;
        } catch (Exception $e) {
            error_log("Enrollment import failed: " . $e->getMessage());
            $skipped++;
            $errors[] = "Unable to import enrollment {$enrollmentId}; existing records were not modified.";
        }
    }
    $pdo->commit();
    echo json_encode([
        "message" => "Imported {$success} enrollments; skipped {$skipped}.",
        "successCount" => $success,
        "skippedCount" => $skipped,
        "errors" => $errors
    ]);
}

