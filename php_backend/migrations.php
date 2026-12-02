<?php

function runDatabaseMigrations($pdo) {
    if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) !== 'mysql') {
        throw new RuntimeException('Production database migrations require MySQL.');
    }

    $pdo->exec("CREATE TABLE IF NOT EXISTS `schema_migrations` (
        `version` VARCHAR(190) NOT NULL,
        `checksum` CHAR(64) NOT NULL,
        `applied_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (`version`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

    $lockName = 'lbsti_admin_portal_schema_migrations';
    $lock = $pdo->prepare('SELECT GET_LOCK(?, 30)');
    $lock->execute([$lockName]);
    if ((int)$lock->fetchColumn() !== 1) {
        throw new RuntimeException('Unable to acquire the database migration lock.');
    }

    try {
        $files = glob(__DIR__ . '/migrations/*.php');
        sort($files, SORT_STRING);

        foreach ($files as $file) {
            $version = basename($file, '.php');
            $checksum = hash_file('sha256', $file);
            if ($checksum === false) {
                throw new RuntimeException("Unable to checksum database migration {$version}.");
            }

            $lookup = $pdo->prepare('SELECT checksum FROM schema_migrations WHERE version = ?');
            $lookup->execute([$version]);
            $appliedChecksum = $lookup->fetchColumn();
            if ($appliedChecksum !== false) {
                if (!hash_equals((string)$appliedChecksum, $checksum)) {
                    throw new RuntimeException("Applied database migration {$version} has changed.");
                }
                continue;
            }

            $migration = require $file;
            if (!is_callable($migration)) {
                throw new RuntimeException("Database migration {$version} must return a callable.");
            }

            $migration($pdo);
            $record = $pdo->prepare('INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)');
            $record->execute([$version, $checksum]);
        }
    } finally {
        $release = $pdo->prepare('SELECT RELEASE_LOCK(?)');
        $release->execute([$lockName]);
    }
}
