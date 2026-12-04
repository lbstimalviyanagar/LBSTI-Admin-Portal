<?php

function normalizeStudentIdentityName($value) {
    $name = trim(preg_replace('/\s+/', ' ', (string)$value));
    if (class_exists('Normalizer')) {
        $name = Normalizer::normalize($name, Normalizer::FORM_KC) ?: $name;
    }
    return function_exists('mb_strtolower') ? mb_strtolower($name, 'UTF-8') : strtolower($name);
}

function normalizeStudentIdentityPhone($value) {
    $phone = preg_replace('/\D+/', '', (string)$value);
    return strlen($phone) > 10 ? substr($phone, -10) : $phone;
}

function findStudentIdentityMatches($pdo, $name, $phone) {
    $nameKey = normalizeStudentIdentityName($name);
    $phoneKey = normalizeStudentIdentityPhone($phone);
    if ($nameKey === '' || $phoneKey === '') return [];

    $students = $pdo->query("SELECT * FROM students")->fetchAll(PDO::FETCH_ASSOC);
    return array_values(array_filter($students, function($student) use ($nameKey, $phoneKey) {
        return normalizeStudentIdentityName($student['name'] ?? '') === $nameKey
            && normalizeStudentIdentityPhone($student['phone'] ?? '') === $phoneKey;
    }));
}

function findStudentNameCandidates($pdo, $name) {
    $nameKey = normalizeStudentIdentityName($name);
    if ($nameKey === '') return [];
    $students = $pdo->query("SELECT * FROM students")->fetchAll(PDO::FETCH_ASSOC);
    return array_values(array_filter($students, function($student) use ($nameKey) {
        return normalizeStudentIdentityName($student['name'] ?? '') === $nameKey;
    }));
}

function recordStudentIdentityReview($pdo, $candidate, $incomingName, $incomingPhone, $source, $reason) {
    $stmt = $pdo->prepare("
        INSERT INTO student_identity_merge_reviews
            (canonical_student_record_id, duplicate_student_record_id, canonical_student_id, duplicate_student_id,
             incoming_name, incoming_phone, source, reason)
        VALUES (?, NULL, ?, NULL, ?, ?, ?, ?)
    ");
    $stmt->execute([
        $candidate['id'] ?? null,
        $candidate['student_id'] ?? null,
        trim((string)$incomingName),
        trim((string)$incomingPhone),
        $source,
        $reason
    ]);
}
