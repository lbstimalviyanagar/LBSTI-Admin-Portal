<?php

function findEnrollmentBatchId($pdo, $course, $facultyId, $batchTime) {
    static $batches = null;
    if ($batches === null) {
        $batches = $pdo->query("
            SELECT id, course_name, batch_time, instructor_id
            FROM institute_batches
        ")->fetchAll(PDO::FETCH_ASSOC);
    }

    $normalize = function($value) {
        return strtolower(trim(preg_replace('/\s+/', ' ', (string)$value)));
    };
    $courseKey = $normalize($course);
    $timeKey = $normalize($batchTime);
    if ($courseKey === "" || $timeKey === "") return null;

    $matches = array_values(array_filter($batches, function($batch) use ($normalize, $courseKey, $timeKey) {
        return $normalize($batch["course_name"] ?? "") === $courseKey
            && $normalize($batch["batch_time"] ?? "") === $timeKey;
    }));

    if ((int)$facultyId > 0) {
        $facultyMatches = array_values(array_filter($matches, function($batch) use ($facultyId) {
            return (int)($batch["instructor_id"] ?? 0) === (int)$facultyId;
        }));
        if (count($facultyMatches) === 1) return (int)$facultyMatches[0]["id"];
        if (count($facultyMatches) > 1 || count($matches) !== 1 || (int)($matches[0]["instructor_id"] ?? 0) !== 0) {
            return null;
        }
    } elseif (count($matches) !== 1) {
        return null;
    }

    return (int)$matches[0]["id"];
}
