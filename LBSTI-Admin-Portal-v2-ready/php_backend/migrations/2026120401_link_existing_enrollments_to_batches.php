<?php

return function($pdo) {
    require_once __DIR__ . '/../helpers/EnrollmentBatchResolver.php';
    $tableExists = $pdo->prepare("
        SELECT COUNT(*)
        FROM information_schema.tables
        WHERE table_schema = DATABASE() AND table_name = ?
    ");
    foreach (['students', 'enrollments', 'institute_batches'] as $tableName) {
        $tableExists->execute([$tableName]);
        if ((int)$tableExists->fetchColumn() === 0) return;
    }

    $enrollmentColumns = $pdo->query("SHOW COLUMNS FROM enrollments")->fetchAll(PDO::FETCH_COLUMN);
    if (!in_array('batch_id', $enrollmentColumns, true)) {
        $pdo->exec("ALTER TABLE enrollments ADD COLUMN batch_id BIGINT UNSIGNED DEFAULT NULL");
    }
    $batchColumns = $pdo->query("SHOW COLUMNS FROM institute_batches")->fetchAll(PDO::FETCH_COLUMN);
    foreach (['batch_time', 'course_name', 'instructor_id'] as $requiredColumn) {
        if (!in_array($requiredColumn, $batchColumns, true)) return;
    }

    $tableExists->execute(['enrollment_schedule_assignments']);
    $hasEnrollmentSchedules = (int)$tableExists->fetchColumn() > 0;
    $tableExists->execute(['student_batch_assignments']);
    $hasStudentBatchAssignments = (int)$tableExists->fetchColumn() > 0;

    $students = $pdo->query("
        SELECT id, student_id, name
        FROM students
    ")->fetchAll(PDO::FETCH_ASSOC);
    $studentsById = [];
    $nameCounts = [];
    foreach ($students as $student) {
        $studentsById[strtolower(trim((string)$student["student_id"]))] = $student;
        $name = strtolower(trim((string)$student["name"]));
        if ($name !== "") $nameCounts[$name] = ($nameCounts[$name] ?? 0) + 1;
    }

    $batchRosterColumn = in_array('students', $batchColumns, true) ? ', students' : '';
    $batches = $pdo->query("
        SELECT id, batch_time, instructor_id, course_name{$batchRosterColumn}
        FROM institute_batches
        ORDER BY id ASC
    ")->fetchAll(PDO::FETCH_ASSOC);
    $scheduleJoin = $hasEnrollmentSchedules
        ? 'LEFT JOIN enrollment_schedule_assignments a ON a.enrollment_record_id = e.id'
        : 'LEFT JOIN (SELECT NULL AS enrollment_record_id, NULL AS faculty_id, NULL AS batch_time) a ON 1 = 0';
    $studentBatchJoin = $hasStudentBatchAssignments
        ? 'LEFT JOIN student_batch_assignments sba ON sba.student_record_id = s.id'
        : 'LEFT JOIN (SELECT NULL AS student_record_id, NULL AS batch_id) sba ON 1 = 0';
    $enrollments = $pdo->query("
        SELECT e.id, e.student_id, e.course, a.faculty_id, a.batch_time,
               s.id AS student_record_id, s.name AS student_name,
               sba.batch_id AS student_batch_id
        FROM enrollments e
        LEFT JOIN students s ON s.student_id = e.student_id
        {$scheduleJoin}
        {$studentBatchJoin}
        WHERE e.batch_id IS NULL
        ORDER BY e.id ASC
    ")->fetchAll(PDO::FETCH_ASSOC);
    $update = $pdo->prepare("
        UPDATE enrollments
        SET batch_id = ?
        WHERE id = ? AND batch_id IS NULL
    ");
    $containsStudent = function($roster, $student, $uniqueName) {
        $tokens = array_filter(array_map(function($value) {
            return strtolower(trim($value));
        }, preg_split('/[\r\n,]+/', (string)$roster)));
        foreach ([
            strtolower(trim((string)($student["student_id"] ?? ""))),
            (string)($student["id"] ?? "")
        ] as $identity) {
            if ($identity !== "" && in_array($identity, $tokens, true)) return true;
        }
        $name = strtolower(trim((string)($student["name"] ?? "")));
        return $uniqueName && $name !== "" && in_array($name, $tokens, true);
    };

    foreach ($enrollments as $enrollment) {
        $batchId = findEnrollmentBatchId(
            $pdo,
            $enrollment["course"],
            $enrollment["faculty_id"],
            $enrollment["batch_time"]
        );
        $hasScheduleTiming = trim((string)($enrollment["batch_time"] ?? "")) !== "";

        if ($batchId === null && !$hasScheduleTiming && !empty($enrollment["student_batch_id"])) {
            foreach ($batches as $batch) {
                if ((int)$batch["id"] === (int)$enrollment["student_batch_id"]
                    && strtolower(trim((string)$batch["course_name"])) === strtolower(trim((string)$enrollment["course"]))) {
                    $batchId = (int)$batch["id"];
                    break;
                }
            }
        }

        if ($batchId === null && !$hasScheduleTiming && !empty($enrollment["student_id"])) {
            $student = $studentsById[strtolower(trim((string)$enrollment["student_id"]))] ?? null;
            if ($student) {
                $name = strtolower(trim((string)$student["name"]));
                $uniqueName = $name !== "" && ($nameCounts[$name] ?? 0) === 1;
                $matches = [];
                foreach ($batches as $batch) {
                    $batchCourse = strtolower(trim((string)($batch["course_name"] ?? "")));
                    $enrollmentCourse = strtolower(trim((string)($enrollment["course"] ?? "")));
                    if ($batchCourse === "" || $batchCourse !== $enrollmentCourse) {
                        continue;
                    }
                    if ($containsStudent($batch["students"] ?? "", $student, $uniqueName)) {
                        $matches[] = $batch;
                    }
                }
                if (count($matches) === 1) $batchId = (int)$matches[0]["id"];
            }
        }

        if ($batchId !== null) {
            $update->execute([$batchId, (int)$enrollment["id"]]);
        }
    }
};
