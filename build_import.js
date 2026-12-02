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
      status VARCHAR(50) DEFAULT 'Active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;");
    
    $pdo->beginTransaction();
    $lines = explode("\\n", trim($studentsCsv));
    $existingStudent = $pdo->prepare("SELECT id FROM students WHERE student_id = ? LIMIT 1");
    $stmt = $pdo->prepare("INSERT INTO students (student_id, name, guardian_name, phone) VALUES (?, ?, ?, ?)");
    $studentCount = 0;
    $skippedStudentCount = 0;
    for ($i = 1; $i < count($lines); $i++) {
        $cols = str_getcsv($lines[$i]);
        if (count($cols) >= 4) {
            $studentId = trim($cols[0]);
            if ($studentId === '') {
                $maxId = (int)$pdo->query("SELECT COALESCE(MAX(CAST(SUBSTRING(student_id, 2) AS UNSIGNED)), 1000) FROM students WHERE student_id REGEXP '^S[0-9]+$'")->fetchColumn();
                $studentId = 'S' . ($maxId + 1);
            }
            $existingStudent->execute([$studentId]);
            if ($existingStudent->fetchColumn() !== false) {
                $skippedStudentCount++;
                continue;
            }
            $stmt->execute([$studentId, trim($cols[1]), trim($cols[2]), trim($cols[3])]);
            $studentCount++;
        }
    }
    
    $elines = explode("\\n", trim($enrollmentsCsv));
    $existingEnrollment = $pdo->prepare("SELECT id FROM enrollments WHERE enrollment_id = ? LIMIT 1");
    $linkedStudent = $pdo->prepare("SELECT id FROM students WHERE student_id = ? LIMIT 1");
    $estmt = $pdo->prepare("INSERT INTO enrollments (enrollment_id, student_id, doa, course, status) VALUES (?, ?, STR_TO_DATE(?, '%d-%b-%y'), ?, ?)");
    $enrollmentCount = 0;
    $skippedEnrollmentCount = 0;
    for ($i = 1; $i < count($elines); $i++) {
        $cols = str_getcsv($elines[$i]);
        if (count($cols) >= 5) {
            $enrollmentId = trim($cols[0]);
            $studentId = trim($cols[1]);
            if ($enrollmentId === '' || $studentId === '') {
                $skippedEnrollmentCount++;
                continue;
            }
            $existingEnrollment->execute([$enrollmentId]);
            $linkedStudent->execute([$studentId]);
            if ($existingEnrollment->fetchColumn() !== false || $linkedStudent->fetchColumn() === false) {
                $skippedEnrollmentCount++;
                continue;
            }
            $estmt->execute([$enrollmentId, $studentId, trim($cols[2]), trim($cols[3]), trim($cols[4])]);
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
