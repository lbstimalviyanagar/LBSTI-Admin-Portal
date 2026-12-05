const fs = require("fs");
const path = require("path");

const studentsCsvPath = process.argv[2];
const enrollmentsCsvPath = process.argv[3];
const outputPath = process.argv[4] || path.join("php_backend", "import_students_enrollments.php");

if (!studentsCsvPath || !enrollmentsCsvPath) {
    console.error("Usage: node build_import.js <students.csv> <enrollments.csv> [output.php]");
    process.exit(1);
}

const missingFiles = [studentsCsvPath, enrollmentsCsvPath].filter((file) => !fs.existsSync(file));
if (missingFiles.length > 0) {
    console.error(`Missing CSV file(s): ${missingFiles.join(", ")}`);
    process.exit(1);
}

const studentsCsv = fs.readFileSync(studentsCsvPath, "utf8").trim();
const enrollmentsCsv = fs.readFileSync(enrollmentsCsvPath, "utf8").trim();

const phpCode = `<?php
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit("Not found.");
}

error_reporting(E_ALL);
ini_set("display_errors", 1);
require "config.php";

$studentsCsv = <<<CSV
${studentsCsv}
CSV;

$enrollmentsCsv = <<<CSV
${enrollmentsCsv}
CSV;

try {
    $normalizeIdentityName = function($value) {
        $name = trim(preg_replace('/\\s+/', ' ', (string)$value));
        if (class_exists('Normalizer')) {
            $name = Normalizer::normalize($name, Normalizer::FORM_KC) ?: $name;
        }
        return function_exists('mb_strtolower') ? mb_strtolower($name, 'UTF-8') : strtolower($name);
    };
    $normalizeIdentityPhone = function($value) {
        $phone = preg_replace('/\\D+/', '', (string)$value);
        return strlen($phone) > 10 ? substr($phone, -10) : $phone;
    };
    $pdo->query("CREATE TABLE IF NOT EXISTS students (
      id INT(11) PRIMARY KEY AUTO_INCREMENT,
      student_id VARCHAR(50) UNIQUE NOT NULL,
      name VARCHAR(255) NOT NULL,
      guardian_name VARCHAR(255),
      phone VARCHAR(50),
      email VARCHAR(255),
      remarks TEXT,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;");

    $pdo->query("CREATE TABLE IF NOT EXISTS enrollments (
      id INT(11) PRIMARY KEY AUTO_INCREMENT,
      enrollment_id VARCHAR(50) UNIQUE NOT NULL,
      student_id VARCHAR(50) NOT NULL,
      doa DATE,
      course VARCHAR(255),
      batch_id BIGINT UNSIGNED DEFAULT NULL,
      status VARCHAR(50) DEFAULT 'Active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;");

    $enrollmentColumns = $pdo->query("SHOW COLUMNS FROM enrollments LIKE 'batch_id'");
    if (!$enrollmentColumns->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec("ALTER TABLE enrollments ADD COLUMN batch_id BIGINT UNSIGNED DEFAULT NULL");
    }

    $batchLinkAvailable = $pdo->query("
        SELECT COUNT(*)
        FROM information_schema.tables
        WHERE table_schema = DATABASE()
          AND table_name IN ('student_batch_assignments', 'institute_batches')
    ")->fetchColumn() == 2;
    $findExistingBatch = $batchLinkAvailable ? $pdo->prepare("
        SELECT b.id
        FROM student_batch_assignments sba
        JOIN students s ON s.id = sba.student_record_id
        JOIN institute_batches b ON b.id = sba.batch_id
        WHERE s.student_id = ?
          AND LOWER(TRIM(b.course_name)) = LOWER(TRIM(?))
        LIMIT 1
    ") : null;
    $linkEnrollmentBatch = $pdo->prepare("
        UPDATE enrollments SET batch_id = ?
        WHERE enrollment_id = ? AND batch_id IS NULL
    ");
    
    $pdo->beginTransaction();
    $lines = explode("\\n", trim($studentsCsv));
    $existingStudent = $pdo->prepare("SELECT id FROM students WHERE student_id = ? LIMIT 1");
    $existingIdentityStudents = $pdo->query("SELECT student_id, name, phone FROM students")->fetchAll(PDO::FETCH_ASSOC);
    $studentsByIdentity = [];
    $phonesByStudentName = [];
    foreach ($existingIdentityStudents as $existingIdentityStudent) {
        $nameKey = $normalizeIdentityName($existingIdentityStudent['name'] ?? '');
        $phoneKey = $normalizeIdentityPhone($existingIdentityStudent['phone'] ?? '');
        if ($nameKey !== '') $phonesByStudentName[$nameKey][$phoneKey] = true;
        if ($nameKey !== '' && $phoneKey !== '') {
            $studentsByIdentity[$nameKey . '||' . $phoneKey][] = $existingIdentityStudent['student_id'];
        }
    }
    $studentIdAliases = [];
    $stmt = $pdo->prepare("INSERT INTO students (student_id, name, guardian_name, phone) VALUES (?, ?, ?, ?)");
    $studentCount = 0;
    $skippedStudentCount = 0;
    for ($i = 1; $i < count($lines); $i++) {
        $cols = str_getcsv($lines[$i]);
        if (count($cols) >= 4) {
            $sourceStudentId = trim($cols[0]);
            $studentId = $sourceStudentId;
            $name = trim($cols[1]);
            $guardianName = trim($cols[2]);
            $phone = trim($cols[3]);
            if ($studentId === '') {
                $maxId = (int)$pdo->query("SELECT COALESCE(MAX(CAST(SUBSTRING(student_id, 2) AS UNSIGNED)), 1000) FROM students WHERE student_id REGEXP '^S[0-9]+$'")->fetchColumn();
                $studentId = 'S' . ($maxId + 1);
            }
            $nameKey = $normalizeIdentityName($name);
            $phoneKey = $normalizeIdentityPhone($phone);
            $identityKey = $nameKey !== '' && $phoneKey !== '' ? $nameKey . '||' . $phoneKey : '';
            $knownPhoneVariants = $phonesByStudentName[$nameKey] ?? [];
            if ($nameKey !== '' && (
                ($phoneKey === '' && count(array_filter(array_keys($knownPhoneVariants), function($value) { return $value !== ''; })) > 0)
                || ($phoneKey !== '' && array_key_exists('', $knownPhoneVariants))
            )) {
                $skippedStudentCount++;
                continue;
            }
            $identityMatches = $identityKey !== '' ? ($studentsByIdentity[$identityKey] ?? []) : [];
            if (count($identityMatches) === 1) {
                if ($sourceStudentId !== '') $studentIdAliases[$sourceStudentId] = $identityMatches[0];
                $skippedStudentCount++;
                continue;
            }
            if (count($identityMatches) > 1) {
                $skippedStudentCount++;
                continue;
            }
            $existingStudent->execute([$studentId]);
            if ($existingStudent->fetchColumn() !== false) {
                if ($sourceStudentId !== '') $studentIdAliases[$sourceStudentId] = $studentId;
                $skippedStudentCount++;
                continue;
            }
            $stmt->execute([$studentId, $name, $guardianName, $phone]);
            if ($sourceStudentId !== '') $studentIdAliases[$sourceStudentId] = $studentId;
            if ($nameKey !== '') $phonesByStudentName[$nameKey][$phoneKey] = true;
            if ($identityKey !== '') $studentsByIdentity[$identityKey][] = $studentId;
            $studentCount++;
        }
    }
    
    $elines = explode("\\n", trim($enrollmentsCsv));
    $existingEnrollment = $pdo->prepare("SELECT id, student_id, course, batch_id FROM enrollments WHERE enrollment_id = ? LIMIT 1");
    $linkedStudent = $pdo->prepare("SELECT id FROM students WHERE student_id = ? LIMIT 1");
    $estmt = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, status) VALUES (?, ?, STR_TO_DATE(?, '%d-%b-%y'), ?, ?)");
    $enrollmentCount = 0;
    $skippedEnrollmentCount = 0;
    for ($i = 1; $i < count($elines); $i++) {
        $cols = str_getcsv($elines[$i]);
        if (count($cols) >= 5) {
            $enrollmentId = trim($cols[0]);
            $sourceStudentId = trim($cols[1]);
            $studentId = $studentIdAliases[$sourceStudentId] ?? $sourceStudentId;
            if ($enrollmentId === '' || $studentId === '') {
                $skippedEnrollmentCount++;
                continue;
            }
            $existingEnrollment->execute([$enrollmentId]);
            $existingEnrollmentRow = $existingEnrollment->fetch(PDO::FETCH_ASSOC);
            $linkedStudent->execute([$studentId]);
            if ($linkedStudent->fetchColumn() === false) {
                $skippedEnrollmentCount++;
                continue;
            }
            if ($existingEnrollmentRow !== false) {
                $sameStudent = strtolower(trim((string)$existingEnrollmentRow["student_id"])) === strtolower($studentId);
                $sameCourse = strtolower(trim((string)$existingEnrollmentRow["course"])) === strtolower(trim($cols[3]));
                if ($sameStudent && $sameCourse && empty($existingEnrollmentRow["batch_id"]) && $findExistingBatch) {
                    $findExistingBatch->execute([$studentId, trim($cols[3])]);
                    $batchId = $findExistingBatch->fetchColumn();
                    if ($batchId !== false) {
                        $linkEnrollmentBatch->execute([(int)$batchId, $enrollmentId]);
                    }
                }
                $skippedEnrollmentCount++;
                continue;
            }
            $estmt->execute([$enrollmentId, $studentId, trim($cols[2]), trim($cols[3]), trim($cols[4])]);
            if ($findExistingBatch) {
                $findExistingBatch->execute([$studentId, trim($cols[3])]);
                $batchId = $findExistingBatch->fetchColumn();
                if ($batchId !== false) {
                    $linkEnrollmentBatch->execute([(int)$batchId, $enrollmentId]);
                }
            }
            $enrollmentCount++;
        }
    }
    
    $pdo->commit();
    echo "Import complete. Students added: {$studentCount}; students skipped: {$skippedStudentCount}; enrollments added: {$enrollmentCount}; enrollments skipped: {$skippedEnrollmentCount}." . PHP_EOL;
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    error_log("Student/enrollment import failed: " . $e->getMessage());
    fwrite(STDERR, "Import failed; imported rows were rolled back." . PHP_EOL);
    exit(1);
}
`;

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, phpCode);
console.log(`Written ${outputPath}`);
