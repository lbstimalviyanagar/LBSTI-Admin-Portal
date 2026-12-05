<?php
/**
 * Website Blog Manager Controller
 * Manages articles stored in `blog_posts` for https://lbstimn.com/blog/
 * and the Admin Portal Blog Manager.
 */

date_default_timezone_set('Asia/Kolkata');

function ensureBlogPostsTable($pdo) {
    static $initialized = false;
    if ($initialized) return;

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `blog_posts` (
            `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            `slug` VARCHAR(255) NOT NULL,
            `title` VARCHAR(255) NOT NULL,
            `excerpt` TEXT DEFAULT NULL,
            `content` LONGTEXT NOT NULL,
            `category` VARCHAR(120) NOT NULL DEFAULT 'Career Guide',
            `cover_image_url` TEXT DEFAULT NULL,
            `author_name` VARCHAR(150) NOT NULL DEFAULT 'LBSTI Academic Team',
            `tags` TEXT DEFAULT NULL,
            `status` ENUM('Draft','Published') NOT NULL DEFAULT 'Draft',
            `published_at` DATETIME DEFAULT NULL,
            `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (`id`),
            UNIQUE KEY `uq_blog_slug` (`slug`),
            KEY `idx_blog_status_published` (`status`, `published_at`),
            KEY `idx_blog_category` (`category`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    ");

    $count = (int)$pdo->query("SELECT COUNT(*) FROM `blog_posts`")->fetchColumn();
    if ($count === 0) {
        seedStarterBlogPosts($pdo);
    }

    $initialized = true;
}

function seedStarterBlogPosts($pdo) {
    $starters = [
        [
            'slug' => 'adca-vs-dit-which-computer-diploma-after-12th',
            'title' => 'ADCA vs DIT: Which 1-Year Computer Diploma Should You Choose After 12th?',
            'excerpt' => 'A clear comparison of ADCA and DIT syllabi, practical lab modules, and career paths to help South Delhi students pick the right 1-year computer diploma.',
            'category' => 'Career Guide',
            'cover_image_url' => null,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'ADCA, DIT, Computer Diploma, After 12th, Malviya Nagar',
            'status' => 'Published',
            'published_at' => '2026-12-01 10:00:00',
            'content' => '<p>Students completing Class 12th often ask whether they should join <strong>ADCA (Advance Diploma in Computer Applications)</strong> or <strong>DIT (Diploma in Information Technology)</strong>. Both are 12-month practical diplomas at Lal Bahadur Shastri Training Institute, Malviya Nagar, with dedicated 1:1 computer lab practice, yet each aligns with a distinct career path.</p><h3>When ADCA Is the Right Choice</h3><p>Pick <strong>ADCA</strong> if you want strong programming, analytics, and office skills together. Semester I covers IT Fundamentals, MS Office (Word, Advanced Excel, PowerPoint, Access, Outlook), and Graphic Design (CorelDRAW, Photoshop, Illustrator). Semester II builds hands-on coding in HTML, CSS, JavaScript, C, C++ OOP, Python, Java, SQL, and Power Query.</p><h3>When DIT Fits Better</h3><p>Pick <strong>DIT</strong> if you want office IT, graphic design, web fundamentals, and <strong>Tally ERP/Prime with GST</strong> in one 12-month track. It is ideal for students targeting office administration, MIS operations, and computerized accounting roles.</p><h3>Visit Our Malviya Nagar Campus</h3><p>Not sure which syllabus suits your background? Call <strong>+91 9990352721</strong> or visit our center near Shani Mandir for a free 10-minute syllabus walkthrough.</p>'
        ],
        [
            'slug' => 'tally-prime-gst-career-guide-delhi',
            'title' => 'How Tally Prime with GST & Advanced Excel Open Accounting Jobs in South Delhi',
            'excerpt' => 'Learn why Delhi NCR employers test live GST invoicing, GSTR-1/3B reconciliation, and Excel MIS dashboards—and how DAFA & DEA prepare you for accounts roles.',
            'category' => 'Accounting & GST',
            'cover_image_url' => null,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'Tally Prime, GST, Advanced Excel, Accounting Jobs, DAFA, DEA',
            'status' => 'Published',
            'published_at' => '2026-12-02 10:00:00',
            'content' => '<p>Commerce students and B.Com graduates often know textbook accounting rules yet struggle in practical interviews when asked to create GST-compliant invoices, reconcile GSTR-2B, or prepare clean MIS reports in Excel.</p><h3>3 Core Skills Employers Test First</h3><ul><li><strong>Accurate Voucher &amp; Ledger Setup:</strong> Configuring HSN/SAC codes, CGST/SGST/IGST ledgers, inventory units, and cost centers cleanly inside Tally Prime.</li><li><strong>GST Returns &amp; E-Way Billing:</strong> Preparing GSTR-1 and GSTR-3B summaries, input tax credit checks, and statutory compliance workflows.</li><li><strong>Advanced Excel &amp; MIS Reporting:</strong> Using VLOOKUP/XLOOKUP, Pivot Tables, and automated attendance/payroll sheets.</li></ul><p>At LBSTI Malviya Nagar, our <strong>DAFA (6 Months)</strong> and <strong>DEA (12 Months)</strong> courses give every student daily hands-on practice on real business vouchers and tax files.</p>'
        ],
        [
            'slug' => 'improve-english-speaking-confidence-interviews',
            'title' => '5 Practical Habits to Build Fluent Spoken English for Job Interviews',
            'excerpt' => 'Actionable daily speaking habits, JAM session techniques, and interview fluency tips from our Spoken English trainers in Malviya Nagar.',
            'category' => 'Spoken English',
            'cover_image_url' => null,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'Spoken English, Interview Prep, Personality Development, ESC',
            'status' => 'Published',
            'published_at' => '2026-12-03 10:00:00',
            'content' => '<p>Hesitation while speaking English rarely comes from a lack of knowledge—it comes from not practicing out loud in a supportive environment every day.</p><h3>5 Habits That Build Real Fluency</h3><ol><li><strong>Speak in Clear Short Sentences:</strong> Start with natural 6–8 word sentences instead of translating long complex paragraphs word-for-word.</li><li><strong>Do 2-Minute Daily Monologues:</strong> Pick one everyday topic and speak continuously without stopping to self-correct every word.</li><li><strong>Focus on Clarity, Pace &amp; Body Language:</strong> Calm pacing, eye contact, and clear pronunciation create stronger interview impact than speaking fast.</li><li><strong>Practice JAM &amp; Group Discussions:</strong> Speaking in small peer groups quickly removes stage hesitation.</li><li><strong>Rehearse Common Interview Questions:</strong> Prepare crisp, honest answers for self-introductions, strengths, and career goals.</li></ol><p>Our <strong>English Speaking Course (ESC)</strong> runs flexible hourly batches from 8 AM to 8 PM (Mon–Fri) and 9 AM to 7 PM on Saturdays.</p>'
        ]
    ];

    $stmt = $pdo->prepare("
        INSERT IGNORE INTO `blog_posts`
        (slug, title, excerpt, content, category, cover_image_url, author_name, tags, status, published_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ");

    foreach ($starters as $post) {
        $stmt->execute([
            $post['slug'],
            $post['title'],
            $post['excerpt'],
            $post['content'],
            $post['category'],
            $post['cover_image_url'],
            $post['author_name'],
            $post['tags'],
            $post['status'],
            $post['published_at']
        ]);
    }
}

function slugifyBlogText($text) {
    $slug = strtolower(trim((string)$text));
    $slug = preg_replace('/[^a-z0-9]+/', '-', $slug);
    $slug = trim((string)$slug, '-');
    if ($slug === '') {
        $slug = 'article-' . time();
    }
    return substr($slug, 0, 220);
}

function generateUniqueBlogSlug($pdo, $rawSlugOrTitle, $excludeId = null) {
    $base = slugifyBlogText($rawSlugOrTitle);
    $candidate = $base;
    $suffix = 2;

    while (true) {
        if ($excludeId !== null) {
            $stmt = $pdo->prepare("SELECT id FROM `blog_posts` WHERE slug = ? AND id <> ? LIMIT 1");
            $stmt->execute([$candidate, (int)$excludeId]);
        } else {
            $stmt = $pdo->prepare("SELECT id FROM `blog_posts` WHERE slug = ? LIMIT 1");
            $stmt->execute([$candidate]);
        }

        if (!$stmt->fetchColumn()) {
            return $candidate;
        }
        $candidate = substr($base, 0, 205) . '-' . $suffix;
        $suffix++;
    }
}

function normalizeBlogStatus($status) {
    return strtolower(trim((string)$status)) === 'published' ? 'Published' : 'Draft';
}

function getPublicBlogs($pdo) {
    ensureBlogPostsTable($pdo);
    try {
        $category = isset($_GET['category']) ? trim((string)$_GET['category']) : '';
        $where = "WHERE status = 'Published'";
        $params = [];
        if ($category !== '' && strtolower($category) !== 'all') {
            $where .= " AND LOWER(TRIM(category)) = LOWER(TRIM(?))";
            $params[] = $category;
        }

        $stmt = $pdo->prepare("
            SELECT id, slug, title, excerpt, content, category, cover_image_url, author_name, tags, status, published_at, created_at, updated_at
            FROM `blog_posts`
            {$where}
            ORDER BY COALESCE(published_at, created_at) DESC, id DESC
        ");
        $stmt->execute($params);
        $posts = $stmt->fetchAll(PDO::FETCH_ASSOC);

        echo json_encode([
            "posts" => $posts,
            "count" => count($posts)
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getPublicBlogDetail($pdo, $identifier) {
    ensureBlogPostsTable($pdo);
    try {
        $ident = trim((string)$identifier);
        if ($ident === '') {
            http_response_code(400);
            echo json_encode(["message" => "Article slug or ID is required."]);
            return;
        }

        if (ctype_digit($ident)) {
            $stmt = $pdo->prepare("
                SELECT id, slug, title, excerpt, content, category, cover_image_url, author_name, tags, status, published_at, created_at, updated_at
                FROM `blog_posts`
                WHERE (id = ? OR slug = ?) AND status = 'Published'
                LIMIT 1
            ");
            $stmt->execute([(int)$ident, $ident]);
        } else {
            $stmt = $pdo->prepare("
                SELECT id, slug, title, excerpt, content, category, cover_image_url, author_name, tags, status, published_at, created_at, updated_at
                FROM `blog_posts`
                WHERE slug = ? AND status = 'Published'
                LIMIT 1
            ");
            $stmt->execute([$ident]);
        }

        $post = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$post) {
            http_response_code(404);
            echo json_encode(["message" => "Article not found."]);
            return;
        }

        // Return both `{ post: {...} }` and root fields for compatibility with static blog-post.html
        echo json_encode(array_merge($post, ["post" => $post]));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getAdminBlogs($pdo) {
    ensureBlogPostsTable($pdo);
    try {
        $stmt = $pdo->query("
            SELECT id, slug, title, excerpt, content, category, cover_image_url, author_name, tags, status, published_at, created_at, updated_at
            FROM `blog_posts`
            ORDER BY updated_at DESC, id DESC
        ");
        $posts = $stmt->fetchAll(PDO::FETCH_ASSOC);

        $publishedCount = 0;
        $draftCount = 0;
        foreach ($posts as $p) {
            if (($p['status'] ?? '') === 'Published') {
                $publishedCount++;
            } else {
                $draftCount++;
            }
        }

        echo json_encode([
            "posts" => $posts,
            "counts" => [
                "total" => count($posts),
                "published" => $publishedCount,
                "draft" => $draftCount
            ]
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function createBlogPost($pdo, $body, $user = null) {
    ensureBlogPostsTable($pdo);
    $title = trim((string)($body['title'] ?? ''));
    $content = trim((string)($body['content'] ?? ''));

    if ($title === '' || $content === '') {
        http_response_code(400);
        echo json_encode(["message" => "Article title and content are required."]);
        return;
    }

    $rawSlug = trim((string)($body['slug'] ?? ''));
    $slug = generateUniqueBlogSlug($pdo, $rawSlug !== '' ? $rawSlug : $title);
    $excerpt = trim((string)($body['excerpt'] ?? ''));
    if ($excerpt !== '' && function_exists('mb_substr')) {
        $excerpt = mb_substr($excerpt, 0, 300);
    } elseif ($excerpt !== '') {
        $excerpt = substr($excerpt, 0, 300);
    }
    $category = trim((string)($body['category'] ?? 'Career Guide')) ?: 'Career Guide';
    $coverImageUrl = trim((string)($body['cover_image_url'] ?? $body['coverImageUrl'] ?? ''));
    $defaultAuthor = !empty($user['name']) ? trim((string)$user['name']) : 'LBSTI Academic Team';
    $authorName = trim((string)($body['author_name'] ?? $body['authorName'] ?? '')) ?: $defaultAuthor;
    $tags = trim((string)($body['tags'] ?? ''));
    $status = normalizeBlogStatus($body['status'] ?? 'Draft');

    $publishedAt = null;
    if ($status === 'Published') {
        $requestedPub = trim((string)($body['published_at'] ?? ''));
        $publishedAt = $requestedPub !== '' ? $requestedPub : date('Y-m-d H:i:s');
    }

    try {
        $stmt = $pdo->prepare("
            INSERT INTO `blog_posts`
            (slug, title, excerpt, content, category, cover_image_url, author_name, tags, status, published_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $stmt->execute([
            $slug,
            $title,
            $excerpt !== '' ? $excerpt : null,
            $content,
            $category,
            $coverImageUrl !== '' ? $coverImageUrl : null,
            $authorName,
            $tags !== '' ? $tags : null,
            $status,
            $publishedAt
        ]);
        $id = (int)$pdo->lastInsertId();

        $fetch = $pdo->prepare("SELECT * FROM `blog_posts` WHERE id = ? LIMIT 1");
        $fetch->execute([$id]);
        $created = $fetch->fetch(PDO::FETCH_ASSOC);

        http_response_code(201);
        echo json_encode(["ok" => true, "post" => $created]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function updateBlogPost($pdo, $id, $body, $user = null) {
    ensureBlogPostsTable($pdo);
    $id = is_numeric($id) ? (int)$id : 0;
    if ($id <= 0) {
        http_response_code(400);
        echo json_encode(["message" => "Invalid article ID."]);
        return;
    }

    $existingStmt = $pdo->prepare("SELECT * FROM `blog_posts` WHERE id = ? LIMIT 1");
    $existingStmt->execute([$id]);
    $existing = $existingStmt->fetch(PDO::FETCH_ASSOC);
    if (!$existing) {
        http_response_code(404);
        echo json_encode(["message" => "Article not found."]);
        return;
    }

    $fields = [];
    $params = [];

    if (array_key_exists('title', $body)) {
        $title = trim((string)$body['title']);
        if ($title === '') {
            http_response_code(400);
            echo json_encode(["message" => "Article title cannot be empty."]);
            return;
        }
        $fields[] = "title = ?";
        $params[] = $title;
    }

    if (array_key_exists('slug', $body)) {
        $rawSlug = trim((string)$body['slug']);
        $fallbackTitle = $body['title'] ?? $existing['title'];
        $uniqueSlug = generateUniqueBlogSlug($pdo, $rawSlug !== '' ? $rawSlug : $fallbackTitle, $id);
        $fields[] = "slug = ?";
        $params[] = $uniqueSlug;
    }

    if (array_key_exists('excerpt', $body)) {
        $excerpt = trim((string)$body['excerpt']);
        if ($excerpt !== '' && function_exists('mb_substr')) {
            $excerpt = mb_substr($excerpt, 0, 300);
        } elseif ($excerpt !== '') {
            $excerpt = substr($excerpt, 0, 300);
        }
        $fields[] = "excerpt = ?";
        $params[] = $excerpt !== '' ? $excerpt : null;
    }

    if (array_key_exists('content', $body)) {
        $content = trim((string)$body['content']);
        if ($content === '') {
            http_response_code(400);
            echo json_encode(["message" => "Article content cannot be empty."]);
            return;
        }
        $fields[] = "content = ?";
        $params[] = $content;
    }

    if (array_key_exists('category', $body)) {
        $category = trim((string)$body['category']) ?: 'Career Guide';
        $fields[] = "category = ?";
        $params[] = $category;
    }

    if (array_key_exists('cover_image_url', $body) || array_key_exists('coverImageUrl', $body)) {
        $cover = trim((string)($body['cover_image_url'] ?? $body['coverImageUrl'] ?? ''));
        $fields[] = "cover_image_url = ?";
        $params[] = $cover !== '' ? $cover : null;
    }

    if (array_key_exists('author_name', $body) || array_key_exists('authorName', $body)) {
        $defaultAuthor = !empty($user['name']) ? trim((string)$user['name']) : ($existing['author_name'] ?: 'LBSTI Academic Team');
        $author = trim((string)($body['author_name'] ?? $body['authorName'] ?? '')) ?: $defaultAuthor;
        $fields[] = "author_name = ?";
        $params[] = $author;
    }

    if (array_key_exists('tags', $body)) {
        $tags = trim((string)$body['tags']);
        $fields[] = "tags = ?";
        $params[] = $tags !== '' ? $tags : null;
    }

    if (array_key_exists('status', $body)) {
        $nextStatus = normalizeBlogStatus($body['status']);
        $fields[] = "status = ?";
        $params[] = $nextStatus;

        if ($nextStatus === 'Published' && empty($existing['published_at'])) {
            $fields[] = "published_at = ?";
            $params[] = date('Y-m-d H:i:s');
        }
    }

    if (empty($fields)) {
        echo json_encode(["ok" => true, "post" => $existing]);
        return;
    }

    $params[] = $id;
    try {
        $sql = "UPDATE `blog_posts` SET " . implode(", ", $fields) . " WHERE id = ?";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);

        $fetch = $pdo->prepare("SELECT * FROM `blog_posts` WHERE id = ? LIMIT 1");
        $fetch->execute([$id]);
        $updated = $fetch->fetch(PDO::FETCH_ASSOC);

        echo json_encode(["ok" => true, "post" => $updated]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function deleteBlogPost($pdo, $id) {
    ensureBlogPostsTable($pdo);
    $id = is_numeric($id) ? (int)$id : 0;
    if ($id <= 0) {
        http_response_code(400);
        echo json_encode(["message" => "Invalid article ID."]);
        return;
    }

    try {
        $check = $pdo->prepare("SELECT id FROM `blog_posts` WHERE id = ? LIMIT 1");
        $check->execute([$id]);
        if (!$check->fetchColumn()) {
            http_response_code(404);
            echo json_encode(["message" => "Article not found."]);
            return;
        }

        $stmt = $pdo->prepare("DELETE FROM `blog_posts` WHERE id = ?");
        $stmt->execute([$id]);
        echo json_encode(["ok" => true, "deletedId" => $id]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}
