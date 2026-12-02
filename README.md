# LBSTIMN Admissions CRM

A React/Vite admissions CRM. The production portal at `admin.lbstimn.com` is deployed by GitHub Actions with the PHP/MySQL API in `php_backend/`; the separate Express API in `backend/` is for local development and does not implement every production portal module.

## Project layout

```text
frontend/
  src/components/   React UI and chart components
  src/services/     API client
  src/utils/        Shared formatting, date, and browser helpers
  public/           Logo and static assets
  .env.example
backend/
  config/           Environment and database configuration
  controllers/      Authentication, enquiry, fee, and receipt handlers
  middleware/       Auth, CORS, and error handling
  models/           Database connection and schema setup
  routes/           REST endpoints
  schema/           Hostinger MySQL schema reference
  scripts/          Database and operator commands
  .env.example
  server.js
.gitignore
```

The root `package.json` provides convenience commands. Dependency folders and build output are ignored by Git.

## Production data sources

The production workflow builds `frontend/` and deploys `php_backend/` under `/api`. PHP controllers use MySQL through PDO. The production `php_backend/config.php` is intentionally gitignored and is not present in this checkout, so its live database host, schema, credentials, and connectivity cannot be verified here. The Express backend and its optional SQLite database are not the API used by the production workflow.

| Portal section | Production tables / collections |
| --- | --- |
| Sign-in and User Management | `portal_users` |
| Admin Dashboard | `enquiries`, `fees`, `students`, `enrollments`, `expenses`, `staff_attendance`, `student_attendance`, `institute_batches`, `staff_tasks`, `courses` |
| Enquiries | `enquiries`, `remarks` |
| Payments | `fees`, `students`, `enrollments`, `enquiries` |
| Expenses | `expenses`, `expense_categories` |
| Students | `students`, `enrollments` |
| Student Attendance | `student_attendance`, `students`, `enrollments` |
| Staff Attendance | `staff_attendance`, `staff_leave_requests`, `portal_users`, `staff_attendance_audit_logs` |
| Course Content | `courses`, `course_content`, `course_syllabus`, `course_notes`, `course_resources` |
| Content Planner | `social_media_planner` |
| Tasks | `staff_tasks`, `task_notifications` |
| Batches | `institute_batches`, `portal_users` |

Batch enrollment charts use the saved `institute_batches.student_count` values and refresh with batch data. Staff leave requests are stored in `staff_leave_requests`; approval creates or updates the corresponding `staff_attendance` records and audit entries. Uploaded course materials are stored as MySQL blobs in `course_resources`, limited to 20 MB per file; the PHP host's `upload_max_filesize` and `post_max_size` must also permit uploads of that size.

Course names, batch time-slot labels, and select-menu options are UI constants; they are not presented as saved records. Business records and dashboard metrics are loaded from the API.

## Local development

Requires Node.js 20.19 or newer.

```powershell
npm run install:all
```

Run the API and frontend in separate terminals:

```powershell
npm run dev:backend
npm run dev:frontend
```

The frontend is at `http://localhost:5173`; Vite proxies `/api` to the development API on port 5000. Development may use SQLite. Production startup explicitly rejects SQLite and localhost database hosts.

There are no default login credentials. To create a local account, provide a password through a temporary environment variable, then remove it:

```powershell
$secure = Read-Host 'Account password' -AsSecureString
$env:NEW_USER_PASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
npm --prefix backend run create-user -- admin 'Portal Administrator' admin
Remove-Item Env:NEW_USER_PASSWORD
```

## Hosted database and existing data

The production portal connects to its existing MySQL database through the host-only `php_backend/config.php`; database credentials are not stored in the frontend or Git. The PHP API applies the ordered, checksum-verified migrations in `php_backend/migrations/` under a MySQL advisory lock. These migrations are additive and do not reset institute records. Back up the production database before deploying schema changes, and never edit a migration after it has been applied.

Student portal accounts are created by an administrator and linked to one existing student record. The link is validated in the application and intentionally has no database foreign key because legacy schema versions conflict. Deactivating a portal account blocks sign-in without deleting account links or historical records. Legacy PHP import/setup utilities are CLI-only; student/enrollment imports skip existing IDs rather than overwriting them.

The separate Node backend is optional and is not the API deployed to the production portal. To provision a development Node backend, configure its database environment and run:

```powershell
npm --prefix backend run migrate
```

If `backend/data/lbstimn.db` is available, it is ignored by Git and is not changed by deployment. The optional Node importer can copy its enquiries, users, remarks, and payments to a newly provisioned, empty database. It refuses to write into a target with existing records. Back up both databases first; do not import data a second time.

```powershell
$env:NODE_ENV = 'production'
$env:DATABASE_URL = 'postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require'
$env:AUTH_SECRET = '<random value with at least 32 characters>'
npm --prefix backend run migrate:sqlite
Remove-Item Env:NODE_ENV, Env:DATABASE_URL, Env:AUTH_SECRET
```

## Optional Node backend (not production deployment)

The GitHub Actions workflow deploys the built frontend and `php_backend/` to Hostinger. The following instructions are only for separately hosting the optional Node backend:

- Build command: `npm ci --omit=dev`
- Start command: `npm start`
- Runtime: Node.js 20.19+

Set these service environment variables in the host dashboard:

```text
NODE_ENV=production
AUTH_SECRET=<unique random value, at least 32 characters>
FRONTEND_URL=https://<your-frontend-domain>
DATABASE_URL=<hosted PostgreSQL or MySQL connection string>
```

The hosting platform supplies `PORT`. The API listens on `0.0.0.0` and exposes `GET /api/health`; it reports database availability. CORS allows only exact origins in `FRONTEND_URL` (comma-separated for multiple known domains). Do not use `*` or include a trailing path in the origin.

## Alternative frontend hosting

The GitHub Actions workflow deploys the frontend to the configured Hostinger site. Alternatively, `frontend/` can be hosted as a Vite static site on Vercel, Netlify, Cloudflare Pages, or equivalent:

- Root directory: `frontend`
- Build command: `npm run build`
- Output directory: `dist`
- Environment variable: `VITE_API_URL=https://<your-api-domain>`

`VITE_API_URL` is the public HTTPS API origin; the React client appends `/api`. Rebuild/redeploy the frontend after changing this variable. Production code refuses to silently fall back to a same-origin API when it is unset.

## API and verification

The production PHP API requires a Bearer token for protected operations. Student accounts can access only their linked profile, enrollments, attendance, and payments.

- `POST /api/auth/login`, `GET /api/auth/me`, `GET /api/student-portal`
- `GET|POST /api/users`, `PATCH /api/users/:id` (admin only)
- `GET|POST /api/enquiries`, `PATCH|DELETE /api/enquiries/:id`
- `POST /api/enquiries/:id/confirm`
- `GET|POST /api/enquiries/:id/remarks`
- `GET|POST /api/fees`, `DELETE /api/fees/:id`
- `POST /api/receipts`
- `GET /api/attendance/leave-requests`, `POST /api/attendance/leave-requests`, `POST /api/attendance/leave-requests/:id/review`
- `GET /api/course-resources?course_id=:id`, `POST /api/course-resources/upload`, `GET /api/course-resources/:id/file`, `DELETE /api/course-resources/:id`
- `GET|POST /api/expenses`, `GET|PUT|DELETE /api/expenses/:id`
- `GET|POST /api/expenses/categories`, `PATCH|DELETE /api/expenses/categories/:id`
- `GET /api/expenses/:id/receipt`
- `GET /api/health`

Build the frontend:

```powershell
$env:VITE_API_URL = 'https://<your-api-domain>'
npm --prefix frontend run build
Remove-Item Env:VITE_API_URL
```

Run the live API create/read/update/delete check with an account authorized for fees. It removes the temporary enquiry and payment it creates:

```powershell
$env:API_BASE_URL = 'https://<your-api-domain>'
$env:FRONTEND_ORIGIN = 'https://<your-frontend-domain>'
$env:TEST_USERNAME = '<test-account>'
$secure = Read-Host 'Test account password' -AsSecureString
$env:TEST_PASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
npm --prefix backend run test:api
Remove-Item Env:API_BASE_URL, Env:FRONTEND_ORIGIN, Env:TEST_USERNAME, Env:TEST_PASSWORD
```

Verify CORS from the deployed browser origin, sign in, create/update/delete a test enquiry and payment, issue a receipt, and refresh the frontend. The smoke test needs a deployed API and a real database-backed account; it is intentionally not run against the preserved local database.

## Deployment status

Source code is prepared for separate frontend, API, and hosted-database deployment, but this workspace does not contain hosting-provider access or database credentials. Therefore no public frontend/API URLs have been provisioned or verified here. The example domains above are placeholders, not live services; supply the hosting accounts and real database connection settings before a public deployment can be completed.
