<?php

function exportDatabaseBackup($pdo, $user) {
    if (strtolower($user['role'] ?? '') !== 'admin') {
        http_response_code(403);
        echo json_encode(["message" => "Only administrators can export database backups."]);
        return;
    }

    $tablesStmt = $pdo->query("SHOW TABLES");
    $tables = $tablesStmt->fetchAll(PDO::FETCH_COLUMN);

    $sql = "-- LBSTIMN Admin Portal Database Backup\n";
    $sql .= "-- Generated: " . date('Y-m-d H:i:s') . " IST\n";
    $sql .= "SET FOREIGN_KEY_CHECKS=0;\n\n";

    foreach ($tables as $table) {
        $safeTable = str_replace('`', '``', $table);
        $createStmt = $pdo->query("SHOW CREATE TABLE `{$safeTable}`")->fetch(PDO::FETCH_NUM);
        if (!empty($createStmt[1])) {
            $sql .= "-- Table: {$table}\n";
            $sql .= $createStmt[1] . ";\n\n";
        }

        $rowsStmt = $pdo->query("SELECT * FROM `{$safeTable}`");
        while ($row = $rowsStmt->fetch(PDO::FETCH_ASSOC)) {
            $cols = array_map(fn($c) => "`" . str_replace('`', '``', $c) . "`", array_keys($row));
            $vals = array_map(function($v) use ($pdo) {
                if ($v === null) return "NULL";
                return $pdo->quote((string)$v);
            }, array_values($row));
            $sql .= "INSERT IGNORE INTO `{$safeTable}` (" . implode(", ", $cols) . ") VALUES (" . implode(", ", $vals) . ");\n";
        }
        $sql .= "\n";
    }

    $sql .= "SET FOREIGN_KEY_CHECKS=1;\n";

    $filename = "lbstimn_backup_" . date('Ymd_His') . ".sql";
    header('Content-Type: application/sql; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('Content-Length: ' . strlen($sql));
    echo $sql;
}
