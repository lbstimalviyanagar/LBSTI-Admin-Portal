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
            `cover_svg` MEDIUMTEXT DEFAULT NULL,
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

    $colStmt = $pdo->query("SHOW COLUMNS FROM `blog_posts` LIKE 'cover_svg'");
    if (!$colStmt->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec("ALTER TABLE `blog_posts` ADD COLUMN `cover_svg` MEDIUMTEXT DEFAULT NULL AFTER `cover_image_url`");
    }

    $colAlt = $pdo->query("SHOW COLUMNS FROM `blog_posts` LIKE 'cover_alt'");
    if (!$colAlt->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec("ALTER TABLE `blog_posts` ADD COLUMN `cover_alt` VARCHAR(255) DEFAULT NULL AFTER `cover_svg`");
    }

    $colLayout = $pdo->query("SHOW COLUMNS FROM `blog_posts` LIKE 'layout_type'");
    if (!$colLayout->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec("ALTER TABLE `blog_posts` ADD COLUMN `layout_type` VARCHAR(50) NOT NULL DEFAULT 'standard' AFTER `cover_alt`");
    }

    $colTheme = $pdo->query("SHOW COLUMNS FROM `blog_posts` LIKE 'theme_preset'");
    if (!$colTheme->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec("ALTER TABLE `blog_posts` ADD COLUMN `theme_preset` VARCHAR(50) NOT NULL DEFAULT 'lbsti-navy' AFTER `layout_type`");
    }

    $colViews = $pdo->query("SHOW COLUMNS FROM `blog_posts` LIKE 'view_count'");
    if (!$colViews->fetch(PDO::FETCH_ASSOC)) {
        $pdo->exec("ALTER TABLE `blog_posts` ADD COLUMN `view_count` INT UNSIGNED NOT NULL DEFAULT 0");
    }

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS `blog_seed_sync` (
            `seed_key` VARCHAR(100) NOT NULL,
            `applied_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (`seed_key`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    ");

    $count = (int)$pdo->query("SELECT COUNT(*) FROM `blog_posts`")->fetchColumn();
    if ($count === 0) {
        seedStarterBlogPosts($pdo);
    }

    syncCanonicalSeoBlogs($pdo);

    $initialized = true;
}

function buildBlogCoverSvg($badge, $headline, $subline, $accent = '#2563eb') {
    $b = htmlspecialchars($badge, ENT_QUOTES, 'UTF-8');
    $h = htmlspecialchars($headline, ENT_QUOTES, 'UTF-8');
    $s = htmlspecialchars($subline, ENT_QUOTES, 'UTF-8');
    $a = htmlspecialchars($accent, ENT_QUOTES, 'UTF-8');

    return '<svg viewBox="0 0 800 260" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' . $h . '" style="width:100%;height:auto;border-radius:14px;display:block;">'
        . '<defs><linearGradient id="bg-' . md5($headline) . '" x1="0%" y1="0%" x2="100%" y2="100%">'
        . '<stop offset="0%" stop-color="#0b1f3a"/><stop offset="65%" stop-color="#13345e"/><stop offset="100%" stop-color="' . $a . '"/>'
        . '</linearGradient></defs>'
        . '<rect width="800" height="260" rx="14" fill="url(#bg-' . md5($headline) . ')"/>'
        . '<circle cx="715" cy="48" r="88" fill="#ffffff" fill-opacity="0.06"/>'
        . '<circle cx="660" cy="220" r="64" fill="#ffffff" fill-opacity="0.05"/>'
        . '<rect x="38" y="36" width="210" height="30" rx="15" fill="#ffffff" fill-opacity="0.14"/>'
        . '<text x="54" y="56" font-family="system-ui,Segoe UI,sans-serif" font-size="13" font-weight="700" fill="#dbeafe">' . $b . '</text>'
        . '<text x="38" y="122" font-family="system-ui,Segoe UI,sans-serif" font-size="28" font-weight="800" fill="#ffffff">' . $h . '</text>'
        . '<text x="38" y="160" font-family="system-ui,Segoe UI,sans-serif" font-size="16" font-weight="500" fill="#cbd5e1">' . $s . '</text>'
        . '<text x="38" y="220" font-family="system-ui,Segoe UI,sans-serif" font-size="13" font-weight="600" fill="#93c5fd">LBSTI Malviya Nagar • South Delhi • 1:1 Practical Lab Guide</text>'
        . '</svg>';
}

function getCanonicalSeoBlogPosts() {
    $cover1 = buildBlogCoverSvg('CAREER GUIDE • 1-YEAR DIPLOMA', 'ADCA vs DIT After 12th in Delhi', 'Compare Coding & Analytics vs Tally Prime + GST & Office IT', '#1d4ed8');
    $cover2 = buildBlogCoverSvg('ACCOUNTING & GST • INTERVIEW GUIDE', 'Tally Prime with GST & Excel MIS', 'Reconciliation, GSTR-1/3B & Real Voucher Skills Employers Test', '#047857');
    $cover3 = buildBlogCoverSvg('SPOKEN ENGLISH • COMMUNICATION', 'Speak Fluent English in Interviews', '5 Daily Practical Lab Habits, JAM Sessions & Mock Interviews', '#7c3aed');
    $cover4 = buildBlogCoverSvg('DATA ANALYTICS & AI • ROADMAP', 'Data Analytics Roadmap 2026', 'Learn Excel, Power Query, MySQL, Power BI & Python Without IT Degree', '#0369a1');
    $cover5 = buildBlogCoverSvg('AI & DESIGN • PRODUCTIVITY', 'Practical AI & Canva for Office Jobs', 'Prompt Engineering, Automated Excel Workflows & Canva Magic Studio', '#0f766e');
    $cover6 = buildBlogCoverSvg('BEAUTY & VOCATIONAL • SALON CAREER', 'DABC vs DBC vs BSC Guide', 'Choose the Right Beautician & Bridal Makeup Course in South Delhi', '#be185d');
    $cover7 = buildBlogCoverSvg('ACCOUNTING COURSES • COMPARISON', 'DAFA vs DEA vs Tally Prime', 'Compare 2-Month, 6-Month & 12-Month Practical Accounting Tracks', '#b45309');
    $cover8 = buildBlogCoverSvg('GOVT EXAMS • TYPING SKILL TEST', 'SSC & DSSSB 35+ WPM Typing Guide', 'Touch Typing Accuracy in English & Hindi (Kruti Dev / Mangal)', '#1e40af');

    return [
        [
            'slug' => 'adca-vs-dit-which-computer-diploma-after-12th',
            'legacy_slugs' => [],
            'title' => 'ADCA vs DIT: Which 1-Year Computer Diploma Should You Choose After 12th in Delhi?',
            'excerpt' => 'Compare ADCA and DIT syllabi, coding vs Tally Prime modules, and realistic career paths so Class 12th students in South Delhi pick the right 1-year computer diploma.',
            'category' => 'Career Guide',
            'cover_image_url' => null,
            'cover_svg' => $cover1,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'ADCA, DIT, Computer Diploma, After 12th, Malviya Nagar',
            'status' => 'Published',
            'published_at' => '2026-12-01 10:00:00',
            'content' => '<div class="blog-svg-banner">' . $cover1 . '</div>'
                . '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • ADCA vs DIT</div><p><strong>Choose ADCA (12 Months)</strong> if you want programming, databases, and analytics (C, C++, Python, Java, SQL, Power Query) alongside MS Office and Graphic Design. <strong>Choose DIT (12 Months)</strong> if you want Office Automation, Graphic &amp; Web Design, plus <strong>Tally Prime with GST</strong> for office administration and accounts-plus-IT roles.</p></div>'
                . '<p>Every year after Class 12th board exams, students visiting <a href="/courses/">Lal Bahadur Shastri Training Institute (LBSTI), Malviya Nagar</a> ask whether they should enroll in <strong>ADCA</strong> or <strong>DIT</strong>. Both are 12-month, ISO-certified, 1:1 practical lab diplomas, yet their second semesters prepare you for two distinct career tracks.</p>'
                . '<h2>Side-by-Side Comparison: ADCA vs DIT</h2>'
                . '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Feature</th><th>ADCA (12 Months)</th><th>DIT (12 Months)</th></tr></thead><tbody><tr><td><strong>Semester I</strong></td><td>IT Fundamentals, MS Office, CorelDRAW, Photoshop, Illustrator</td><td>IT Fundamentals, MS Office, CorelDRAW, Photoshop, Illustrator</td></tr><tr><td><strong>Semester II</strong></td><td>HTML, CSS, JavaScript, C, C++ OOP, Python, Java, SQL, Power Query</td><td>Tally ERP / Tally Prime with GST, Final Accounts, HTML, CSS, JavaScript</td></tr><tr><td><strong>Best For</strong></td><td>Coding, software support, data basics, BCA/B.Sc IT support</td><td>Back-office coordination, computerized billing, accounts + IT roles</td></tr><tr><td><strong>Entry Job Roles</strong></td><td>Computer Operator, Junior IT Executive, Junior Developer Trainee</td><td>Office Executive, IT &amp; Accounts Coordinator, Back-Office Specialist</td></tr></tbody></table></div>'
                . '<h3>1. When ADCA Is the Smarter Choice</h3><p>If you enjoy logic, web technologies, or plan to continue into software or data analytics later, <a href="/courses/adca/">ADCA</a> builds a deep multi-language foundation—pairing well with <a href="https://www.nielit.gov.in/" target="_blank" rel="noopener noreferrer">NIELIT O-Level</a> or college IT programs.</p>'
                . '<h3>2. When DIT Fits Your Goal Better</h3><p>If you want versatility across office documentation, creative flyers, basic websites, and GST accounting, <a href="/courses/dit/">DIT</a> includes <strong>Tally Prime with GST</strong> inside a 1-year IT diploma.</p>'
                . '<h3>Frequently Asked Questions</h3>'
                . '<p><strong>Q: Can Arts or Commerce students join ADCA after 12th?</strong><br>Yes. Both ADCA and DIT start from computer fundamentals and do not require Class 12th Science or Maths.</p>'
                . '<p><strong>Q: Do employers accept LBSTI diplomas for private and office jobs?</strong><br>Yes. LBSTI is ISO 9001:2015 certified with 30+ years in South Delhi, and both diplomas include practical portfolio projects.</p>'
                . '<div class="blog-callout"><h4>Student Selection Checklist Before Enrolling</h4><ul><li>Want coding languages (Python, Java, SQL) + Office + Design? &rarr; Pick <a href="/courses/adca/">ADCA</a>.</li><li>Want Tally Prime + GST + Web Basics + Office + Design? &rarr; Pick <a href="/courses/dit/">DIT</a>.</li><li>Only have 3 months for basic MS Office? &rarr; Start with <a href="/courses/cco/">CCO (3 Months)</a> or <a href="/admission/">apply online</a>.</li></ul></div>'
        ],
        [
            'slug' => 'tally-prime-gst-career-guide-delhi',
            'legacy_slugs' => ['how-to-build-a-career-in-tally-prime-gst-accounting'],
            'title' => 'Tally Prime with GST & Advanced Excel: Complete Accounting Career Guide for South Delhi Students',
            'excerpt' => 'Learn why Delhi NCR employers test live GST invoicing, GSTR-1/3B reconciliation, and Excel MIS dashboards—and how DAFA & DEA prepare you for accounts interviews.',
            'category' => 'Accounting & GST',
            'cover_image_url' => null,
            'cover_svg' => $cover2,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'Tally Prime, GST, Advanced Excel, Accounting Jobs, DAFA, DEA',
            'status' => 'Published',
            'published_at' => '2026-12-02 10:00:00',
            'content' => '<div class="blog-svg-banner">' . $cover2 . '</div>'
                . '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • Accounting Job Readiness</div><p>To clear entry-level accounting interviews in Delhi NCR, employers test three practical skills: <strong>Tally Prime GST voucher entry &amp; stock tracking</strong>, <strong>GSTR-1/GSTR-3B reconciliation</strong>, and <strong>Advanced Excel MIS reporting (XLOOKUP, Pivot Tables)</strong>. Pair <a href="/courses/dafa/">DAFA (6 Months)</a> or <a href="/course-detail.html?id=DEA-116">DEA (12 Months)</a> for hands-on mastery.</p></div>'
                . '<p>Hundreds of B.Com graduates and Class 12th commerce students know journal entries on paper—yet freeze during a practical interview test when asked to configure HSN codes or reconcile supplier invoices in Excel.</p>'
                . '<h2>What South Delhi Accounts Employers Test First</h2>'
                . '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Skill Area</th><th>Practical Interview Task</th><th>Covered In</th></tr></thead><tbody><tr><td><strong>Tally Prime Setup</strong></td><td>Company creation, ledger groups, CGST/SGST/IGST &amp; HSN/SAC mapping</td><td><a href="/courses/tally-prime-gst/">Tally Prime</a>, DAFA, DEA</td></tr><tr><td><strong>GST Compliance</strong></td><td>Sales/purchase GST invoices, E-Way bills, GSTR-1 &amp; GSTR-3B summaries</td><td><a href="/courses/dafa/">DAFA</a>, <a href="/course-detail.html?id=DEA-116">DEA</a></td></tr><tr><td><strong>Busy ERP &amp; TDS</strong></td><td>Multi-company voucher entry, TDS deduction &amp; balance sheet finalization</td><td><a href="/course-detail.html?id=DEA-116">DEA (12 Months)</a></td></tr><tr><td><strong>Excel MIS Reports</strong></td><td>VLOOKUP/XLOOKUP, Pivot Tables, aging debtors/creditors dashboards</td><td>Advance Excel, DAFA, DEA</td></tr></tbody></table></div>'
                . '<p>Alongside software workflows, understanding compliance rules on the official <a href="https://www.gst.gov.in/" target="_blank" rel="noopener noreferrer">GST Portal</a> prepares you for real business operations.</p>'
                . '<h3>Frequently Asked Questions</h3>'
                . '<p><strong>Q: Should I learn Tally Prime alone or with Advanced Excel?</strong><br>Always combine both. SMEs and CA firms expect accounts executives to export Tally data into Excel MIS sheets for party reconciliation.</p>'
                . '<p><strong>Q: How long does it take to become interview-ready?</strong><br>2 months for Tally Prime alone if you already know Excel, or 6 months with <a href="/courses/dafa/">DAFA</a> from scratch.</p>'
                . '<div class="blog-callout"><h4>Pro-Tip: Practice Real Business Datasets</h4><ul><li>Practice at least 50 mixed CGST, SGST, IGST, and exempt vouchers before interviews.</li><li>Explore our <a href="/placements/">role-to-course placement roadmap</a> or <a href="/admission/">apply online</a>.</li></ul></div>'
        ],
        [
            'slug' => 'improve-english-speaking-confidence-interviews',
            'legacy_slugs' => ['daily-habits-to-improve-spoken-english-confidence'],
            'title' => 'How to Speak Fluent English in Job Interviews: 5 Daily Lab Habits That Actually Work',
            'excerpt' => 'Actionable daily speaking habits, JAM session frameworks, and interview confidence tips from our Malviya Nagar Spoken English trainers.',
            'category' => 'Spoken English',
            'cover_image_url' => null,
            'cover_svg' => $cover3,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'Spoken English, Interview Prep, Personality Development, ESC',
            'status' => 'Published',
            'published_at' => '2026-12-03 10:00:00',
            'content' => '<div class="blog-svg-banner">' . $cover3 . '</div>'
                . '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • Interview Fluency</div><p>English interview fluency comes from <strong>daily out-loud speaking practice</strong>, not memorizing complex grammar rules. Combining 2-minute daily monologues, short clear 6–8 word sentences, JAM peer discussions, and structured mock interviews builds natural confidence within weeks.</p></div>'
                . '<p>Most students in South Delhi understand written English well, yet hesitate when asked to speak in interviews because reading silently exercises your eyes, not your speaking muscle.</p>'
                . '<h2>5-Habit Fluency Routine Used in Our ESC Batches</h2>'
                . '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Daily Habit</th><th>Time Needed</th><th>What It Fixes</th></tr></thead><tbody><tr><td><strong>1. Speak in 6–8 Word Sentences</strong></td><td>All day in class</td><td>Stops mid-sentence mental translation</td></tr><tr><td><strong>2. 2-Minute Daily Monologues</strong></td><td>10 mins/day</td><td>Builds uninterrupted thinking &amp; recall</td></tr><tr><td><strong>3. JAM &amp; Group Debates</strong></td><td>30 mins in lab</td><td>Eliminates stage fear &amp; hesitation</td></tr><tr><td><strong>4. Phonetics &amp; Pace Control</strong></td><td>15 mins/day</td><td>Improves clarity, tone &amp; pronunciation</td></tr><tr><td><strong>5. Structured Mock Interviews</strong></td><td>Weekly</td><td>Prepares crisp HR &amp; technical answers</td></tr></tbody></table></div>'
                . '<p>Our 6-month <a href="/courses/english-speaking/">English Speaking Course (ESC)</a> blends practical spoken grammar with JAM sessions, debates, body language coaching, CV drafting, and 1:1 mock interviews—complemented by listening practice tools like <a href="https://learnenglish.britishcouncil.org/" target="_blank" rel="noopener noreferrer">British Council LearnEnglish</a>.</p>'
                . '<h3>Frequently Asked Questions</h3>'
                . '<p><strong>Q: Can Hindi-medium students become fluent in 3 to 6 months?</strong><br>Yes. Daily guided speaking batches focus on active vocabulary, sentence framing, and confidence rather than rote grammar tables.</p>'
                . '<p><strong>Q: What batch timings are available at Malviya Nagar?</strong><br>Flexible hourly batches run from 8 AM to 8 PM (Mon–Fri) and 9 AM to 7 PM on Saturdays. <a href="/contact/">Book a free demo class</a>.</p>'
        ],
        [
            'slug' => 'data-analytics-career-roadmap-excel-sql-python-power-bi',
            'legacy_slugs' => [],
            'title' => 'Data Analytics Roadmap 2026: Learn Excel, SQL, Python & Power BI Without an IT Degree',
            'excerpt' => 'A realistic 6-month step-by-step Data Analytics roadmap for B.Com, BA, BBA, and science students covering Advanced Excel, Power Query, MySQL, Python, and Power BI.',
            'category' => 'Data Analytics & AI',
            'cover_image_url' => null,
            'cover_svg' => $cover4,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'Data Analytics, DADA, Power BI, SQL, Python, Excel, Non-IT Career',
            'status' => 'Published',
            'published_at' => '2026-12-04 10:00:00',
            'content' => '<div class="blog-svg-banner">' . $cover4 . '</div>'
                . '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • Non-IT Data Analytics Path</div><p>You do not need a B.Tech or CS degree to enter Data Analytics. Follow a 4-stage sequence over 6 months: <strong>Advanced Excel &amp; Power Query</strong>, <strong>MySQL Database Querying</strong>, <strong>Power BI Dashboards &amp; DAX</strong>, and <strong>Python Data Analysis</strong>—all taught 1:1 in <a href="/courses/dada/">DADA at LBSTI</a>.</p></div>'
                . '<p>Businesses across Delhi NCR rely on data analysts and MIS executives to track sales, inventory, and marketing ROI.</p>'
                . '<h2>The 6-Month Data Analytics Tool Stack</h2>'
                . '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Stage</th><th>Core Tool</th><th>Key Practical Outcome</th></tr></thead><tbody><tr><td><strong>Months 1–2</strong></td><td>Advanced Excel &amp; Power Query</td><td>Clean messy CSVs, XLOOKUP, Pivot Tables &amp; automated MIS reports</td></tr><tr><td><strong>Month 3</strong></td><td>MySQL / SQL</td><td>Write SELECT, JOIN, GROUP BY &amp; subquery logic across real tables</td></tr><tr><td><strong>Month 4</strong></td><td><a href="https://www.microsoft.com/en-us/power-platform/products/power-bi" target="_blank" rel="noopener noreferrer">Microsoft Power BI</a></td><td>Build interactive executive dashboards with DAX measures</td></tr><tr><td><strong>Months 5–6</strong></td><td><a href="https://www.python.org/" target="_blank" rel="noopener noreferrer">Python</a> (Pandas &amp; Matplotlib)</td><td>Analyze large datasets, automate cleaning &amp; visualize insights</td></tr></tbody></table></div>'
                . '<h3>Frequently Asked Questions</h3>'
                . '<p><strong>Q: Can B.Com or BA graduates get MIS or Junior Data Analyst roles?</strong><br>Yes. Employers prioritize portfolio dashboards in Excel, SQL, and Power BI over technical degrees for business reporting and operations roles.</p>'
                . '<p><strong>Q: What next?</strong><br>Explore <a href="/courses/dada/">DADA</a> and <a href="/courses/python-data-science/">Python &amp; Data Science</a> at LBSTI Malviya Nagar, or <a href="/admission/">apply online</a>.</p>'
        ],
        [
            'slug' => 'practical-ai-and-canva-skills-for-students-office-jobs',
            'legacy_slugs' => [],
            'title' => 'Practical AI & Canva Skills Every College Student and Office Professional Needs in 2026',
            'excerpt' => 'Discover how practical prompt engineering, AI office automation, and Canva AI design cut daily reporting, presentation, and marketing time in half.',
            'category' => 'Data Analytics & AI',
            'cover_image_url' => null,
            'cover_svg' => $cover5,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'AI Course, Canva with AI, Prompt Engineering, Office Productivity, Malviya Nagar',
            'status' => 'Published',
            'published_at' => '2026-12-05 10:00:00',
            'content' => '<div class="blog-svg-banner">' . $cover5 . '</div>'
                . '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • Practical AI Skills</div><p>In 2026, employers expect graduates and office staff to use <strong>structured prompt engineering, AI-assisted Excel/document workflows, and Canva AI design</strong> responsibly—turning hours of drafting and creative production into minutes of polished output.</p></div>'
                . '<p>Our <a href="/course-detail.html?id=AI-01">3-Month Practical AI Course</a> and <a href="/course-detail.html?id=CANVA-AI">1-Month Canva with AI</a> track train non-coders on real workplace prompts, spreadsheet formula generation, slide decks, and <a href="https://www.canva.com/" target="_blank" rel="noopener noreferrer">Canva</a> Magic Studio brand kits.</p>'
                . '<h2>High-Value Workplace AI &amp; Canva Workflows</h2>'
                . '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Workflow Area</th><th>Tools &amp; Techniques</th><th>Real Office Outcome</th></tr></thead><tbody><tr><td><strong>Prompt Engineering</strong></td><td>Role-Context-Constraint frameworks, structured outputs</td><td>Draft accurate business emails, SOPs &amp; summaries in seconds</td></tr><tr><td><strong>Spreadsheet &amp; Docs AI</strong></td><td>Formula debugging, table cleanup, meeting minutes</td><td>Eliminate repetitive manual formatting errors</td></tr><tr><td><strong>Canva with AI</strong></td><td>Magic Design, Background Remover, Brand Kits, Reels</td><td>Produce client-ready social creatives &amp; pitch decks fast</td></tr></tbody></table></div>'
                . '<h3>Frequently Asked Questions</h3>'
                . '<p><strong>Q: Do I need coding experience to join the Practical AI Course?</strong><br>No coding is required. The curriculum focuses on daily office productivity, research synthesis, and visual communication.</p>'
                . '<p><strong>Q: Can working professionals attend on flexible timings?</strong><br>Yes, check weekday and Saturday lab batches via <a href="/contact/">our Malviya Nagar front desk</a> or <a href="/admission/">apply online</a>.</p>'
        ],
        [
            'slug' => 'beautician-and-makeup-artist-course-guide-south-delhi',
            'legacy_slugs' => [],
            'title' => 'DABC vs DBC vs BSC: How to Choose the Right Beautician & Makeup Course in Malviya Nagar',
            'excerpt' => 'Compare LBSTI’s 12-month DABC, 6-month DBC, and 3-month Beautician Self Course (BSC) across facials, bridal makeup, hair cutting, nail art, and salon readiness.',
            'category' => 'Beauty & Vocational',
            'cover_image_url' => null,
            'cover_svg' => $cover6,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'DABC, DBC, Beautician Course, Makeup Artist, Malviya Nagar, Salon Career',
            'status' => 'Published',
            'published_at' => '2026-12-06 09:00:00',
            'content' => '<div class="blog-svg-banner">' . $cover6 . '</div>'
                . '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • Beauty Course Comparison</div><p>Pick <strong>BSC (3 Months)</strong> for personal grooming; pick <strong>DBC (6 Months)</strong> for fast-track salon job readiness; or pick <a href="/courses/dabc/">DABC (12 Months)</a> for complete salon mastery including skin analysis, 13 facials, 10 makeup styles, hair spa, nail art, and saree draping.</p></div>'
                . '<p>Choosing the right vocational track depends on whether your goal is personal self-grooming, working at a reputable salon in South Delhi, or starting your own bridal and beauty studio. All practical sessions in LBSTI’s Malviya Nagar beauty lab align with industry vocational quality benchmarks such as <a href="https://www.nsdcindia.org/" target="_blank" rel="noopener noreferrer">NSDC</a> standards.</p>'
                . '<h2>Compare LBSTI Beauty Culture Tracks</h2>'
                . '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Course</th><th>Duration</th><th>Key Practical Modules</th><th>Ideal Career Goal</th></tr></thead><tbody><tr><td><strong>BSC (Self Course)</strong></td><td>3 Months</td><td>Self-makeup, everyday skin care, basic threading &amp; hair styling</td><td>Personal grooming &amp; foundation basics</td></tr><tr><td><strong>DBC (Diploma in Beauty Culture)</strong></td><td>6 Months</td><td>Facials, manicure/pedicure, waxing, basic hair cuts &amp; party makeup</td><td>Junior beautician &amp; salon assistant roles</td></tr><tr><td><strong><a href="/courses/dabc/">DABC (Advance Diploma)</a></strong></td><td>12 Months</td><td>Skin analysis, 13 facials, 10 makeup styles (HD/Bridal), chemical hair &amp; nail art</td><td>Senior MUA, freelancer or own beauty parlour</td></tr></tbody></table></div>'
                . '<h3>Frequently Asked Questions</h3>'
                . '<p><strong>Q: Does LBSTI provide hands-on practical demo and practice sessions?</strong><br>Yes. Students practice skin, hair, and bridal makeup techniques under experienced instructors in a dedicated beauty studio.</p>'
                . '<p><strong>Q: How can I inspect the studio before joining?</strong><br>Visit near Shani Mandir, Malviya Nagar or <a href="/admission/">register online for a free demo session</a>.</p>'
        ],
        [
            'slug' => 'dafa-vs-dea-vs-tally-prime-accounting-courses',
            'legacy_slugs' => [],
            'title' => 'DAFA vs DEA vs Tally Prime: Which Accounting Course Fits Your Career Timeline?',
            'excerpt' => 'Not sure whether to take 2-month Tally Prime, 6-month DAFA, or 12-month DEA? Compare duration, syllabus depth, Busy ERP, and GST return training.',
            'category' => 'Accounting & GST',
            'cover_image_url' => null,
            'cover_svg' => $cover7,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'DAFA, DEA, Tally Prime, Busy ERP, Accounting Courses, Malviya Nagar',
            'status' => 'Published',
            'published_at' => '2026-12-06 10:00:00',
            'content' => '<div class="blog-svg-banner">' . $cover7 . '</div>'
                . '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • Accounting Timeline</div><p>Choose <a href="/course-detail.html?id=TAL-208">Tally Prime (2 Months)</a> if you already know Excel; choose <a href="/courses/dafa/">DAFA (6 Months)</a> for MS Office + Excel + Tally Prime with GST; or choose <a href="/course-detail.html?id=DEA-116">DEA (12 Months)</a> for full accounting mastery including Busy ERP, TDS, Banking &amp; Online GST Returns on <a href="https://www.gst.gov.in/" target="_blank" rel="noopener noreferrer">gst.gov.in</a>.</p></div>'
                . '<p>Many commerce learners lose time picking either too short a module without Excel or a longer track when they only need software practice. Comparing all three tracks clearly saves both fees and study months.</p>'
                . '<h2>Duration &amp; Syllabus Comparison</h2>'
                . '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Course</th><th>Duration</th><th>Software &amp; Tax Scope</th><th>Best For</th></tr></thead><tbody><tr><td><strong>Tally Prime with GST</strong></td><td>2 Months</td><td>Company setup, GST vouchers, inventory &amp; E-Way bill basics</td><td>Graduates already fluent in MS Excel</td></tr><tr><td><strong><a href="/courses/dafa/">DAFA</a></strong></td><td>6 Months</td><td>MS Office, Advanced Excel MIS + Tally Prime with GST</td><td>Job-seekers targeting Accounts Executive roles</td></tr><tr><td><strong><a href="/course-detail.html?id=DEA-116">DEA</a></strong></td><td>12 Months</td><td>Office + Advanced Excel + Tally Prime + Busy ERP + TDS &amp; Online GST Filing</td><td>Complete E-Accounting &amp; CA-firm career mastery</td></tr></tbody></table></div>'
                . '<h3>Frequently Asked Questions</h3>'
                . '<p><strong>Q: Which course covers Busy ERP alongside Tally Prime?</strong><br><a href="/course-detail.html?id=DEA-116">DEA (12 Months)</a> covers both Tally Prime and Busy Accounting Software plus TDS and online GST return concepts.</p>'
                . '<p><strong>Q: Can I start with DAFA and upgrade later?</strong><br>Yes—speak with our counselors via <a href="/contact/">Contact Us</a> or <a href="/admission/">Apply Online</a> for personalized fee &amp; batch guidance.</p>'
        ],
        [
            'slug' => 'ssc-dsssb-hindi-english-typing-speed-guide',
            'legacy_slugs' => [],
            'title' => 'SSC & DSSSB Typing Test Guide: Reaching 35+ WPM in English & Hindi (Kruti Dev / Mangal)',
            'excerpt' => 'Master touch typing accuracy, avoid backspace penalties, and choose between Kruti Dev 010 and Mangal InScript for SSC CGL/CHSL, DSSSB, and court clerk skill tests.',
            'category' => 'Career Guide',
            'cover_image_url' => null,
            'cover_svg' => $cover8,
            'author_name' => 'LBSTI Academic Team',
            'tags' => 'SSC Typing, DSSSB Typing, English Typing, Hindi Typing, Kruti Dev, Mangal',
            'status' => 'Published',
            'published_at' => '2026-12-06 11:00:00',
            'content' => '<div class="blog-svg-banner">' . $cover8 . '</div>'
                . '<div class="blog-aeo-box"><div class="blog-aeo-label">Quick Answer • Government Typing Skill Test</div><p>Central and Delhi clerical exams (<a href="https://ssc.gov.in/" target="_blank" rel="noopener noreferrer">SSC CHSL/CGL</a> &amp; DSSSB) typically require <strong>35 WPM in English</strong> or <strong>30 WPM in Hindi</strong>. Train 10-finger touch typing in our <a href="/course-detail.html?id=TYP-226">English</a> &amp; <a href="/course-detail.html?id=TYP-227">Hindi Typing (Kruti Dev / Mangal)</a> lab.</p></div>'
                . '<p>Thousands of candidates score high in Tier-1 written exams yet miss final selection in the Computer Typing Skill Test (DEST) because hunt-and-peck typing collapses under a 10–15 minute timer.</p>'
                . '<h2>Target Speeds &amp; Hindi Font Selection</h2>'
                . '<div class="blog-table-wrap"><table class="blog-table"><thead><tr><th>Exam / Track</th><th>Benchmark Net Speed</th><th>Keyboard Layout / Focus</th></tr></thead><tbody><tr><td><strong>SSC CGL / CHSL English</strong></td><td>35 WPM (10,500 KDPH)</td><td>10-finger touch typing, minimal backspace, error-free punctuation</td></tr><tr><td><strong>SSC / Delhi Court Hindi</strong></td><td>30 WPM (9,000 KDPH)</td><td>Mangal InScript / Remington (check official notification)</td></tr><tr><td><strong>UP / State Clerical Exams</strong></td><td>25–30 WPM Hindi</td><td>Kruti Dev 010 alt-code characters &amp; half-letter fluency</td></tr></tbody></table></div>'
                . '<h3>Frequently Asked Questions</h3>'
                . '<p><strong>Q: How many weeks does it take to reach 35 WPM accurately?</strong><br>With dedicated 1-hour daily touch-typing drills on desktop keyboards at LBSTI Malviya Nagar, beginners typically build 30–40 WPM clean net speed in 6–10 weeks.</p>'
                . '<p><strong>Q: Can I practice timed mock tests in your lab?</strong><br>Yes! Both <a href="/course-detail.html?id=TYP-226">English Typing</a> and <a href="/course-detail.html?id=TYP-227">Hindi Typing</a> batches include timed passage tests and error-rate tracking. <a href="/admission/">Enroll online</a>.</p>'
        ]
    ];
}

function seedStarterBlogPosts($pdo) {
    $starters = getCanonicalSeoBlogPosts();

    $stmt = $pdo->prepare("
        INSERT IGNORE INTO `blog_posts`
        (slug, title, excerpt, content, category, cover_image_url, cover_svg, author_name, tags, status, published_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ");

    foreach ($starters as $post) {
        $stmt->execute([
            $post['slug'],
            $post['title'],
            $post['excerpt'],
            $post['content'],
            $post['category'],
            $post['cover_image_url'],
            $post['cover_svg'],
            $post['author_name'],
            $post['tags'],
            $post['status'],
            $post['published_at']
        ]);
    }
}

/**
 * One-time safe upsert/sync for the 8 canonical SEO blogs so existing deployments
 * (including DBs that only had the 3 earlier starter articles) upgrade seamlessly
 * without touching any custom posts created manually by Admin/Staff.
 */
function syncCanonicalSeoBlogs($pdo) {
    $syncKey = 'seo_blogs_v2_8posts';
    try {
        $checkSync = $pdo->prepare("SELECT seed_key FROM `blog_seed_sync` WHERE seed_key = ? LIMIT 1");
        $checkSync->execute([$syncKey]);
        if ($checkSync->fetchColumn()) {
            return;
        }

        $posts = getCanonicalSeoBlogPosts();

        $findBySlug = $pdo->prepare("SELECT id FROM `blog_posts` WHERE slug = ? LIMIT 1");
        $updateExisting = $pdo->prepare("
            UPDATE `blog_posts`
            SET slug = ?, title = ?, excerpt = ?, content = ?, category = ?, cover_svg = ?, author_name = ?, tags = ?, status = 'Published', published_at = COALESCE(published_at, ?)
            WHERE id = ?
        ");
        $insertNew = $pdo->prepare("
            INSERT IGNORE INTO `blog_posts`
            (slug, title, excerpt, content, category, cover_image_url, cover_svg, author_name, tags, status, published_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");

        foreach ($posts as $post) {
            $findBySlug->execute([$post['slug']]);
            $existingId = $findBySlug->fetchColumn();

            if (!$existingId && !empty($post['legacy_slugs'])) {
                foreach ($post['legacy_slugs'] as $legacySlug) {
                    $findBySlug->execute([$legacySlug]);
                    $legacyId = $findBySlug->fetchColumn();
                    if ($legacyId) {
                        $existingId = $legacyId;
                        break;
                    }
                }
            }

            if ($existingId) {
                $updateExisting->execute([
                    $post['slug'],
                    $post['title'],
                    $post['excerpt'],
                    $post['content'],
                    $post['category'],
                    $post['cover_svg'],
                    $post['author_name'],
                    $post['tags'],
                    $post['published_at'],
                    (int)$existingId
                ]);
            } else {
                $insertNew->execute([
                    $post['slug'],
                    $post['title'],
                    $post['excerpt'],
                    $post['content'],
                    $post['category'],
                    $post['cover_image_url'],
                    $post['cover_svg'],
                    $post['author_name'],
                    $post['tags'],
                    $post['status'],
                    $post['published_at']
                ]);
            }
        }

        $markSync = $pdo->prepare("INSERT IGNORE INTO `blog_seed_sync` (seed_key) VALUES (?)");
        $markSync->execute([$syncKey]);
    } catch (PDOException $e) {
        // Non-fatal: keep API serving available posts even if sync hits a transient constraint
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

function normalizeBlogPublishedAt($rawValue) {
    $raw = trim((string)$rawValue);
    if ($raw === '') {
        return null;
    }
    $normalized = str_replace('T', ' ', $raw);
    if (preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/', $normalized)) {
        $normalized .= ':00';
    }
    $ts = strtotime($normalized);
    if ($ts === false) {
        return null;
    }
    return date('Y-m-d H:i:s', $ts);
}

function normalizeBlogLayout($val) {
    $raw = strtolower(trim((string)$val));
    $allowed = ['standard', 'guide-sidebar', 'comparison-wide', 'tutorial-steps'];
    return in_array($raw, $allowed, true) ? $raw : 'standard';
}

function normalizeBlogTheme($val) {
    $raw = strtolower(trim((string)$val));
    $allowed = ['lbsti-navy', 'emerald-career', 'indigo-tech', 'amber-accounting'];
    return in_array($raw, $allowed, true) ? $raw : 'lbsti-navy';
}

function normalizeCoverAlt($val) {
    $raw = trim((string)$val);
    if ($raw === '') return '';
    return function_exists('mb_substr') ? mb_substr($raw, 0, 255) : substr($raw, 0, 255);
}

function formatXmlDate($rawDate, $format = 'Y-m-d') {
    $raw = trim((string)$rawDate);
    if ($raw === '') {
        return date($format);
    }
    $ts = strtotime($raw);
    if ($ts === false) {
        return date($format);
    }
    return date($format, $ts);
}

function getPublicBlogs($pdo) {
    ensureBlogPostsTable($pdo);
    try {
        $nowIst = date('Y-m-d H:i:s');
        $category = isset($_GET['category']) ? trim((string)$_GET['category']) : '';
        $where = "WHERE status = 'Published' AND (published_at IS NULL OR published_at <= ?)";
        $params = [$nowIst];
        if ($category !== '' && strtolower($category) !== 'all') {
            $where .= " AND LOWER(TRIM(category)) = LOWER(TRIM(?))";
            $params[] = $category;
        }

        $stmt = $pdo->prepare("
            SELECT id, slug, title, excerpt, content, category, cover_image_url, cover_svg, cover_alt, layout_type, theme_preset, author_name, tags, status, published_at, created_at, updated_at
            FROM `blog_posts`
            {$where}
            ORDER BY COALESCE(published_at, created_at) DESC, id DESC
        ");
        $stmt->execute($params);
        $posts = $stmt->fetchAll(PDO::FETCH_ASSOC);

        $upcomingStmt = $pdo->prepare("
            SELECT id, slug, title, category, published_at, excerpt
            FROM `blog_posts`
            WHERE status = 'Published' AND published_at IS NOT NULL AND published_at > ?
            ORDER BY published_at ASC
            LIMIT 3
        ");
        $upcomingStmt->execute([$nowIst]);
        $upcoming = $upcomingStmt->fetchAll(PDO::FETCH_ASSOC);

        echo json_encode([
            "posts" => $posts,
            "count" => count($posts),
            "upcoming" => $upcoming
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

        $nowIst = date('Y-m-d H:i:s');
        $slugAliases = [
            'how-to-build-a-career-in-tally-prime-gst-accounting' => 'tally-prime-gst-career-guide-delhi',
            'daily-habits-to-improve-spoken-english-confidence' => 'improve-english-speaking-confidence-interviews',
        ];

        if (ctype_digit($ident)) {
            $stmt = $pdo->prepare("
                SELECT id, slug, title, excerpt, content, category, cover_image_url, cover_svg, cover_alt, layout_type, theme_preset, author_name, tags, status, published_at, created_at, updated_at
                FROM `blog_posts`
                WHERE (id = ? OR slug = ?) AND status = 'Published' AND (published_at IS NULL OR published_at <= ?)
                LIMIT 1
            ");
            $stmt->execute([(int)$ident, $ident, $nowIst]);
        } else {
            $canonicalAlias = $slugAliases[$ident] ?? $ident;
            $stmt = $pdo->prepare("
                SELECT id, slug, title, excerpt, content, category, cover_image_url, cover_svg, cover_alt, layout_type, theme_preset, author_name, tags, status, published_at, created_at, updated_at
                FROM `blog_posts`
                WHERE (slug = ? OR slug = ?) AND status = 'Published' AND (published_at IS NULL OR published_at <= ?)
                ORDER BY CASE WHEN slug = ? THEN 0 ELSE 1 END
                LIMIT 1
            ");
            $stmt->execute([$ident, $canonicalAlias, $nowIst, $ident]);
        }

        $post = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$post) {
            http_response_code(404);
            echo json_encode(["message" => "Article not found."]);
            return;
        }

        // Non-blocking view counter increment for live public reads
        try {
            $inc = $pdo->prepare("UPDATE `blog_posts` SET `view_count` = COALESCE(`view_count`, 0) + 1 WHERE `id` = ?");
            $inc->execute([(int)$post['id']]);
            $post['view_count'] = (int)($post['view_count'] ?? 0) + 1;
        } catch (Exception $e) {}

        // Return both `{ post: {...} }` and root fields for compatibility with static blog-post.html
        echo json_encode(array_merge($post, ["post" => $post]));
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["message" => "Database error: " . $e->getMessage()]);
    }
}

function getPublicSitemapXml($pdo) {
    ensureBlogPostsTable($pdo);
    header("Content-Type: application/xml; charset=UTF-8");
    header("Cache-Control: public, max-age=1800");

    $baseUrl = 'https://lbstimn.com';
    $today = date('Y-m-d');
    $nowIst = date('Y-m-d H:i:s');

    $staticPages = [
        ['loc' => $baseUrl . '/', 'priority' => '1.0', 'changefreq' => 'daily', 'lastmod' => $today],
        ['loc' => $baseUrl . '/courses/', 'priority' => '0.95', 'changefreq' => 'weekly', 'lastmod' => $today],
        ['loc' => $baseUrl . '/admission/', 'priority' => '0.90', 'changefreq' => 'monthly', 'lastmod' => $today],
        ['loc' => $baseUrl . '/about/', 'priority' => '0.85', 'changefreq' => 'weekly', 'lastmod' => $today],
        ['loc' => $baseUrl . '/placements/', 'priority' => '0.85', 'changefreq' => 'weekly', 'lastmod' => $today],
        ['loc' => $baseUrl . '/blog/', 'priority' => '0.85', 'changefreq' => 'weekly', 'lastmod' => $today],
        ['loc' => $baseUrl . '/contact/', 'priority' => '0.85', 'changefreq' => 'weekly', 'lastmod' => $today],
        ['loc' => $baseUrl . '/privacy-policy/', 'priority' => '0.40', 'changefreq' => 'yearly', 'lastmod' => $today],
        ['loc' => $baseUrl . '/terms/', 'priority' => '0.40', 'changefreq' => 'yearly', 'lastmod' => $today],
        ['loc' => $baseUrl . '/llms.txt', 'priority' => '0.50', 'changefreq' => 'monthly', 'lastmod' => $today],
    ];

    $flagshipCourseSlugs = [
        'adca',
        'english-speaking',
        'dafa',
        'dada',
        'dabc',
        'dit',
        'cco',
        'mern-stack-development',
        'python-data-science',
        'tally-prime-gst',
        'digital-performance-marketing',
        'ui-ux-graphic-design',
        'java-full-stack',
    ];

    $urls = $staticPages;
    foreach ($flagshipCourseSlugs as $courseSlug) {
        $urls[] = [
            'loc' => $baseUrl . '/courses/' . rawurlencode($courseSlug) . '/',
            'priority' => '0.85',
            'changefreq' => 'weekly',
            'lastmod' => $today,
        ];
    }

    try {
        $stmt = $pdo->prepare("
            SELECT slug, COALESCE(updated_at, published_at, created_at) AS lastmod_at
            FROM `blog_posts`
            WHERE status = 'Published' AND (published_at IS NULL OR published_at <= ?)
            ORDER BY COALESCE(published_at, created_at) DESC, id DESC
        ");
        $stmt->execute([$nowIst]);
        $blogRows = $stmt->fetchAll(PDO::FETCH_ASSOC);

        foreach ($blogRows as $row) {
            $slug = trim((string)($row['slug'] ?? ''));
            if ($slug === '') continue;
            $urls[] = [
                'loc' => $baseUrl . '/blog/' . rawurlencode($slug) . '/',
                'priority' => '0.80',
                'changefreq' => 'weekly',
                'lastmod' => formatXmlDate($row['lastmod_at'] ?? '', 'Y-m-d'),
            ];
        }
    } catch (PDOException $e) {
        // Still output valid static & flagship course sitemap if DB blog query fails transiently
    }

    echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
    echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' . "\n";
    foreach ($urls as $u) {
        $loc = htmlspecialchars($u['loc'], ENT_XML1, 'UTF-8');
        $lastmod = htmlspecialchars($u['lastmod'], ENT_XML1, 'UTF-8');
        $changefreq = htmlspecialchars($u['changefreq'], ENT_XML1, 'UTF-8');
        $priority = htmlspecialchars($u['priority'], ENT_XML1, 'UTF-8');
        echo "  <url>\n";
        echo "    <loc>{$loc}</loc>\n";
        echo "    <lastmod>{$lastmod}</lastmod>\n";
        echo "    <changefreq>{$changefreq}</changefreq>\n";
        echo "    <priority>{$priority}</priority>\n";
        echo "  </url>\n";
    }
    echo "</urlset>\n";
}

function getPublicRssXml($pdo) {
    ensureBlogPostsTable($pdo);
    header("Content-Type: application/rss+xml; charset=UTF-8");
    header("Cache-Control: public, max-age=1800");

    $baseUrl = 'https://lbstimn.com';
    $nowIst = date('Y-m-d H:i:s');
    $posts = [];

    try {
        $stmt = $pdo->prepare("
            SELECT slug, title, excerpt, content, category, published_at, created_at
            FROM `blog_posts`
            WHERE status = 'Published' AND (published_at IS NULL OR published_at <= ?)
            ORDER BY COALESCE(published_at, created_at) DESC, id DESC
            LIMIT 20
        ");
        $stmt->execute([$nowIst]);
        $posts = $stmt->fetchAll(PDO::FETCH_ASSOC);
    } catch (PDOException $e) {
        $posts = [];
    }

    $lastBuild = !empty($posts)
        ? formatXmlDate($posts[0]['published_at'] ?? $posts[0]['created_at'] ?? '', DATE_RSS)
        : date(DATE_RSS);

    echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
    echo '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">' . "\n";
    echo "  <channel>\n";
    echo "    <title>" . htmlspecialchars('LBSTI Malviya Nagar — Career & Course Guides', ENT_XML1, 'UTF-8') . "</title>\n";
    echo "    <link>" . htmlspecialchars($baseUrl . '/blog/', ENT_XML1, 'UTF-8') . "</link>\n";
    echo "    <description>" . htmlspecialchars('Latest career guides, Tally Prime & GST tips, Data Analytics roadmaps, Spoken English habits, and vocational updates from Lal Bahadur Shastri Training Institute, South Delhi.', ENT_XML1, 'UTF-8') . "</description>\n";
    echo "    <language>en-in</language>\n";
    echo "    <lastBuildDate>" . htmlspecialchars($lastBuild, ENT_XML1, 'UTF-8') . "</lastBuildDate>\n";
    echo '    <atom:link href="' . htmlspecialchars('https://lbstimn.com/rss.xml', ENT_XML1, 'UTF-8') . '" rel="self" type="application/rss+xml" />' . "\n";

    foreach ($posts as $post) {
        $slug = trim((string)($post['slug'] ?? ''));
        if ($slug === '') continue;
        $link = $baseUrl . '/blog/' . rawurlencode($slug) . '/';
        $title = htmlspecialchars((string)($post['title'] ?? ''), ENT_XML1, 'UTF-8');
        $rawDesc = trim((string)($post['excerpt'] ?? ''));
        if ($rawDesc === '') {
            $plain = trim(preg_replace('/\s+/', ' ', strip_tags((string)($post['content'] ?? ''))));
            $rawDesc = function_exists('mb_substr') ? mb_substr($plain, 0, 260) : substr($plain, 0, 260);
        }
        $description = htmlspecialchars($rawDesc, ENT_XML1, 'UTF-8');
        $category = htmlspecialchars((string)($post['category'] ?? 'Career Guide'), ENT_XML1, 'UTF-8');
        $pubDate = htmlspecialchars(formatXmlDate($post['published_at'] ?? $post['created_at'] ?? '', DATE_RSS), ENT_XML1, 'UTF-8');
        $linkXml = htmlspecialchars($link, ENT_XML1, 'UTF-8');

        echo "    <item>\n";
        echo "      <title>{$title}</title>\n";
        echo "      <link>{$linkXml}</link>\n";
        echo "      <guid isPermaLink=\"true\">{$linkXml}</guid>\n";
        echo "      <pubDate>{$pubDate}</pubDate>\n";
        echo "      <category>{$category}</category>\n";
        echo "      <description>{$description}</description>\n";
        echo "    </item>\n";
    }

    echo "  </channel>\n";
    echo "</rss>\n";
}

function recordPublicBlogView($pdo, $slug) {
    ensureBlogPostsTable($pdo);
    $ident = trim((string)$slug);
    if ($ident === '') {
        http_response_code(400);
        echo json_encode(["ok" => false, "message" => "Slug is required."]);
        return;
    }
    try {
        $upd = $pdo->prepare("UPDATE `blog_posts` SET `view_count` = COALESCE(`view_count`, 0) + 1 WHERE `slug` = ? OR `id` = ? LIMIT 1");
        $upd->execute([$ident, is_numeric($ident) ? (int)$ident : 0]);
        echo json_encode(["ok" => true]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode(["ok" => false, "message" => "Database error: " . $e->getMessage()]);
    }
}

function getAdminBlogs($pdo) {
    ensureBlogPostsTable($pdo);
    try {
        $stmt = $pdo->query("
            SELECT id, slug, title, excerpt, content, category, cover_image_url, cover_svg, cover_alt, layout_type, theme_preset, author_name, tags, status, COALESCE(view_count, 0) AS view_count, published_at, created_at, updated_at
            FROM `blog_posts`
            ORDER BY updated_at DESC, id DESC
        ");
        $posts = $stmt->fetchAll(PDO::FETCH_ASSOC);

        // Count attributed blog leads safely from enquiries if notes/source reference the post slug
        $blogEnquiryTexts = [];
        try {
            $eqStmt = $pdo->query("SELECT source, notes FROM enquiries WHERE COALESCE(is_deleted, 0) = 0 AND (LOWER(COALESCE(source,'')) LIKE '%blog%' OR LOWER(COALESCE(notes,'')) LIKE '%/blog/%')");
            $blogEnquiryTexts = $eqStmt->fetchAll(PDO::FETCH_ASSOC);
        } catch (Exception $e) {}

        $publishedCount = 0;
        $draftCount = 0;
        $totalViews = 0;
        $totalLeads = 0;
        foreach ($posts as &$p) {
            if (($p['status'] ?? '') === 'Published') {
                $publishedCount++;
            } else {
                $draftCount++;
            }
            $p['view_count'] = (int)($p['view_count'] ?? 0);
            $totalViews += $p['view_count'];
            $slugLower = strtolower(trim((string)($p['slug'] ?? '')));
            $leadsForPost = 0;
            if ($slugLower !== '' && !empty($blogEnquiryTexts)) {
                foreach ($blogEnquiryTexts as $eq) {
                    $hay = strtolower(((string)($eq['source'] ?? '')) . ' ' . ((string)($eq['notes'] ?? '')));
                    if (strpos($hay, $slugLower) !== false) $leadsForPost++;
                }
            }
            $p['leads_count'] = $leadsForPost;
            $totalLeads += $leadsForPost;
        }
        unset($p);

        echo json_encode([
            "posts" => $posts,
            "counts" => [
                "total" => count($posts),
                "published" => $publishedCount,
                "draft" => $draftCount,
                "totalViews" => $totalViews,
                "totalLeads" => $totalLeads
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
    $coverSvg = trim((string)($body['cover_svg'] ?? $body['coverSvg'] ?? ''));
    $coverAlt = normalizeCoverAlt($body['cover_alt'] ?? $body['coverAlt'] ?? '');
    $layoutType = normalizeBlogLayout($body['layout_type'] ?? $body['layoutType'] ?? 'standard');
    $themePreset = normalizeBlogTheme($body['theme_preset'] ?? $body['themePreset'] ?? 'lbsti-navy');
    $defaultAuthor = !empty($user['name']) ? trim((string)$user['name']) : 'LBSTI Academic Team';
    $authorName = trim((string)($body['author_name'] ?? $body['authorName'] ?? '')) ?: $defaultAuthor;
    $tags = trim((string)($body['tags'] ?? ''));
    $status = normalizeBlogStatus($body['status'] ?? 'Draft');

    $publishedAt = normalizeBlogPublishedAt($body['published_at'] ?? $body['publishedAt'] ?? '');
    if ($status === 'Published' && $publishedAt === null) {
        $publishedAt = date('Y-m-d H:i:s');
    }

    try {
        $stmt = $pdo->prepare("
            INSERT INTO `blog_posts`
            (slug, title, excerpt, content, category, cover_image_url, cover_svg, cover_alt, layout_type, theme_preset, author_name, tags, status, published_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $stmt->execute([
            $slug,
            $title,
            $excerpt !== '' ? $excerpt : null,
            $content,
            $category,
            $coverImageUrl !== '' ? $coverImageUrl : null,
            $coverSvg !== '' ? $coverSvg : null,
            $coverAlt !== '' ? $coverAlt : null,
            $layoutType,
            $themePreset,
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

    if (array_key_exists('cover_svg', $body) || array_key_exists('coverSvg', $body)) {
        $coverSvg = trim((string)($body['cover_svg'] ?? $body['coverSvg'] ?? ''));
        $fields[] = "cover_svg = ?";
        $params[] = $coverSvg !== '' ? $coverSvg : null;
    }

    if (array_key_exists('cover_alt', $body) || array_key_exists('coverAlt', $body)) {
        $coverAlt = normalizeCoverAlt($body['cover_alt'] ?? $body['coverAlt'] ?? '');
        $fields[] = "cover_alt = ?";
        $params[] = $coverAlt !== '' ? $coverAlt : null;
    }

    if (array_key_exists('layout_type', $body) || array_key_exists('layoutType', $body)) {
        $layoutType = normalizeBlogLayout($body['layout_type'] ?? $body['layoutType'] ?? 'standard');
        $fields[] = "layout_type = ?";
        $params[] = $layoutType;
    }

    if (array_key_exists('theme_preset', $body) || array_key_exists('themePreset', $body)) {
        $themePreset = normalizeBlogTheme($body['theme_preset'] ?? $body['themePreset'] ?? 'lbsti-navy');
        $fields[] = "theme_preset = ?";
        $params[] = $themePreset;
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

    $hasExplicitPublishedAt = array_key_exists('published_at', $body) || array_key_exists('publishedAt', $body);
    $explicitPublishedAt = null;
    if ($hasExplicitPublishedAt) {
        $explicitPublishedAt = normalizeBlogPublishedAt($body['published_at'] ?? $body['publishedAt'] ?? '');
        $fields[] = "published_at = ?";
        $params[] = $explicitPublishedAt;
    }

    if (array_key_exists('status', $body)) {
        $nextStatus = normalizeBlogStatus($body['status']);
        $fields[] = "status = ?";
        $params[] = $nextStatus;

        if ($nextStatus === 'Published' && !$hasExplicitPublishedAt && empty($existing['published_at'])) {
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
